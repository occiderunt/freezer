import { Module } from "@nestjs/common";
import { GamesController, GamesService } from "./games.controller";

@Module({
  controllers: [GamesController],
  providers: [GamesService],
})
export class GamesModule {}
