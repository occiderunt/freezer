import { prisma } from "@freezer/db";
import {
  DEFAULT_ROSTER_SLOTS,
  DEFAULT_SCORING_RULES,
  SLOT_ORDER,
  canFillSlot,
  isNonScoringSlot,
  weekWindow,
} from "@freezer/shared";
import { hash } from "bcryptjs";
import { ingestDay, syncPlayers } from "./ingest";
import { ensureMatchups } from "./matchups";
import { scoreLeague } from "./scoring";
import { log, sleep } from "./config";

const DEMO_PASSWORD = "freezer123";

/**
 * First boot with an empty database gets a league that already has a week of
 * real box scores behind it, plus a fresh league sitting in the lobby so the
 * draft flow is one click away.
 */
export async function seedDemo(): Promise<{ seeded: boolean; reason?: string }> {
  const existingUsers = await prisma.user.count();
  if (existingUsers > 0) return { seeded: false, reason: "users already exist" };

  if ((await prisma.player.count()) < 100) {
    await syncPlayers();
  }

  log("seeding demo data: pulling the last week of box scores");
  for (let i = 0; i < 7; i++) {
    await ingestDay(new Date(Date.now() - i * 86400000));
    await sleep(150);
  }

  const passwordHash = await hash(DEMO_PASSWORD, 10);
  const people = [
    { email: "demo@freezer.dev", displayName: "Devin" },
    { email: "nadia@freezer.dev", displayName: "Nadia" },
    { email: "marcus@freezer.dev", displayName: "Marcus" },
    { email: "june@freezer.dev", displayName: "June" },
    { email: "theo@freezer.dev", displayName: "Theo" },
    { email: "rae@freezer.dev", displayName: "Rae" },
  ];
  const users = [];
  for (const person of people) {
    users.push(
      await prisma.user.create({
        data: { ...person, passwordHash },
      }),
    );
  }
  const [demo, nadia, marcus, june, theo, rae] = users;

  const main = await prisma.league.create({
    data: {
      name: "The Deep Freeze",
      inviteCode: "DEEP26",
      commissionerId: demo.id,
      teamCount: 4,
      scoring: DEFAULT_SCORING_RULES as unknown as object,
      rosterSlots: [...DEFAULT_ROSTER_SLOTS] as unknown as object,
      draftStatus: "LIVE",
      teams: {
        create: [
          { userId: demo.id, name: "Ice Cold Killers", draftSlot: 1 },
          { userId: nadia.id, name: "Nadia's Nightcaps", draftSlot: 2, autoDraft: true },
          { userId: marcus.id, name: "Marcus Deep", draftSlot: 3, autoDraft: true },
          { userId: june.id, name: "June Gloom", draftSlot: 4, autoDraft: true },
        ],
      },
    },
    include: { teams: true },
  });

  const lobby = await prisma.league.create({
    data: {
      name: "Sunday Scaries",
      inviteCode: "FROST1",
      commissionerId: demo.id,
      teamCount: 6,
      scoring: DEFAULT_SCORING_RULES as unknown as object,
      rosterSlots: [...DEFAULT_ROSTER_SLOTS] as unknown as object,
      draftStatus: "SETUP",
      teams: {
        create: [
          { userId: demo.id, name: "Bench Mob", draftSlot: 1 },
          { userId: theo.id, name: "Theo's Turnovers", draftSlot: 2, autoDraft: true },
          { userId: rae.id, name: "Rae of Frost", draftSlot: 3, autoDraft: true },
        ],
      },
    },
  });

  await draftAllTeams(main.id);
  await seedWaivers(main.id);
  await ensureMatchups(main.id);
  const scored = await scoreLeague(main.id);

  log(
    `demo ready: ${main.name} (${scored?.teams.length ?? 0} teams scored), ` +
      `${lobby.name} waiting in the lobby. login demo@freezer.dev / ${DEMO_PASSWORD}`,
  );
  return { seeded: true };
}

/** Put a few unrostered players on waivers so the wire is not empty on day one. */
async function seedWaivers(leagueId: string) {
  const rostered = await prisma.rosterEntry.findMany({
    where: { team: { leagueId } },
    select: { playerId: true },
  });
  const taken = new Set(rostered.map((r) => r.playerId));
  const candidates = await prisma.player.findMany({
    where: { active: true, id: { notIn: [...taken] } },
    orderBy: { name: "asc" },
    take: 40,
  });
  const picks = candidates.slice(0, 4);
  const until = new Date(Date.now() + 20 * 3600 * 1000);
  await prisma.player.updateMany({
    where: { id: { in: picks.map((p) => p.id) } },
    data: { waiverUntil: until },
  });
  log(`waivers seeded: ${picks.length} players claimable for 20h`);
}

