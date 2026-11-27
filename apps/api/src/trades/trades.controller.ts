import { Body, Controller, Get, Param, Post, UseGuards } from "@nestjs/common";
import { JwtAuthGuard, type AuthUser } from "../common/jwt-auth.guard";
import { CurrentUser } from "../common/current-user.decorator";
import { WorkerGuard } from "../common/worker.guard";
import { TradesService } from "./trades.service";

@Controller("leagues/:id/trades")
@UseGuards(JwtAuthGuard)
export class TradesController {
  constructor(private readonly trades: TradesService) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Param("id") id: string) {
    return this.trades.list(user.sub, id);
  }

  @Post()
  propose(
    @CurrentUser() user: AuthUser,
    @Param("id") id: string,
    @Body()
    body: {
      receivingTeamId?: string;
      givePlayerIds?: string[];
      getPlayerIds?: string[];
      message?: string;
    },
  ) {
    return this.trades.propose(user.sub, id, body);
  }

  @Post(":tradeId/accept")
  accept(
    @CurrentUser() user: AuthUser,
    @Param("id") id: string,
    @Param("tradeId") tradeId: string,
  ) {
    return this.trades.accept(user.sub, id, tradeId);
  }

  @Post(":tradeId/reject")
  reject(
    @CurrentUser() user: AuthUser,
    @Param("id") id: string,
    @Param("tradeId") tradeId: string,
  ) {
    return this.trades.reject(user.sub, id, tradeId);
  }

  @Post(":tradeId/cancel")
  cancel(
    @CurrentUser() user: AuthUser,
    @Param("id") id: string,
    @Param("tradeId") tradeId: string,
  ) {
    return this.trades.cancel(user.sub, id, tradeId);
  }

  @Post(":tradeId/veto")
  veto(
    @CurrentUser() user: AuthUser,
    @Param("id") id: string,
    @Param("tradeId") tradeId: string,
  ) {
    return this.trades.veto(user.sub, id, tradeId);
  }
}

@Controller("internal/trades")
@UseGuards(WorkerGuard)
export class InternalTradesController {
  constructor(private readonly trades: TradesService) {}

  @Post("process")
  process() {
    return this.trades.processDue();
  }
}
