import { Injectable, NotFoundException } from "@nestjs/common";
import { normalizePosition, weekWindow, type PlayerSearchResult } from "@freezer/shared";
import { PrismaService } from "../prisma/prisma.service";
import { LeaguesService } from "../leagues/leagues.service";

type SortKey = "points" | "name" | "position" | "games";

@Injectable()
export class PlayersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly leagues: LeaguesService,
  ) {}

  async search(
    userId: string,
    opts: {
      leagueId?: string;
      q?: string;
      position?: string;
      status?: string;
      sort?: string;
      dir?: string;
      limit?: number;
      offset?: number;
    },
  ): Promise<PlayerSearchResult> {
    const limit = Math.min(Math.max(Number(opts.limit ?? 50) || 50, 1), 500);
    const offset = Math.max(Math.round(Number(opts.offset ?? 0) || 0), 0);
    const q = String(opts.q ?? "").trim();
    const position = String(opts.position ?? "").trim().toUpperCase();
    const status = String(opts.status ?? "all").trim().toLowerCase();
    const sort = normalizeSort(opts.sort);
    const requestedDir = String(opts.dir ?? "").toLowerCase();
    const dir: "asc" | "desc" =
      requestedDir === "asc" || requestedDir === "desc"
        ? requestedDir
        : sort === "name" || sort === "position"
          ? "asc"
          : "desc";

    let taken = new Map<string, { teamId: string; teamName: string }>();
    let myTeamId: string | null = null;
    if (opts.leagueId) {
      const { team } = await this.leagues.ensureMember(userId, opts.leagueId);
      myTeamId = team.id;
      const owned = await this.prisma.rosterEntry.findMany({
        where: { team: { leagueId: opts.leagueId } },
        include: { team: true },
      });
      taken = new Map(owned.map((o) => [o.playerId, { teamId: o.teamId, teamName: o.team.name }]));
    }

    const where: Record<string, unknown> = { active: true };
    if (q) where.name = { contains: q, mode: "insensitive" };
    const all = await this.prisma.player.findMany({
      where: where as never,
      orderBy: [{ name: "asc" }],
    });

    const week = weekWindow();
    const sums = all.length
      ? await this.prisma.playerGameStat.groupBy({
          by: ["playerId"],
          where: { playerId: { in: all.map((r) => r.id) }, gameDate: { gte: week.start, lte: week.end } },
          _sum: { fantasyPoints: true },
          _count: { playerId: true },
        })
      : [];
    const points = new Map(sums.map((s) => [s.playerId, { total: s._sum.fantasyPoints ?? 0, games: s._count.playerId }]));

    const mapped = all.map((p) => {
      const stat = points.get(p.id);
      const owner = taken.get(p.id) ?? null;
      return {
        id: p.id,
        name: p.name,
        teamAbbr: p.teamAbbr,
        teamId: p.teamId,
        position: normalizePosition(p.position),
        rawPosition: p.position,
        headshot: p.headshot,
        injured: p.injured,
        active: p.active,
        weekPoints: round(stat?.total ?? 0),
        gamesPlayed: stat?.games ?? 0,
        ownedByTeamId: owner?.teamId ?? null,
        ownedByTeamName: owner?.teamName ?? null,
        isMine: Boolean(owner && myTeamId && owner.teamId === myTeamId),
        waiverUntil: p.waiverUntil ? p.waiverUntil.toISOString() : null,
      };
    });

    const filtered = mapped.filter((p) => {
      if (position === "G" || position === "F" || position === "C") {
        if (p.position !== position) return false;
      }
      if (status === "available") return !p.ownedByTeamId;
      if (status === "owned") return Boolean(p.ownedByTeamId);
      if (status === "mine") return p.isMine;
      return true;
    });

    const positionRank: Record<string, number> = { G: 0, F: 1, C: 2 };
    const sign = dir === "asc" ? 1 : -1;
    filtered.sort((a, b) => {
      let cmp = 0;
      if (sort === "name") cmp = a.name.localeCompare(b.name);
      else if (sort === "position") cmp = (positionRank[a.position] ?? 9) - (positionRank[b.position] ?? 9);
      else if (sort === "games") cmp = a.gamesPlayed - b.gamesPlayed;
      else cmp = a.weekPoints - b.weekPoints;
      return cmp * sign || a.name.localeCompare(b.name);
    });

    // Counts ignore the text/position filters so the header can show pool totals.
    let availableCount = 0;
    for (const p of mapped) if (!p.ownedByTeamId) availableCount += 1;

    return {
      players: filtered.slice(offset, offset + limit),
      total: filtered.length,
      offset,
      limit,
      availableCount,
      totalCount: mapped.length,
    };
  }

  async detail(playerId: string) {
    const player = await this.prisma.player.findUnique({ where: { id: playerId } });
    if (!player) throw new NotFoundException("Player not found.");
    const week = weekWindow();
    const [log, weekAgg] = await Promise.all([
      this.prisma.playerGameStat.findMany({
        where: { playerId },
        orderBy: { gameDate: "desc" },
        take: 10,
      }),
      this.prisma.playerGameStat.aggregate({
        where: { playerId, gameDate: { gte: week.start, lte: week.end } },
        _sum: { fantasyPoints: true },
        _count: { playerId: true },
      }),
    ]);

    return {
      id: player.id,
      name: player.name,
      teamAbbr: player.teamAbbr,
      teamId: player.teamId,
      position: normalizePosition(player.position),
      rawPosition: player.position,
      headshot: player.headshot,
      injured: player.injured,
      weekPoints: round(weekAgg._sum.fantasyPoints ?? 0),
      gamesPlayed: weekAgg._count.playerId,
      log: log.map((row) => ({
        eventId: row.eventId,
        gameDate: row.gameDate.toISOString(),
        opponent: row.opponent,
        fantasyPoints: round(row.fantasyPoints),
        minutes: row.minutes,
        stats: row.stats,
      })),
    };
  }
}

function normalizeSort(value?: string): SortKey {
  const v = String(value ?? "").toLowerCase();
  if (v === "name" || v === "position" || v === "games") return v;
  return "points";
}

function round(n: number): number {
  return Math.round(n * 100) / 100;
}
