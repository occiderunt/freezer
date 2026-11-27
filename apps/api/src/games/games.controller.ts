import { Controller, Get, Injectable, UseGuards } from "@nestjs/common";
import { fetchScoreboard, eventState, type GameScore } from "@freezer/shared";
import { JwtAuthGuard } from "../common/jwt-auth.guard";

@Injectable()
export class GamesService {
  private cache: { at: number; games: GameScore[] } | null = null;

  async scoreboard(): Promise<GameScore[]> {
    if (this.cache && Date.now() - this.cache.at < 15000) return this.cache.games;
    let games: GameScore[] = [];
    try {
      const events = await fetchScoreboard();
      games = events.map((event) => {
        const comp = event.competitions?.[0];
        const home = comp?.competitors?.find((c) => c.homeAway === "home");
        const away = comp?.competitors?.find((c) => c.homeAway === "away");
        const status = comp?.status ?? event.status;
        const state = eventState(event);
        return {
          eventId: event.id,
          name: event.name,
          shortName: event.shortName,
          state,
          detail: status?.type?.shortDetail ?? status?.type?.detail ?? "",
          period: status?.period ?? 0,
          clock: status?.displayClock ?? "",
          home: {
            abbr: home?.team?.abbreviation ?? "HOME",
            name: home?.team?.displayName ?? home?.team?.name ?? "Home",
            score: Number(home?.score ?? 0),
            logo: home?.team?.logo ?? null,
          },
          away: {
            abbr: away?.team?.abbreviation ?? "AWAY",
            name: away?.team?.displayName ?? away?.team?.name ?? "Away",
            score: Number(away?.score ?? 0),
            logo: away?.team?.logo ?? null,
          },
        };
      });
    } catch {
      games = this.cache?.games ?? [];
    }
    this.cache = { at: Date.now(), games };
    return games;
  }
}

@Controller("games")
@UseGuards(JwtAuthGuard)
export class GamesController {
  constructor(private readonly games: GamesService) {}

  @Get("scoreboard")
  scoreboard() {
    return this.games.scoreboard();
  }
}
