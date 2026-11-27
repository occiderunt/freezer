import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  UseGuards,
} from "@nestjs/common";
import { JwtAuthGuard, type AuthUser } from "../common/jwt-auth.guard";
import { CurrentUser } from "../common/current-user.decorator";
import { WorkerGuard } from "../common/worker.guard";
import { WaiversService } from "./waivers.service";

@Controller("leagues/:id/waivers")
@UseGuards(JwtAuthGuard)
export class WaiversController {
  constructor(private readonly waivers: WaiversService) {}

  @Get()
  board(@CurrentUser() user: AuthUser, @Param("id") id: string) {
    return this.waivers.board(user.sub, id);
  }

  @Post("claims")
  claim(
    @CurrentUser() user: AuthUser,
    @Param("id") id: string,
    @Body() body: { playerId?: string; bid?: number; dropPlayerId?: string | null; note?: string },
  ) {
    return this.waivers.submitClaim(user.sub, id, body);
  }

  @Delete("claims/:claimId")
  cancel(
    @CurrentUser() user: AuthUser,
    @Param("id") id: string,
    @Param("claimId") claimId: string,
  ) {
    return this.waivers.cancelClaim(user.sub, id, claimId);
  }

  @Post("process")
  process(@CurrentUser() user: AuthUser, @Param("id") id: string) {
    return this.waivers.processNow(user.sub, id);
  }
}

@Controller("internal/waivers")
@UseGuards(WorkerGuard)
export class InternalWaiversController {
  constructor(private readonly waivers: WaiversService) {}

  @Post("process")
  process() {
    return this.waivers.processAll();
  }
}
