import { Module } from "@nestjs/common";
import { DraftController, InternalController } from "./draft.controller";
import { DraftService } from "./draft.service";

@Module({
  controllers: [DraftController, InternalController],
  providers: [DraftService],
  exports: [DraftService],
})
export class DraftModule {}
