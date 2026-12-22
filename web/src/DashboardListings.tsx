import React, { useState, useMemo, useEffect } from "react";
import { Clock3, MapPin, ChevronDown } from "lucide-react";
import { FEATURES, fit, probability } from "./lib/outcome-model";
import outcomes from "./lib/practice-outcomes.json";
import "./dashboard-listings.css";

import { browserSupabase } from "./lib/supabase";
import type { Role } from "./lib/api";
import type { Features } from "./lib/outcome-model";
type Option = {
  name: string;
  capacity: number;
  features: Features;
  km: number;
};
type Listing = {
  id: number;
  state: number;
  assigned: string | null;
  start: string;
  title: string;
  donor: string;
  area: string;
  portions: number;
  options: Option[];
  history: { at: string; role: string; stage: number }[];
};
const owners = [
  "admin",
  "admin",
  "recipient",
  "recipient",
  "donor",
  "recipient",
  "donor",
];
const stages = [
  "Awaiting approval",
  "Approved",
  "Matched",
  "Accepted",
  "Pickup scheduled",
  "In transit",
  "Delivered",
  "Completed",
  "Declined",
  "Expired",
  "Rejected",
  "Cancelled",
  "Withdrawn",
];
const steps = [
  "Approve",
  "Find match",
  "Accept",
  "Schedule pickup",
  "Confirm pickup",
  "Mark delivered",
  "Complete",
];
const base = outcomes.map((v) => ({ x: v.slice(0, 5), y: v[5] as 0 | 1 }));

