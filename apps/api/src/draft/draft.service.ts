import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import {
  canFillSlot,
  isNonScoringSlot,
  normalizePosition,
  weekWindow,
  type DraftState,
  type DraftPickDTO,
} from "@freezer/shared";
import { PrismaService } from "../prisma/prisma.service";
import { QueueService } from "../queue/queue.service";
import { LiveService } from "../live/live.service";
import { roomFor } from "./draft.helpers";

@Injectable()
export class DraftService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly queue: QueueService,
    private readonly live: LiveService,
  ) {}

  /** Snake order: even rounds run forward, odd rounds run back. */
  private teamAt(pickOrder: string[], teamCount: number, pickIndex: number): string | null {
    if (!teamCount) return null;
    const round = Math.floor(pickIndex / teamCount);
    const pos = pickIndex % teamCount;
    const index = round % 2 === 0 ? pos : teamCount - 1 - pos;
    return pickOrder[index] ?? null;
  }

  private orderFor(league: { teams: Array<{ id: string; draftSlot: number | null }>; pickOrder: unknown }): string[] {
    const stored = Array.isArray(league.pickOrder) ? (league.pickOrder as string[]) : null;
    if (stored && stored.length) return stored;
    return [...league.teams]
      .sort((a, b) => (a.draftSlot ?? 99) - (b.draftSlot ?? 99))
      .map((t) => t.id);
  }

  async state(leagueId: string, userId: string): Promise<DraftState> {
    const league = await this.prisma.league.findUnique({
      where: { id: leagueId },
      include: {
        teams: { include: { user: true } },
        draftPicks: { include: { player: true, team: true }, orderBy: { pickNumber: "asc" } },
      },
    });
    if (!league) throw new NotFoundException("League not found.");
    const myTeam = league.teams.find((t) => t.userId === userId);
    if (!myTeam) throw new ForbiddenException("You are not in this league.");

    const slots = draftSlots(league.rosterSlots as string[]);
    const order = this.orderFor(league);
    const totalPicks = slots.length * league.teams.length;
    const onClockId =
      league.draftStatus === "LIVE" && league.currentPick < totalPicks
        ? this.teamAt(order, league.teams.length, league.currentPick)
        : null;
    const onClock = league.teams.find((t) => t.id === onClockId) ?? null;

    const picks: DraftPickDTO[] = league.draftPicks.map((p) => ({
      pickNumber: p.pickNumber,
      round: p.round,
      teamId: p.teamId,
      teamName: p.team.name,
      playerId: p.playerId,
      playerName: p.player.name,
      playerPosition: normalizePosition(p.player.position),
      playerTeam: p.player.teamAbbr,
      auto: p.auto,
    }));

    return {
      leagueId: league.id,
      status: league.draftStatus,
      teamCount: league.teams.length,
      rounds: slots.length,
      currentPick: league.currentPick,
      totalPicks,
      onTheClockTeamId: onClock?.id ?? null,
      onTheClockTeamName: onClock?.name ?? null,
      pickOrder: order,
      picks,
      myTeamId: myTeam.id,
    };
  }

  async start(userId: string, leagueId: string) {
    const league = await this.prisma.league.findUnique({
      where: { id: leagueId },
      include: { teams: true },
    });
    if (!league) throw new NotFoundException("League not found.");
    if (league.commissionerId !== userId) throw new ForbiddenException("Only the commissioner starts the draft.");
    if (league.draftStatus === "LIVE") throw new ConflictException("The draft is already running.");
    if (league.draftStatus === "COMPLETE") throw new ConflictException("This draft is already finished.");
    if (league.teams.length < 2) throw new BadRequestException("You need at least two teams to draft.");

    const order = shuffle(league.teams.map((t) => t.id));
    for (let i = 0; i < order.length; i++) {
      await this.prisma.team.update({ where: { id: order[i] }, data: { draftSlot: i + 1 } });
    }

    const updated = await this.prisma.league.update({
      where: { id: leagueId },
      data: { draftStatus: "LIVE", pickOrder: order, currentPick: 0, draftStartsAt: new Date() },
      include: { teams: true },
    });

    await this.afterTurn(updated.id, updated.currentPick, updated.teams.length, order, updated.rosterSlots as string[]);
    return this.state(leagueId, userId);
  }

  async pick(userId: string, leagueId: string, playerId: string) {
    const league = await this.prisma.league.findUnique({
      where: { id: leagueId },
      include: { teams: true, draftPicks: true },
    });
    if (!league) throw new NotFoundException("League not found.");
    if (league.draftStatus !== "LIVE") throw new ConflictException("The draft is not live.");

    const order = this.orderFor(league);
    const totalPicks = draftSlots(league.rosterSlots as string[]).length * league.teams.length;
    if (league.currentPick >= totalPicks) throw new ConflictException("The draft board is full.");

    const teamId = this.teamAt(order, league.teams.length, league.currentPick);
    const team = league.teams.find((t) => t.id === teamId);
    if (!team) throw new BadRequestException("Draft order is broken.");
    if (team.userId !== userId) throw new ForbiddenException("It is not your pick.");

    return this.executePick(leagueId, playerId, false);
  }

  /** Called by the worker when the on-the-clock team is on autopilot. */
  async autopick(leagueId: string) {
    const league = await this.prisma.league.findUnique({
      where: { id: leagueId },
      include: { teams: { include: { roster: { include: { player: true } } } }, draftPicks: true },
    });
    if (!league || league.draftStatus !== "LIVE") return null;

    const order = this.orderFor(league);
    const totalPicks = draftSlots(league.rosterSlots as string[]).length * league.teams.length;
    if (league.currentPick >= totalPicks) return null;

    const teamId = this.teamAt(order, league.teams.length, league.currentPick);
    const team = league.teams.find((t) => t.id === teamId);
    if (!team) return null;

    const best = await this.bestAvailable(leagueId, team.id, draftSlots(league.rosterSlots as string[]));
    if (!best) return null;
    return this.executePick(leagueId, best, true);
  }

  private async executePick(leagueId: string, playerId: string, auto: boolean) {
    const league = await this.prisma.league.findUnique({
      where: { id: leagueId },
      include: { teams: true },
    });
    if (!league) throw new NotFoundException("League not found.");
    if (league.draftStatus !== "LIVE") throw new ConflictException("The draft is not live.");

    const order = this.orderFor(league);
    const slots = draftSlots(league.rosterSlots as string[]);
    const totalPicks = slots.length * league.teams.length;
    const pickIndex = league.currentPick;
    if (pickIndex >= totalPicks) throw new ConflictException("The draft board is full.");

    const teamId = this.teamAt(order, league.teams.length, pickIndex);
    if (!teamId) throw new BadRequestException("Draft order is broken.");

    const player = await this.prisma.player.findUnique({ where: { id: playerId } });
    if (!player) throw new NotFoundException("Player not found.");

    const already = await this.prisma.draftPick.findUnique({
      where: { leagueId_playerId: { leagueId, playerId } },
    });
    if (already) throw new ConflictException(`${player.name} is already off the board.`);

    const rosterCount = await this.prisma.rosterEntry.count({ where: { teamId } });
    if (rosterCount >= slots.length) throw new BadRequestException("That roster is full.");

    const last = await this.prisma.draftPick.findFirst({
      where: { leagueId },
      orderBy: { pickNumber: "desc" },
    });
    const pickNumber = (last?.pickNumber ?? 0) + 1;
    const completed = pickNumber >= totalPicks;

    await this.prisma.$transaction([
      this.prisma.draftPick.create({
        data: {
          leagueId,
          pickNumber,
          round: Math.floor(pickIndex / league.teams.length) + 1,
          teamId,
          playerId,
          auto,
        },
      }),
      this.prisma.rosterEntry.create({ data: { teamId, playerId, slot: "BN" } }),
      this.prisma.league.update({
        where: { id: leagueId },
        data: {
          currentPick: pickIndex + 1,
          ...(completed ? { draftStatus: "COMPLETE" as const } : {}),
        },
      }),
    ]);

    if (completed) {
      await this.queue.add("matchups:ensure", { leagueId });
      await this.queue.add("score:league", { leagueId });
    } else {
      await this.afterTurn(leagueId, pickIndex + 1, league.teams.length, order, slots);
    }

    await this.broadcast(leagueId);
    return this.prisma.draftPick.findUnique({
      where: { leagueId_pickNumber: { leagueId, pickNumber } },
      include: { player: true },
    });
  }

  /** If the next team is on autopilot, hand the pick to BullMQ. */
  private async afterTurn(
    leagueId: string,
    pickIndex: number,
    teamCount: number,
    order: string[],
    slots: string[],
  ) {
    const totalPicks = teamCount * draftSlots(slots).length;
    if (pickIndex >= totalPicks) return;
    const nextTeamId = this.teamAt(order, teamCount, pickIndex);
    if (!nextTeamId) return;
    const nextTeam = await this.prisma.team.findUnique({ where: { id: nextTeamId } });
    if (nextTeam?.autoDraft) {
      await this.queue.add("draft:autopick", { leagueId }, { delay: 1500, jobId: `autopick:${leagueId}:${pickIndex}` });
    }
    await this.broadcast(leagueId);
  }

  private async bestAvailable(leagueId: string, teamId: string, allSlots: string[]): Promise<string | null> {
    const takenRows = await this.prisma.draftPick.findMany({ where: { leagueId }, select: { playerId: true } });
    const taken = takenRows.map((p) => p.playerId);
    const slots = draftSlots(allSlots);

    const roster = await this.prisma.rosterEntry.findMany({
      where: { teamId },
      include: { player: true },
      orderBy: { addedAt: "asc" },
    });
    const open = new Map<string, number>();
    for (const slot of slots) open.set(slot, (open.get(slot) ?? 0) + 1);
    for (const entry of roster) {
      for (const [slot, count] of open) {
        if (count > 0 && canFillSlot(slot, entry.player.position)) {
          open.set(slot, count - 1);
          break;
        }
      }
    }
    const openSlots = [...open.entries()].filter(([, count]) => count > 0).map(([slot]) => slot);

    const candidates = await this.prisma.player.findMany({
      where: { active: true, ...(taken.length ? { id: { notIn: taken } } : {}) },
      take: 800,
    });
    const week = weekWindow();
    const sums = await this.prisma.playerGameStat.groupBy({
      by: ["playerId"],
      where: { playerId: { in: candidates.map((c) => c.id) }, gameDate: { gte: week.start, lte: week.end } },
      _sum: { fantasyPoints: true },
      _count: { playerId: true },
    });
    const points = new Map(sums.map((s) => [s.playerId, s._sum.fantasyPoints ?? 0]));

    let bestId: string | null = null;
    let bestScore = -Infinity;
    for (const player of candidates) {
      const need = openSlots.some((s) => canFillSlot(s, player.position));
      const score = (points.get(player.id) ?? 0) + (need ? 8 : 0) + (player.injured ? -4 : 0) + Math.random() * 0.5;
      if (score > bestScore) {
        bestScore = score;
        bestId = player.id;
      }
    }
    return bestId;
  }

  private async broadcast(leagueId: string) {
    const state = await this.prisma.league.findUnique({
      where: { id: leagueId },
      include: {
        teams: true,
        draftPicks: { include: { player: true, team: true }, orderBy: { pickNumber: "asc" } },
      },
    });
    if (!state) return;
    const order = this.orderFor(state);
    const totalPicks = draftSlots(state.rosterSlots as string[]).length * state.teams.length;
    const onClockId =
      state.draftStatus === "LIVE" && state.currentPick < totalPicks
        ? this.teamAt(order, state.teams.length, state.currentPick)
        : null;
    const onClock = state.teams.find((t) => t.id === onClockId);

    await this.live.publish({
      room: roomFor(leagueId),
      type: "draft:update",
      payload: {
        leagueId,
        status: state.draftStatus,
        currentPick: state.currentPick,
        totalPicks,
        onTheClockTeamId: onClock?.id ?? null,
        onTheClockTeamName: onClock?.name ?? null,
        lastPick: state.draftPicks.at(-1)
          ? {
              pickNumber: state.draftPicks.at(-1)!.pickNumber,
              teamName: state.draftPicks.at(-1)!.team.name,
              playerName: state.draftPicks.at(-1)!.player.name,
              auto: state.draftPicks.at(-1)!.auto,
            }
          : null,
      },
    });
  }
}

function draftSlots(slots: string[]): string[] {
  return slots.filter((s) => !isNonScoringSlot(s));
}

function shuffle<T>(items: T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}
