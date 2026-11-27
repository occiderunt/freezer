import { Body, Controller, Get, Param, Patch, Post, UseGuards } from "@nestjs/common";
import { JwtAuthGuard, type AuthUser } from "../common/jwt-auth.guard";
import { CurrentUser } from "../common/current-user.decorator";
import { LeaguesService } from "./leagues.service";

@Controller("leagues")
@UseGuards(JwtAuthGuard)
export class LeaguesController {
  constructor(private readonly leagues: LeaguesService) {}

  @Get()
  list(@CurrentUser() user: AuthUser) {
    return this.leagues.listMine(user.sub);
  }

  @Post()
  create(
    @CurrentUser() user: AuthUser,
    @Body() body: { name?: string; teamName?: string; teamCount?: number },
  ) {
    return this.leagues.create(user.sub, body);
  }

  @Post("join")
  join(@CurrentUser() user: AuthUser, @Body() body: { inviteCode?: string; teamName?: string }) {
    return this.leagues.join(user.sub, body);
  }

  @Get(":id")
  one(@CurrentUser() user: AuthUser, @Param("id") id: string) {
    return this.leagues.getFor(user.sub, id);
  }

  @Get(":id/standings")
  standings(@CurrentUser() user: AuthUser, @Param("id") id: string) {
    return this.leagues.standings(user.sub, id);
  }

  @Patch(":id/settings")
  settings(
    @CurrentUser() user: AuthUser,
    @Param("id") id: string,
    @Body()
    body: {
      name?: string;
      teamCount?: number;
      scoring?: Record<string, unknown>;
      rosterSlots?: unknown;
      faabBudget?: number;
      waiverHours?: number;
      tradeVetoHours?: number;
    },
  ) {
    return this.leagues.updateSettings(user.sub, id, body);
  }

  @Get(":id/leaderboard")
  leaderboard(@CurrentUser() user: AuthUser, @Param("id") id: string) {
    return this.leagues.leaderboard(user.sub, id);
  }

  @Get(":id/matchups")
  matchups(@CurrentUser() user: AuthUser, @Param("id") id: string) {
    return this.leagues.currentMatchups(user.sub, id);
  }
}
