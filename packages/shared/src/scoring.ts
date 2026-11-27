import type { ScoringRules, StatLine } from "./types";

/**
 * Default Freezer scoring: a standard NBA points league with small
 * double-double / triple-double bonuses so big lines feel big.
 */
export const DEFAULT_SCORING_RULES: ScoringRules = {
  PTS: 1,
  REB: 1.2,
  AST: 1.5,
  STL: 3,
  BLK: 3,
  TO: -1,
  TPM: 0.5,
  DD: 1.5,
  TD: 3,
};

export const RULE_LABELS: Record<string, string> = {
  PTS: "Points",
  REB: "Rebounds",
  AST: "Assists",
  STL: "Steals",
  BLK: "Blocks",
  TO: "Turnovers",
  TPM: "Threes made",
  OREB: "Off. rebounds",
  DREB: "Def. rebounds",
  DD: "Double-double",
  TD: "Triple-double",
};

export const BONUS_RULES = new Set(["DD", "TD"]);

export function emptyStatLine(): StatLine {
  return {
    min: 0,
    pts: 0,
    fgm: 0,
    fga: 0,
    tpm: 0,
    tpa: 0,
    ftm: 0,
    fta: 0,
    reb: 0,
    ast: 0,
    to: 0,
    stl: 0,
    blk: 0,
    oreb: 0,
    dreb: 0,
    pf: 0,
    plusMinus: 0,
  };
}

function toNumber(value: unknown): number {
  if (value === undefined || value === null) return 0;
  const cleaned = String(value).replace(/[+]/g, "").trim();
  if (cleaned === "" || cleaned === "-" || cleaned.toUpperCase() === "DNP") return 0;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : 0;
}

function made(value: unknown): number {
  if (value === undefined || value === null) return 0;
  const first = String(value).split("-")[0];
  return toNumber(first);
}

function attempted(value: unknown): number {
  if (value === undefined || value === null) return 0;
  const parts = String(value).split("-");
  return parts.length > 1 ? toNumber(parts[1]) : 0;
}

/**
 * ESPN box scores return parallel `labels` and `stats` arrays, and the label
 * set shifts between endpoints. We index by label instead of by position.
 */
export function statLineFromEspn(labels: string[], stats: string[]): StatLine {
  const at = (label: string): string | undefined => {
    const i = labels.indexOf(label);
    return i >= 0 ? stats[i] : undefined;
  };
  const line = emptyStatLine();
  line.min = toNumber(at("MIN"));
  line.pts = toNumber(at("PTS"));
  line.fgm = made(at("FG"));
  line.fga = attempted(at("FG"));
  line.tpm = made(at("3PT"));
  line.tpa = attempted(at("3PT"));
  line.ftm = made(at("FT"));
  line.fta = attempted(at("FT"));
  line.reb = toNumber(at("REB"));
  line.ast = toNumber(at("AST"));
  line.to = toNumber(at("TO"));
  line.stl = toNumber(at("STL"));
  line.blk = toNumber(at("BLK"));
  line.oreb = toNumber(at("OREB"));
  line.dreb = toNumber(at("DREB"));
  line.pf = toNumber(at("PF"));
  line.plusMinus = toNumber(at("+/-"));
  return line;
}

export function statLineToJson(line: StatLine): Record<string, number> {
  return { ...line } as unknown as Record<string, number>;
}

const FIELD_BY_RULE: Record<string, keyof StatLine> = {
  PTS: "pts",
  REB: "reb",
  AST: "ast",
  STL: "stl",
  BLK: "blk",
  TO: "to",
  TPM: "tpm",
  "3PM": "tpm",
  OREB: "oreb",
  DREB: "dreb",
  FGM: "fgm",
  FGA: "fga",
  FTM: "ftm",
  FTA: "fta",
  MIN: "min",
  PF: "pf",
};

export function statValue(line: StatLine, rule: string): number {
  const field = FIELD_BY_RULE[rule];
  return field ? line[field] : 0;
}

export function doubledCategories(line: StatLine): number {
  const cats = [line.pts, line.reb, line.ast, line.stl, line.blk];
  return cats.filter((v) => v >= 10).length;
}

/**
 * Points for a single player game under a given scoring rule set.
 * Unknown rule keys are ignored so old leagues keep scoring after rule edits.
 */
export function computeFantasyPoints(line: StatLine, rules: ScoringRules): number {
  let total = 0;
  for (const [rule, weight] of Object.entries(rules ?? {})) {
    if (BONUS_RULES.has(rule)) continue;
    if (!Number.isFinite(weight)) continue;
    total += statValue(line, rule) * weight;
  }
  const doubled = doubledCategories(line);
  if (doubled >= 2) total += rules.DD ?? 0;
  if (doubled >= 3) total += rules.TD ?? 0;
  return Math.round(total * 100) / 100;
}

export function pointBreakdown(line: StatLine, rules: ScoringRules): Array<{ rule: string; label: string; value: number; points: number }> {
  const rows = Object.entries(rules ?? {})
    .filter(([rule]) => !BONUS_RULES.has(rule))
    .map(([rule, weight]) => {
      const value = statValue(line, rule);
      return {
        rule,
        label: RULE_LABELS[rule] ?? rule,
        value,
        points: Math.round(value * weight * 100) / 100,
      };
    })
    .filter((row) => row.value !== 0);
  const doubled = doubledCategories(line);
  if (doubled >= 2 && rules.DD) {
    rows.push({ rule: "DD", label: RULE_LABELS.DD, value: 1, points: rules.DD });
  }
  if (doubled >= 3 && rules.TD) {
    rows.push({ rule: "TD", label: RULE_LABELS.TD, value: 1, points: rules.TD });
  }
  return rows;
}

/** Rebuild a StatLine from the JSON we store on PlayerGameStat. */
export function statLineFromJson(raw: unknown): StatLine {
  const base = emptyStatLine();
  if (!raw || typeof raw !== "object") return base;
  for (const key of Object.keys(base) as Array<keyof StatLine>) {
    const value = (raw as Record<string, unknown>)[key];
    if (typeof value === "number" && Number.isFinite(value)) base[key] = value;
  }
  return base;
}
