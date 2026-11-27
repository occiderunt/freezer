import { Body, Controller, Delete, Get, Param, Patch, Post, Put, UseGuards } from "@nestjs/common";
import { JwtAuthGuard, type AuthUser } from "../common/jwt-auth.guard";
import { CurrentUser } from "../common/current-user.decorator";
import { TeamsService } from "./teams.service";

@Controller("teams")
@UseGuards(JwtAuthGuard)
export class TeamsController {
  constructor(private readonly teams: TeamsService) {}

  @Get(":id")
  get(@CurrentUser() user: AuthUser, @Param("id") id: string) {
    return this.teams.get(id, user.sub);
  }

  @Patch(":id")
  rename(@CurrentUser() user: AuthUser, @Param("id") id: string, @Body() body: { name: string }) {
    return this.teams.rename(id, user.sub, body.name);
  }

  @Post(":id/players")
  add(@CurrentUser() user: AuthUser, @Param("id") id: string, @Body() body: { playerId: string }) {
    return this.teams.addPlayer(id, user.sub, body.playerId);
  }

  @Delete(":id/players/:playerId")
  drop(@CurrentUser() user: AuthUser, @Param("id") id: string, @Param("playerId") playerId: string) {
    return this.teams.dropPlayer(id, user.sub, playerId);
  }

  @Put(":id/lineup")
  lineup(
    @CurrentUser() user: AuthUser,
    @Param("id") id: string,
    @Body() body: { assignments: Array<{ playerId: string; slot: string }> },
  ) {
    return this.teams.setLineup(id, user.sub, body.assignments);
  }

  @Post(":id/lineup/auto")
  auto(@CurrentUser() user: AuthUser, @Param("id") id: string) {
    return this.teams.autoLineup(id, user.sub);
  }
}
