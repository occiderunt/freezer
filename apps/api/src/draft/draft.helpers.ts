import { rooms } from "@freezer/shared";

export function roomFor(leagueId: string): string {
  return rooms.league(leagueId);
}
