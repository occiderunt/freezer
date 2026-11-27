import { Controller, Get, Param, Query, UseGuards } from "@nestjs/common";
import { JwtAuthGuard, type AuthUser } from "../common/jwt-auth.guard";
import { CurrentUser } from "../common/current-user.decorator";
import { PlayersService } from "./players.service";

@Controller("players")
@UseGuards(JwtAuthGuard)
export class PlayersController {
  constructor(private readonly players: PlayersService) {}

  @Get()
  search(
    @CurrentUser() user: AuthUser,
    @Query("leagueId") leagueId?: string,
    @Query("q") q?: string,
    @Query("position") position?: string,
    @Query("limit") limit?: string,
  ) {
    return this.players.search(user.sub, { leagueId, q, position, limit: limit ? Number(limit) : undefined });
  }

  @Get(":id")
  detail(@Param("id") id: string) {
    return this.players.detail(id);
  }
}
