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
  const [config, setConfig] = useState<Record<string, number>>({});
  const [loaded, setLoaded] = useState(false);
  const [message, setMessage] = useState("");
  useEffect(() => {
    let active = true;
    let running = false;
    let previous="";
    const loadError="Unable to refresh the donations. Please retry.";
    async function load() {
      if (running || document.hidden) return;
      running = true;
      try {
        const client = browserSupabase();
        const [{ data, error }, model] = await Promise.all([
          role === "recipient"
            ? client.rpc("my_listing_offers", {}, { get: true })
            : client.from("practice_donations").select("*").order("id"),
          client.from("matching_config").select("config_key,config_value").like("config_key", "ml_%").order("config_key"),
        ]);
        if (error || !data || model.error || !model.data) throw Error();
        const values = Object.fromEntries(model.data.map(r => [r.config_key, Number(r.config_value)]));
        if (!values.ml_active || !Number.isFinite(values.ml_bias) ||
            FEATURES.some(key => !Number.isFinite(values["ml_" + key]))) throw Error();
        if(active)setError(old=>old===loadError?"":old);
        const snapshot=JSON.stringify([data,values]);
        if(snapshot===previous || !active)return;
        setConfig(values);
        previous=snapshot;
        if (active) setLoaded(true);
        if (active)
          setSeed(
            data.map((d: any) => ({
              ...d.listing,
              id: d.id,
              state: d.stage,
              assigned: d.partner,
              frequency: d.delivery_frequency,
              start: d.pickup_start,
              history: d.history,
              offers: d.offers,
              waiting: d.waiting,
              respond_by: d.respond_by,
            })),
          );
      } catch {
        if (active) setError(loadError);
      } finally {
        running = false;
      }
    }
    void load();
    const timer = setInterval(load, 10000);
    window.addEventListener("focus", load);
    window.addEventListener("online", load);
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener("focus", load);
      window.removeEventListener("online", load);
    };
  }, [refresh, retry, role]);
  const { rows, count } = useMemo(() => rankListings(seed, config), [seed, config]);
  useEffect(() => {
    const target = sessionStorage.getItem("openDonation");
    if (target) {
      setQuery(target);
      sessionStorage.removeItem("openDonation");
      document
        .querySelector(".activity-tools")
        ?.scrollIntoView({ block: "center" });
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
        text: [
          d.title,
          d.id,
          "CP-" + String(d.id).slice(0, 8),
          d.address,
          d.category,
          d.donor,
        ]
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
      if (stage === 7 || stage === 8) setRetry(n => n + 1);
      if (data.declined) {
        setSeed((items) => items.filter((x) => x.id !== row.id));
        setQuery("");
        setMessage("CP-" + (4201 + row.id) + " · Offer declined");
        return;
      }
      setSeed((items) =>
        items.map((item) =>
          item.id === row.id
            ? {
                ...item,
                state: data.stage,
                assigned: data.partner,
                history: data.history,
                offers: data.offers,
                waiting: data.waiting,
                respond_by: data.respond_by,
              }
            : item,
        ),
      );
      const code = "CP-" + (4201 + row.id);
      setMessage(
        code + " · " + (stage === 8 ? "Decline saved" : stages[data.stage]),
      );
      setQuery(code);
      setFilter(-1);
      requestAnimationFrame(() => {
        const selected = document.querySelector(
          '[data-listing="' + (4201 + row.id) + '"] details',
        ) as HTMLDetailsElement | null;
        if (selected && data.stage === 2) selected.open = true;
        document
          .querySelector('[data-listing="' + (4201 + row.id) + '"]')
          ?.scrollIntoView({ block: "start" });
      });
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
      {!loaded && !error && <p>Loading donations…</p>}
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
              setQuery("");
              setMessage("");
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
            setQuery("");
            setMessage("");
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
          distance, time, capacity, food fit and reliability. The same model learns from completed and declined offers across all donations. Scores estimate match potential.
        </p>
      </details>
      <div className="journeys">
        {visible.map((x) => x.element)}
        {shown.slice(0, limit).map((r) => {
          const { state, id, partner } = r;
          const start = Date.parse(r.start);
          const repeat = r.frequency === "daily" || r.frequency === "weekly";
          const retryMatch =
            state === 1 && r.history.some((h) => h.stage === 2);
          const featured =
            role === "admin" && state === 2 && query === "CP-" + (4201 + id);
          const decisions = new Map<string, string>();
          for (const h of r.history) {
            if (h.stage === 2 && h.organisation)
              decisions.set(h.organisation, "Declined");
            if (h.stage === 3 || h.role === "system")
              for (const other of h.others || [])
                decisions.set(other, h.stage === 3 ? "Closed" : "Timed out");
          }
          if (r.assigned)
            decisions.set(r.assigned, state === 8 ? "Declined" : "Accepted");
          for (const name of r.offers) decisions.delete(name);

          return (
            <article
              key={id}
              data-listing={4201 + id}
              className={featured ? "match-focus" : ""}
            >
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
              {role !== "recipient" && (
                <small className="frequency">
                  {r.frequency === "daily"
                    ? "Daily"
                    : r.frequency === "weekly"
                      ? "Weekly"
                      : "One-time"}
                </small>
              )}
              <div className="match-layout">
                <div>
                  {role === "admin" && decisions.size > 0 && (
                    <section className="offer-list responses">
                      <b>Organisation responses</b>
                      {Array.from(decisions, ([name, status]) => (
                        <div key={name} className="offer">
                          <b>{name}</b>
                          <span data-response={status}>{status}</span>
                        </div>
                      ))}
                    </section>
                  )}
                  {(state === 1 || state === 2) && (
                    <section className="offer-list">
                      <b>
                        {state === 1
                          ? "Top matches"
                          : role === "recipient"
                            ? "Your offer"
                            : "Waiting for responses"}
                      </b>
                      <p>
                        {state === 1
                          ? "Find match sends offers to the top three eligible organisations."
                          : "First acceptance confirms collection. Reply by " +
                            new Date(r.respond_by!).toLocaleTimeString([], {
                              hour: "2-digit",
                              minute: "2-digit",
                            })}
                      </p>
                      {(state === 1
                        ? r.ranking.slice(0, 3).map((o) => o.name)
                        : r.offers
                      ).map((name, i) => {
                        const option = r.ranking.find((o) => o.name === name);
                        return (
                          <div
                            className="offer"
                            key={name}
                            data-top={i === 0 && role === "admin"}
                          >
                            <b>
                              {i === 0 && role === "admin" && (
                                <small className="best-label">Top match</small>
                              )}
                              {i + 1}. {name}
                            </b>
                            <span>
                              {option &&
                                (option.score * 100).toFixed(1) +
                                  "% · " +
                                  option.km +
                                  " km"}
                            </span>
                            {state === 2 && role === "admin" && (
                              <span data-response="Pending">Pending</span>
                            )}
                            {state === 2 && role === "recipient" && (
                              <div>
                                <button
                                  disabled={pending}
                                  className="mini-action"
                                  onClick={() => advance(r, 3)}
                                >
                                  Accept
                                </button>{" "}
                                <button
                                  disabled={pending}
                                  className="mini-action danger"
                                  onClick={() => advance(r, 8)}
                                >
                                  Decline
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                      {state === 2 && role !== "recipient" && (
                        <p>
                          {r.waiting.length
                            ? "Next in line · " + r.waiting.join(", ")
                            : "Final group"}
                        </p>
                      )}
                    </section>
                  )}
                </div>
                <details>
                  <summary>
                    {state === 2 ? (
                      <span>Donation timeline</span>
                    ) : partner ? (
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
                  {state !== 2 &&
                    state !== 1 &&
                    r.ranking
                      .filter((o) => o.name !== partner?.name)
                      .slice(0, 2)
                      .map((o) => (
                        <p key={o.name}>
                          {o.name} · {(100 * o.score).toFixed(1)}%
                        </p>
                      ))}
                  <ol className="event-list">
                    {r.history
                      .slice()
                      .reverse()
                      .map((h, i) => (
                        <li key={i}>
                          <b>
                            {h.organisation && (h.stage === 2 || h.stage === 8)
                              ? "Declined"
                              : h.stage === 2
                                ? "Offers sent"
                                : h.stage === 1 && h.role === "system"
                                  ? "Offers closed"
                                  : stages[h.stage]}
                          </b>
                          <span>
                            {h.organisation || h.role} ·{" "}
                            {new Date(h.at).toLocaleString("en-IN", {
                              day: "numeric",
                              month: "short",
                              hour: "numeric",
                              minute: "2-digit",
                            })}
                          </span>
                        </li>
                      ))}
                  </ol>
                </details>
              </div>
              <footer>
                {state === 2 ? (
                  <span>Awaiting acceptance</span>
                ) : steps[state] && role !== owners[state] ? (
                  <span>
                    Next ·{" "}
                    {owners[state] === "recipient"
                      ? "Organisation"
                      : owners[state] === "admin"
                        ? "Admin"
                        : "Donor"}{" "}
                    · {steps[state]}
                  </span>
                ) : retryMatch && !repeat ? (
                  <span>Offers closed</span>
                ) : steps[state] ? (
                  <>
                    <button
                      className="btn btn-dark btn-small"
                      disabled={pending}
                      onClick={() => advance(r, state + 1)}
                    >
                      {retryMatch ? "Rematch" : steps[state]}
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
                {query === "CP-" + (4201 + id) && (
                  <button
                    className="mini-action"
                    onClick={() => {
                      setQuery("");
                      setMessage("");
                    }}
                  >
                    Back to donations
                  </button>
                )}
              </footer>
            </article>
          );
        })}
      </div>
      {!visible.length && loaded && shown.length === 0 && (
        <p>
          {role === "recipient" && !seed.length
            ? "No offers or assignments for your organisation yet."
            : "No matching listings. Try another dish or stage."}
        </p>
      )}
      {shown.length > limit && (
        <button className="btn btn-dark" onClick={() => setLimit(limit + 12)}>
          Show more listings
        </button>
      )}
    </section>
  );
}
