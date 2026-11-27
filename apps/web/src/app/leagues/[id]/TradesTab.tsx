"use client";

import { useCallback, useEffect, useState } from "react";
import type { LeagueDTO, RosterPlayerDTO, TradeDTO } from "@freezer/shared";
import { apiClient } from "@/lib/api";

interface Props {
  league: LeagueDTO;
  roster: RosterPlayerDTO[];
  token: string;
  notify: (message: string) => void;
  onChanged: () => void;
}

const MAX_SIDE = 3;

export function TradesTab({ league, roster, token, notify, onChanged }: Props) {
  const [trades, setTrades] = useState<TradeDTO[]>([]);
  const [partnerId, setPartnerId] = useState("");
  const [partnerRoster, setPartnerRoster] = useState<RosterPlayerDTO[]>([]);
  const [give, setGive] = useState<string[]>([]);
  const [get, setGet] = useState<string[]>([]);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);

  const load = useCallback(async () => {
    try {
      setTrades(await apiClient<TradeDTO[]>(`/leagues/${league.id}/trades`, token));
    } catch {
      /* panel stays on the placeholder */
    }
  }, [league.id, token]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!partnerId) {
      setPartnerRoster([]);
      return;
    }
    let cancelled = false;
    apiClient<{ roster: RosterPlayerDTO[] }>(`/teams/${partnerId}`, token)
      .then((data) => {
        if (!cancelled) setPartnerRoster(data.roster);
      })
      .catch(() => {
        if (!cancelled) setPartnerRoster([]);
      });
    return () => {
      cancelled = true;
    };
  }, [partnerId, token]);

  const others = league.teams.filter((t) => t.id !== league.myTeamId);

  function toggle(list: string[], setList: (next: string[]) => void, id: string) {
    if (list.includes(id)) {
      setList(list.filter((x) => x !== id));
      return;
    }
    if (list.length >= MAX_SIDE) {
      notify(`Trades top out at ${MAX_SIDE} players a side.`);
      return;
    }
    setList([...list, id]);
  }

  function resetForm() {
    setGive([]);
    setGet([]);
    setMessage("");
    setPartnerId("");
    setOpen(false);
  }

  async function propose() {
    if (!partnerId) {
      notify("Pick a team to trade with.");
      return;
    }
    if (!give.length && !get.length) {
      notify("Put at least one player on one side.");
      return;
    }
    setBusy(true);
    try {
      await apiClient<TradeDTO>(`/leagues/${league.id}/trades`, token, {
        method: "POST",
        body: JSON.stringify({ receivingTeamId: partnerId, givePlayerIds: give, getPlayerIds: get, message }),
      });
      await load();
      resetForm();
      notify("Offer sent. It sits for 48 hours.");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not send that offer.");
    } finally {
      setBusy(false);
    }
  }

  async function act(tradeId: string, action: "accept" | "reject" | "cancel" | "veto") {
    setBusy(true);
    try {
      const next = await apiClient<TradeDTO[]>(`/leagues/${league.id}/trades/${tradeId}/${action}`, token, {
        method: "POST",
      });
      setTrades(next);
      if (action === "accept" || action === "veto") onChanged();
      notify(
        action === "accept"
          ? league.tradeVetoHours > 0
            ? `Accepted. It clears in ${league.tradeVetoHours}h unless vetoed.`
            : "Accepted and executed."
          : action === "veto"
            ? "Trade vetoed."
            : action === "reject"
              ? "Offer declined."
              : "Offer pulled back.",
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : "That did not go through.");
    } finally {
      setBusy(false);
    }
  }

  const incoming = trades.filter((t) => t.incoming && t.status === "PENDING");
  const mine = trades.filter(
    (t) => t.mine && (t.status === "PENDING" || t.status === "ACCEPTED"),
  );
  const history = trades.filter((t) => !incoming.includes(t) && !mine.includes(t)).slice(0, 12);

  return (
    <div style={{ display: "grid", gap: 16 }}>
      <section className="card">
        <div className="panel-title">
          <h3>Trade desk</h3>
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <span className="pill">
              {league.tradeVetoHours}h veto window
            </span>
            <button className="btn btn-sm btn-primary" onClick={() => setOpen((v) => !v)} disabled={busy}>
              {open ? "Close" : "New offer"}
            </button>
          </div>
        </div>

        {open && (
          <div className="trade-builder">
            <div className="trade-top">
              <label>
                <span>Trade with</span>
                <select
                  className="input"
                  value={partnerId}
                  onChange={(e) => {
                    setPartnerId(e.target.value);
                    setGet([]);
                  }}
                >
                  <option value="">Pick a team</option>
                  {others.map((t) => (
                    <option value={t.id} key={t.id}>
                      {t.name} · {t.owner}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>Message (optional)</span>
                <input
                  className="input"
                  value={message}
                  maxLength={280}
                  placeholder="Why this helps them"
                  onChange={(e) => setMessage(e.target.value)}
                />
              </label>
            </div>

            <div className="trade-cols">
              <div>
                <div className="trade-col-head">
                  <span>You send</span>
                  <span className="mono">{give.length}/{MAX_SIDE}</span>
                </div>
                <div className="check-list">
                  {roster.map((p) => (
                    <label className={`check-row ${give.includes(p.id) ? "on" : ""}`} key={p.id}>
                      <input
                        type="checkbox"
                        checked={give.includes(p.id)}
                        onChange={() => toggle(give, setGive, p.id)}
                      />
                      <span className="player-name">{p.name}</span>
                      <span className="player-meta">
                        {p.position} · {p.weekPoints.toFixed(0)}
                      </span>
                    </label>
                  ))}
                  {roster.length === 0 && <div className="empty-state">Your roster is empty.</div>}
                </div>
              </div>

              <div>
                <div className="trade-col-head">
                  <span>You get</span>
                  <span className="mono">{get.length}/{MAX_SIDE}</span>
                </div>
                <div className="check-list">
                  {partnerRoster.map((p) => (
                    <label className={`check-row ${get.includes(p.id) ? "on" : ""}`} key={p.id}>
                      <input
                        type="checkbox"
                        checked={get.includes(p.id)}
                        onChange={() => toggle(get, setGet, p.id)}
                      />
                      <span className="player-name">{p.name}</span>
                      <span className="player-meta">
                        {p.position} · {p.weekPoints.toFixed(0)}
                      </span>
                    </label>
                  ))}
                  {partnerId && partnerRoster.length === 0 && (
                    <div className="empty-state">That roster did not load.</div>
                  )}
                  {!partnerId && <div className="empty-state">Pick a team first.</div>}
                </div>
              </div>
            </div>

            <div className="trade-foot">
              <p className="muted" style={{ fontSize: 12, margin: 0 }}>
                Uneven deals are allowed as long as neither roster goes over the limit.
              </p>
              <button className="btn btn-primary" onClick={propose} disabled={busy}>
                Send offer
              </button>
            </div>
          </div>
        )}
      </section>

      <section className="card">
        <div className="panel-title">
          <h3>Incoming</h3>
          <span className="pill">{incoming.length} open</span>
        </div>
        {incoming.length === 0 && <div className="empty-state">Nothing on the table right now.</div>}
        {incoming.map((t) => (
          <TradeCard
            key={t.id}
            trade={t}
            perspective="incoming"
            busy={busy}
            onAccept={() => act(t.id, "accept")}
            onReject={() => act(t.id, "reject")}
          />
        ))}
      </section>

      <section className="card">
        <div className="panel-title">
          <h3>Your offers</h3>
          <span className="pill">sent</span>
        </div>
        {mine.length === 0 && <div className="empty-state">You have no offers out.</div>}
        {mine.map((t) => (
          <TradeCard
            key={t.id}
            trade={t}
            perspective="outgoing"
            busy={busy}
            onCancel={() => act(t.id, "cancel")}
            onVeto={t.canVeto ? () => act(t.id, "veto") : undefined}
          />
        ))}
      </section>

      <section className="card">
        <div className="panel-title">
          <h3>League activity</h3>
          <span className="pill">recent</span>
        </div>
        {history.length === 0 && <div className="empty-state">No other trades yet.</div>}
        {history.map((t) => (
          <TradeCard key={t.id} trade={t} perspective="league" busy={busy} onVeto={t.canVeto ? () => act(t.id, "veto") : undefined} />
        ))}
      </section>
    </div>
  );
}

function TradeCard({
  trade,
  perspective,
  busy,
  onAccept,
  onReject,
  onCancel,
  onVeto,
}: {
  trade: TradeDTO;
  perspective: "incoming" | "outgoing" | "league";
  busy: boolean;
  onAccept?: () => void;
  onReject?: () => void;
  onCancel?: () => void;
  onVeto?: () => void;
}) {
  const fromProposer = trade.items.filter((i) => i.fromTeamId === trade.proposingTeamId);
  const fromReceiver = trade.items.filter((i) => i.fromTeamId === trade.receivingTeamId);

  return (
    <div className="trade-card">
      <div className="trade-head">
        <div>
          <div className="player-name" style={{ fontSize: 13 }}>
            {trade.proposingTeamName} → {trade.receivingTeamName}
          </div>
          <div className="player-meta">
            {perspective === "incoming"
              ? "they want a deal"
              : new Date(trade.createdAt).toLocaleDateString()}
          </div>
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <span className={`status-tag ${trade.status.toLowerCase()}`}>{trade.status.toLowerCase()}</span>
          {trade.status === "PENDING" && (
            <span className="mono" style={{ fontSize: 10.5, color: "var(--muted-2)" }}>
              {countdown(trade.expiresAt)}
            </span>
          )}
          {trade.status === "ACCEPTED" && trade.executeAt && (
            <span className="mono" style={{ fontSize: 10.5, color: "var(--live)" }}>
              clears {countdown(trade.executeAt)}
            </span>
          )}
        </div>
      </div>

      <div className="trade-sides">
        <div>
          <div className="player-meta">{trade.proposingTeamName} sends</div>
          {fromProposer.map((i) => (
            <div className="trade-player" key={i.playerId}>
              {i.headshot && <img className="headshot" src={i.headshot} alt="" loading="lazy" />}
              <span className="player-name">{i.playerName}</span>
              <span className="player-meta">{i.playerPosition}</span>
            </div>
          ))}
          {fromProposer.length === 0 && <div className="player-meta">nothing</div>}
        </div>
        <div>
          <div className="player-meta">{trade.receivingTeamName} sends</div>
          {fromReceiver.map((i) => (
            <div className="trade-player" key={i.playerId}>
              {i.headshot && <img className="headshot" src={i.headshot} alt="" loading="lazy" />}
              <span className="player-name">{i.playerName}</span>
              <span className="player-meta">{i.playerPosition}</span>
            </div>
          ))}
          {fromReceiver.length === 0 && <div className="player-meta">nothing</div>}
        </div>
      </div>

      {trade.message && <div className="trade-note">“{trade.message}”</div>}

      <div className="trade-actions">
        {onAccept && (
          <button className="btn btn-sm btn-primary" onClick={onAccept} disabled={busy}>
            Accept
          </button>
        )}
        {onReject && (
          <button className="btn btn-sm" onClick={onReject} disabled={busy}>
            Decline
          </button>
        )}
        {onCancel && (
          <button className="btn btn-sm" onClick={onCancel} disabled={busy}>
            Pull offer
          </button>
        )}
        {onVeto && (
          <button className="btn btn-sm btn-danger" onClick={onVeto} disabled={busy}>
            Veto
          </button>
        )}
      </div>
    </div>
  );
}

function countdown(iso: string): string {
  const ms = new Date(iso).getTime() - Date.now();
  if (ms <= 0) return "now";
  const hours = Math.floor(ms / 3_600_000);
  if (hours >= 1) return `${hours}h`;
  return `${Math.max(1, Math.round(ms / 60_000))}m`;
}
