import { CanActivate, ExecutionContext, ForbiddenException } from "@nestjs/common";

/** Internal routes are only reachable from the worker, which signs with JWT_SECRET. */
export class WorkerGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest();
    const secret = req.headers["x-worker-secret"];
    if (!secret || secret !== process.env.JWT_SECRET) {
      throw new ForbiddenException("Worker secret required.");
    }
    return true;
  }
}
