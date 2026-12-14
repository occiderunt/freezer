import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import {
  canFillSlot,
  dateKey,
  dayRange,
  isNonScoringSlot,
  normalizePosition,
  weekWindow,
  type RosterPlayerDTO,
} from "@freezer/shared";
import { PrismaService } from "../prisma/prisma.service";
import { LeaguesService } from "../leagues/leagues.service";
import { QueueService } from "../queue/queue.service";

@Injectable()
export class TeamsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly leagues: LeaguesService,
    private readonly queue: QueueService,
  ) {}

  private async teamOrThrow(teamId: string, userId: string) {
    const team = await this.prisma.team.findUnique({
      where: { id: teamId },
      include: { league: true, user: true },
    });
    if (!team) throw new NotFoundException("Team not found.");
    const member = await this.prisma.team.findUnique({
      where: { leagueId_userId: { leagueId: team.leagueId, userId } },
    });
    if (!member) throw new ForbiddenException("You are not in this league.");
    return { team, mine: member.id === teamId };
  }

  async get(teamId: string, userId: string) {
    const { team, mine } = await this.teamOrThrow(teamId, userId);
    const week = weekWindow();
    const today = dayRange();

    const entries = await this.prisma.rosterEntry.findMany({
      where: { teamId },
      include: { player: true },
      orderBy: { addedAt: "asc" },
    });
    const playerIds = entries.map((e) => e.playerId);

    const [weekStats, todayStats, todayLineup] = await Promise.all([
      playerIds.length
        ? this.prisma.playerGameStat.groupBy({
            by: ["playerId"],
            where: { playerId: { in: playerIds }, gameDate: { gte: week.start, lte: week.end } },
            _sum: { fantasyPoints: true },
          })
        : Promise.resolve([]),
      playerIds.length
        ? this.prisma.playerGameStat.groupBy({
            by: ["playerId"],
            where: { playerId: { in: playerIds }, gameDate: { gte: today.start, lt: today.end } },
            _sum: { fantasyPoints: true },
          })
        : Promise.resolve([]),
      this.prisma.lineupEntry.findMany({
        where: { teamId, gameDate: new Date(dateKey()) },
      }),
    ]);

    const weekMap = new Map(weekStats.map((s) => [s.playerId, s._sum.fantasyPoints ?? 0]));
    const todayMap = new Map(todayStats.map((s) => [s.playerId, s._sum.fantasyPoints ?? 0]));
    const lineupMap = new Map(todayLineup.map((l) => [l.playerId, l.slot]));
    const startedToday = new Set(todayStats.map((s) => s.playerId));

    const roster: RosterPlayerDTO[] = entries.map((entry) => ({
      id: entry.player.id,
      name: entry.player.name,
      teamAbbr: entry.player.teamAbbr,
      teamId: entry.player.teamId,
      position: normalizePosition(entry.player.position),
      headshot: entry.player.headshot,
      injured: entry.player.injured,
      active: entry.player.active,
      slot: lineupMap.get(entry.playerId) ?? entry.slot,
      todayPoints: round(todayMap.get(entry.playerId) ?? 0),
      weekPoints: round(weekMap.get(entry.playerId) ?? 0),
      gamePoints: round(todayMap.get(entry.playerId) ?? 0),
      locked: startedToday.has(entry.playerId),
    }));

    return {
      team: {
        id: team.id,
        name: team.name,
        owner: team.user.displayName,
        leagueId: team.leagueId,
        mine,
      },
      league: { id: team.league.id, name: team.league.name, rosterSlots: team.league.rosterSlots },
      week: { period: week.period, label: week.label, start: week.start.toISOString(), end: week.end.toISOString() },
      date: dateKey(),
      roster: sortRoster(roster),
    };
  }

  async rename(teamId: string, userId: string, name: string) {
    const { team, mine } = await this.teamOrThrow(teamId, userId);
    if (!mine) throw new ForbiddenException("You can only rename your own team.");
    const clean = String(name ?? "").trim();
    if (clean.length < 2 || clean.length > 40) {
      throw new BadRequestException("Team names run 2 to 40 characters.");
    }
    return this.prisma.team.update({ where: { id: team.id }, data: { name: clean } });
  }

  async addPlayer(teamId: string, userId: string, playerId: string) {
    const { team, mine } = await this.teamOrThrow(teamId, userId);
    if (!mine) throw new ForbiddenException("You can only build your own roster.");

    const league = team.league;
    const slots = league.rosterSlots as string[];
    const nonIlSlots = slots.filter((s) => s !== "IL");
    const ilCapacity = slots.length - nonIlSlots.length;
    const roster = await this.prisma.rosterEntry.findMany({ where: { teamId } });
    if (roster.some((r) => r.playerId === playerId)) {
      throw new BadRequestException("That player is already on your roster.");
    }

    const owned = await this.prisma.rosterEntry.findFirst({
      where: { playerId, team: { leagueId: team.leagueId } },
    });
    if (owned) throw new BadRequestException("That player is already on another team in this league.");

    const player = await this.prisma.player.findUnique({ where: { id: playerId } });
    if (!player) throw new NotFoundException("Player not found.");
    if (player.waiverUntil && player.waiverUntil > new Date()) {
      throw new BadRequestException(
        `${player.name} is on waivers until ${player.waiverUntil.toISOString().slice(0, 16).replace("T", " ")} UTC. Put in a claim instead.`,
      );
    }

    const today = new Date(dateKey());
    const used = new Map<string, number>();
    for (const entry of roster) used.set(entry.slot, (used.get(entry.slot) ?? 0) + 1);
    const nonIlCount = roster.filter((r) => r.slot !== "IL").length;
    const ilCount = roster.filter((r) => r.slot === "IL").length;

    let target: string | null = null;
    if (nonIlCount < nonIlSlots.length) {
      target = "BN";
      for (const slot of nonIlSlots) {
        if (slot === "BN") continue;
        if (!canFillSlot(slot, player.position)) continue;
        const capacity = nonIlSlots.filter((s) => s === slot).length;
        if ((used.get(slot) ?? 0) < capacity) {
          target = slot;
          break;
        }
      }
    } else if (player.injured && ilCount < ilCapacity) {
      target = "IL";
    } else {
      throw new BadRequestException(
        ilCapacity > 0
          ? "Your roster is full. Drop someone first, or move an injured player to IL."
          : "Your roster is full. Drop someone first.",
      );
    }

    await this.prisma.$transaction([
      this.prisma.rosterEntry.create({ data: { teamId, playerId, slot: target } }),
      this.prisma.lineupEntry.create({ data: { teamId, playerId, gameDate: today, slot: target } }),
      this.prisma.player.update({ where: { id: playerId }, data: { waiverUntil: null } }),
    ]);
    await this.queue.add("score:league", { leagueId: team.leagueId });

    return this.get(teamId, userId);
  }

  async dropPlayer(teamId: string, userId: string, playerId: string) {
    const { team, mine } = await this.teamOrThrow(teamId, userId);
    if (!mine) throw new ForbiddenException("You can only change your own roster.");

    // A drop is not the same as a release: the player sits on waivers so the
    // league gets a shot at him through FAAB before he hits the open wire.
    const hours = team.league.waiverHours;
    const waiverUntil = hours > 0 ? new Date(Date.now() + hours * 3600_000) : null;

    await this.prisma.$transaction([
      this.prisma.lineupEntry.deleteMany({ where: { teamId, playerId } }),
      this.prisma.rosterEntry.deleteMany({ where: { teamId, playerId } }),
      this.prisma.player.update({ where: { id: playerId }, data: { waiverUntil } }),
    ]);
    await this.queue.add("score:league", { leagueId: team.leagueId });
    return this.get(teamId, userId);
  }

  /**
   * Lineups lock per day: assigning a slot writes today's LineupEntry and the
   * roster entry becomes the default for future days.
   */
  async setLineup(teamId: string, userId: string, assignments: Array<{ playerId: string; slot: string }>) {
    const { team, mine } = await this.teamOrThrow(teamId, userId);
    if (!mine) throw new ForbiddenException("You can only set your own lineup.");

    const slots = team.league.rosterSlots as string[];
    const roster = await this.prisma.rosterEntry.findMany({ where: { teamId } });
    const rosterMap = new Map(roster.map((r) => [r.playerId, r]));
    if (!Array.isArray(assignments) || assignments.length === 0) {
      throw new BadRequestException("Send a list of player and slot assignments.");
    }

    const today = new Date(dateKey());
    const todayLineup = await this.prisma.lineupEntry.findMany({ where: { teamId, gameDate: today } });
    const currentSlot = new Map(todayLineup.map((l) => [l.playerId, l.slot]));
    for (const entry of roster) {
      if (!currentSlot.has(entry.playerId)) currentSlot.set(entry.playerId, entry.slot);
    }
    const todayRange = dayRange();
    const startedToday = await this.prisma.playerGameStat.findMany({
      where: {
        playerId: { in: roster.map((r) => r.playerId) },
        gameDate: { gte: todayRange.start, lt: todayRange.end },
      },
      select: { playerId: true },
    });
    const locked = new Set(startedToday.map((s) => s.playerId));

    const seenPlayers = new Set<string>();
    const counts = new Map<string, number>();
    for (const item of assignments) {
      if (!item?.playerId || !item?.slot) throw new BadRequestException("Every assignment needs a player and a slot.");
      if (!rosterMap.has(item.playerId)) throw new BadRequestException("That player is not on this roster.");
      if (seenPlayers.has(item.playerId)) throw new BadRequestException("A player can only hold one slot.");
      seenPlayers.add(item.playerId);
      if (!slots.includes(item.slot)) throw new BadRequestException(`${item.slot} is not a slot in this league.`);
      counts.set(item.slot, (counts.get(item.slot) ?? 0) + 1);
    }

    const nonIlSlots = slots.filter((s) => s !== "IL");
    for (const [slot, count] of counts) {
      if (slot === "BN") continue;
      const capacity = slots.filter((s) => s === slot).length;
      if (count > capacity) throw new BadRequestException(`Too many players in ${slot}.`);
    }
    const nonIlAssigned = assignments.filter((a) => a.slot !== "IL").length;
    if (nonIlAssigned > nonIlSlots.length) {
      throw new BadRequestException("Too many players on the active roster. Move someone to IL or drop them.");
    }

    const players = await this.prisma.player.findMany({ where: { id: { in: [...seenPlayers] } } });
    const playerById = new Map(players.map((p) => [p.id, p]));
    for (const item of assignments) {
      const player = playerById.get(item.playerId);
      if (!player) throw new BadRequestException("That player is not on this roster.");
      if (item.slot !== "BN" && !canFillSlot(item.slot, player.position, player.injured)) {
        if (item.slot === "IL") {
          throw new BadRequestException(`${player.name} is not injured and cannot go on IL.`);
        }
        throw new BadRequestException(`${player.name} cannot fill ${item.slot}.`);
      }
      if (locked.has(item.playerId) && currentSlot.get(item.playerId) !== item.slot) {
        throw new BadRequestException(`${player.name} is locked for today. Their game has already started.`);
      }
    }
    await this.prisma.$transaction([
      this.prisma.lineupEntry.deleteMany({ where: { teamId, gameDate: today } }),
      this.prisma.lineupEntry.createMany({
        data: assignments.map((a) => ({ teamId, playerId: a.playerId, gameDate: today, slot: a.slot })),
      }),
      ...assignments.map((a) =>
        this.prisma.rosterEntry.update({
          where: { teamId_playerId: { teamId, playerId: a.playerId } },
          data: { slot: a.slot },
        }),
      ),
    ]);
    await this.queue.add("score:league", { leagueId: team.leagueId });

    return this.get(teamId, userId);
  }

  /** Greedy best lineup by points this week: specific slots first, then flex. */
  async autoLineup(teamId: string, userId: string) {
    const detail = await this.get(teamId, userId);
    const slots = detail.league.rosterSlots as string[];
    const starters = slots.filter((s) => !isNonScoringSlot(s));
    const order = [...starters].sort((a, b) => starterRank(a) - starterRank(b));
    const ilCapacity = slots.filter((s) => s === "IL").length;

    const pool = [...detail.roster].sort((a, b) => b.weekPoints - a.weekPoints);
    const used = new Set<string>();
    const assignments: Array<{ playerId: string; slot: string }> = [];

    for (const slot of order) {
      const pick =
        pool.find((p) => !used.has(p.id) && !p.injured && canFillSlot(slot, p.position, p.injured)) ??
        pool.find((p) => !used.has(p.id) && canFillSlot(slot, p.position, p.injured));
      if (pick) {
        used.add(pick.id);
        assignments.push({ playerId: pick.id, slot });
      }
    }
    let ilUsed = 0;
    for (const p of pool) {
      if (used.has(p.id)) continue;
      if (p.injured && ilUsed < ilCapacity) {
        ilUsed += 1;
        assignments.push({ playerId: p.id, slot: "IL" });
      } else {
        assignments.push({ playerId: p.id, slot: "BN" });
      }
    }
    return this.setLineup(teamId, userId, assignments);
  }

  async rosterForLeague(userId: string, leagueId: string) {
    const { team } = await this.leagues.ensureMember(userId, leagueId);
    return this.get(team.id, userId);
  }
}

function round(n: number): number {
  return Math.round(n * 100) / 100;
}

const SLOT_RANK: Record<string, number> = {
  PG: 0,
  SG: 1,
  SF: 2,
  PF: 3,
  C: 4,
  G: 5,
  F: 6,
  UTIL: 7,
  BN: 8,
  IL: 9,
};

function starterRank(slot: string): number {
  const order = ["PG", "SG", "SF", "PF", "C", "G", "F", "UTIL"];
  const i = order.indexOf(slot);
  return i === -1 ? 99 : i;
}

function sortRoster(roster: RosterPlayerDTO[]): RosterPlayerDTO[] {
  return roster.sort((a, b) => (SLOT_RANK[a.slot] ?? 9) - (SLOT_RANK[b.slot] ?? 9) || b.weekPoints - a.weekPoints);
}
