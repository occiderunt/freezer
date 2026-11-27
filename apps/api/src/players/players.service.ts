import { Injectable, NotFoundException } from "@nestjs/common";
import { normalizePosition, weekWindow } from "@freezer/shared";
import { PrismaService } from "../prisma/prisma.service";
import { LeaguesService } from "../leagues/leagues.service";

@Injectable()
export class PlayersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly leagues: LeaguesService,
  ) {}

  async search(
    userId: string,
    opts: { leagueId?: string; q?: string; position?: string; limit?: number },
  ) {
    const limit = Math.min(Math.max(Number(opts.limit ?? 60) || 60, 1), 200);
    const q = String(opts.q ?? "").trim();
    const position = String(opts.position ?? "").trim().toUpperCase();

    let taken = new Map<string, { teamId: string; teamName: string }>();
    if (opts.leagueId) {
      await this.leagues.ensureMember(userId, opts.leagueId);
      const owned = await this.prisma.rosterEntry.findMany({
        where: { team: { leagueId: opts.leagueId } },
        include: { team: true },
      });
      taken = new Map(owned.map((o) => [o.playerId, { teamId: o.teamId, teamName: o.team.name }]));
    }

    const where: Record<string, unknown> = { active: true };
    if (q) where.name = { contains: q, mode: "insensitive" };
    if (position === "G") where.position = { startsWith: "G" };
    if (position === "F") where.position = { startsWith: "F" };
    if (position === "C") where.position = { startsWith: "C" };

    const rows = await this.prisma.player.findMany({
      where: where as never,
      take: limit * 3,
      orderBy: [{ name: "asc" }],
    });

    const week = weekWindow();
    const sums = rows.length
      ? await this.prisma.playerGameStat.groupBy({
          by: ["playerId"],
          where: { playerId: { in: rows.map((r) => r.id) }, gameDate: { gte: week.start, lte: week.end } },
          _sum: { fantasyPoints: true },
          _count: { playerId: true },
        })
      : [];
    const points = new Map(sums.map((s) => [s.playerId, { total: s._sum.fantasyPoints ?? 0, games: s._count.playerId }]));

    return rows
      .map((p) => {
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
          waiverUntil: p.waiverUntil ? p.waiverUntil.toISOString() : null,
        };
      })
      .sort((a, b) => b.weekPoints - a.weekPoints || a.name.localeCompare(b.name))
      .slice(0, limit);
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

function round(n: number): number {
  return Math.round(n * 100) / 100;
}
