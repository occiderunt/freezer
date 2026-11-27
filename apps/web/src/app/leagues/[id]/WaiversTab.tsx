"use client";

import { useCallback, useEffect, useState } from "react";
import type { LeagueDTO, RosterPlayerDTO, WaiverBoard } from "@freezer/shared";
import { apiClient } from "@/lib/api";

interface Props {
  league: LeagueDTO;
  roster: RosterPlayerDTO[];
  token: string;
  notify: (message: string) => void;
  onChanged: () => void;
}

export function WaiversTab({ league, roster, token, notify, onChanged }: Props) {
  const [board, setBoard] = useState<WaiverBoard | null>(null);
  const [claimFor, setClaimFor] = useState<string | null>(null);
  const [bid, setBid] = useState("1");
  const [dropId, setDropId] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setBoard(await apiClient<WaiverBoard>(`/leagues/${league.id}/waivers`, token));
    } catch {
      /* the panel shows a placeholder */
    }
  }, [league.id, token]);

  useEffect(() => {
    void load();
  }, [load]);

  const claiming = board?.onWaivers.find((p) => p.id === claimFor) ?? null;

  function openClaim(playerId: string, suggested: number) {
    setClaimFor(playerId);
    setBid(String(Math.max(1, Math.min(suggested, board?.faabRemaining ?? suggested))));
    setDropId("");
  }

  async function submitClaim() {
    if (!claimFor) return;
    setBusy(true);
    try {
      const next = await apiClient<WaiverBoard>(`/leagues/${league.id}/waivers/claims`, token, {
        method: "POST",
        body: JSON.stringify({
          playerId: claimFor,
          bid: Number(bid),
          dropPlayerId: dropId || null,
        }),
      });
      setBoard(next);
      setClaimFor(null);
      notify("Claim submitted. It settles on the next waiver sweep.");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not file that claim.");
    } finally {
      setBusy(false);
    }
  }

  async function cancelClaim(claimId: string) {
    setBusy(true);
    try {
      setBoard(
        await apiClient<WaiverBoard>(`/leagues/${league.id}/waivers/claims/${claimId}`, token, {
          method: "DELETE",
        }),
      );
      notify("Claim withdrawn.");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not withdraw that claim.");
    } finally {
      setBusy(false);
    }
  }

  async function settleNow() {
    setBusy(true);
    try {
      await apiClient(`/leagues/${league.id}/waivers/process`, token, { method: "POST" });
      await load();
      onChanged();
      notify("Waivers settled.");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not run the wire.");
    } finally {
      setBusy(false);
    }
  }

  if (!board) {
    return <div className="card empty-state">Loading the wire…</div>;
  }

  return (
    <div className="two-col">
      <section className="card">
        <div className="panel-title">
          <h3>On waivers</h3>
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <span className="pill">{board.onWaivers.length} available</span>
            {league.isCommissioner && (
              <button className="btn btn-sm" onClick={settleNow} disabled={busy}>
                Settle now
              </button>
            )}
          </div>
        </div>

        <div className="stat-strip">
          <div>
            <span>FAAB left</span>
            <strong>${board.faabRemaining}</strong>
          </div>
          <div>
            <span>Budget</span>
            <strong>${board.faabBudget}</strong>
          </div>
          <div>
            <span>Window</span>
            <strong>{board.waiverHours}h</strong>
          </div>
          <div>
            <span>Your claims</span>
            <strong>{board.myClaims.length}</strong>
          </div>
        </div>

        {claiming && (
          <div className="claim-box">
            <div className="panel-title" style={{ padding: "0 0 10px", borderBottom: 0 }}>
              <h3 style={{ fontSize: 14 }}>
                Claim {claiming.name} · {claiming.position} · {claiming.teamAbbr ?? "FA"}
              </h3>
              <button className="btn btn-sm" onClick={() => setClaimFor(null)} disabled={busy}>
                Close
              </button>
            </div>
            <div className="claim-fields">
              <label>
                <span>Bid</span>
                <input
                  className="input"
                  type="number"
                  min={0}
                  max={board.faabRemaining}
                  value={bid}
                  onChange={(e) => setBid(e.target.value)}
                />
              </label>
              <label>
                <span>Drop (optional)</span>
                <select className="input" value={dropId} onChange={(e) => setDropId(e.target.value)}>
                  <option value="">Nobody</option>
                  {roster.map((p) => (
                    <option value={p.id} key={p.id}>
                      {p.name} · {p.position}
                    </option>
                  ))}
                </select>
              </label>
              <button className="btn btn-primary" onClick={submitClaim} disabled={busy}>
                Submit claim
              </button>
            </div>
            <p className="muted" style={{ fontSize: 12, margin: "10px 0 0" }}>
              Highest bid wins when the wire settles. Ties go to the earlier claim. You only pay if you win.
            </p>
          </div>
        )}

        <div className="scroll">
          <table className="table">
            <thead>
              <tr>
                <th>Player</th>
                <th className="num">Week</th>
                <th>Clears</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {board.onWaivers.map((p) => (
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
                  <td className="mono" style={{ fontSize: 11, color: "var(--muted-2)" }}>
                    {timeLeft(p.waiverUntil)}
                  </td>
                  <td style={{ textAlign: "right" }}>
                    <button
                      className="btn btn-sm"
                      onClick={() => openClaim(p.id, Math.max(1, Math.round(p.weekPoints / 12)))}
                      disabled={busy}
                    >
                      Claim
                    </button>
                  </td>
                </tr>
              ))}
              {board.onWaivers.length === 0 && (
                <tr>
                  <td colSpan={4}>
                    <div className="empty-state">Nobody is on waivers. Free agents can be added straight from Players.</div>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <div style={{ display: "grid", gap: 16, alignContent: "start" }}>
        <section className="card">
          <div className="panel-title">
            <h3>Your claims</h3>
            <span className="pill">blind bids</span>
          </div>
          {board.myClaims.length === 0 && (
            <div className="empty-state">No claims in. Bid on someone above.</div>
          )}
          {board.myClaims.map((c) => (
            <div className="claim-row" key={c.id}>
              <div style={{ minWidth: 0 }}>
                <div className="player-name">{c.playerName}</div>
                <div className="player-meta">
                  {c.dropPlayerName ? `drop ${c.dropPlayerName}` : "no drop"}
                </div>
              </div>
              <span className="mono">${c.bid}</span>
              <button className="btn btn-sm" onClick={() => cancelClaim(c.id)} disabled={busy}>
                Withdraw
              </button>
            </div>
          ))}
        </section>

        <section className="card">
          <div className="panel-title">
            <h3>Recent results</h3>
            <span className="pill">league</span>
          </div>
          {board.recent.length === 0 && <div className="empty-state">Nothing settled yet.</div>}
          {board.recent.map((c) => (
            <div className="claim-row" key={c.id}>
              <div style={{ minWidth: 0 }}>
                <div className="player-name">{c.playerName}</div>
                <div className="player-meta">
                  {c.teamName} · ${c.bid}
                </div>
              </div>
              <span className={`status-tag ${c.status.toLowerCase()}`}>{c.status.toLowerCase()}</span>
            </div>
          ))}
        </section>
      </div>
    </div>
  );
}

function timeLeft(iso: string): string {
  const ms = new Date(iso).getTime() - Date.now();
  if (ms <= 0) return "open";
  const hours = Math.floor(ms / 3_600_000);
  if (hours >= 1) return `${hours}h`;
  return `${Math.max(1, Math.round(ms / 60_000))}m`;
}
