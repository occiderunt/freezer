import {
  Body,
  CanActivate,
  Controller,
  ExecutionContext,
  ForbiddenException,
  Get,
  Headers,
  Param,
  Post,
  UseGuards,
} from "@nestjs/common";
import { JwtAuthGuard, type AuthUser } from "../common/jwt-auth.guard";
import { CurrentUser } from "../common/current-user.decorator";
import { DraftService } from "./draft.service";

@Controller()
@UseGuards(JwtAuthGuard)
export class DraftController {
  constructor(private readonly draft: DraftService) {}

  @Get("leagues/:id/draft")
  state(@CurrentUser() user: AuthUser, @Param("id") id: string) {
    return this.draft.state(id, user.sub);
  }

  @Post("leagues/:id/draft/start")
  start(@CurrentUser() user: AuthUser, @Param("id") id: string) {
    return this.draft.start(user.sub, id);
  }

  @Post("leagues/:id/draft/pick")
  pick(@CurrentUser() user: AuthUser, @Param("id") id: string, @Body() body: { playerId: string }) {
    return this.draft.pick(user.sub, id, body.playerId);
  }
}

class WorkerGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest();
    const secret = req.headers["x-worker-secret"];
    if (!secret || secret !== process.env.JWT_SECRET) {
      throw new ForbiddenException("Worker secret required.");
    }
    return true;
  }
}

@Controller("internal")
@UseGuards(WorkerGuard)
export class InternalController {
  constructor(private readonly draft: DraftService) {}

  @Post("draft/autopick/:leagueId")
  autopick(@Param("leagueId") leagueId: string, @Headers("x-worker-secret") _secret: string) {
    return this.draft.autopick(leagueId);
  }
}
