import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { JwtModule } from "@nestjs/jwt";

import { PrismaModule } from "./prisma/prisma.module";
import { QueueModule } from "./queue/queue.service";
import { LiveModule } from "./live/live.service";
import { AuthModule } from "./auth/auth.module";
import { LeaguesModule } from "./leagues/leagues.module";
import { TeamsModule } from "./teams/teams.module";
import { PlayersModule } from "./players/players.module";
import { GamesModule } from "./games/games.module";
import { DraftModule } from "./draft/draft.module";
import { WaiversModule } from "./waivers/waivers.module";
import { TradesModule } from "./trades/trades.module";
import { HealthModule } from "./health.module";

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    JwtModule.register({
      global: true,
      secret: process.env.JWT_SECRET ?? "dev-only-secret",
      signOptions: { expiresIn: (process.env.JWT_EXPIRES_IN ?? "30d") as unknown as number },
    }),
    PrismaModule,
    QueueModule,
    LiveModule,
    AuthModule,
    LeaguesModule,
    TeamsModule,
    PlayersModule,
    GamesModule,
    DraftModule,
    WaiversModule,
    TradesModule,
    HealthModule,
  ],
})
export class AppModule {}
