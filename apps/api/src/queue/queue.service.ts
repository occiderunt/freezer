import { Global, Injectable, Module, OnModuleDestroy } from "@nestjs/common";
import { Queue } from "bullmq";
import IORedis from "ioredis";

export const QUEUE_NAME = "freezer";

export type JobName =
  | "sync:players"
  | "poll:live"
  | "score:league"
  | "score:all"
  | "draft:autopick"
  | "waivers:process"
  | "trades:process"
  | "matchups:ensure"
  | "seed:demo";

@Injectable()
export class QueueService implements OnModuleDestroy {
  readonly connection: IORedis;
  readonly queue: Queue;

  constructor() {
    this.connection = new IORedis(process.env.REDIS_URL ?? "redis://localhost:6379", {
      maxRetriesPerRequest: null,
    });
    this.queue = new Queue(QUEUE_NAME, { connection: this.connection });
  }

  add(name: JobName, data: Record<string, unknown> = {}, opts: Record<string, unknown> = {}) {
    return this.queue.add(name, data, {
      removeOnComplete: 500,
      removeOnFail: 500,
      ...opts,
    });
  }

  async onModuleDestroy() {
    await this.queue.close();
    await this.connection.quit();
  }
}

@Global()
@Module({
  providers: [QueueService],
  exports: [QueueService],
})
export class QueueModule {}
