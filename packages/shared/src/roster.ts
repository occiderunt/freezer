export const DEFAULT_ROSTER_SLOTS = [
  "PG",
  "SG",
  "SF",
  "PF",
  "C",
  "G",
  "F",
  "UTIL",
  "UTIL",
  "BN",
  "BN",
  "BN",
  "IL",
  "IL",
] as const;

export const SLOT_ORDER = ["PG", "SG", "SF", "PF", "C", "G", "F", "UTIL", "BN", "IL"];

export const SLOT_LABELS: Record<string, string> = {
  PG: "Point Guard",
  SG: "Shooting Guard",
  SF: "Small Forward",
  PF: "Power Forward",
  C: "Center",
  G: "Guard",
  F: "Forward",
  UTIL: "Utility",
  BN: "Bench",
  IL: "Injured List",
};

export const BENCH = "BN";
export const INJURED_LIST = "IL";

/** Slots that never score: bench and injured list. */
export function isNonScoringSlot(slot: string): boolean {
  return slot === BENCH || slot === INJURED_LIST;
}

export function isInjuredSlot(slot: string): boolean {
  return slot === INJURED_LIST;
}

/** ESPN rosters give a coarse position: G, F, C (occasionally PG/SG/SF/PF). */
export function normalizePosition(position?: string | null): "G" | "F" | "C" {
  const p = (position ?? "").toUpperCase();
  if (p.startsWith("C")) return "C";
  if (p.startsWith("F")) return "F";
  if (p.startsWith("G")) return "G";
  if (p.startsWith("P")) return "G"; // PG
  if (p.startsWith("S")) return "F"; // SF/SG ambiguity resolves to forward-ish
  return "F";
}

export function eligibleSlots(position?: string | null): string[] {
  const pos = normalizePosition(position);
  if (pos === "C") return ["C", "UTIL", BENCH];
  if (pos === "F") return ["SF", "PF", "F", "UTIL", BENCH];
  return ["PG", "SG", "G", "UTIL", BENCH];
}

export function canFillSlot(slot: string, position?: string | null, injured?: boolean): boolean {
  if (slot === INJURED_LIST) return Boolean(injured);
  if (slot === BENCH) return true;
  return eligibleSlots(position).includes(slot);
}

export function isBench(slot: string): boolean {
  return slot === BENCH;
}

export function starterSlots(slots: string[]): string[] {
  return slots.filter((s) => !isNonScoringSlot(s));
}

/** How many of each slot a league starts, e.g. { PG: 1, UTIL: 2 }. */
export function slotCounts(slots: string[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const slot of slots) {
    if (isNonScoringSlot(slot)) continue;
    counts[slot] = (counts[slot] ?? 0) + 1;
  }
  return counts;
}
