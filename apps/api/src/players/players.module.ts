import { Module } from "@nestjs/common";
import { LeaguesModule } from "../leagues/leagues.module";
import { PlayersController } from "./players.controller";
import { PlayersService } from "./players.service";

@Module({
  imports: [LeaguesModule],
  controllers: [PlayersController],
  providers: [PlayersService],
})
export class PlayersModule {}
