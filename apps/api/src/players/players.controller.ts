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
    @Query("status") status?: string,
    @Query("sort") sort?: string,
    @Query("dir") dir?: string,
    @Query("limit") limit?: string,
    @Query("offset") offset?: string,
  ) {
    return this.players.search(user.sub, {
      leagueId,
      q,
      position,
      status,
      sort,
      dir,
      limit: limit ? Number(limit) : undefined,
      offset: offset ? Number(offset) : undefined,
    });
  }

  @Get(":id")
  detail(@Param("id") id: string) {
    return this.players.detail(id);
  }
}
