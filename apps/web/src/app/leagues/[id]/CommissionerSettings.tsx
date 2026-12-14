"use client";

import { useState } from "react";
import type { LeagueDTO } from "@freezer/shared";
import { apiClient } from "@/lib/api";

interface Props {
  league: LeagueDTO;
  token: string;
  notify: (message: string) => void;
  onUpdated: (league: LeagueDTO) => void;
}

const SLOT_ORDER = ["PG", "SG", "SF", "PF", "C", "G", "F", "UTIL", "BN", "IL"];

const RULE_ORDER = ["PTS", "REB", "AST", "STL", "BLK", "TPM", "TO", "DD", "TD"];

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

export function CommissionerSettings({ league, token, notify, onUpdated }: Props) {
  const [name, setName] = useState(league.name);
  const [rules, setRules] = useState<Record<string, number>>({ ...league.scoring });
  const [counts, setCounts] = useState<Record<string, number>>(() => countSlots(league.rosterSlots));
  const [faab, setFaab] = useState(String(league.faabBudget));
  const [waiverHours, setWaiverHours] = useState(String(league.waiverHours));
  const [vetoHours, setVetoHours] = useState(String(league.tradeVetoHours));
  const [busy, setBusy] = useState(false);

  const totalSlots = SLOT_ORDER.reduce((sum, slot) => sum + (counts[slot] ?? 0), 0);
  const starters = totalSlots - (counts.BN ?? 0) - (counts.IL ?? 0);

  async function save() {
    const slots: string[] = [];
    for (const slot of SLOT_ORDER) {
      for (let i = 0; i < (counts[slot] ?? 0); i++) slots.push(slot);
    }
    setBusy(true);
    try {
      const next = await apiClient<LeagueDTO>(`/leagues/${league.id}/settings`, token, {
        method: "PATCH",
        body: JSON.stringify({
          name,
          scoring: rules,
          rosterSlots: slots,
          faabBudget: Number(faab),
          waiverHours: Number(waiverHours),
          tradeVetoHours: Number(vetoHours),
        }),
      });
      onUpdated(next);
      notify("Settings saved. Prior weeks rescore from the stored box scores.");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not save those settings.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="two-col">
      <section className="card">
        <div className="panel-title">
          <h3>Scoring</h3>
          <span className="pill">points league</span>
        </div>
        <div className="settings-grid">
          {RULE_ORDER.filter((rule) => rule in league.scoring).map((rule) => (
            <label className="setting-row" key={rule}>
              <span>{RULE_NAMES[rule] ?? rule}</span>
              <input
                className="input mono"
                type="number"
                step="0.1"
                value={rules[rule] ?? 0}
                onChange={(e) => setRules({ ...rules, [rule]: Number(e.target.value) })}
              />
            </label>
          ))}
        </div>
        <div className="card-pad muted" style={{ fontSize: 12.5 }}>
          Changing a rule rescores the whole season from the stored box scores. Nothing is lost.
        </div>
      </section>

      <div style={{ display: "grid", gap: 16, alignContent: "start" }}>
        <section className="card">
          <div className="panel-title">
            <h3>League</h3>
            <span className="pill">{league.teamCount} teams</span>
          </div>
          <div className="settings-grid">
            <label className="setting-row wide">
              <span>Name</span>
              <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
            </label>
            <label className="setting-row">
              <span>FAAB budget</span>
              <input
                className="input mono"
                type="number"
                min={0}
                max={1000}
                value={faab}
                onChange={(e) => setFaab(e.target.value)}
              />
            </label>
            <label className="setting-row">
              <span>Waiver window (hours)</span>
              <input
                className="input mono"
                type="number"
                min={0}
                max={168}
                value={waiverHours}
                onChange={(e) => setWaiverHours(e.target.value)}
              />
            </label>
            <label className="setting-row">
              <span>Trade veto window (hours)</span>
              <input
                className="input mono"
                type="number"
                min={0}
                max={168}
                value={vetoHours}
                onChange={(e) => setVetoHours(e.target.value)}
              />
            </label>
          </div>
        </section>

        <section className="card">
          <div className="panel-title">
            <h3>Roster slots</h3>
            <span className="pill">
              {starters} starters · {counts.IL ?? 0} IL · {totalSlots} total
            </span>
          </div>
          <div className="settings-grid two">
            {SLOT_ORDER.map((slot) => (
              <label className="setting-row" key={slot}>
                <span className="mono">{slot}</span>
                <input
                  className="input mono"
                  type="number"
                  min={0}
                  max={slot === "BN" ? 15 : 4}
                  value={counts[slot] ?? 0}
                  onChange={(e) =>
                    setCounts({ ...counts, [slot]: Math.max(0, Number(e.target.value)) })
                  }
                />
              </label>
            ))}
          </div>
          <div className="card-pad muted" style={{ fontSize: 12.5 }}>
            Shrinking the roster below the fullest team is blocked until that team drops someone.
          </div>
        </section>

        <button className="btn btn-primary" onClick={save} disabled={busy}>
          {busy ? "Saving…" : "Save settings"}
        </button>
      </div>
    </div>
  );
}

function countSlots(slots: string[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const slot of SLOT_ORDER) counts[slot] = 0;
  for (const slot of slots) counts[slot] = (counts[slot] ?? 0) + 1;
  return counts;
}
