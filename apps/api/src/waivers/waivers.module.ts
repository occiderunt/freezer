import { Module } from "@nestjs/common";
import { LeaguesModule } from "../leagues/leagues.module";
import { InternalWaiversController, WaiversController } from "./waivers.controller";
import { WaiversService } from "./waivers.service";

@Module({
  imports: [LeaguesModule],
  controllers: [WaiversController, InternalWaiversController],
  providers: [WaiversService],
  exports: [WaiversService],
})
export class WaiversModule {}
