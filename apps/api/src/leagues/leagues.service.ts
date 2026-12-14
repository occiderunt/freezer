import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import {
  DEFAULT_ROSTER_SLOTS,
  DEFAULT_SCORING_RULES,
  isNonScoringSlot,
  keys,
  weekWindow,
  type LeagueDTO,
  type LeaderboardRow,
  type MatchupDTO,
  type StandingsRow,
  type TeamSummary,
} from "@freezer/shared";
import { PrismaService } from "../prisma/prisma.service";
import { LiveService } from "../live/live.service";
import { QueueService } from "../queue/queue.service";

const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

interface Tally {
  wins: number;
  losses: number;
  pointsFor: number;
  pointsAgainst: number;
}

@Injectable()
export class LeaguesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly live: LiveService,
    private readonly queue: QueueService,
  ) {}

  private async uniqueCode(): Promise<string> {
    for (let attempt = 0; attempt < 8; attempt++) {
      let code = "";
      for (let i = 0; i < 6; i++) {
        code += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
      }
      const clash = await this.prisma.league.findUnique({ where: { inviteCode: code } });
      if (!clash) return code;
    }
    return `FZ${Date.now().toString(36).toUpperCase().slice(-6)}`;
  }

  async create(userId: string, dto: { name?: string; teamName?: string; teamCount?: number }) {
    const name = String(dto.name ?? "").trim();
    if (name.length < 3) throw new BadRequestException("League names need at least 3 characters.");
    if (name.length > 48) throw new BadRequestException("Keep the league name under 48 characters.");
    const teamName = String(dto.teamName ?? "").trim() || `${name} Squad`;
    const teamCount = Math.min(Math.max(Number(dto.teamCount ?? 8) || 8, 2), 20);

    const league = await this.prisma.league.create({
      data: {
        name,
        teamCount,
        commissionerId: userId,
        inviteCode: await this.uniqueCode(),
        scoring: DEFAULT_SCORING_RULES as unknown as object,
        rosterSlots: [...DEFAULT_ROSTER_SLOTS] as unknown as object,
        teams: { create: { userId, name: teamName, draftSlot: 1 } },
      },
      include: { teams: { include: { user: true } } },
    });

    const tally = await this.tallies([league.id]);
    const result = this.toDto(league, userId, tally, league.teams[0]?.id);
    result.weekPoints = await this.weekPointsFor(league.id, league.teams[0]?.id ?? null);
    return result;
  }

  async join(userId: string, dto: { inviteCode?: string; teamName?: string }) {
    const code = String(dto.inviteCode ?? "").trim().toUpperCase();
    if (!code) throw new BadRequestException("An invite code is required.");
    const teamName = String(dto.teamName ?? "").trim();

    const league = await this.prisma.league.findUnique({
      where: { inviteCode: code },
      include: { teams: { include: { user: true } } },
    });
    if (!league) throw new NotFoundException("No league uses that invite code.");

    const existing = league.teams.find((t) => t.userId === userId);
    if (existing) {
      const tally = await this.tallies([league.id]);
      const result = this.toDto(league, userId, tally, existing.id);
      result.weekPoints = await this.weekPointsFor(league.id, existing.id);
      return result;
    }
    if (league.draftStatus === "LIVE" || league.draftStatus === "COMPLETE") {
      throw new BadRequestException("That draft already started, so the doors are shut.");
    }
    if (league.teams.length >= league.teamCount) {
      throw new BadRequestException("That league is already full.");
    }

    const team = await this.prisma.team.create({
      data: {
        leagueId: league.id,
        userId,
        name: teamName || `${league.name} squad`,
        draftSlot: league.teams.length + 1,
      },
    });

    const refreshed = await this.prisma.league.findUniqueOrThrow({
      where: { id: league.id },
      include: { teams: { include: { user: true } } },
    });
    const tally = await this.tallies([league.id]);
    const joined = this.toDto(refreshed, userId, tally, team.id);
    joined.weekPoints = await this.weekPointsFor(league.id, team.id);
    return joined;
  }

  async listMine(userId: string): Promise<LeagueDTO[]> {
    const teams = await this.prisma.team.findMany({
      where: { userId },
      include: { league: { include: { teams: { include: { user: true } } } } },
      orderBy: { createdAt: "desc" },
    });
    if (!teams.length) return [];
    const tally = await this.tallies(teams.map((t) => t.leagueId));
    return Promise.all(
      teams.map(async (t) => {
        const summary = this.toDto(t.league, userId, tally, t.id);
        summary.weekPoints = await this.weekPointsFor(t.leagueId, t.id);
        return summary;
      }),
    );
  }

  async ensureMember(userId: string, leagueId: string) {
    const league = await this.prisma.league.findUnique({
      where: { id: leagueId },
      include: { teams: { include: { user: true } } },
    });
    if (!league) throw new NotFoundException("League not found.");
    const team = league.teams.find((t) => t.userId === userId);
    if (!team) throw new ForbiddenException("You are not in this league.");
    return { league, team };
  }

  async getFor(userId: string, leagueId: string) {
    const { league, team } = await this.ensureMember(userId, leagueId);
    const tally = await this.tallies([leagueId]);
    const detail = this.toDto(league, userId, tally, team.id);
    detail.weekPoints = await this.weekPointsFor(leagueId, team.id);
    return detail;
  }

  async updateSettings(
    userId: string,
    leagueId: string,
    body: {
      name?: string;
      teamCount?: number;
      scoring?: Record<string, unknown>;
      rosterSlots?: unknown;
      faabBudget?: number;
      waiverHours?: number;
      tradeVetoHours?: number;
    },
  ) {
    const league = await this.prisma.league.findUnique({
      where: { id: leagueId },
      include: { teams: { include: { roster: true } } },
    });
    if (!league) throw new NotFoundException("League not found.");
    if (league.commissionerId !== userId) {
      throw new ForbiddenException("Only the commissioner can change league settings.");
    }

    const data: Record<string, unknown> = {};

    if (body.name !== undefined) {
      const name = String(body.name).trim();
      if (name.length < 3 || name.length > 48) {
        throw new BadRequestException("League names run 3 to 48 characters.");
      }
      data.name = name;
    }

    if (body.teamCount !== undefined) {
      const teamCount = Math.round(Number(body.teamCount));
      if (!Number.isFinite(teamCount) || teamCount < 2 || teamCount > 20) {
        throw new BadRequestException("Leagues run 2 to 20 teams.");
      }
      if (teamCount < league.teams.length) {
        throw new BadRequestException("You cannot cut below the teams already signed up.");
      }
      data.teamCount = teamCount;
    }

    if (body.scoring !== undefined) {
      if (!body.scoring || typeof body.scoring !== "object") {
        throw new BadRequestException("Scoring rules must be an object of rule values.");
      }
      const current = (league.scoring ?? DEFAULT_SCORING_RULES) as Record<string, number>;
      const next: Record<string, number> = {};
      for (const [rule, fallback] of Object.entries(DEFAULT_SCORING_RULES as Record<string, number>)) {
        const raw = (body.scoring as Record<string, unknown>)[rule];
        const value = raw === undefined ? (current[rule] ?? fallback) : Number(raw);
        if (!Number.isFinite(value) || value < -20 || value > 50) {
          throw new BadRequestException(`${rule} must be a number between -20 and 50.`);
        }
        next[rule] = Math.round(value * 1000) / 1000;
      }
      data.scoring = next as unknown as object;
    }

    if (body.rosterSlots !== undefined) {
      if (!Array.isArray(body.rosterSlots)) throw new BadRequestException("Roster slots must be a list.");
      const slots = body.rosterSlots.map((s) => String(s).toUpperCase());
      for (const slot of slots) {
        if (!SLOT_NAMES.includes(slot)) throw new BadRequestException(`${slot} is not a slot.`);
      }
      if (slots.length < 1 || slots.length > 25) {
        throw new BadRequestException("Rosters run 1 to 25 slots.");
      }
      if (!slots.some((s) => !isNonScoringSlot(s))) {
        throw new BadRequestException("A roster needs at least one starter.");
      }
      for (const slot of SLOT_NAMES) {
        if (slots.filter((s) => s === slot).length > (slot === "BN" ? 15 : 4)) {
          throw new BadRequestException(`Too many ${slot} slots.`);
        }
      }
      const biggest = league.teams.reduce((max, t) => Math.max(max, t.roster.length), 0);
      if (slots.length < biggest) {
        throw new BadRequestException(
          `The fullest roster has ${biggest} players. Trim rosters before shrinking below that.`,
        );
      }
      const maxIl = league.teams.reduce(
        (max, t) => Math.max(max, t.roster.filter((r) => r.slot === "IL").length),
        0,
      );
      if (slots.filter((s) => s === "IL").length < maxIl) {
        throw new BadRequestException(
          `A team is holding ${maxIl} player${maxIl === 1 ? "" : "s"} on IL. Move them before removing IL slots.`,
        );
      }
      data.rosterSlots = slots as unknown as object;
    }

    if (body.faabBudget !== undefined) {
      const budget = Math.round(Number(body.faabBudget));
      if (!Number.isFinite(budget) || budget < 0 || budget > 1000) {
        throw new BadRequestException("FAAB budgets run 0 to 1000.");
      }
      const spent = league.teams.reduce((max, t) => Math.max(max, t.faabSpent), 0);
      if (budget < spent) {
        throw new BadRequestException(`A team has already spent ${spent}. The budget cannot go below that.`);
      }
      data.faabBudget = budget;
    }

    if (body.waiverHours !== undefined) {
      const hours = Math.round(Number(body.waiverHours));
      if (!Number.isFinite(hours) || hours < 0 || hours > 168) {
        throw new BadRequestException("Waiver windows run 0 to 168 hours.");
      }
      data.waiverHours = hours;
    }

    if (body.tradeVetoHours !== undefined) {
      const hours = Math.round(Number(body.tradeVetoHours));
      if (!Number.isFinite(hours) || hours < 0 || hours > 168) {
        throw new BadRequestException("Veto windows run 0 to 168 hours.");
      }
      data.tradeVetoHours = hours;
    }

    if (Object.keys(data).length === 0) throw new BadRequestException("Nothing to update.");

    await this.prisma.league.update({ where: { id: leagueId }, data });
    if (data.scoring) await this.queue.add("score:league", { leagueId });
    return this.getFor(userId, leagueId);
  }

  async standings(userId: string, leagueId: string): Promise<StandingsRow[]> {
    const { league } = await this.ensureMember(userId, leagueId);
    const tally = await this.tallies([leagueId]);
    const rows = league.teams.map((t) => {
      const t2 = tally.get(leagueId)?.get(t.id) ?? { wins: 0, losses: 0, pointsFor: 0, pointsAgainst: 0 };
      return {
        teamId: t.id,
        name: t.name,
        owner: t.user.displayName,
        wins: t2.wins,
        losses: t2.losses,
        pointsFor: round(t2.pointsFor),
        pointsAgainst: round(t2.pointsAgainst),
      };
    });
    rows.sort((a, b) => b.wins - a.wins || b.pointsFor - a.pointsFor);
    return rows;
  }

  async leaderboard(userId: string, leagueId: string): Promise<LeaderboardRow[]> {
    const { league } = await this.ensureMember(userId, leagueId);
    const week = weekWindow();
    const key = keys.leaderboard(leagueId, week.period);

    const scored = new Map<string, number>();
    try {
      const flat = await this.live.redis.zrevrange(key, 0, -1, "WITHSCORES");
      for (let i = 0; i < flat.length; i += 2) {
        scored.set(flat[i], Number(flat[i + 1]));
      }
    } catch {
      /* redis is best effort for reads, the DB below still answers */
    }

    if (scored.size === 0) {
      const current = await this.prisma.matchup.findMany({
        where: { leagueId, period: week.period },
      });
      for (const m of current) {
        scored.set(m.homeTeamId, m.homeScore);
        scored.set(m.awayTeamId, m.awayScore);
      }
    }

    return league.teams
      .map((t) => ({
        teamId: t.id,
        name: t.name,
        owner: t.user.displayName,
        points: round(scored.get(t.id) ?? 0),
        rank: 0,
      }))
      .sort((a, b) => b.points - a.points || a.name.localeCompare(b.name))
      .map((row, i) => ({ ...row, rank: i + 1 }));
  }

  async currentMatchups(userId: string, leagueId: string): Promise<MatchupDTO[]> {
    await this.ensureMember(userId, leagueId);
    const week = weekWindow();
    const matchups = await this.prisma.matchup.findMany({
      where: { leagueId, period: week.period },
      include: { homeTeam: true, awayTeam: true },
    });
    return matchups.map((m) => ({
      id: m.id,
      period: m.period,
      homeTeamId: m.homeTeamId,
      awayTeamId: m.awayTeamId,
      homeName: m.homeTeam.name,
      awayName: m.awayTeam.name,
      homeScore: round(m.homeScore),
      awayScore: round(m.awayScore),
      status: m.status,
    }));
  }

  /** Live points for the current week, straight off the Redis board. */
  private async weekPointsFor(leagueId: string, teamId: string | null): Promise<number> {
    if (!teamId) return 0;
    try {
      const score = await this.live.redis.zscore(keys.leaderboard(leagueId, weekWindow().period), teamId);
      return score ? round(Number(score)) : 0;
    } catch {
      return 0;
    }
  }

  /** leagueId -> teamId -> record. Only finalized weeks count toward standings. */
  private async tallies(leagueIds: string[]): Promise<Map<string, Map<string, Tally>>> {
    const out = new Map<string, Map<string, Tally>>();
    if (!leagueIds.length) return out;
    const matchups = await this.prisma.matchup.findMany({
      where: { leagueId: { in: leagueIds }, status: "FINAL" },
    });
    for (const m of matchups) {
      if (!out.has(m.leagueId)) out.set(m.leagueId, new Map());
      const board = out.get(m.leagueId)!;
      const home = board.get(m.homeTeamId) ?? { wins: 0, losses: 0, pointsFor: 0, pointsAgainst: 0 };
      const away = board.get(m.awayTeamId) ?? { wins: 0, losses: 0, pointsFor: 0, pointsAgainst: 0 };
      home.pointsFor += m.homeScore;
      home.pointsAgainst += m.awayScore;
      away.pointsFor += m.awayScore;
      away.pointsAgainst += m.homeScore;
      if (m.homeScore >= m.awayScore) {
        home.wins += 1;
        away.losses += 1;
      } else {
        away.wins += 1;
        home.losses += 1;
      }
      board.set(m.homeTeamId, home);
      board.set(m.awayTeamId, away);
    }
    return out;
  }

  private toDto(
    league: {
      id: string;
      name: string;
      inviteCode: string;
      commissionerId: string;
      teamCount: number;
      scoring: unknown;
      rosterSlots: unknown;
      draftStatus: string;
      draftStartsAt: Date | null;
      currentPick: number;
      faabBudget: number;
      waiverHours: number;
      tradeVetoHours: number;
      teams: Array<{
        id: string;
        name: string;
        userId: string;
        draftSlot: number | null;
        faabSpent: number;
        user: { displayName: string };
      }>;
    },
    userId: string,
    tally: Map<string, Map<string, Tally>>,
    myTeamId?: string,
  ): LeagueDTO {
    const teams: TeamSummary[] = league.teams
      .map((t) => {
        const record = tally.get(league.id)?.get(t.id) ?? { wins: 0, losses: 0, pointsFor: 0, pointsAgainst: 0 };
        return {
          id: t.id,
          name: t.name,
          owner: t.user.displayName,
          isMe: t.userId === userId,
          draftSlot: t.draftSlot,
          wins: record.wins,
          losses: record.losses,
          pointsFor: round(record.pointsFor),
        };
      })
      .sort((a, b) => (a.draftSlot ?? 99) - (b.draftSlot ?? 99));

    return {
      id: league.id,
      name: league.name,
      inviteCode: league.inviteCode,
      commissionerId: league.commissionerId,
      teamCount: league.teamCount,
      scoring: (league.scoring ?? DEFAULT_SCORING_RULES) as Record<string, number>,
      rosterSlots: normalizeSlots((league.rosterSlots ?? [...DEFAULT_ROSTER_SLOTS]) as string[]),
      faabBudget: league.faabBudget,
      waiverHours: league.waiverHours,
      tradeVetoHours: league.tradeVetoHours,
      faabRemaining: (() => {
        const mine = league.teams.find((t) => t.id === myTeamId);
        return mine ? Math.max(0, league.faabBudget - mine.faabSpent) : 0;
      })(),
      draftStatus: league.draftStatus as LeagueDTO["draftStatus"],
      draftStartsAt: league.draftStartsAt ? league.draftStartsAt.toISOString() : null,
      currentPick: league.currentPick,
      myTeamId: myTeamId ?? null,
      isCommissioner: league.commissionerId === userId,
      weekPoints: 0,
      teams,
    };
  }
}

function round(n: number): number {
  return Math.round(n * 100) / 100;
}

const SLOT_NAMES = ["PG", "SG", "SF", "PF", "C", "G", "F", "UTIL", "BN", "IL"];

/** Older leagues predate IL; surface the standard two IL slots until backfilled. */
function normalizeSlots(slots: string[]): string[] {
  if (!Array.isArray(slots) || slots.length === 0) return [...DEFAULT_ROSTER_SLOTS];
  if (slots.includes("IL")) return slots;
  return [...slots, "IL", "IL"];
}
