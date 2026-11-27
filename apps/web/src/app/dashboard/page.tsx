import Link from "next/link";
import { redirect } from "next/navigation";
import type { LeagueDTO } from "@freezer/shared";
import { auth } from "@/auth";
import { apiServer } from "@/lib/api";
import { Logo } from "@/components/Logo";
import { UserMenu } from "@/components/UserMenu";
import { LeagueForms } from "./LeagueForms";

export const dynamic = "force-dynamic";

const STATUS_LABEL: Record<LeagueDTO["draftStatus"], string> = {
  SETUP: "draft pending",
  SCHEDULED: "draft scheduled",
  LIVE: "draft live",
  COMPLETE: "in season",
};

export default async function DashboardPage() {
  const session = await auth();
  if (!session?.apiToken) redirect("/login");

  const leagues = await apiServer<LeagueDTO[]>("/leagues", session.apiToken).catch(() => [] as LeagueDTO[]);
  const name = session.user?.name ?? "Manager";

  return (
    <main className="shell">
      <header className="app-head">
        <Link href="/dashboard">
          <Logo />
        </Link>
        <UserMenu name={name} />
      </header>

      <div className="page-title">
        <div>
          <p className="eyebrow">Locker room</p>
          <h1>Your leagues</h1>
        </div>
        <div className="pill">{leagues.length} active</div>
      </div>

      {leagues.length === 0 ? (
        <div className="card empty-state" style={{ marginBottom: 32 }}>
          No leagues yet. Start one below, or drop in an invite code from a friend.
        </div>
      ) : (
        <div className="league-grid">
          {leagues.map((league) => {
            const me = league.teams.find((t) => t.id === league.myTeamId);
            const hasResults = league.teams.some((t) => t.wins + t.losses > 0);
            const rank =
              [...league.teams]
                .sort((a, b) => b.wins - a.wins || b.pointsFor - a.pointsFor)
                .findIndex((t) => t.id === league.myTeamId) + 1;
            return (
              <Link className="league-card" href={`/leagues/${league.id}`} key={league.id}>
                <div className="league-card-top">
                  <div>
                    <h3>{league.name}</h3>
                    <p className="muted" style={{ margin: "5px 0 0", fontSize: 13 }}>
                      {me?.name ?? "No team"} · {league.teams.length}/{league.teamCount} teams
                    </p>
                  </div>
                  <span className={`pill ${league.draftStatus === "LIVE" ? "pill-live" : ""}`}>
                    {league.draftStatus === "LIVE" && <span className="dot dot-live" />}
                    {STATUS_LABEL[league.draftStatus]}
                  </span>
                </div>
                <div className="record">
                  <div>
                    <span>Record</span>
                    <strong>
                      {me?.wins ?? 0}–{me?.losses ?? 0}
                    </strong>
                  </div>
                  <div>
                    <span>This week</span>
                    <strong>{league.weekPoints.toFixed(1)}</strong>
                  </div>
                  <div>
                    <span>Rank</span>
                    <strong>{hasResults ? `#${rank}` : "—"}</strong>
                  </div>
                </div>
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12 }}>
                  <span className="muted">Invite</span>
                  <span className="chip-code">{league.inviteCode}</span>
                </div>
              </Link>
            );
          })}
        </div>
      )}

      <div className="page-title" style={{ paddingTop: 8 }}>
        <div>
          <p className="eyebrow">Expand the group</p>
          <h2>Start another</h2>
        </div>
      </div>

      <LeagueForms token={session.apiToken} />

      <footer className="footer">
        <span>Freezer</span>
        <span>Scoring updates every 20 seconds while games are live.</span>
      </footer>
    </main>
  );
}
