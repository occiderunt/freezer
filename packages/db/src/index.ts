import { PrismaClient } from "@prisma/client";

const globalForPrisma = globalThis as unknown as { freezerPrisma?: PrismaClient };

export const prisma =
  globalForPrisma.freezerPrisma ??
  new PrismaClient({
    log: process.env.PRISMA_LOG === "1" ? ["query", "warn", "error"] : ["warn", "error"],
  });

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.freezerPrisma = prisma;
}

export * from "@prisma/client";
export default prisma;
