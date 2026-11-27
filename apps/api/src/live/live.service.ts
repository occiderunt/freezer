import { Global, Injectable, Module, OnModuleDestroy } from "@nestjs/common";
import IORedis from "ioredis";
import { EVENT_CHANNEL, type WsEvent } from "@freezer/shared";
import { LiveGateway } from "./live.gateway";

/**
 * Thin Redis facade: one client for reads, one dedicated publisher.
 * The socket gateway subscribes separately so reads never block on pub/sub.
 */
@Injectable()
export class LiveService implements OnModuleDestroy {
  readonly redis: IORedis;
  readonly publisher: IORedis;

  constructor() {
    const url = process.env.REDIS_URL ?? "redis://localhost:6379";
    this.redis = new IORedis(url, { maxRetriesPerRequest: null });
    this.publisher = new IORedis(url, { maxRetriesPerRequest: null });
  }

  async publish(event: WsEvent) {
    await this.publisher.publish(EVENT_CHANNEL, JSON.stringify(event));
  }

  async onModuleDestroy() {
    await this.redis.quit();
    await this.publisher.quit();
  }
}

@Global()
@Module({
  providers: [LiveService, LiveGateway],
  exports: [LiveService],
})
export class LiveModule {}