/** Fill every roster with a snake draft using live week scoring as the board. */
async function draftAllTeams(leagueId: string) {
  const league = await prisma.league.findUniqueOrThrow({
    where: { id: leagueId },
    include: { teams: true },
  });
  const slots = (league.rosterSlots as string[]).filter((s) => !isNonScoringSlot(s));
  const teams = [...league.teams].sort((a, b) => (a.draftSlot ?? 99) - (b.draftSlot ?? 99));

  const week = weekWindow();
  const players = await prisma.player.findMany({ where: { active: true }, take: 900 });
  const sums = await prisma.playerGameStat.groupBy({
    by: ["playerId"],
    where: { playerId: { in: players.map((p) => p.id) }, gameDate: { gte: week.start, lte: week.end } },
    _sum: { fantasyPoints: true },
  });
  const points = new Map(sums.map((s) => [s.playerId, s._sum.fantasyPoints ?? 0]));
  const board = [...players].sort(
    (a, b) => (points.get(b.id) ?? 0) - (points.get(a.id) ?? 0) || a.name.localeCompare(b.name),
  );

  const picks = [];
  const rosters = [];
  let index = 0;
  const teamCount = teams.length;

  for (let pick = 0; pick < teamCount * slots.length; pick++) {
    const round = Math.floor(pick / teamCount);
    const pos = pick % teamCount;
    const teamIndex = round % 2 === 0 ? pos : teamCount - 1 - pos;
    const team = teams[teamIndex];
    const player = board[index++];
    if (!player) break;

    picks.push({
      leagueId,
      pickNumber: pick + 1,
      round: round + 1,
      teamId: team.id,
      playerId: player.id,
      auto: true,
    });
    rosters.push({ teamId: team.id, playerId: player.id, slot: "BN" });
  }

  await prisma.draftPick.createMany({ data: picks });
  await prisma.rosterEntry.createMany({ data: rosters });
  await prisma.league.update({
    where: { id: leagueId },
    data: {
      draftStatus: "COMPLETE",
      currentPick: picks.length,
      pickOrder: teams.map((t) => t.id),
      draftStartsAt: new Date(Date.now() - 86400000),
    },
  });

  const byTeam = new Map<string, Array<{ id: string; position: string; points: number }>>();
  for (let i = 0; i < picks.length; i++) {
    const player = board[i];
    const list = byTeam.get(picks[i].teamId) ?? [];
    list.push({ id: player.id, position: player.position, points: points.get(player.id) ?? 0 });
    byTeam.set(picks[i].teamId, list);
  }

  for (const team of teams) {
    const roster = (byTeam.get(team.id) ?? []).sort((a, b) => b.points - a.points);
    const ordered = slots.filter((s) => !isNonScoringSlot(s)).sort((a, b) => rank(a) - rank(b));
    const used = new Set<string>();
    const assignments: Array<{ playerId: string; slot: string }> = [];

    for (const slot of ordered) {
      const pick = roster.find((p) => !used.has(p.id) && canFillSlot(slot, p.position));
      if (pick) {
        used.add(pick.id);
        assignments.push({ playerId: pick.id, slot });
      }
    }
    for (const player of roster) {
      if (!used.has(player.id)) assignments.push({ playerId: player.id, slot: "BN" });
    }

    for (const assignment of assignments) {
      await prisma.rosterEntry.update({
        where: { teamId_playerId: { teamId: team.id, playerId: assignment.playerId } },
        data: { slot: assignment.slot },
      });
    }
  }
}

function rank(slot: string): number {
  const i = SLOT_ORDER.indexOf(slot);
  return i === -1 ? 99 : i;
}


/** Existing leagues seeded before IL existed get the standard two IL slots. */
export async function ensureIlSlots(): Promise<number> {
  const leagues = await prisma.league.findMany({ select: { id: true, rosterSlots: true } });
  let updated = 0;
  for (const league of leagues) {
    const slots = Array.isArray(league.rosterSlots) ? (league.rosterSlots as string[]) : [];
    if (slots.includes("IL")) continue;
    await prisma.league.update({
      where: { id: league.id },
      data: { rosterSlots: [...slots, "IL", "IL"] as unknown as object },
    });
    updated += 1;
  }
  if (updated > 0) log(`added IL slots to ${updated} existing league${updated === 1 ? "" : "s"}`);
  return updated;
}
