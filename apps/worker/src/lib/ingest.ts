import { prisma } from "@freezer/db";
import {
  DEFAULT_SCORING_RULES,
  computeFantasyPoints,
  etDayFromIso,
  eventIsFinished,
  eventIsLive,
  fetchRoster,
  fetchScoreboard,
  fetchSummary,
  fetchTeams,
  statLineFromEspn,
  statLineToJson,
  type EspnEvent,
  type StatLine,
} from "@freezer/shared";
import { log, sleep } from "./config";

interface RedisLike {
  sismember(key: string, member: string): Promise<number>;
  sadd(key: string, member: string): Promise<number>;
  expire(key: string, seconds: number): Promise<number>;
}

export interface IngestResult {
  eventId: string;
  players: number;
  changed: number;
  live: boolean;
  completed: boolean;
}

/** Pull the full NBA player catalog from ESPN team rosters. */
export async function syncPlayers(): Promise<{ teams: number; players: number }> {
  const teams = await fetchTeams();
  let players = 0;
  for (const team of teams) {
    try {
      const roster = await fetchRoster(team.id);
      for (const athlete of roster) {
        const injured = (athlete.injuries?.length ?? 0) > 0 || athlete.status?.name === "Injured";
        const data = {
          name: athlete.displayName || athlete.fullName || athlete.id,
          teamAbbr: team.abbreviation,
          teamId: team.id,
          position: athlete.position?.abbreviation ?? athlete.position?.displayName ?? "F",
          headshot: athlete.headshot?.href ?? null,
          injured,
          active: true,
        };
        await prisma.player.upsert({
          where: { id: athlete.id },
          create: { id: athlete.id, ...data },
          update: data,
        });
        players += 1;
      }
    } catch (err) {
      log(`roster ${team.abbreviation} failed:`, err instanceof Error ? err.message : err);
    }
    await sleep(80);
  }
  log(`player catalog synced: ${players} players across ${teams.length} teams`);
  return { teams: teams.length, players };
}

interface PendingWrite {
  id: string;
  name: string;
  teamAbbr: string | null;
  teamId: string | null;
  position: string;
  headshot: string | null;
  line: StatLine;
}

/**
 * Write one game's box score into PlayerGameStat.
 * Only rows whose stat line actually moved are written, so a 20s poll on a
 * nine-game slate touches a handful of players instead of a few hundred.
 */
export async function ingestEvent(event: EspnEvent): Promise<IngestResult> {
  const summary = await fetchSummary(event.id);
  const blocks = summary.boxscore?.players ?? [];
  const competitors = event.competitions?.[0]?.competitors ?? [];
  const gameDate = etDayFromIso(event.date);

  const existing = await prisma.playerGameStat.findMany({
    where: { eventId: event.id },
    select: { playerId: true, stats: true },
  });
  const known = new Map(existing.map((row) => [row.playerId, JSON.stringify(row.stats)]));

  const writes: PendingWrite[] = [];
  let seen = 0;
  let opponentByTeam = new Map<string, string | null>();
  for (const c of competitors) {
    opponentByTeam.set(c.team?.abbreviation ?? "", null);
  }
  for (const c of competitors) {
    const other = competitors.find((x) => x.team?.abbreviation !== c.team?.abbreviation);
    opponentByTeam.set(c.team?.abbreviation ?? "", other?.team?.abbreviation ?? null);
  }

  for (const block of blocks) {
    const abbr = block.team?.abbreviation ?? null;
    const stat = block.statistics?.[0];
    if (!stat) continue;

    for (const athlete of stat.athletes ?? []) {
      const id = athlete.athlete?.id;
      if (!id) continue;
      seen += 1;
      const line = statLineFromEspn(stat.labels ?? [], athlete.stats ?? []);
      if (known.get(id) === JSON.stringify(statLineToJson(line))) continue;

      writes.push({
        id,
        name: athlete.athlete.displayName ?? id,
        teamAbbr: abbr,
        teamId: block.team?.id ?? null,
        position: athlete.athlete.position?.abbreviation ?? "F",
        headshot: athlete.athlete.headshot?.href ?? null,
        line,
      });
    }
  }

  if (writes.length) {
    const ids = writes.map((w) => w.id);
    const have = await prisma.player.findMany({ where: { id: { in: ids } }, select: { id: true } });
    const haveIds = new Set(have.map((p) => p.id));
    const missing = writes
      .filter((w) => !haveIds.has(w.id))
      .map((w) => ({
        id: w.id,
        name: w.name,
        teamAbbr: w.teamAbbr,
        teamId: w.teamId,
        position: w.position,
        headshot: w.headshot,
      }));
    if (missing.length) {
      await prisma.player.createMany({ data: missing, skipDuplicates: true });
    }

    for (const w of writes) {
      const payload = statLineToJson(w.line);
      const fantasyPoints = computeFantasyPoints(w.line, DEFAULT_SCORING_RULES);
      await prisma.playerGameStat.upsert({
        where: { playerId_eventId: { playerId: w.id, eventId: event.id } },
        create: {
          playerId: w.id,
          eventId: event.id,
          gameDate,
          opponent: opponentByTeam.get(w.teamAbbr ?? "") ?? null,
          stats: payload as unknown as object,
          fantasyPoints,
          minutes: w.line.min,
        },
        update: {
          opponent: opponentByTeam.get(w.teamAbbr ?? "") ?? null,
          stats: payload as unknown as object,
          fantasyPoints,
          minutes: w.line.min,
          gameDate,
        },
      });
    }
  }

  return {
    eventId: event.id,
    players: seen,
    changed: writes.length,
    live: eventIsLive(event),
    completed: eventIsFinished(event),
  };
}

const FINAL_MARKER_TTL = 60 * 60 * 24 * 3;

/**
 * Poll the slate. Live games are ingested every tick; games that just went
 * final get one last ingest (box scores settle after the horn) then are
 * remembered in Redis so we stop refetching them.
 */
export async function pollSlate(redis: RedisLike): Promise<{
  liveGames: number;
  finalIngests: number;
  changed: number;
}> {
  const events = await fetchScoreboard();
  let liveGames = 0;
  let finalIngests = 0;
  let changed = 0;

  for (const event of events) {
    const live = eventIsLive(event);
    const finished = eventIsFinished(event);
    if (!live && !finished) continue;

    if (finished && !live) {
      const seen = await redis.sismember("freezer:final:ingested", event.id);
      if (seen) continue;
      finalIngests += 1;
    } else {
      liveGames += 1;
    }

    try {
      const result = await ingestEvent(event);
      changed += result.changed;
      if (finished) {
        await redis.sadd("freezer:final:ingested", event.id);
        await redis.expire("freezer:final:ingested", FINAL_MARKER_TTL);
      }
    } catch (err) {
      log(`ingest ${event.id} failed:`, err instanceof Error ? err.message : err);
    }
  }

  return { liveGames, finalIngests, changed };
}

/** Ingest every finished or live game on one slate date. Used by the demo seed. */
export async function ingestDay(date: Date): Promise<number> {
  const events = await fetchScoreboard(date);
  let changed = 0;
  for (const event of events) {
    if (!eventIsFinished(event) && !eventIsLive(event)) continue;
    try {
      const result = await ingestEvent(event);
      changed += result.changed;
    } catch (err) {
      log(`ingest ${event.id} failed:`, err instanceof Error ? err.message : err);
    }
  }
  return changed;
}
