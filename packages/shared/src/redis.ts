import type { WsEvent } from "./types";

/** Redis pub/sub channel the worker publishes on and the API gateway relays. */
export const EVENT_CHANNEL = "freezer:events";

export const keys = {
  /** ZSET teamId -> fantasy points for the league-week. */
  leaderboard: (leagueId: string, period: number) => `freezer:lb:${leagueId}:${period}`,
  /** ZSET playerId -> fantasy points for a single slate. */
  dailyBoard: (leagueId: string, day: string) => `freezer:daily:${leagueId}:${day}`,
  /** STRING draft deadline (ms epoch) so the UI can render a clock. */
  draftDeadline: (leagueId: string) => `freezer:draft:${leagueId}:deadline`,
  /** STRING JSON snapshot of the last league update, for instant page loads. */
  leagueSnapshot: (leagueId: string) => `freezer:snapshot:${leagueId}`,
  /** SET of leagues touched by the current poll, avoids rescanning everything. */
  dirtyLeagues: "freezer:dirty:leagues",
};

export const rooms = {
  league: (leagueId: string) => `league:${leagueId}`,
};

export function leagueEvent(leagueId: string, type: WsEvent["type"], payload: unknown): WsEvent {
  return { room: rooms.league(leagueId), type, payload };
}
