import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import {
  normalizePosition,
  rooms,
  weekWindow,
  type WaiverBoard,
  type WaiverClaimDTO,
} from "@freezer/shared";
import { PrismaService } from "../prisma/prisma.service";
import { LeaguesService } from "../leagues/leagues.service";
import { QueueService } from "../queue/queue.service";
import { LiveService } from "../live/live.service";

type ClaimRow = {
  id: string;
  leagueId: string;
  teamId: string;
  playerId: string;
  bid: number;
  dropPlayerId: string | null;
  status: string;
  createdAt: Date;
  processedAt: Date | null;
  team: { id: string; name: string };
  player: { id: string; name: string; position: string; teamAbbr: string | null; headshot: string | null };
};

@Injectable()
export class WaiversService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly leagues: LeaguesService,
    private readonly queue: QueueService,
    private readonly live: LiveService,
  ) {}

  async board(userId: string, leagueId: string): Promise<WaiverBoard> {
    const { league, team } = await this.leagues.ensureMember(userId, leagueId);
    const now = new Date();
    const week = weekWindow();

    const owned = await this.prisma.rosterEntry.findMany({
      where: { team: { leagueId } },
      select: { playerId: true },
    });
    const ownedIds = owned.map((o) => o.playerId);

    const [onWaivers, myClaims, recent] = await Promise.all([
      this.prisma.player.findMany({
        where: {
          active: true,
          waiverUntil: { gt: now },
          ...(ownedIds.length ? { id: { notIn: ownedIds } } : {}),
        },
        orderBy: [{ waiverUntil: "asc" }, { name: "asc" }],
        take: 60,
      }),
      this.prisma.waiverClaim.findMany({
        where: { leagueId, teamId: team.id, status: "PENDING" },
        include: { team: true, player: true },
        orderBy: { createdAt: "asc" },
      }),
      this.prisma.waiverClaim.findMany({
        where: { leagueId, status: { not: "PENDING" } },
        include: { team: true, player: true },
        orderBy: { processedAt: "desc" },
        take: 12,
      }),
    ]);

    const waivedIds = onWaivers.map((p) => p.id);
    const sums = waivedIds.length
      ? await this.prisma.playerGameStat.groupBy({
          by: ["playerId"],
          where: { playerId: { in: waivedIds }, gameDate: { gte: week.start, lte: week.end } },
          _sum: { fantasyPoints: true },
          _count: { playerId: true },
        })
      : [];
    const points = new Map(sums.map((s) => [s.playerId, { total: s._sum.fantasyPoints ?? 0, games: s._count.playerId }]));

    const dropNames = await this.dropNames([...myClaims, ...recent]);

    return {
      leagueId,
      faabBudget: league.faabBudget,
      faabRemaining: Math.max(0, league.faabBudget - team.faabSpent),
      waiverHours: league.waiverHours,
      myTeamId: team.id,
      onWaivers: onWaivers.map((p) => ({
        id: p.id,
        name: p.name,
        teamAbbr: p.teamAbbr,
        position: normalizePosition(p.position),
        headshot: p.headshot,
        injured: p.injured,
        weekPoints: round(points.get(p.id)?.total ?? 0),
        gamesPlayed: points.get(p.id)?.games ?? 0,
        waiverUntil: (p.waiverUntil ?? now).toISOString(),
      })),
      myClaims: myClaims.map((c) => this.claimDto(c, true, dropNames)),
      recent: recent.map((c) => this.claimDto(c, c.teamId === team.id, dropNames)),
    };
  }

  async submitClaim(
    userId: string,
    leagueId: string,
    body: { playerId?: string; bid?: number; dropPlayerId?: string | null; note?: string },
  ) {
    const { league, team } = await this.leagues.ensureMember(userId, leagueId);
    const playerId = String(body.playerId ?? "");
    if (!playerId) throw new BadRequestException("Pick a player to claim.");

    const player = await this.prisma.player.findUnique({ where: { id: playerId } });
    if (!player || !player.active) throw new NotFoundException("Player not found.");
    if (!player.waiverUntil || player.waiverUntil <= new Date()) {
      throw new BadRequestException(`${player.name} is a free agent. Add them straight to the roster.`);
    }

    const owned = await this.prisma.rosterEntry.findFirst({
      where: { playerId, team: { leagueId } },
    });
    if (owned) throw new ConflictException(`${player.name} is already on a roster.`);

    const existing = await this.prisma.waiverClaim.findFirst({
      where: { leagueId, teamId: team.id, playerId, status: "PENDING" },
    });
    if (existing) throw new ConflictException("You already have a claim in on that player.");

    const remaining = Math.max(0, league.faabBudget - team.faabSpent);
    const bid = Math.round(Number(body.bid ?? 0));
    if (!Number.isFinite(bid) || bid < 0) throw new BadRequestException("Bids are whole dollars, zero or up.");
    if (bid > remaining) {
      throw new BadRequestException(`You only have $${remaining} of FAAB left.`);
    }

    const roster = await this.prisma.rosterEntry.findMany({ where: { teamId: team.id } });
    const slots = league.rosterSlots as string[];
    const dropPlayerId = body.dropPlayerId ? String(body.dropPlayerId) : null;
    if (dropPlayerId) {
      if (dropPlayerId === playerId) throw new BadRequestException("You cannot drop the player you are claiming.");
      const onRoster = roster.find((r) => r.playerId === dropPlayerId);
      if (!onRoster) throw new BadRequestException("That drop is not on your roster.");
    }
    if (!claimSlotFor(roster, dropPlayerId, player.injured, slots)) {
      throw new BadRequestException(
        dropPlayerId
          ? "That drop does not open a spot for this player. Drop an active or bench player."
          : "Your roster is full. Pick someone to drop with the claim.",
      );
    }

    await this.prisma.waiverClaim.create({
      data: {
        leagueId,
        teamId: team.id,
        playerId,
        bid,
        dropPlayerId,
        note: body.note ? String(body.note).slice(0, 140) : null,
      },
    });

    await this.live.publish({
      room: rooms.league(leagueId),
      type: "toast",
      payload: { kind: "waivers", message: `${team.name} put in a $${bid} claim on ${player.name}.` },
    });

    return this.board(userId, leagueId);
  }

  async cancelClaim(userId: string, leagueId: string, claimId: string) {
    const { team } = await this.leagues.ensureMember(userId, leagueId);
    const claim = await this.prisma.waiverClaim.findUnique({ where: { id: claimId } });
    if (!claim || claim.leagueId !== leagueId) throw new NotFoundException("Claim not found.");
    if (claim.teamId !== team.id) throw new ForbiddenException("That claim is not yours.");
    if (claim.status !== "PENDING") throw new ConflictException("That claim has already been processed.");

    await this.prisma.waiverClaim.update({ where: { id: claimId }, data: { status: "CANCELLED" } });
    return this.board(userId, leagueId);
  }

  /** Commissioner-only shortcut so a league can settle a wire without waiting for the sweep. */
  async processNow(userId: string, leagueId: string) {
    const { league } = await this.leagues.ensureMember(userId, leagueId);
    if (league.commissionerId !== userId) {
      throw new ForbiddenException("Only the commissioner can run the wire early.");
    }
    const result = await this.processLeague(leagueId);
    await this.queue.add("score:league", { leagueId });
    return result;
  }

  async processAll() {
    const pending = await this.prisma.waiverClaim.findMany({
      where: { status: "PENDING" },
      select: { leagueId: true },
      distinct: ["leagueId"],
    });
    const out: Array<{ leagueId: string; awarded: number; lost: number }> = [];
    for (const row of pending) {
      out.push({ leagueId: row.leagueId, ...(await this.processLeague(row.leagueId)) });
    }
    return { leagues: out.length, results: out };
  }

  /**
   * Highest bid wins, ties go to the earlier claim. A claim is only as good as
   * the roster spot behind it, so the drop is checked in the same transaction.
   */
  async processLeague(leagueId: string) {
    const league = await this.prisma.league.findUnique({
      where: { id: leagueId },
      include: { teams: true },
    });
    if (!league) return { awarded: 0, lost: 0 };

    const slots = league.rosterSlots as string[];
    const spent = new Map(league.teams.map((t) => [t.id, t.faabSpent]));
    const claims = await this.prisma.waiverClaim.findMany({
      where: { leagueId, status: "PENDING" },
      orderBy: [{ bid: "desc" }, { createdAt: "asc" }],
    });

    let awarded = 0;
    let lost = 0;
    const now = new Date();
    const waiverUntil = league.waiverHours > 0
      ? new Date(now.getTime() + league.waiverHours * 3600_000)
      : null;

    for (const claim of claims) {
      // A higher claim may have already settled this player or moved this roster.
      const fresh = await this.prisma.waiverClaim.findUnique({ where: { id: claim.id } });
      if (!fresh || fresh.status !== "PENDING") continue;

      const player = await this.prisma.player.findUnique({ where: { id: claim.playerId } });
      if (!player) {
        await this.closeClaim(claim.id, "LOST");
        lost += 1;
        continue;
      }

      const owned = await this.prisma.rosterEntry.findFirst({
        where: { playerId: claim.playerId, team: { leagueId } },
      });
      if (owned) {
        await this.closeClaim(claim.id, "LOST");
        lost += 1;
        continue;
      }

      const roster = await this.prisma.rosterEntry.findMany({ where: { teamId: claim.teamId } });
      if (claim.dropPlayerId && !roster.some((r) => r.playerId === claim.dropPlayerId)) {
        await this.closeClaim(claim.id, "LOST");
        lost += 1;
        continue;
      }
      if (!claimSlotFor(roster, claim.dropPlayerId, player.injured, slots)) {
        await this.closeClaim(claim.id, "LOST");
        lost += 1;
        continue;
      }

      const available = Math.max(0, league.faabBudget - (spent.get(claim.teamId) ?? 0));
      if (claim.bid > available) {
        await this.closeClaim(claim.id, "LOST");
        lost += 1;
        continue;
      }

      await this.prisma.$transaction(async (tx) => {
        if (claim.dropPlayerId) {
          await tx.lineupEntry.deleteMany({ where: { teamId: claim.teamId, playerId: claim.dropPlayerId } });
          await tx.rosterEntry.deleteMany({ where: { teamId: claim.teamId, playerId: claim.dropPlayerId } });
          await tx.player.update({
            where: { id: claim.dropPlayerId },
            data: { waiverUntil },
          });
        }

        const freshRoster = await tx.rosterEntry.findMany({
          where: { teamId: claim.teamId },
          select: { playerId: true, slot: true },
        });
        const claimSlot = claimSlotFor(freshRoster, null, player.injured, slots) ?? "BN";
        await tx.rosterEntry.create({
          data: { teamId: claim.teamId, playerId: claim.playerId, slot: claimSlot },
        });
        await tx.player.update({ where: { id: claim.playerId }, data: { waiverUntil: null } });
        await tx.team.update({
          where: { id: claim.teamId },
          data: { faabSpent: { increment: claim.bid } },
        });
        await tx.waiverClaim.update({
          where: { id: claim.id },
          data: { status: "WON", processedAt: now },
        });
        await tx.waiverClaim.updateMany({
          where: {
            leagueId,
            playerId: claim.playerId,
            status: "PENDING",
            id: { not: claim.id },
          },
          data: { status: "LOST", processedAt: now },
        });
      });

      spent.set(claim.teamId, (spent.get(claim.teamId) ?? 0) + claim.bid);
      awarded += 1;
    }

    if (awarded > 0) {
      await this.live.publish({
        room: rooms.league(leagueId),
        type: "toast",
        payload: {
          kind: "waivers",
          message: `${awarded} waiver claim${awarded === 1 ? "" : "s"} settled. Check your roster.`,
        },
      });
    }

    return { awarded, lost };
  }

  private async closeClaim(id: string, status: "LOST") {
    await this.prisma.waiverClaim.update({
      where: { id },
      data: { status, processedAt: new Date() },
    });
  }

  private async dropNames(rows: ClaimRow[]): Promise<Map<string, string>> {
    const ids = [...new Set(rows.map((r) => r.dropPlayerId).filter((id): id is string => Boolean(id)))];
    if (!ids.length) return new Map();
    const players = await this.prisma.player.findMany({
      where: { id: { in: ids } },
      select: { id: true, name: true },
    });
    return new Map(players.map((p) => [p.id, p.name]));
  }

  private claimDto(claim: ClaimRow, mine: boolean, dropNames: Map<string, string>): WaiverClaimDTO {
    return {
      id: claim.id,
      teamId: claim.teamId,
      teamName: claim.team.name,
      playerId: claim.playerId,
      playerName: claim.player.name,
      playerTeam: claim.player.teamAbbr,
      playerPosition: normalizePosition(claim.player.position),
      headshot: claim.player.headshot,
      bid: claim.bid,
      dropPlayerId: claim.dropPlayerId,
      dropPlayerName: claim.dropPlayerId ? dropNames.get(claim.dropPlayerId) ?? null : null,
      status: claim.status as WaiverClaimDTO["status"],
      createdAt: claim.createdAt.toISOString(),
      processedAt: claim.processedAt ? claim.processedAt.toISOString() : null,
      mine,
    };
  }
}

function round(n: number): number {
  return Math.round(n * 100) / 100;
}


function claimSlotFor(
  roster: Array<{ playerId: string; slot: string }>,
  dropPlayerId: string | null,
  injured: boolean,
  slots: string[],
): string | null {
  const remaining = dropPlayerId ? roster.filter((r) => r.playerId !== dropPlayerId) : roster;
  const nonIlCap = slots.filter((s) => s !== "IL").length;
  const ilCap = slots.length - nonIlCap;
  const nonIl = remaining.filter((r) => r.slot !== "IL").length;
  const il = remaining.length - nonIl;
  if (nonIl < nonIlCap) return "BN";
  if (injured && il < ilCap) return "IL";
  return null;
}
