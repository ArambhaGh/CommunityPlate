import React, { useState, useMemo, useEffect } from "react";
import { Clock3, MapPin, ChevronDown } from "lucide-react";
import { FEATURES } from "./lib/outcome-model";
import { codes, rankListings, type Listing } from "./lib/listing-model";
import { request } from "./lib/api";
import "./dashboard-listings.css";

import { browserSupabase } from "./lib/supabase";
import type { Role } from "./lib/api";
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
  "Awaiting match",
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
export function DonationHeading({
  state,
  code,
  title,
  donor,
  quantity,
  area,
  start,
  end,
}: {
  state: number;
  code: string;
  title: string;
  donor: string;
  quantity: string;
  area: string;
  start: string;
  end: string;
}) {
  const format = (s: string) =>
    new Date(s).toLocaleTimeString("en-IN", {
      hour: "numeric",
      minute: "2-digit",
    });
  return (
    <>
      <header>
        <span data-state={state}>{stages[state] ?? "Pending"}</span>
        <small>{code}</small>
      </header>
      <h2>{title}</h2>
      <p>
        {donor} · {quantity}
      </p>
      <p>
        <MapPin size={14} />
        {area || "Location pending"}
      </p>
      <p>
        <Clock3 size={14} />
        {start && end
          ? new Date(start).toLocaleDateString("en-IN", {
              month: "short",
              day: "numeric",
            }) +
            " · " +
            format(start) +
            " – " +
            format(end)
          : end
            ? "Ends " + new Date(end).toLocaleString()
            : "Pickup time pending"}
      </p>
    </>
  );
}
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
        if (active) setError("Unable to refresh the donations. Please retry.");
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
  const { rows, count } = useMemo(() => rankListings(seed), [seed]);
  useEffect(() => {
    const target=sessionStorage.getItem("openDonation");
    if(target) {
      setQuery(target);
      sessionStorage.removeItem("openDonation");
      document.querySelector(".activity-tools")?.scrollIntoView({block:"center"});
    }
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
  const actual = React.Children.toArray(children)
    .filter(React.isValidElement)
    .map((element) => {
      const d = (element.props as { d: import("./lib/api").Donation }).d;
      return {
        element,
        state: codes.indexOf(d.status),
        text: [d.title, d.id, "CP-"+String(d.id).slice(0,8), d.address, d.category, d.donor]
          .join(" ")
          .toLowerCase(),
      };
    });
  const visible = actual.filter(
    (x) =>
      (filter === -1 || x.state === filter) &&
      x.text.includes(query.trim().toLowerCase()),
  );
  const shown = rows
    .slice()
    .sort(
      (a, b) => Number(b.state === 1) - Number(a.state === 1) || b.id - a.id,
    )
    .filter(
      (r) =>
        (filter < 0 || r.state === filter) &&
        [r.title, r.area, r.donor, r.partner?.name, "CP-" + (4201 + r.id)]
          .join(" ")
          .toLowerCase()
          .includes(query.trim().toLowerCase()),
    );

  async function advance(row: (typeof rows)[number], stage: number) {
    setPending(true);
    setError("");
    setMessage("");
    try {
      const data = await request(
        "/donations/CP-" + (4201 + row.id) + "/advance",
        {
          method: "POST",
          body: JSON.stringify({ from: row.state, stage }),
        },
      );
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
          ...(role === "admin" ? [["Awaiting match", 1]] : []),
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
        <summary>Match model · {count} training outcomes</summary>
        <p>
          Logistic regression ranks partners with enough capacity using
          distance, time, capacity, food fit and reliability. Scores use 40
          initial outcomes plus completions and declines you record here. They
          are estimates, not measured success rates.
        </p>
      </details>
      <div className="journeys">
        {visible.map((x) => x.element)}
        {shown.slice(0, limit).map((r) => {
          const { state, id, partner } = r;
          const start = Date.parse(r.start);

          return (
            <article key={id} data-listing={4201 + id}>
              <DonationHeading
                state={state}
                code={"CP-" + (4201 + id)}
                title={r.title}
                donor={r.donor}
                quantity={r.portions + " portions"}
                area={r.area}
                start={r.start}
                end={new Date(start + 3600000).toISOString()}
              />
              <details>
                <summary>
                  {partner ? (
                    <>
                      <span>
                        Collection partner<b>{partner.name}</b>
                      </span>
                      <strong>{(partner.score * 100).toFixed(1)}%</strong>
                    </>
                  ) : (
                    <span>
                      {state === 0
                        ? "Pending review"
                        : state === 1
                          ? "Awaiting match"
                          : "Unassigned"}
                      <b>{r.ranking.length} eligible organisations</b>
                    </span>
                  )}
                  <ChevronDown size={15} />
                </summary>
                {partner && (
                  <>
                    {" "}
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
                  </>
                )}
                {r.ranking
                  .filter((o) => o.name !== partner?.name)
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
                      onClick={() => advance(r, state + 1)}
                    >
                      {steps[state]}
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
