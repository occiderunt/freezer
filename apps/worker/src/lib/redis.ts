import IORedis from "ioredis";
import { REDIS_URL } from "./config";

/**
 * BullMQ wants maxRetriesPerRequest: null, which is also fine for our direct
 * reads and pub/sub. Separate connections keep blocking ops isolated.
 */
export const connection = new IORedis(REDIS_URL, { maxRetriesPerRequest: null });
export const redis = new IORedis(REDIS_URL, { maxRetriesPerRequest: null });
export const publisher = new IORedis(REDIS_URL, { maxRetriesPerRequest: null });
