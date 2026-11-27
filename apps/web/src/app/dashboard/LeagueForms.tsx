"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { LeagueDTO } from "@freezer/shared";
import { apiClient } from "@/lib/api";

export function LeagueForms({ token }: { token: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [name, setName] = useState("");
  const [teamName, setTeamName] = useState("");
  const [teamCount, setTeamCount] = useState(8);
  const [inviteCode, setInviteCode] = useState("");
  const [joinTeam, setJoinTeam] = useState("");

  async function create(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const league = await apiClient<LeagueDTO>("/leagues", token, {
        method: "POST",
        body: JSON.stringify({ name, teamName, teamCount }),
      });
      router.push(`/leagues/${league.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create that league.");
      setBusy(false);
    }
  }

  async function join(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const league = await apiClient<LeagueDTO>("/leagues/join", token, {
        method: "POST",
        body: JSON.stringify({ inviteCode, teamName: joinTeam }),
      });
      router.push(`/leagues/${league.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not join that league.");
      setBusy(false);
    }
  }

  return (
    <div className="join-grid">
      <section className="card">
        <div className="panel-title">
          <h3>Create a league</h3>
          <span className="pill">you commission</span>
        </div>
        <form className="form card-pad" onSubmit={create}>
          <div className="field">
            <label htmlFor="league-name">League name</label>
            <input
              id="league-name"
              className="input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. The Deep Freeze"
              required
              minLength={3}
            />
          </div>
          <div className="field">
            <label htmlFor="team-name">Your team name</label>
            <input
              id="team-name"
              className="input"
              value={teamName}
              onChange={(e) => setTeamName(e.target.value)}
              placeholder="e.g. Ice Cold Killers"
            />
          </div>
          <div className="field">
            <label htmlFor="team-count">Teams</label>
            <select
              id="team-count"
              className="select"
              value={teamCount}
              onChange={(e) => setTeamCount(Number(e.target.value))}
            >
              {[2, 4, 6, 8, 10, 12].map((n) => (
                <option key={n} value={n}>
                  {n} teams
                </option>
              ))}
            </select>
          </div>
          {error && <div className="error">{error}</div>}
          <button className="btn btn-primary" type="submit" disabled={busy}>
            {busy ? "Creating…" : "Create league"}
          </button>
        </form>
      </section>

      <section className="card">
        <div className="panel-title">
          <h3>Join with a code</h3>
          <span className="pill">6 characters</span>
        </div>
        <form className="form card-pad" onSubmit={join}>
          <div className="field">
            <label htmlFor="invite">Invite code</label>
            <input
              id="invite"
              className="input mono"
              value={inviteCode}
              onChange={(e) => setInviteCode(e.target.value.toUpperCase())}
              placeholder="e.g. DEEP26"
              maxLength={12}
              required
              style={{ letterSpacing: "0.14em" }}
            />
          </div>
          <div className="field">
            <label htmlFor="join-team">Your team name</label>
            <input
              id="join-team"
              className="input"
              value={joinTeam}
              onChange={(e) => setJoinTeam(e.target.value)}
              placeholder="e.g. Frostbite"
            />
          </div>
          {error && <div className="error">{error}</div>}
          <button className="btn" type="submit" disabled={busy}>
            {busy ? "Joining…" : "Join league"}
          </button>
        </form>
      </section>
    </div>
  );
}
