import {
  BadRequestException,
  ConflictException,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import { hash, compare } from "bcryptjs";
import { PrismaService } from "../prisma/prisma.service";

export interface Credentials {
  email: string;
  password: string;
  displayName?: string;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
  ) {}

  private normalizeEmail(email: string) {
    return String(email ?? "").trim().toLowerCase();
  }

  private async sign(user: { id: string; email: string; displayName: string }) {
    const token = await this.jwt.signAsync({
      sub: user.id,
      email: user.email,
      name: user.displayName,
    });
    return { token, user: { id: user.id, email: user.email, displayName: user.displayName } };
  }

  async register(input: Credentials) {
    const email = this.normalizeEmail(input.email);
    const displayName = String(input.displayName ?? "").trim() || email.split("@")[0];
    if (!EMAIL_RE.test(email)) throw new BadRequestException("That email does not look right.");
    if (!input.password || input.password.length < 8) {
      throw new BadRequestException("Passwords need at least 8 characters.");
    }
    if (displayName.length > 40) throw new BadRequestException("Keep names under 40 characters.");

    const existing = await this.prisma.user.findUnique({ where: { email } });
    if (existing) throw new ConflictException("That email is already registered.");

    const user = await this.prisma.user.create({
      data: { email, displayName, passwordHash: await hash(input.password, 10) },
    });
    return this.sign(user);
  }

  async login(input: Credentials) {
    const email = this.normalizeEmail(input.email);
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user) throw new UnauthorizedException("Email or password is wrong.");
    const ok = await compare(input.password ?? "", user.passwordHash);
    if (!ok) throw new UnauthorizedException("Email or password is wrong.");
    return this.sign(user);
  }

  async me(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new UnauthorizedException("Account not found.");
    return { id: user.id, email: user.email, displayName: user.displayName };
  }
}
