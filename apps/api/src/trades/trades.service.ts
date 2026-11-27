import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { normalizePosition, rooms, type TradeDTO, type TradeItemDTO } from "@freezer/shared";
import { PrismaService } from "../prisma/prisma.service";
import { LeaguesService } from "../leagues/leagues.service";
import { QueueService } from "../queue/queue.service";
import { LiveService } from "../live/live.service";

const OFFER_TTL_HOURS = 48;
const MAX_PLAYERS_PER_SIDE = 3;

type TradeRow = {
  id: string;
  leagueId: string;
  proposingTeamId: string;
  receivingTeamId: string;
  status: string;
  message: string | null;
  createdAt: Date;
  expiresAt: Date;
  executeAt: Date | null;
  resolvedAt: Date | null;
  proposer: { id: string; name: string };
  receiver: { id: string; name: string };
  items: Array<{
    playerId: string;
    fromTeamId: string;
    toTeamId: string;
    player: { id: string; name: string; position: string; teamAbbr: string | null; headshot: string | null };
  }>;
};

@Injectable()
export class TradesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly leagues: LeaguesService,
    private readonly queue: QueueService,
    private readonly live: LiveService,
  ) {}

  async list(userId: string, leagueId: string): Promise<TradeDTO[]> {
    const { league, team } = await this.leagues.ensureMember(userId, leagueId);
    const trades = await this.prisma.trade.findMany({
      where: { leagueId },
      include: { proposer: true, receiver: true, items: { include: { player: true } } },
      orderBy: { createdAt: "desc" },
      take: 80,
    });
    return trades.map((t) => this.toDto(t as TradeRow, team.id, league.commissionerId === userId));
  }

  async propose(
    userId: string,
    leagueId: string,
    body: {
      receivingTeamId?: string;
      givePlayerIds?: string[];
      getPlayerIds?: string[];
      message?: string;
    },
  ) {
    const { league, team } = await this.leagues.ensureMember(userId, leagueId);
    const receivingTeamId = String(body.receivingTeamId ?? "");
    if (!receivingTeamId) throw new BadRequestException("Pick a team to trade with.");
    if (receivingTeamId === team.id) throw new BadRequestException("You cannot trade with yourself.");

    const receiver = await this.prisma.team.findUnique({ where: { id: receivingTeamId } });
    if (!receiver || receiver.leagueId !== leagueId) {
      throw new BadRequestException("That team is not in this league.");
    }

    const give = [...new Set((body.givePlayerIds ?? []).map(String))];
    const get = [...new Set((body.getPlayerIds ?? []).map(String))];
    if (!give.length && !get.length) throw new BadRequestException("A trade needs players on at least one side.");
    if (give.length > MAX_PLAYERS_PER_SIDE || get.length > MAX_PLAYERS_PER_SIDE) {
      throw new BadRequestException(`Trades top out at ${MAX_PLAYERS_PER_SIDE} players a side.`);
    }
    const overlap = give.filter((id) => get.includes(id));
    if (overlap.length) throw new BadRequestException("A player cannot be on both sides of a trade.");

    const mine = await this.prisma.rosterEntry.findMany({
      where: { teamId: team.id, playerId: { in: give } },
    });
    if (mine.length !== give.length) throw new BadRequestException("You can only offer players on your roster.");
    const theirs = await this.prisma.rosterEntry.findMany({
      where: { teamId: receiver.id, playerId: { in: get } },
    });
    if (theirs.length !== get.length) throw new BadRequestException("That player is not on their roster.");

    const slots = league.rosterSlots as string[];
    const myCount = await this.prisma.rosterEntry.count({ where: { teamId: team.id } });
    const theirCount = await this.prisma.rosterEntry.count({ where: { teamId: receiver.id } });
    if (myCount - give.length + get.length > slots.length) {
      throw new BadRequestException("That trade would push your roster over the limit.");
    }
    if (theirCount - get.length + give.length > slots.length) {
      throw new BadRequestException("That trade would push their roster over the limit.");
    }

    const open = await this.prisma.trade.count({
      where: { proposingTeamId: team.id, status: "PENDING", expiresAt: { gt: new Date() } },
    });
    if (open >= 5) throw new ConflictException("You already have five offers out. Pull one back first.");

    const now = new Date();
    const trade = await this.prisma.trade.create({
      data: {
        leagueId,
        proposingTeamId: team.id,
        receivingTeamId: receiver.id,
        message: body.message ? String(body.message).slice(0, 280) : null,
        expiresAt: new Date(now.getTime() + OFFER_TTL_HOURS * 3600_000),
        items: {
          create: [
            ...give.map((playerId) => ({ playerId, fromTeamId: team.id, toTeamId: receiver.id })),
            ...get.map((playerId) => ({ playerId, fromTeamId: receiver.id, toTeamId: team.id })),
          ],
        },
      },
      include: { proposer: true, receiver: true, items: { include: { player: true } } },
    });

    const names = trade.items.map((i) => i.player.name).join(", ");
    await this.live.publish({
      room: rooms.league(leagueId),
      type: "toast",
      payload: { kind: "trades", message: `${team.name} offered ${receiver.name} a trade: ${names}.` },
    });

    return this.toDto(trade as TradeRow, team.id, league.commissionerId === userId);
  }

  async accept(userId: string, leagueId: string, tradeId: string) {
    const { league, team } = await this.leagues.ensureMember(userId, leagueId);
    const trade = await this.findTrade(leagueId, tradeId);
    if (trade.receivingTeamId !== team.id) throw new ForbiddenException("That offer is not yours to accept.");
    if (trade.status !== "PENDING") throw new ConflictException("That offer is no longer open.");
    if (trade.expiresAt <= new Date()) throw new ConflictException("That offer expired.");

    const myCount = await this.prisma.rosterEntry.count({ where: { teamId: team.id } });
    const theirCount = await this.prisma.rosterEntry.count({
      where: { teamId: trade.proposingTeamId },
    });
    const slots = league.rosterSlots as string[];
    const give = trade.items.filter((i) => i.fromTeamId === team.id).length;
    const get = trade.items.filter((i) => i.toTeamId === team.id).length;
    if (myCount - give + get > slots.length || theirCount - get + give > slots.length) {
      throw new BadRequestException("Roster limits make that trade impossible right now.");
    }

    const now = new Date();
    const executeAt = new Date(now.getTime() + league.tradeVetoHours * 3600_000);
    await this.prisma.trade.update({
      where: { id: trade.id },
      data: {
        status: "ACCEPTED",
        executeAt,
      },
    });

    await this.live.publish({
      room: rooms.league(leagueId),
      type: "toast",
      payload: {
        kind: "trades",
        message:
          league.tradeVetoHours > 0
            ? `${trade.proposer.name} and ${trade.receiver.name} agreed. The trade clears in ${league.tradeVetoHours}h unless vetoed.`
            : `${trade.proposer.name} and ${trade.receiver.name} agreed. Trade executed.`,
      },
    });

    if (league.tradeVetoHours === 0) {
      await this.execute(trade.id);
    }

    return this.list(userId, leagueId);
  }

  async reject(userId: string, leagueId: string, tradeId: string) {
    const { team } = await this.leagues.ensureMember(userId, leagueId);
    const trade = await this.findTrade(leagueId, tradeId);
    if (trade.receivingTeamId !== team.id) throw new ForbiddenException("That offer is not yours.");
    if (trade.status !== "PENDING") throw new ConflictException("That offer is no longer open.");

    await this.prisma.trade.update({
      where: { id: trade.id },
      data: { status: "REJECTED", resolvedAt: new Date() },
    });
    return this.list(userId, leagueId);
  }

  async cancel(userId: string, leagueId: string, tradeId: string) {
    const { team } = await this.leagues.ensureMember(userId, leagueId);
    const trade = await this.findTrade(leagueId, tradeId);
    if (trade.proposingTeamId !== team.id) throw new ForbiddenException("That offer is not yours.");
    if (trade.status !== "PENDING") throw new ConflictException("Only open offers can be pulled back.");

    await this.prisma.trade.update({
      where: { id: trade.id },
      data: { status: "CANCELLED", resolvedAt: new Date() },
    });
    return this.list(userId, leagueId);
  }

  /** Commissioner veto inside the window, before the sweep executes the deal. */
  async veto(userId: string, leagueId: string, tradeId: string) {
    const { league } = await this.leagues.ensureMember(userId, leagueId);
    if (league.commissionerId !== userId) throw new ForbiddenException("Only the commissioner can veto.");
    const trade = await this.findTrade(leagueId, tradeId);
    if (trade.status !== "ACCEPTED") throw new ConflictException("There is nothing to veto there.");

    await this.prisma.trade.update({
      where: { id: trade.id },
      data: { status: "VETOED", resolvedAt: new Date() },
    });
    await this.live.publish({
      room: rooms.league(leagueId),
      type: "toast",
      payload: { kind: "trades", message: `The commissioner vetoed ${trade.proposer.name} / ${trade.receiver.name}.` },
    });
    return this.list(userId, leagueId);
  }

  /** Sweep: execute accepted deals whose window closed, expire stale offers. */
  async processDue() {
    const now = new Date();
    const due = await this.prisma.trade.findMany({
      where: { status: "ACCEPTED", executeAt: { lte: now } },
      select: { id: true, leagueId: true },
      take: 50,
    });
    const executed: string[] = [];
    for (const trade of due) {
      const ok = await this.execute(trade.id);
      if (ok) {
        executed.push(trade.leagueId);
        await this.queue.add("score:league", { leagueId: trade.leagueId });
      }
    }

    const expired = await this.prisma.trade.updateMany({
      where: { status: "PENDING", expiresAt: { lte: now } },
      data: { status: "EXPIRED", resolvedAt: now },
    });

    return { executed: executed.length, expired: expired.count };
  }

  /**
   * Swap the players. Slots reset to bench on the new team; lineups are per-day
   * and cannot follow a player across rosters.
   */
  async execute(tradeId: string): Promise<boolean> {
    const trade = await this.prisma.trade.findUnique({
      where: { id: tradeId },
      include: { proposer: true, receiver: true, items: { include: { player: true } } },
    });
    if (!trade || trade.status !== "ACCEPTED") return false;

    try {
      await this.prisma.$transaction(async (tx) => {
        for (const item of trade.items) {
          const entry = await tx.rosterEntry.findUnique({
            where: { teamId_playerId: { teamId: item.fromTeamId, playerId: item.playerId } },
          });
          if (!entry) throw new Error(`${item.player.name} is no longer on that roster.`);

          await tx.lineupEntry.deleteMany({ where: { playerId: item.playerId } });
          await tx.rosterEntry.delete({ where: { id: entry.id } });
          await tx.rosterEntry.create({
            data: { teamId: item.toTeamId, playerId: item.playerId, slot: "BN" },
          });
        }

        await tx.trade.update({
          where: { id: trade.id },
          data: { status: "EXECUTED", resolvedAt: new Date() },
        });
      });
    } catch {
      await this.prisma.trade.update({
        where: { id: trade.id },
        data: { status: "FAILED", resolvedAt: new Date() },
      });
      return false;
    }

    await this.live.publish({
      room: rooms.league(trade.leagueId),
      type: "toast",
      payload: {
        kind: "trades",
        message: `Trade executed: ${trade.items.map((i) => i.player.name).join(", ")} changed hands.`,
      },
    });
    return true;
  }

  private async findTrade(leagueId: string, tradeId: string): Promise<TradeRow> {
    const trade = await this.prisma.trade.findUnique({
      where: { id: tradeId },
      include: { proposer: true, receiver: true, items: { include: { player: true } } },
    });
    if (!trade || trade.leagueId !== leagueId) throw new NotFoundException("Trade not found.");
    return trade as TradeRow;
  }

  private toDto(trade: TradeRow, myTeamId: string, isCommissioner: boolean): TradeDTO {
    const now = Date.now();
    const items: TradeItemDTO[] = trade.items.map((i) => ({
      playerId: i.playerId,
      playerName: i.player.name,
      playerPosition: normalizePosition(i.player.position),
      playerTeam: i.player.teamAbbr,
      headshot: i.player.headshot,
      fromTeamId: i.fromTeamId,
      toTeamId: i.toTeamId,
    }));
    const incoming = trade.receivingTeamId === myTeamId;
    return {
      id: trade.id,
      leagueId: trade.leagueId,
      status: trade.status as TradeDTO["status"],
      message: trade.message,
      createdAt: trade.createdAt.toISOString(),
      expiresAt: trade.expiresAt.toISOString(),
      executeAt: trade.executeAt ? trade.executeAt.toISOString() : null,
      resolvedAt: trade.resolvedAt ? trade.resolvedAt.toISOString() : null,
      proposingTeamId: trade.proposingTeamId,
      proposingTeamName: trade.proposer.name,
      receivingTeamId: trade.receivingTeamId,
      receivingTeamName: trade.receiver.name,
      items,
      mine: trade.proposingTeamId === myTeamId,
      incoming,
      canAccept: incoming && trade.status === "PENDING" && trade.expiresAt.getTime() > now,
      canCancel: trade.proposingTeamId === myTeamId && trade.status === "PENDING",
      canVeto:
        isCommissioner &&
        trade.status === "ACCEPTED" &&
        Boolean(trade.executeAt && trade.executeAt.getTime() > now),
    };
  }
}
