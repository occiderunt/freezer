"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { io } from "socket.io-client";
import {
  canFillSlot,
  type DraftState,
  type GameScore,
  type LeaderboardRow,
  type LeagueDTO,
  type LeagueUpdate,
  type MatchupDTO,
  type RosterPlayerDTO,
  type StandingsRow,
} from "@freezer/shared";
import { apiClient } from "@/lib/api";
import { Logo } from "@/components/Logo";
import { WaiversTab } from "./WaiversTab";
import { TradesTab } from "./TradesTab";
import { CommissionerSettings } from "./CommissionerSettings";

interface RosterResponse {
  team: { id: string; name: string; owner: string; leagueId: string; mine: boolean };
  league: { id: string; name: string; rosterSlots: string[] };
  week: { period: number; label: string; start: string; end: string };
  date: string;
  roster: RosterPlayerDTO[];
}

interface PlayerRow {
  id: string;
  name: string;
  teamAbbr: string | null;
  position: string;
  headshot: string | null;
  weekPoints: number;
  gamesPlayed: number;
  injured: boolean;
  ownedByTeamId: string | null;
  ownedByTeamName: string | null;
  waiverUntil?: string | null;
}

type Tab =
  | "live"
  | "standings"
  | "roster"
  | "players"
  | "draft"
  | "waivers"
  | "trades"
  | "settings";

const STARTER_ORDER = ["PG", "SG", "SF", "PF", "C", "G", "F", "UTIL"];

