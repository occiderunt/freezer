import { Controller, Get, Module } from "@nestjs/common";
import { PrismaService } from "./prisma/prisma.service";
import { LiveService } from "./live/live.service";

@Controller("health")
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly live: LiveService,
  ) {}

  @Get()
  async check() {
    let db = false;
    let redis = false;
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      db = true;
    } catch {
      db = false;
    }
    try {
      redis = (await this.live.redis.ping()) === "PONG";
    } catch {
      redis = false;
    }
    return {
      ok: db && redis,
      service: "freezer-api",
      db,
      redis,
      uptime: Math.round(process.uptime()),
      time: new Date().toISOString(),
    };
  }
}

@Module({ controllers: [HealthController] })
export class HealthModule {}
