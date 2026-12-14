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
  type PlayerSearchResult,
  type PlayerSearchRow,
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

interface PlayerDetail {
  id: string;
  name: string;
  teamAbbr: string | null;
  position: string;
  rawPosition: string;
  headshot: string | null;
  injured: boolean;
  weekPoints: number;
  gamesPlayed: number;
  log: Array<{
    eventId: string;
    gameDate: string;
    opponent: string | null;
    fantasyPoints: number;
    minutes: number;
    stats: Record<string, number>;
  }>;
}

interface PlayersMeta {
  total: number;
  offset: number;
  limit: number;
  availableCount: number;
  totalCount: number;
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
const PLAYER_PAGE_SIZE = 50;

export function LeagueView({ initialLeague, token }: { initialLeague: LeagueDTO; token: string }) {
  const [league, setLeague] = useState<LeagueDTO>(initialLeague);
  const [tab, setTab] = useState<Tab>(initialLeague.draftStatus === "SETUP" ? "roster" : "live");
  const [leaderboard, setLeaderboard] = useState<LeaderboardRow[]>([]);
  const [matchups, setMatchups] = useState<MatchupDTO[]>([]);
  const [standings, setStandings] = useState<StandingsRow[]>([]);
  const [roster, setRoster] = useState<RosterResponse | null>(null);
  const [draft, setDraft] = useState<DraftState | null>(null);
  const [slate, setSlate] = useState<GameScore[]>([]);
  const [players, setPlayers] = useState<PlayerSearchRow[]>([]);
  const [playersMeta, setPlayersMeta] = useState<PlayersMeta>({
    total: 0,
    offset: 0,
    limit: PLAYER_PAGE_SIZE,
    availableCount: 0,
    totalCount: 0,
  });
  const [query, setQuery] = useState("");
  const [position, setPosition] = useState("");
  const [playerStatus, setPlayerStatus] = useState("all");
  const [playerSort, setPlayerSort] = useState("points");
  const [playerDir, setPlayerDir] = useState("desc");
  const [playersOffset, setPlayersOffset] = useState(0);
  const [playersVersion, setPlayersVersion] = useState(0);
  const [draftPlayers, setDraftPlayers] = useState<PlayerSearchRow[]>([]);
  const [draftQuery, setDraftQuery] = useState("");
  const [draftVersion, setDraftVersion] = useState(0);
  const [draftLoading, setDraftLoading] = useState(false);
  const [detail, setDetail] = useState<PlayerDetail | null>(null);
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

  const fetchPlayers = useCallback(
    async (
      q: string,
      pos: string,
      status: string,
      sort: string,
      dir: string,
      offset: number,
    ) => {
      setLoadingPlayers(true);
      try {
        const params = new URLSearchParams({
          leagueId: league.id,
          limit: String(PLAYER_PAGE_SIZE),
          offset: String(offset),
          status,
          sort,
          dir,
        });
        if (q) params.set("q", q);
        if (pos) params.set("position", pos);
        const res = await apiClient<PlayerSearchResult>(`/players?${params.toString()}`, token);
        setPlayers(res.players);
        setPlayersMeta({
          total: res.total,
          offset: res.offset,
          limit: res.limit,
          availableCount: res.availableCount,
          totalCount: res.totalCount,
        });
      } catch {
        setPlayers([]);
      } finally {
        setLoadingPlayers(false);
      }
    },
    [league.id, token],
  );

  const loadDraftPlayers = useCallback(
    async (q: string) => {
      setDraftLoading(true);
      try {
        const params = new URLSearchParams({
          leagueId: league.id,
          limit: "60",
          status: "available",
          sort: "points",
          dir: "desc",
        });
        if (q) params.set("q", q);
        const res = await apiClient<PlayerSearchResult>(`/players?${params.toString()}`, token);
        setDraftPlayers(res.players);
      } catch {
        setDraftPlayers([]);
      } finally {
        setDraftLoading(false);
      }
    },
    [league.id, token],
  );

  useEffect(() => {
    void loadBoard();
    void loadRoster();
    void loadDraft();
    void loadSlate();
  }, [loadBoard, loadRoster, loadDraft, loadSlate]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void fetchPlayers(query, position, playerStatus, playerSort, playerDir, playersOffset);
    }, 120);
    return () => window.clearTimeout(timer);
  }, [query, position, playerStatus, playerSort, playerDir, playersOffset, playersVersion, fetchPlayers]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadDraftPlayers(draftQuery);
    }, 120);
    return () => window.clearTimeout(timer);
  }, [draftQuery, draftVersion, loadDraftPlayers]);

  const refreshRoster = useCallback(() => {
    void loadRoster();
    setPlayersVersion((v) => v + 1);
    setDraftVersion((v) => v + 1);
  }, [loadRoster]);

  async function openPlayer(playerId: string) {
    try {
      setDetail(await apiClient<PlayerDetail>(`/players/${playerId}`, token));
    } catch {
      notify("Could not load that player.");
    }
  }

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
      setDraftVersion((v) => v + 1);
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
    const occupant =
      nextSlot === "BN" || nextSlot === "IL"
        ? undefined
        : rows.find((r) => r.slot === nextSlot && r.id !== playerId);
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
      setPlayersVersion((v) => v + 1);
      setDraftVersion((v) => v + 1);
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
      setPlayersVersion((v) => v + 1);
      setDraftVersion((v) => v + 1);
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
      setPlayersVersion((v) => v + 1);
      setDraftVersion((v) => v + 1);
    } catch (err) {
      notify(err instanceof Error ? err.message : "That pick did not go through.");
    } finally {
      setBusy(false);
    }
  }

  const starters = useMemo(() => {
    if (!roster) return [] as Array<{ slot: string; player: RosterPlayerDTO | null }>;
    const slots = roster.league.rosterSlots.filter((s) => s !== "BN" && s !== "IL");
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

  const ilRows = useMemo(() => {
    if (!roster) return [] as Array<{ slot: string; player: RosterPlayerDTO | null }>;
    const slots = roster.league.rosterSlots.filter((s) => s === "IL");
    const pool = roster.roster.filter((p) => p.slot === "IL");
    return slots.map((slot, index) => ({ slot, player: pool[index] ?? null }));
  }, [roster]);

  const draftSlotCount = league.rosterSlots.filter((s) => s !== "BN" && s !== "IL").length;
  const isMyPick = draft?.status === "LIVE" && draft.onTheClockTeamId === league.myTeamId;
  const liveGames = slate.filter((g) => g.state === "in").length;
  const totalPages = Math.max(1, Math.ceil(playersMeta.total / Math.max(1, playersMeta.limit)));
  const currentPage = Math.floor(playersMeta.offset / Math.max(1, playersMeta.limit)) + 1;
  const rangeStart = playersMeta.total === 0 ? 0 : playersMeta.offset + 1;
  const rangeEnd = Math.min(playersMeta.offset + playersMeta.limit, playersMeta.total);

  function slotOptions(player: RosterPlayerDTO): string[] {
    const slots = roster?.league.rosterSlots ?? [];
    const out: string[] = [];
    for (const slot of slots) {
      if (out.includes(slot)) continue;
      if (slot === "IL") {
        if (player.injured || player.slot === "IL") out.push(slot);
      } else if (canFillSlot(slot, player.position, player.injured)) {
        out.push(slot);
      }
    }
    if (!out.includes(player.slot)) out.push(player.slot);
    return out;
  }

  function rosterRow(player: RosterPlayerDTO | null, slot: string, key: string, emptyLabel = "Empty slot") {
    if (!player) {
      return (
        <div className="slot-row empty" key={key}>
          <span className="slot-tag">{slot}</span>
          <div className="player-cell">
            <span className="player-name">{emptyLabel}</span>
          </div>
          <span />
        </div>
      );
    }
    const nonScoring = slot === "BN" || slot === "IL";
    return (
      <div className="slot-row" key={key}>
        <span className="slot-tag">{slot}</span>
        <div className="player-cell">
          {player.headshot && <img className="headshot" src={player.headshot} alt="" loading="lazy" />}
          <div style={{ minWidth: 0 }}>
            <div className="player-name">{player.name}</div>
            <div className="player-meta">
              {player.teamAbbr ?? "FA"} · {player.position}
              {player.injured ? " · OUT" : ""}
              {player.locked ? " · locked" : ""}
            </div>
          </div>
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <span className={`player-points ${nonScoring ? "zero" : ""}`}>
            {nonScoring ? "0.0" : player.weekPoints.toFixed(1)}
          </span>
          <select
            className="slot-select"
            value={player.slot}
            onChange={(e) => changeSlot(player.id, e.target.value)}
            disabled={busy || player.locked}
            title={player.locked ? "Locked: their game already started today." : undefined}
          >
            {slotOptions(player).map((s) => (
              <option value={s} key={s}>
                {s}
              </option>
            ))}
          </select>
        </div>
      </div>
    );
  }

  function sortPlayers(field: string) {
    setPlayersOffset(0);
    if (playerSort === field) {
      setPlayerDir((d) => (d === "desc" ? "asc" : "desc"));
    } else {
      setPlayerSort(field);
      setPlayerDir(field === "name" || field === "position" ? "asc" : "desc");
    }
  }

  function sortIndicator(field: string): string {
    if (playerSort !== field) return "";
    return playerDir === "asc" ? " ↑" : " ↓";
  }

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
            {key === "players" && <span className="count">{playersMeta.totalCount}</span>}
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
              starters.map(({ slot, player }, i) => rosterRow(player, slot, `${slot}-${i}`))}

            {bench.length > 0 && (
              <>
                <div className="bench-label">Bench</div>
                {bench.map((player) => rosterRow(player, "BN", player.id))}
              </>
            )}

            {roster && ilRows.length > 0 && (
              <>
                <div className="bench-label">
                  Injured List · {ilRows.filter((r) => r.player).length}/{ilRows.length}
                </div>
                {ilRows.map(({ slot, player }, i) =>
                  rosterRow(player, slot, `il-${i}`, "Empty IL slot"),
                )}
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
              Slots lock per player once their game tips off. Bench and IL points do not count. Only
              injured players can fill an IL slot.
            </div>
          </section>
        </div>
      )}

      {tab === "players" && (
        <section className="card">
          <div className="panel-title">
            <h3>Player pool</h3>
            <span className="pill">
              {playersMeta.totalCount} players · {playersMeta.availableCount} free agents
            </span>
          </div>
          <div className="filters">
            <input
              className="input"
              placeholder="Search players"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPlayersOffset(0);
              }}
            />
            <div className="seg">
              {["", "G", "F", "C"].map((pos) => (
                <button
                  key={pos || "all"}
                  className={position === pos ? "on" : ""}
                  onClick={() => {
                    setPosition(pos);
                    setPlayersOffset(0);
                  }}
                >
                  {pos || "ALL"}
                </button>
              ))}
            </div>
          </div>
          <div className="filters subfilters">
            <div className="seg">
              {[
                ["all", "All players"],
                ["available", "Free agents"],
                ["mine", "My roster"],
              ].map(([key, label]) => (
                <button
                  key={key}
                  className={playerStatus === key ? "on" : ""}
                  onClick={() => {
                    setPlayerStatus(key);
                    setPlayersOffset(0);
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
            <span className="muted pool-count">
              Showing {rangeStart}–{rangeEnd} of {playersMeta.total}
            </span>
          </div>
          {loadingPlayers && players.length === 0 && (
            <div className="empty-state">Loading the player pool…</div>
          )}
          {(!loadingPlayers || players.length > 0) && (
            <div className="scroll">
              <table className="table">
                <thead>
                  <tr>
                    <th>
                      <button className="th-sort" onClick={() => sortPlayers("name")}>
                        Player{sortIndicator("name")}
                      </button>
                    </th>
                    <th className="num">
                      <button className="th-sort" onClick={() => sortPlayers("points")}>
                        Week{sortIndicator("points")}
                      </button>
                    </th>
                    <th className="num">
                      <button className="th-sort" onClick={() => sortPlayers("games")}>
                        GP{sortIndicator("games")}
                      </button>
                    </th>
                    <th>Status</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {players.map((p) => {
                    const onWaivers =
                      !p.ownedByTeamId &&
                      p.waiverUntil !== null &&
                      new Date(p.waiverUntil).getTime() > Date.now();
                    return (
                      <tr key={p.id}>
                        <td>
                          <div className="player-cell">
                            {p.headshot && <img className="headshot" src={p.headshot} alt="" loading="lazy" />}
                            <div style={{ minWidth: 0 }}>
                              <button className="player-link" onClick={() => void openPlayer(p.id)}>
                                {p.name}
                              </button>
                              <div className="player-meta">
                                {p.teamAbbr ?? "FA"} · {p.position}
                                {p.injured ? " · OUT" : ""}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="num">{p.weekPoints.toFixed(1)}</td>
                        <td className="num">{p.gamesPlayed}</td>
                        <td style={{ fontSize: 12 }}>
                          {p.isMine ? (
                            <span className="status-pill mine">My roster</span>
                          ) : p.ownedByTeamName ? (
                            <span className="muted">{p.ownedByTeamName}</span>
                          ) : onWaivers ? (
                            <span className="status-pill waivers">Waivers</span>
                          ) : (
                            <span className="status-pill fa">Free agent</span>
                          )}
                        </td>
                        <td style={{ textAlign: "right" }}>
                          {p.isMine ? (
                            <button
                              className="btn btn-danger btn-sm"
                              onClick={() => void dropPlayer(p.id)}
                              disabled={busy}
                            >
                              Drop
                            </button>
                          ) : p.ownedByTeamId ? (
                            <span className="muted" style={{ fontSize: 11 }}>
                              owned
                            </span>
                          ) : onWaivers ? (
                            <button className="btn btn-sm" onClick={() => setTab("waivers")} disabled={busy}>
                              Claim
                            </button>
                          ) : (
                            <button
                              className="btn btn-sm"
                              onClick={() => void addPlayer(p.id)}
                              disabled={busy || !league.myTeamId}
                            >
                              Add
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                  {players.length === 0 && !loadingPlayers && (
                    <tr>
                      <td colSpan={5}>
                        <div className="empty-state">Nobody matches those filters.</div>
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
          <div className="pager">
            <button
              className="btn btn-sm"
              disabled={playersMeta.offset <= 0 || loadingPlayers}
              onClick={() => setPlayersOffset(Math.max(0, playersMeta.offset - playersMeta.limit))}
            >
              ← Prev
            </button>
            <span className="muted mono">
              Page {currentPage} of {totalPages}
            </span>
            <button
              className="btn btn-sm"
              disabled={playersMeta.offset + playersMeta.limit >= playersMeta.total || loadingPlayers}
              onClick={() => setPlayersOffset(playersMeta.offset + playersMeta.limit)}
            >
              Next →
            </button>
          </div>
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
                  {draft ? `${draft.currentPick}/${draft.totalPicks}` : `0/${draftSlotCount * league.teams.length}`}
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
            <div className="filters" style={{ paddingTop: 0, borderBottom: "1px solid var(--line-soft)" }}>
              <input
                className="input"
                placeholder="Search the draft board"
                value={draftQuery}
                onChange={(e) => setDraftQuery(e.target.value)}
              />
            </div>
            {draftLoading && draftPlayers.length === 0 && (
              <div className="empty-state">Loading available players…</div>
            )}
            {(!draftLoading || draftPlayers.length > 0) && (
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
                    {draftPlayers
                      .filter((p) => !p.ownedByTeamId)
                      .slice(0, 40)
                      .map((p) => (
                        <tr key={p.id}>
                          <td>
                            <div className="player-name" style={{ fontSize: 13 }}>
                              {p.name}
                            </div>
                            <div className="player-meta">
                              {p.teamAbbr ?? "FA"} · {p.position}
                              {p.injured ? " · OUT" : ""}
                            </div>
                          </td>
                          <td className="num">{p.weekPoints.toFixed(1)}</td>
                          <td style={{ textAlign: "right" }}>
                            <button
                              className="btn btn-sm"
                              onClick={() => void makePick(p.id)}
                              disabled={!isMyPick || busy}
                            >
                              Draft
                            </button>
                          </td>
                        </tr>
                      ))}
                    {draftPlayers.length === 0 && !draftLoading && (
                      <tr>
                        <td colSpan={3}>
                          <div className="empty-state">No available players match that search.</div>
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            )}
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
        <CommissionerSettings
          league={league}
          token={token}
          notify={notify}
          onUpdated={(next) => {
            setLeague(next);
            void loadRoster();
          }}
        />
      )}

      {detail && (
        <div className="modal-backdrop" onClick={() => setDetail(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <div className="player-cell">
                {detail.headshot && <img className="headshot" src={detail.headshot} alt="" />}
                <div>
                  <h3 style={{ margin: 0 }}>{detail.name}</h3>
                  <div className="player-meta">
                    {detail.teamAbbr ?? "FA"} · {detail.rawPosition} ({detail.position})
                    {detail.injured ? " · OUT" : ""}
                  </div>
                </div>
              </div>
              <button className="btn btn-sm" onClick={() => setDetail(null)}>
                Close
              </button>
            </div>
            <div className="modal-stats">
              <div>
                <span className="muted">Week points</span>
                <strong className="mono">{detail.weekPoints.toFixed(1)}</strong>
              </div>
              <div>
                <span className="muted">Games this week</span>
                <strong className="mono">{detail.gamesPlayed}</strong>
              </div>
            </div>
            <div className="scroll" style={{ maxHeight: 340 }}>
              <table className="table">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Opp</th>
                    <th className="num">MIN</th>
                    <th className="num">PTS</th>
                    <th className="num">REB</th>
                    <th className="num">AST</th>
                    <th className="num">FP</th>
                  </tr>
                </thead>
                <tbody>
                  {detail.log.map((row) => (
                    <tr key={row.eventId}>
                      <td className="mono" style={{ fontSize: 11.5 }}>
                        {row.gameDate.slice(0, 10)}
                      </td>
                      <td>{row.opponent ?? "—"}</td>
                      <td className="num">{Math.round(row.minutes ?? 0)}</td>
                      <td className="num">{Math.round(row.stats?.pts ?? 0)}</td>
                      <td className="num">{Math.round(row.stats?.reb ?? 0)}</td>
                      <td className="num">{Math.round(row.stats?.ast ?? 0)}</td>
                      <td className="num">{row.fantasyPoints.toFixed(1)}</td>
                    </tr>
                  ))}
                  {detail.log.length === 0 && (
                    <tr>
                      <td colSpan={7}>
                        <div className="empty-state">No box scores logged yet.</div>
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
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
