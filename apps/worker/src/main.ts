import { Queue, Worker } from "bullmq";
import { prisma } from "@freezer/db";
import { API_URL, POLL_INTERVAL_MS, QUEUE_NAME, log } from "./lib/config";
import { connection, redis } from "./lib/redis";
import { pollSlate, syncPlayers } from "./lib/ingest";
import { ensureMatchups } from "./lib/matchups";
import { scoreAllLeagues, scoreLeague } from "./lib/scoring";
import { ensureIlSlots, seedDemo } from "./lib/seed";

const queue = new Queue(QUEUE_NAME, { connection });

/** Domain logic lives in the API, so the worker calls signed internal endpoints. */
async function requestInternal(path: string, label: string): Promise<boolean> {
  try {
    const res = await fetch(`${API_URL}${path}`, {
      method: "POST",
      headers: { "x-worker-secret": process.env.JWT_SECRET ?? "" },
    });
    if (!res.ok) log(`${label} -> HTTP ${res.status}`);
    return res.ok;
  } catch (err) {
    log(`${label} failed:`, err instanceof Error ? err.message : err);
    return false;
  }
}

const worker = new Worker(
  QUEUE_NAME,
  async (job) => {
    switch (job.name) {
      case "sync:players":
        return syncPlayers();

      case "poll:live": {
        const result = await pollSlate(redis);
        if (result.changed > 0) {
          log(`slate: ${result.liveGames} live, ${result.changed} stat lines moved`);
          await scoreAllLeagues();
        }
        return result;
      }

      case "score:league":
        return scoreLeague(String(job.data.leagueId));

      case "score:all":
        return { leagues: await scoreAllLeagues() };

      case "matchups:ensure":
        return { created: await ensureMatchups(job.data?.leagueId ? String(job.data.leagueId) : undefined) };

      case "draft:autopick":
        return { ok: await requestInternal(`/v1/internal/draft/autopick/${String(job.data.leagueId)}`, `autopick ${String(job.data.leagueId)}`) };

      case "waivers:process":
        return { ok: await requestInternal("/v1/internal/waivers/process", "waivers sweep") };

      case "trades:process":
        return { ok: await requestInternal("/v1/internal/trades/process", "trade sweep") };

      case "seed:demo":
        return seedDemo();

      default:
        log(`unhandled job ${job.name}`);
        return null;
    }
  },
  { connection, concurrency: 4, lockDuration: 60000 },
);

worker.on("failed", (job, err) => log(`job ${job?.name ?? "?"} failed:`, err.message));
worker.on("error", (err) => log("worker error:", err.message));

async function boot() {
  await prisma.$connect();

  await queue.upsertJobScheduler("poll-live", { every: POLL_INTERVAL_MS }, { name: "poll:live", data: {} });
  await queue.upsertJobScheduler("sync-players", { pattern: "0 6 * * *" }, { name: "sync:players", data: {} });
  await queue.upsertJobScheduler("matchups", { every: 15 * 60 * 1000 }, { name: "matchups:ensure", data: {} });
  await queue.upsertJobScheduler("waivers", { every: 60 * 1000 }, { name: "waivers:process", data: {} });
  await queue.upsertJobScheduler("trades", { every: 60 * 1000 }, { name: "trades:process", data: {} });
  await queue.upsertJobScheduler("score-all", { every: 5 * 60 * 1000 }, { name: "score:all", data: {} });

  if ((await prisma.player.count()) < 100) {
    log("player catalog is thin, syncing from ESPN before anything else");
    await syncPlayers();
  }

  await ensureIlSlots();

  if (process.env.SEED_DEMO === "true") {
    const result = await seedDemo();
    if (!result.seeded) log(`demo seed skipped (${result.reason})`);
  }

  await ensureMatchups();
  await scoreAllLeagues();
  await queue.add("poll:live", {});

  log("worker up: polling every", `${Math.round(POLL_INTERVAL_MS / 1000)}s`);
}

async function shutdown(signal: string) {
  log(`shutting down (${signal})`);
  await worker.close();
  await queue.close();
  await prisma.$disconnect();
  await redis.quit();
  process.exit(0);
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));

boot().catch((err) => {
  log("worker boot failed:", err instanceof Error ? err.stack : err);
  process.exit(1);
});
