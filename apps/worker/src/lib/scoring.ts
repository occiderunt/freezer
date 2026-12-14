import { prisma } from "@freezer/db";
import {
  computeFantasyPoints,
  etDateKey,
  keys,
  rooms,
  statLineFromJson,
  weekWindow,
  type LeagueUpdate,
  type LeaderboardRow,
  type MatchupDTO,
  type ScoringRules,
} from "@freezer/shared";
import { publisher, redis } from "./redis";

export interface ScoreResult {
  leagueId: string;
  period: number;
  teams: LeaderboardRow[];
  stats: number;
}

function round(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Recompute one league from raw stat lines. Points are derived per league so
 * two leagues with different scoring rules can share the same ingest data.
 */
export async function scoreLeague(leagueId: string, opts: { publish?: boolean } = {}): Promise<ScoreResult | null> {
  const league = await prisma.league.findUnique({
    where: { id: leagueId },
    include: { teams: { include: { roster: true, user: true } } },
  });
  if (!league || league.teams.length === 0) return null;

  const week = weekWindow();
  const rules = (league.scoring ?? {}) as ScoringRules;
  const teamIds = league.teams.map((t) => t.id);
  const playerIds = league.teams.flatMap((t) => t.roster.map((r) => r.playerId));
  if (!playerIds.length) return null;

  const [stats, lineups] = await Promise.all([
    prisma.playerGameStat.findMany({
      where: { playerId: { in: playerIds }, gameDate: { gte: week.start, lte: week.end } },
    }),
    prisma.lineupEntry.findMany({
      where: { teamId: { in: teamIds }, gameDate: { gte: week.start, lte: week.end } },
    }),
  ]);

  const defaultSlot = new Map<string, string>();
  for (const team of league.teams) {
    for (const entry of team.roster) {
      defaultSlot.set(`${team.id}:${entry.playerId}`, entry.slot);
    }
  }
  const daySlot = new Map<string, string>();
  for (const entry of lineups) {
    daySlot.set(`${entry.teamId}:${entry.playerId}:${etDateKey(entry.gameDate)}`, entry.slot);
  }

  const teamsByPlayer = new Map<string, string[]>();
  for (const team of league.teams) {
    for (const entry of team.roster) {
      const list = teamsByPlayer.get(entry.playerId) ?? [];
      list.push(team.id);
      teamsByPlayer.set(entry.playerId, list);
    }
  }

  const totals = new Map<string, number>(league.teams.map((t) => [t.id, 0]));
  for (const stat of stats) {
    const owners = teamsByPlayer.get(stat.playerId) ?? [];
    if (!owners.length) continue;
    const line = statLineFromJson(stat.stats);
    const points = computeFantasyPoints(line, rules);
    if (!points) continue;
    const day = etDateKey(stat.gameDate);
    for (const teamId of owners) {
      const slot =
        daySlot.get(`${teamId}:${stat.playerId}:${day}`) ??
        defaultSlot.get(`${teamId}:${stat.playerId}`) ??
        "BN";
      if (slot === "BN" || slot === "IL") continue;
      totals.set(teamId, (totals.get(teamId) ?? 0) + points);
    }
  }

  const matchups = await prisma.matchup.findMany({
    where: { leagueId, period: week.period },
    include: { homeTeam: true, awayTeam: true },
  });

  const matchupDtos: MatchupDTO[] = [];
  for (const m of matchups) {
    const homeScore = round(totals.get(m.homeTeamId) ?? 0);
    const awayScore = round(totals.get(m.awayTeamId) ?? 0);
    const status = stats.length ? "LIVE" : "UPCOMING";
    if (m.homeScore !== homeScore || m.awayScore !== awayScore || m.status !== status) {
      await prisma.matchup.update({
        where: { id: m.id },
        data: { homeScore, awayScore, status },
      });
    }
    matchupDtos.push({
      id: m.id,
      period: m.period,
      homeTeamId: m.homeTeamId,
      awayTeamId: m.awayTeamId,
      homeName: m.homeTeam.name,
      awayName: m.awayTeam.name,
      homeScore,
      awayScore,
      status,
    });
  }

  const rows: LeaderboardRow[] = league.teams
    .map((t) => ({
      teamId: t.id,
      name: t.name,
      owner: t.user.displayName,
      points: round(totals.get(t.id) ?? 0),
      rank: 0,
    }))
    .sort((a, b) => b.points - a.points || a.name.localeCompare(b.name))
    .map((row, i) => ({ ...row, rank: i + 1 }));

  const key = keys.leaderboard(leagueId, week.period);
  const pipeline = redis.pipeline();
  pipeline.del(key);
  for (const row of rows) pipeline.zadd(key, row.points, row.teamId);
  pipeline.expire(key, 60 * 60 * 24 * 21);
  await pipeline.exec();

  const update: LeagueUpdate = {
    leagueId,
    period: week.period,
    teams: rows,
    matchups: matchupDtos,
    updatedAt: new Date().toISOString(),
  };
  await redis.set(keys.leagueSnapshot(leagueId), JSON.stringify(update), "EX", 3600);

  if (opts.publish !== false) {
    await publisher.publish(
      "freezer:events",
      JSON.stringify({ room: rooms.league(leagueId), type: "league:update", payload: update }),
    );
  }

  return { leagueId, period: week.period, teams: rows, stats: stats.length };
}

/** Score every league that has a finished draft. */
export async function scoreAllLeagues(): Promise<number> {
  const leagues = await prisma.league.findMany({
    where: { draftStatus: "COMPLETE" },
    select: { id: true },
  });
  for (const league of leagues) {
    try {
      await scoreLeague(league.id);
    } catch (err) {
      console.error(`score league ${league.id} failed`, err);
    }
  }
  return leagues.length;
}
