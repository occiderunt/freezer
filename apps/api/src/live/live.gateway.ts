import { Logger, OnModuleDestroy } from "@nestjs/common";
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from "@nestjs/websockets";
import { JwtService } from "@nestjs/jwt";
import type { Server, Socket } from "socket.io";
import { createAdapter } from "@socket.io/redis-adapter";
import IORedis from "ioredis";
import { EVENT_CHANNEL, rooms, type WsEvent } from "@freezer/shared";
import { PrismaService } from "../prisma/prisma.service";
import type { AuthUser } from "../common/jwt-auth.guard";

interface SocketUser {
  user?: AuthUser;
}

@WebSocketGateway({ cors: { origin: true, credentials: true } })
export class LiveGateway implements OnGatewayInit, OnGatewayConnection, OnModuleDestroy {
  private readonly logger = new Logger(LiveGateway.name);
  private clients: IORedis[] = [];

  @WebSocketServer()
  server!: Server;

  constructor(
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
  ) {}

  afterInit(server: Server) {
    const url = process.env.REDIS_URL ?? "redis://localhost:6379";
    const pub = new IORedis(url, { maxRetriesPerRequest: null });
    const sub = pub.duplicate();
    server.adapter(createAdapter(pub, sub));

    const listener = new IORedis(url, { maxRetriesPerRequest: null });
    listener.subscribe(EVENT_CHANNEL).catch((err) => this.logger.error(`subscribe failed: ${err}`));
    listener.on("message", (_channel: string, raw: string) => {
      try {
        const event = JSON.parse(raw) as WsEvent;
        this.server.to(event.room).emit(event.type, event.payload);
      } catch (err) {
        this.logger.warn(`bad event payload: ${err}`);
      }
    });

    this.clients = [pub, sub, listener];
    this.logger.log("live gateway ready (redis adapter + event relay)");
  }

  async handleConnection(client: Socket) {
    const auth = client.handshake.auth as { token?: string } | undefined;
    const header = client.handshake.headers.authorization;
    const token = auth?.token ?? (typeof header === "string" ? header.replace(/^Bearer\s+/i, "") : undefined);
    if (!token) {
      client.emit("unauthorized", { reason: "missing token" });
      client.disconnect(true);
      return;
    }
    try {
      const payload = await this.jwt.verifyAsync<AuthUser>(token);
      (client.data as SocketUser).user = payload;
    } catch {
      client.emit("unauthorized", { reason: "invalid token" });
      client.disconnect(true);
    }
  }

  @SubscribeMessage("join")
  async join(@ConnectedSocket() client: Socket, @MessageBody() body: { leagueId?: string }) {
    const user = (client.data as SocketUser).user;
    if (!user || !body?.leagueId) return { ok: false };
    const membership = await this.prisma.team.findUnique({
      where: { leagueId_userId: { leagueId: body.leagueId, userId: user.sub } },
      select: { id: true },
    });
    if (!membership) return { ok: false, error: "not a member" };
    await client.join(rooms.league(body.leagueId));
    return { ok: true, room: rooms.league(body.leagueId) };
  }

  @SubscribeMessage("leave")
  async leave(@ConnectedSocket() client: Socket, @MessageBody() body: { leagueId?: string }) {
    if (body?.leagueId) await client.leave(rooms.league(body.leagueId));
    return { ok: true };
  }

  async onModuleDestroy() {
    await Promise.all(this.clients.map((c) => c.quit().catch(() => undefined)));
  }
}
