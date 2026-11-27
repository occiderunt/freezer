export const QUEUE_NAME = "freezer";
export const REDIS_URL = process.env.REDIS_URL ?? "redis://localhost:6379";
export const API_URL = process.env.API_URL ?? "http://localhost:4000";
export const POLL_INTERVAL_MS = Math.max(Number(process.env.POLL_INTERVAL_MS ?? 20000), 5000);

export function log(...parts: unknown[]) {
  const stamp = new Date().toISOString().slice(11, 19);
  console.log(`[${stamp}]`, ...parts);
}

export function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