export function LeagueView({ initialLeague, token }: { initialLeague: LeagueDTO; token: string }) {
  const [league, setLeague] = useState<LeagueDTO>(initialLeague);
  const [tab, setTab] = useState<Tab>(initialLeague.draftStatus === "SETUP" ? "roster" : "live");
  const [leaderboard, setLeaderboard] = useState<LeaderboardRow[]>([]);
  const [matchups, setMatchups] = useState<MatchupDTO[]>([]);
  const [standings, setStandings] = useState<StandingsRow[]>([]);
  const [roster, setRoster] = useState<RosterResponse | null>(null);
  const [draft, setDraft] = useState<DraftState | null>(null);
  const [slate, setSlate] = useState<GameScore[]>([]);
  const [players, setPlayers] = useState<PlayerRow[]>([]);
  const [query, setQuery] = useState("");
  const [position, setPosition] = useState("");
  const [connected, setConnected] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loadingPlayers, setLoadingPlayers] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const myTeam = league.teams.find((t) => t.id === league.myTeamId) ?? null;

  const notify = useCallback((message: string) => {
    setToast(message);
    window.setTimeout(() => setToast(null), 3200);
  }, []);

  const loadBoard = useCallback(async () => {
    try {
      const [lb, mu, st] = await Promise.all([
        apiClient<LeaderboardRow[]>(`/leagues/${league.id}/leaderboard`, token),
        apiClient<MatchupDTO[]>(`/leagues/${league.id}/matchups`, token),
        apiClient<StandingsRow[]>(`/leagues/${league.id}/standings`, token),
      ]);
      setLeaderboard(lb);
      setMatchups(mu);
      setStandings(st);
    } catch {
      /* the socket will catch us up */
    }
  }, [league.id, token]);

  const loadRoster = useCallback(async () => {
    if (!league.myTeamId) return;
    try {
      const data = await apiClient<RosterResponse>(`/teams/${league.myTeamId}`, token);
      setRoster(data);
    } catch {
      /* ignore, tab shows a placeholder */
    }
  }, [league.myTeamId, token]);

  const loadDraft = useCallback(async () => {
    try {
      const data = await apiClient<DraftState>(`/leagues/${league.id}/draft`, token);
      setDraft(data);
      setLeague((prev) => ({ ...prev, draftStatus: data.status, currentPick: data.currentPick }));
    } catch {
      /* ignore */
    }
  }, [league.id, token]);

  const loadSlate = useCallback(async () => {
    try {
      setSlate(await apiClient<GameScore[]>("/games/scoreboard", token));
    } catch {
      /* ignore */
    }
  }, [token]);

  const loadPlayers = useCallback(
    async (q: string, pos: string) => {
      setLoadingPlayers(true);
      try {
        const params = new URLSearchParams({ leagueId: league.id, limit: "40" });
        if (q) params.set("q", q);
        if (pos) params.set("position", pos);
        setPlayers(await apiClient<PlayerRow[]>(`/players?${params.toString()}`, token));
      } catch {
        setPlayers([]);
      } finally {
        setLoadingPlayers(false);
      }
    },
    [league.id, token],
  );

  useEffect(() => {
    void loadBoard();
    void loadRoster();
    void loadDraft();
    void loadSlate();
    void loadPlayers("", "");
  }, [loadBoard, loadRoster, loadDraft, loadSlate, loadPlayers]);

  const refreshRoster = useCallback(() => {
    void loadRoster();
    void loadPlayers(query, position);
  }, [loadRoster, loadPlayers, query, position]);

  useEffect(() => {
    const socket = io({
      path: process.env.NEXT_PUBLIC_WS_PATH ?? "/socket.io",
      auth: { token },
      transports: ["websocket", "polling"],
    });

    socket.on("connect", () => {
      setConnected(true);
      socket.emit("join", { leagueId: league.id });
    });
    socket.on("disconnect", () => setConnected(false));
    socket.on("connect_error", () => setConnected(false));
    socket.on("league:update", (update: LeagueUpdate) => {
      setLeaderboard(update.teams);
      setMatchups(update.matchups);
    });
    socket.on("draft:update", () => {
      void loadDraft();
    });
    socket.on("toast", (payload: { message?: string }) => {
      if (payload?.message) notify(payload.message);
    });

    return () => {
      socket.disconnect();
    };
  }, [token, league.id, loadDraft, notify]);

  useEffect(() => {
    const slateTimer = window.setInterval(() => void loadSlate(), 30000);
    const boardTimer = window.setInterval(() => {
      if (!connected) void loadBoard();
    }, 25000);
    return () => {
      window.clearInterval(slateTimer);
      window.clearInterval(boardTimer);
    };
  }, [connected, loadBoard, loadSlate]);

  const myMatchup = useMemo(
    () =>
      matchups.find(
        (m) => m.homeTeamId === league.myTeamId || m.awayTeamId === league.myTeamId,
      ) ?? null,
    [matchups, league.myTeamId],
  );

  async function saveLineup(rows: Array<{ id: string; slot: string }>) {
    if (!league.myTeamId) return;
    setBusy(true);
    try {
      const data = await apiClient<RosterResponse>(`/teams/${league.myTeamId}/lineup`, token, {
        method: "PUT",
        body: JSON.stringify({ assignments: rows.map((r) => ({ playerId: r.id, slot: r.slot })) }),
      });
      setRoster(data);
      notify("Lineup saved.");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not save that lineup.");
    } finally {
      setBusy(false);
    }
  }

  function changeSlot(playerId: string, nextSlot: string) {
    if (!roster) return;
    const rows = roster.roster.map((p) => ({ id: p.id, slot: p.slot }));
    const mover = rows.find((r) => r.id === playerId);
    if (!mover) return;
    const previousSlot = mover.slot;
    const occupant = nextSlot === "BN" ? undefined : rows.find((r) => r.slot === nextSlot && r.id !== playerId);
    mover.slot = nextSlot;
    if (occupant) occupant.slot = previousSlot;
    void saveLineup(rows);
  }

  async function autoLineup() {
    if (!league.myTeamId) return;
    setBusy(true);
    try {
      const data = await apiClient<RosterResponse>(`/teams/${league.myTeamId}/lineup/auto`, token, {
        method: "POST",
      });
      setRoster(data);
      notify("Optimised by points this week.");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not set the lineup.");
    } finally {
      setBusy(false);
    }
  }

  async function addPlayer(playerId: string) {
    if (!league.myTeamId) return;
    setBusy(true);
    try {
      const data = await apiClient<RosterResponse>(`/teams/${league.myTeamId}/players`, token, {
        method: "POST",
        body: JSON.stringify({ playerId }),
      });
      setRoster(data);
      notify("Added to the roster.");
      void loadPlayers(query, position);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not add that player.");
    } finally {
      setBusy(false);
    }
  }

  async function dropPlayer(playerId: string) {
    if (!league.myTeamId) return;
    setBusy(true);
    try {
      const data = await apiClient<RosterResponse>(
        `/teams/${league.myTeamId}/players/${playerId}`,
        token,
        { method: "DELETE" },
      );
      setRoster(data);
      notify("Player dropped.");
      void loadPlayers(query, position);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not drop that player.");
    } finally {
      setBusy(false);
    }
  }

  async function startDraft() {
    setBusy(true);
    try {
      const data = await apiClient<DraftState>(`/leagues/${league.id}/draft/start`, token, {
        method: "POST",
      });
      setDraft(data);
      setLeague((prev) => ({ ...prev, draftStatus: data.status }));
      setTab("draft");
      notify("The clock is running.");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not start the draft.");
    } finally {
      setBusy(false);
    }
  }

  async function makePick(playerId: string) {
    setBusy(true);
    try {
      await apiClient(`/leagues/${league.id}/draft/pick`, token, {
        method: "POST",
        body: JSON.stringify({ playerId }),
      });
      await loadDraft();
      await loadRoster();
      await loadPlayers(query, position);
    } catch (err) {
      notify(err instanceof Error ? err.message : "That pick did not go through.");
    } finally {
      setBusy(false);
    }
  }

  const starters = useMemo(() => {
    if (!roster) return [] as Array<{ slot: string; player: RosterPlayerDTO | null }>;
    const slots = roster.league.rosterSlots.filter((s) => s !== "BN");
    const ordered = [...slots].sort((a, b) => {
      const ia = STARTER_ORDER.indexOf(a);
      const ib = STARTER_ORDER.indexOf(b);
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
    });
    const pool = [...roster.roster];
    return ordered.map((slot) => {
      const index = pool.findIndex((p) => p.slot === slot);
      if (index === -1) return { slot, player: null };
      const [player] = pool.splice(index, 1);
      return { slot, player };
    });
  }, [roster]);

  const bench = useMemo(() => (roster ? roster.roster.filter((p) => p.slot === "BN") : []), [roster]);
  const isMyPick = draft?.status === "LIVE" && draft.onTheClockTeamId === league.myTeamId;
  const liveGames = slate.filter((g) => g.state === "in").length;

  const tabs: Array<[Tab, string]> = [
    ["live", "Live"],
    ["standings", "Standings"],
    ["roster", "Roster"],
    ["players", "Players"],
    ["waivers", "Waivers"],
    ["trades", "Trades"],
    ["draft", "Draft"],
  ];
  if (league.isCommissioner) tabs.push(["settings", "Settings"]);

  return (
    <main className="shell">
      <header className="app-head">
        <Link href="/dashboard">
          <Logo />
        </Link>
        <div className="user-chip">
          <span className={`live-indicator ${connected ? "on" : ""}`}>
            <span className={`dot ${connected ? "dot-live" : ""}`} />
            {connected ? "live feed" : "reconnecting"}
          </span>
          <span className="avatar">{(myTeam?.name ?? "F").slice(0, 1).toUpperCase()}</span>
        </div>
      </header>

      <div className="league-head">
        <Link className="back-link" href="/dashboard">
          ← all leagues
        </Link>
        <h2 style={{ marginLeft: 4 }}>{league.name}</h2>
        <span className="chip-code">{league.inviteCode}</span>
        <span className="pill">
          {league.teams.length}/{league.teamCount} teams
        </span>
        {league.draftStatus === "LIVE" && (
          <span className="pill pill-live">
            <span className="dot dot-live" /> draft live
          </span>
        )}
        <span style={{ flex: 1 }} />
        {myTeam && <span className="muted my-team" style={{ fontSize: 13 }}>{myTeam.name}</span>}
      </div>

      <section className="matchup-bar">
        {myMatchup ? (
          <>
            <div className="matchup-side">
              <span className="matchup-team">
                {myMatchup.homeTeamId === league.myTeamId ? "You" : myMatchup.homeName}
              </span>
              <span
                className={`matchup-score ${
                  myMatchup.homeScore >= myMatchup.awayScore ? "winning" : ""
                }`}
              >
                {myMatchup.homeScore.toFixed(1)}
              </span>
            </div>
            <div className="matchup-mid">
              <span>{myMatchup.status === "LIVE" ? "week in progress" : myMatchup.status.toLowerCase()}</span>
              <span className="pill">{draft?.status === "COMPLETE" ? "head to head" : "exhibition"}</span>
            </div>
            <div className="matchup-side right">
              <span className="matchup-team">
                {myMatchup.awayTeamId === league.myTeamId ? "You" : myMatchup.awayName}
              </span>
              <span
                className={`matchup-score ${
                  myMatchup.awayScore > myMatchup.homeScore ? "winning" : ""
                }`}
              >
                {myMatchup.awayScore.toFixed(1)}
              </span>
            </div>
          </>
        ) : (
          <>
            <div className="matchup-side">
              <span className="matchup-team">This week</span>
              <span className="matchup-score" style={{ fontSize: 24 }}>
                {leaderboard.find((r) => r.teamId === league.myTeamId)?.points.toFixed(1) ?? "0.0"}
              </span>
            </div>
            <div className="matchup-mid">
              <span>no matchup yet</span>
              <span className="pill">{league.draftStatus.toLowerCase()}</span>
            </div>
            <div className="matchup-side right">
              <span className="matchup-team">{liveGames ? `${liveGames} games live` : "tip-off soon"}</span>
              <span className="matchup-score" style={{ fontSize: 24, color: "var(--muted-2)" }}>
                —
              </span>
            </div>
          </>
        )}
      </section>

      <nav className="tabs">
        {tabs.map(([key, label]) => (
          <button
            key={key}
            className={`tab ${tab === key ? "active" : ""}`}
            onClick={() => setTab(key)}
          >
            {label}
            {key === "players" && <span className="count">{players.length}</span>}
          </button>
        ))}
      </nav>

      {tab === "live" && (
        <div className="two-col">
          <section className="card">
            <div className="panel-title">
              <h3>Week leaderboard</h3>
              <span className={`live-indicator ${connected ? "on" : ""}`}>
                <span className={`dot ${connected ? "dot-live" : ""}`} />
                {connected ? "streaming" : "polling"}
              </span>
            </div>
            <table className="table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Team</th>
                  <th className="num">Points</th>
                </tr>
              </thead>
              <tbody>
                {leaderboard.length === 0 && (
                  <tr>
                    <td colSpan={3}>
                      <div className="empty-state">Waiting for the first bucket.</div>
                    </td>
                  </tr>
                )}
                {leaderboard.map((row) => (
                  <tr key={row.teamId} className={row.teamId === league.myTeamId ? "me" : ""}>
                    <td className={`rank ${row.rank === 1 ? "top" : ""}`}>{row.rank}</td>
                    <td>
                      <div className="team-name">{row.name}</div>
                      <div className="team-owner">{row.owner}</div>
                    </td>
                    <td className="num">{row.points.toFixed(1)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          <section className="card">
            <div className="panel-title">
              <h3>Tonight</h3>
              <span className="pill">{slate.length} games</span>
            </div>
            {slate.length === 0 && <div className="empty-state">No games on the slate.</div>}
            {slate.map((game) => (
              <div className="slate-row" key={game.eventId}>
                <span className="slate-team">
                  <strong className="mono">{game.away.abbr}</strong> {game.away.score}
                </span>
                <span className="slate-mid">
                  {game.state === "in"
                    ? `Q${game.period} ${game.clock}`
                    : game.state === "post"
                      ? "final"
                      : game.detail}
                </span>
                <span className="slate-team away">
                  {game.home.score} <strong className="mono">{game.home.abbr}</strong>
                </span>
              </div>
            ))}
          </section>
        </div>
      )}

      {tab === "standings" && (
        <section className="card">
          <div className="panel-title">
            <h3>Season standings</h3>
            <span className="pill">final weeks only</span>
          </div>
          <table className="table">
            <thead>
              <tr>
                <th>#</th>
                <th>Team</th>
                <th className="num">W</th>
                <th className="num">L</th>
                <th className="num">PF</th>
                <th className="num">PA</th>
              </tr>
            </thead>
            <tbody>
              {standings.map((row, i) => (
                <tr key={row.teamId} className={row.teamId === league.myTeamId ? "me" : ""}>
                  <td className={`rank ${i === 0 ? "top" : ""}`}>{i + 1}</td>
                  <td>
                    <div className="team-name">{row.name}</div>
                    <div className="team-owner">{row.owner}</div>
                  </td>
                  <td className="num">{row.wins}</td>
                  <td className="num">{row.losses}</td>
                  <td className="num">{row.pointsFor.toFixed(1)}</td>
                  <td className="num">{row.pointsAgainst.toFixed(1)}</td>
                </tr>
              ))}
              {standings.length === 0 && (
                <tr>
                  <td colSpan={6}>
                    <div className="empty-state">No finished matchups yet.</div>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </section>
      )}

      {tab === "roster" && (
        <div className="two-col">
          <section className="card">
            <div className="panel-title">
              <h3>{roster?.team.name ?? "My roster"}</h3>
              <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <span className="pill">{roster?.week.label ?? "this week"}</span>
                <button className="btn btn-sm" onClick={autoLineup} disabled={busy || !roster}>
                  Auto set
                </button>
              </div>
            </div>
            {!roster && <div className="empty-state">Draft your team first.</div>}
            {roster &&
              starters.map(({ slot, player }, i) => (
                <div className={`slot-row ${player ? "" : "empty"}`} key={`${slot}-${i}`}>
                  <span className="slot-tag">{slot}</span>
                  {player ? (
                    <div className="player-cell">
                      {player.headshot && (
                        <img className="headshot" src={player.headshot} alt="" loading="lazy" />
                      )}
                      <div style={{ minWidth: 0 }}>
                        <div className="player-name">{player.name}</div>
                        <div className="player-meta">
                          {player.teamAbbr ?? "FA"} · {player.position}
                          {player.injured ? " · OUT" : ""}
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="player-cell">
                      <span className="player-name">Empty slot</span>
                    </div>
                  )}
                  {player ? (
                    <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                      <span className="player-points">{player.weekPoints.toFixed(1)}</span>
                      <select
                        className="slot-select"
                        value={player.slot}
                        onChange={(e) => changeSlot(player.id, e.target.value)}
                        disabled={busy}
                      >
                        {[
                          ...roster.league.rosterSlots.filter(
                            (s, idx, arr) => s !== "BN" && arr.indexOf(s) === idx && canFillSlot(s, player.position),
                          ),
                          "BN",
                        ].map((s) => (
                          <option value={s} key={s}>
                            {s}
                          </option>
                        ))}
                      </select>
                    </div>
                  ) : (
                    <span />
                  )}
                </div>
              ))}

            {bench.length > 0 && (
              <>
                <div className="bench-label">Bench</div>
                {bench.map((player) => (
                  <div className="slot-row" key={player.id}>
                    <span className="slot-tag">BN</span>
                    <div className="player-cell">
                      {player.headshot && (
                        <img className="headshot" src={player.headshot} alt="" loading="lazy" />
                      )}
                      <div style={{ minWidth: 0 }}>
                        <div className="player-name">{player.name}</div>
                        <div className="player-meta">
                          {player.teamAbbr ?? "FA"} · {player.position}
                        </div>
                      </div>
                    </div>
                    <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                      <span className="player-points zero">{player.weekPoints.toFixed(1)}</span>
                      <select
                        className="slot-select"
                        value="BN"
                        onChange={(e) => changeSlot(player.id, e.target.value)}
                        disabled={busy}
                      >
                        {[
                          ...(roster?.league.rosterSlots ?? []).filter(
                            (s, idx, arr) => s !== "BN" && arr.indexOf(s) === idx && canFillSlot(s, player.position),
                          ),
                          "BN",
                        ].map((s) => (
                          <option value={s} key={s}>
                            {s}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                ))}
              </>
            )}
          </section>

          <section className="card">
            <div className="panel-title">
              <h3>Scoring</h3>
              <span className="pill">points league</span>
            </div>
            <table className="table">
              <tbody>
                {Object.entries(league.scoring)
                  .sort(([a], [b]) => ruleRank(a) - ruleRank(b))
                  .map(([rule, value]) => (
                  <tr key={rule}>
                    <td>{RULE_NAMES[rule] ?? rule}</td>
                    <td className="num">
                      {value > 0 ? "+" : ""}
                      {value}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="card-pad muted" style={{ fontSize: 12.5 }}>
              Slots lock per player once their game tips off. Bench points do not count.
            </div>
          </section>
        </div>
      )}

      {tab === "players" && (
        <section className="card">
          <div className="filters">
            <input
              className="input"
              placeholder="Search players"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                void loadPlayers(e.target.value, position);
              }}
            />
            <div className="seg">
              {["", "G", "F", "C"].map((pos) => (
                <button
                  key={pos || "all"}
                  className={position === pos ? "on" : ""}
                  onClick={() => {
                    setPosition(pos);
                    void loadPlayers(query, pos);
                  }}
                >
                  {pos || "ALL"}
                </button>
              ))}
            </div>
          </div>
          {loadingPlayers && <div className="empty-state">Loading the wire…</div>}
          {!loadingPlayers && (
            <div className="scroll">
              <table className="table">
                <thead>
                  <tr>
                    <th>Player</th>
                    <th className="num">Week</th>
                    <th>Status</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {players.map((p) => (
                    <tr key={p.id}>
                      <td>
                        <div className="player-cell">
                          {p.headshot && <img className="headshot" src={p.headshot} alt="" loading="lazy" />}
                          <div style={{ minWidth: 0 }}>
                            <div className="player-name">{p.name}</div>
                            <div className="player-meta">
                              {p.teamAbbr ?? "FA"} · {p.position}
                              {p.injured ? " · OUT" : ""}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="num">{p.weekPoints.toFixed(1)}</td>
                      <td className="muted" style={{ fontSize: 12 }}>
                        {p.ownedByTeamName ?? "free agent"}
                      </td>
                      <td style={{ textAlign: "right" }}>
                        {p.ownedByTeamId === league.myTeamId ? (
                          <button
                            className="btn btn-danger btn-sm"
                            onClick={() => dropPlayer(p.id)}
                            disabled={busy}
                          >
                            Drop
                          </button>
                        ) : p.ownedByTeamId ? (
                          <span className="muted" style={{ fontSize: 11 }}>
                            taken
                          </span>
                        ) : p.waiverUntil && new Date(p.waiverUntil).getTime() > Date.now() ? (
                          <button className="btn btn-sm" onClick={() => setTab("waivers")} disabled={busy}>
                            Claim
                          </button>
                        ) : (
                          <button className="btn btn-sm" onClick={() => addPlayer(p.id)} disabled={busy}>
                            Add
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                  {players.length === 0 && (
                    <tr>
                      <td colSpan={4}>
                        <div className="empty-state">Nobody matches that search.</div>
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {tab === "draft" && (
        <div className="two-col">
          <section className="card">
            <div className="draft-clock">
              <div>
                <p className="eyebrow" style={{ marginBottom: 4 }}>
                  {draft?.status === "LIVE" ? "on the clock" : draft?.status === "COMPLETE" ? "draft complete" : "not started"}
                </p>
                <div className="on-clock">
                  {draft?.status === "LIVE" ? draft.onTheClockTeamName ?? "—" : league.name}
                </div>
              </div>
              <div style={{ textAlign: "right" }}>
                <div className="mono" style={{ fontSize: 20 }}>
                  {draft ? `${draft.currentPick}/${draft.totalPicks}` : `0/${league.rosterSlots.length * league.teams.length}`}
                </div>
                <div className="muted" style={{ fontSize: 11 }}>
                  picks made
                </div>
              </div>
              {isMyPick && <span className="pill pill-live">your pick</span>}
              {league.isCommissioner && league.draftStatus === "SETUP" && (
                <button className="btn btn-primary" onClick={startDraft} disabled={busy}>
                  Start draft
                </button>
              )}
            </div>

            <div className="pick-grid">
              {(draft?.picks ?? []).map((pick) => (
                <div className={`pick-card ${pick.teamId === league.myTeamId ? "mine" : ""}`} key={pick.pickNumber}>
                  <div className="pick-head">
                    <span>R{pick.round} · P{pick.pickNumber}</span>
                    <span>{pick.auto ? "auto" : "pick"}</span>
                  </div>
                  <div className="pick-player">{pick.playerName}</div>
                  <div className="player-meta">
                    {pick.playerTeam ?? "FA"} · {pick.playerPosition} · {pick.teamName}
                  </div>
                </div>
              ))}
            </div>
            {draft?.status === "SETUP" && (
              <div className="empty-state">
                {league.isCommissioner
                  ? "Start the draft when the group is in. Autopick covers the no-shows."
                  : "Waiting on the commissioner to start the draft."}
              </div>
            )}
          </section>

          <section className="card">
            <div className="panel-title">
              <h3>{isMyPick ? "Your board" : "Best available"}</h3>
              <span className="pill">{draft?.status ?? "setup"}</span>
            </div>
            <div className="scroll">
              <table className="table">
                <thead>
                  <tr>
                    <th>Player</th>
                    <th className="num">Week</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {players
                    .filter((p) => !p.ownedByTeamId)
                    .slice(0, 20)
                    .map((p) => (
                      <tr key={p.id}>
                        <td>
                          <div className="player-name" style={{ fontSize: 13 }}>
                            {p.name}
                          </div>
                          <div className="player-meta">
                            {p.teamAbbr ?? "FA"} · {p.position}
                          </div>
                        </td>
                        <td className="num">{p.weekPoints.toFixed(1)}</td>
                        <td style={{ textAlign: "right" }}>
                          <button
                            className="btn btn-sm"
                            onClick={() => makePick(p.id)}
                            disabled={!isMyPick || busy}
                          >
                            Draft
                          </button>
                        </td>
                      </tr>
                    ))}
                  {players.length === 0 && (
                    <tr>
                      <td colSpan={3}>
                        <div className="empty-state">No player pool yet. Give the catalog a minute.</div>
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {tab === "waivers" && (
        <WaiversTab
          league={league}
          roster={roster?.roster ?? []}
          token={token}
          notify={notify}
          onChanged={refreshRoster}
        />
      )}

      {tab === "trades" && (
        <TradesTab
          league={league}
          roster={roster?.roster ?? []}
          token={token}
          notify={notify}
          onChanged={refreshRoster}
        />
      )}

      {tab === "settings" && league.isCommissioner && (
        <CommissionerSettings league={league} token={token} notify={notify} onUpdated={setLeague} />
      )}

      {toast && <div className="toast">{toast}</div>}

      <footer className="footer">
        <span>{league.name}</span>
        <span>Invite code {league.inviteCode} · head-to-head points</span>
      </footer>
    </main>
  );
}

const RULE_ORDER = ["PTS", "REB", "AST", "STL", "BLK", "TPM", "TO", "DD", "TD"];

function ruleRank(rule: string): number {
  const i = RULE_ORDER.indexOf(rule);
  return i === -1 ? 99 : i;
}

const RULE_NAMES: Record<string, string> = {
  PTS: "Points",
  REB: "Rebounds",
  AST: "Assists",
  STL: "Steals",
  BLK: "Blocks",
  TO: "Turnovers",
  TPM: "Threes made",
  DD: "Double-double",
  TD: "Triple-double",
};
