import { prisma } from "@freezer/db";
import { weekWindow } from "@freezer/shared";
import { log } from "./config";

/**
 * One head-to-head per pair per week, seeded 1 vs N, 2 vs N-1 so draft slot
 * still means something. Previous weeks get closed out here.
 */
export async function ensureMatchups(leagueId?: string): Promise<number> {
  const leagues = await prisma.league.findMany({
    where: {
      ...(leagueId ? { id: leagueId } : {}),
      draftStatus: { in: ["LIVE", "COMPLETE"] },
    },
    include: { teams: true },
  });

  const week = weekWindow();
  let created = 0;

  for (const league of leagues) {
    if (league.teams.length < 2) continue;

    await prisma.matchup.updateMany({
      where: { leagueId: league.id, period: { lt: week.period }, status: { not: "FINAL" } },
      data: { status: "FINAL" },
    });

    const existing = await prisma.matchup.count({
      where: { leagueId: league.id, period: week.period },
    });
    if (existing > 0) continue;

    const teams = [...league.teams].sort((a, b) => (a.draftSlot ?? 99) - (b.draftSlot ?? 99));
    const pairs: Array<[string, string]> = [];
    for (let i = 0; i < Math.floor(teams.length / 2); i++) {
      pairs.push([teams[i].id, teams[teams.length - 1 - i].id]);
    }

    for (const [homeTeamId, awayTeamId] of pairs) {
      await prisma.matchup.create({
        data: {
          leagueId: league.id,
          period: week.period,
          weekStart: week.start,
          weekEnd: week.end,
          homeTeamId,
          awayTeamId,
        },
      });
      created += 1;
    }
  }

  if (created) log(`matchups created: ${created} for ${week.label}`);
  return created;
}
