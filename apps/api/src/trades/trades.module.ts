import { Module } from "@nestjs/common";
import { LeaguesModule } from "../leagues/leagues.module";
import { InternalTradesController, TradesController } from "./trades.controller";
import { TradesService } from "./trades.service";

@Module({
  imports: [LeaguesModule],
  controllers: [TradesController, InternalTradesController],
  providers: [TradesService],
  exports: [TradesService],
})
export class TradesModule {}