export default function DashboardListings({
  role,
  children,
  refresh,
}: {
  role: Role;
  children: React.ReactNode;
  refresh: number;
}) {
  const [query, setQuery] = useState(""),
    [filter, setFilter] = useState(-1),
    [limit, setLimit] = useState(12);
  const [seed, setSeed] = useState<Listing[]>([]),
    [pending, setPending] = useState(false),
    [error, setError] = useState(""),
    [retry, setRetry] = useState(0);
  const [message, setMessage] = useState("");
  useEffect(() => {
    let active = true;
    let running = false;
    async function load() {
      if (running || document.hidden) return;
      running = true;
      try {
        const { data, error } = await browserSupabase()
          .from("practice_donations")
          .select("*")
          .order("id");
        if (error || !data?.length) throw Error();
        if (active)
          setSeed(
            data.map((d) => ({
              ...d.listing,
              id: d.id,
              state: d.stage,
              assigned: d.partner,
              start: d.pickup_start,
              history: d.history,
            })),
          );
      } catch {
        if (active)
          setError("Unable to refresh the shared listings. Please retry.");
      } finally {
        running = false;
      }
    }
    void load();
    const timer = setInterval(load, 30000);
    window.addEventListener("focus", load);
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener("focus", load);
    };
  }, [refresh, retry]);
  const samples = useMemo(
    () =>
      base.concat(
        seed.flatMap((d) => {
          const picked = d.options.find((o) => o.name === d.assigned);
          if (!picked || ![7, 8].includes(d.state)) return [];
          return [
            {
              x: FEATURES.map((f) => picked.features[f]),
              y: d.state === 7 ? (1 as const) : (0 as const),
            },
          ];
        }),
      ),
    [seed],
  );
  const model = useMemo(() => fit(samples), [samples]);
  const rows = seed.map((d) => {
    const state = d.state;
    const ranking = d.options
      .map((o) => ({
        ...o,
        score: probability(o.features, model.weights, model.bias),
      }))
      .sort((a, b) => b.score - a.score);
    const partner = ranking.find((o) => d.assigned === o.name) || ranking[0];
    return { ...d, state, partner, ranking };
  });
  useEffect(() => {
    const matches = () => {
      setFilter(2);
      setQuery("");
      setLimit(12);
      document
        .querySelector(".activity-tools")
        ?.scrollIntoView({ block: "center" });
    };
    window.addEventListener("show-matches", matches);
    return () => window.removeEventListener("show-matches", matches);
  }, []);
  const codes = [
    "created",
    "pending",
    "matched",
    "accepted",
    "pickup_scheduled",
    "picked_up",
    "delivered",
    "completed",
    "declined",
    "expired",
    "rejected",
    "cancelled",
    "withdrawn",
  ];
  const actual = React.Children.toArray(children)
    .filter(React.isValidElement)
    .map((element) => {
      const d = (element.props as { d: import("./lib/api").Donation }).d;
      return {
        element,
        state: codes.indexOf(d.status),
        text: [d.title, d.id, d.address, d.category, d.donor]
          .join(" ")
          .toLowerCase(),
      };
    });
  const visible = actual.filter(
    (x) =>
      (filter === -1 || x.state === filter) &&
      x.text.includes(query.trim().toLowerCase()),
  );
  const shown = rows.filter(
    (r) =>
      (filter < 0 || r.state === filter) &&
      [r.title, r.area, r.donor, r.partner.name, "CP-" + (4201 + r.id)]
        .join(" ")
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  );

  async function advance(row: (typeof rows)[number], stage: number) {
    setPending(true);
    setError("");
    setMessage("");
    try {
      const { data, error } = await browserSupabase()
        .from("practice_donations")
        .update(
          stage === 2 ? { stage, partner: row.ranking[0].name } : { stage },
        )
        .eq("id", row.id)
        .eq("stage", row.state)
        .select("stage,partner,history")
        .single();
      if (error || !data) throw Error();
      setSeed((items) =>
        items.map((item) =>
          item.id === row.id
            ? {
                ...item,
                state: data.stage,
                assigned: data.partner,
                history: data.history,
              }
            : item,
        ),
      );
      setMessage("CP-" + (4201 + row.id) + " · " + stages[stage] + " · Saved");
      if (filter !== -1) setFilter(stage);
    } catch {
      setError(
        "Could not save this change. Check your role and verification, then refresh the listing.",
      );
    } finally {
      setPending(false);
      setRetry((v) => v + 1);
    }
  }
  return (
    <section className="activity-board">
      <p className="activity-note">
        Totals include CP-numbered simulations. Actions on those records update
        the workflow without arranging a physical pickup.
      </p>
      {error && (
        <p className="notice" role="alert">
          {error}{" "}
          <button
            onClick={() => {
              setError("");
              setRetry((v) => v + 1);
            }}
          >
            Retry
          </button>
        </p>
      )}
      {message && (
        <p role="status" className="notice success-notice">
          {message}
        </p>
      )}
      {!seed.length && !error && <p>Loading donations…</p>}
      <div className="activity-totals">
        {[
          [
            role === "donor"
              ? "My donations"
              : role === "recipient"
                ? "Matches and tasks"
                : "All donations",
            -1,
          ],
          ["Awaiting approval", 0],
          [
            role === "recipient" ? "Matched" : "Pickup scheduled",
            role === "recipient" ? 2 : 4,
          ],
          ["Completed", 7],
        ].map(([label, value]) => (
          <button
            key={label}
            aria-pressed={filter === value}
            onClick={() => {
              setFilter(Number(value));
              setLimit(12);
            }}
          >
            {label}
            <strong>
              {
                [...rows, ...actual].filter(
                  (r) => value === -1 || r.state === value,
                ).length
              }
            </strong>
          </button>
        ))}
      </div>
      <div className="activity-tools">
        <input
          type="search"
          aria-label="Search listings"
          placeholder="Search food, locations or donors"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setLimit(12);
          }}
        />
        <select
          aria-label="Donation stage"
          value={filter}
          onChange={(e) => {
            setFilter(Number(e.target.value));
            setLimit(12);
          }}
        >
          <option value={-1}>All stages</option>
          {stages.map((s, i) =>
            i > 10 && !actual.some((x) => x.state === i) ? null : (
              <option key={s} value={i}>
                {s}
              </option>
            ),
          )}
        </select>
        <span>{shown.length + visible.length} listings</span>
      </div>
      <details className="activity-model">
        <summary>Match model · {samples.length} training outcomes</summary>
        <p>
          Logistic regression ranks partners with enough capacity using
          distance, time, capacity, food fit and reliability. Scores use 40
          simulated outcomes plus completions and declines you record here. They
          are estimates, not measured success rates.
        </p>
      </details>
      {visible.length > 0 && (
        <div className="management-list">{visible.map((x) => x.element)}</div>
      )}
      <div className="journeys">
        {shown.slice(0, limit).map((r) => {
          const { state, id, partner } = r;
          const start = Date.parse(r.start);

          const time = (offset: number) =>
            new Date(start + offset * 60000).toLocaleTimeString("en-IN", {
              hour: "numeric",
              minute: "2-digit",
            });
          return (
            <article key={id} data-listing={4201 + id}>
              <header>
                <span data-state={state}>{stages[state]}</span>
                <small>CP-{4201 + id}</small>
              </header>
              <h2>{r.title}</h2>
              <p>
                {r.donor} · {r.portions} portions
              </p>
              <p>
                <MapPin size={14} />
                {r.area}
              </p>
              <p>
                <Clock3 size={14} />
                {new Date(start).toLocaleDateString("en-IN", {
                  month: "short",
                  day: "numeric",
                }) +
                  " · " +
                  time(0) +
                  " – " +
                  time(60)}
              </p>
              <details>
                <summary>
                  <span>
                    {state < 2 || state > 8
                      ? "Suggested partner"
                      : "Collection partner"}
                    <b>{partner.name}</b>
                  </span>
                  <strong>{(partner.score * 100).toFixed(1)}%</strong>
                  <ChevronDown size={15} />
                </summary>
                <p>
                  {partner.km} km away · Capacity {partner.capacity}
                </p>
                {FEATURES.map((f, i) => (
                  <label key={f}>
                    {
                      [
                        "Distance",
                        "Time available",
                        "Capacity",
                        "Food fit",
                        "Reliability",
                      ][i]
                    }
                    <meter value={partner.features[f]} max={1} />
                  </label>
                ))}
                {r.ranking
                  .filter((o) => o.name !== partner.name)
                  .slice(0, 2)
                  .map((o) => (
                    <p key={o.name}>
                      {o.name} · {(100 * o.score).toFixed(1)}%
                    </p>
                  ))}
                <h4>Timeline</h4>
                {r.history.map((h, i) => (
                  <p key={i}>
                    {stages[h.stage]} · {h.role} ·{" "}
                    {new Date(h.at).toLocaleDateString()}
                  </p>
                ))}
              </details>
              <footer>
                {steps[state] && role !== owners[state] ? (
                  <span>
                    Next ·{" "}
                    {owners[state] === "recipient"
                      ? "Organisation"
                      : owners[state] === "admin"
                        ? "Admin"
                        : "Donor"}{" "}
                    · {steps[state]}
                  </span>
                ) : steps[state] ? (
                  <>
                    <button
                      className="btn btn-dark btn-small"
                      disabled={pending}
                      onClick={() => advance(r, state === 0 ? 2 : state + 1)}
                    >
                      {state === 0 ? "Approve & match" : steps[state]}
                    </button>
                    {[0, 2].includes(state) && (
                      <button
                        className="mini-action"
                        disabled={pending}
                        onClick={() => advance(r, state === 0 ? 10 : 8)}
                      >
                        {state === 0 ? "Reject" : "Decline"}
                      </button>
                    )}
                  </>
                ) : (
                  <span>
                    {
                      [
                        "Delivered and confirmed",
                        "Partner declined",
                        "Pickup window closed",
                        "Not approved",
                      ][state - 7]
                    }
                  </span>
                )}
              </footer>
            </article>
          );
        })}
      </div>
      {!visible.length && seed.length > 0 && shown.length === 0 && (
        <p>No matching listings. Try another dish or stage.</p>
      )}
      {shown.length > limit && (
        <button className="btn btn-dark" onClick={() => setLimit(limit + 12)}>
          Show more listings
        </button>
      )}
    </section>
  );
}
