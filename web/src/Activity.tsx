import React, { useState, useMemo, useEffect } from "react";
import { Clock3, MapPin, ArrowUpRight, ChevronDown } from "lucide-react";
import { FEATURES, fit, probability } from "./lib/outcome-model";
import outcomes from "./lib/practice-outcomes.json";
import "./activity.css";

const kitchens = [
  [
    "Banyan Kitchen",
    "Jayanagar",
    "Lemon rice with cucumber raita",
    "Tomato bath and curd rice",
    "Ragi rotis with dal",
    "Vegetable pulao",
  ],
  [
    "Flour & Finch",
    "Indiranagar",
    "Whole wheat sandwich rolls",
    "Sesame bread loaves",
    "Spinach and corn buns",
    "Oat breakfast muffins",
  ],
  [
    "Nandi Tiffins",
    "Basavanagudi",
    "Idli with coconut chutney",
    "Vegetable upma",
    "Pongal and sambar",
    "Lemon poha",
  ],
  [
    "Orchard Basket",
    "Koramangala",
    "Bananas and guavas",
    "Apple and orange bags",
    "Watermelon wedges",
    "Seasonal fruit cups",
  ],
  [
    "Saffron Courtyard",
    "HSR Layout",
    "Rajma with jeera rice",
    "Chole and phulkas",
    "Paneer curry and rice",
    "Moong dal khichdi",
  ],
  [
    "Millet House",
    "Banashankari",
    "Millet and lentil bowls",
    "Ragi dosa wraps",
    "Jowar roti with greens",
    "Foxtail millet biryani",
  ],
  [
    "Olive Lunchroom",
    "Richmond Town",
    "Roasted vegetable sandwiches",
    "Pesto pasta boxes",
    "Hummus and pita packs",
    "Chickpea salad bowls",
  ],
  [
    "Jasmine Canteen",
    "Malleshwaram",
    "Bisi bele bath",
    "Tamarind rice and papad",
    "Chapati and aloo sabzi",
    "Coconut rice with beans",
  ],
  [
    "Eastside Pantry",
    "Domlur",
    "Rice and lentil kits",
    "Oats and milk cartons",
    "Whole wheat flour packs",
    "Poha and peanut packs",
  ],
  [
    "Pepper Pot",
    "BTM Layout",
    "Vegetable noodles",
    "Masala rice with peas",
    "Tofu fried rice",
    "Bean and rice wraps",
  ],
];
const partners = [
  "Open Table Kitchen",
  "Ananda Shelter",
  "Southside Food Bank",
  "Cedar House",
  "Bridge Youth Centre",
  "Lotus Community Hall",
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
const seed = Array.from({ length: 80 }, (_, id) => {
  const k = id % 10,
    batch = Math.floor(id / 10),
    [donor, area, ...menu] = kitchens[k];
  const state = [0, 2, 4, 7, 5, 1, 3, 6, 7, 8, 0, 7, 9, 10, 7, 2, 4][id % 17];
  const portions = 12 + ((id * 13 + batch * 3) % 38) * 2;
  const minutes = 65 + ((id * 29) % 170);
  const options = partners
    .map((name, j) => {
      const km = Number(
        (0.6 + Math.abs(k - j * 1.6) * 0.87 + ((batch + j) % 4) * 0.3).toFixed(
          1,
        ),
      );
      const capacity = [80, 32, 120, 55, 45, 95][j];
      const features = {
        distance: 1 - km / 12,
        timeliness: 1 - (km * 4 + 15) / minutes,
        capacity: Math.min(1, capacity / (portions * 1.5)),
        compatibility: [1, 0.65, 0.85, 0.55, 1][(id + j * 2) % 5],
        reliability: [0.89, 0.96, 0.81, 0.93, 0.85, 0.9][j],
      };
      return { name, km, features, capacity };
    })
    .filter((o) => o.capacity >= portions);
  return {
    id,
    donor,
    area,
    title: menu[batch % 4],
    portions,
    minutes,
    options,
    state,
  };
});
type Change = { stage: number; partner: string };
const key = "community-activity-v1";
export default function Activity({ back }: { back: () => void }) {
  const [query, setQuery] = useState(""),
    [filter, setFilter] = useState(-1),
    [edits, setEdits] = useState<Record<number, Change>>({}),
    [limit, setLimit] = useState(12);
  const [now, setNow] = useState(0);
  useEffect(() => {
    setNow(Date.now());
    try {
      setEdits(JSON.parse(localStorage.getItem(key) || "{}"));
    } catch {}
  }, []);
  const samples = useMemo(
    () =>
      base.concat(
        seed.flatMap((d) => {
          const change = edits[d.id],
            picked = d.options.find((o) => o.name === change?.partner);
          if (!picked || ![7, 8].includes(change.stage)) return [];
          return [
            {
              x: FEATURES.map((f) => picked.features[f]),
              y: change.stage === 7 ? (1 as const) : (0 as const),
            },
          ];
        }),
      ),
    [edits],
  );
  const model = useMemo(() => fit(samples), [samples]);
  const rows = seed.map((d) => {
    const state = edits[d.id]?.stage ?? d.state;
    const ranking = d.options
      .map((o) => ({
        ...o,
        score: probability(o.features, model.weights, model.bias),
      }))
      .sort((a, b) => b.score - a.score);
    const partner =
      ranking.find((o) => edits[d.id]?.partner === o.name) || ranking[0];
    return { ...d, state, partner, ranking };
  });
  const shown = rows.filter(
    (r) =>
      (filter < 0 || r.state === filter) &&
      [r.title, r.area, r.donor, r.partner.name]
        .join(" ")
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  );
  function update(next: typeof edits) {
    setEdits(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {}
  }
  return (
    <main className="activity-board">
      <div className="activity-heading">
        <div>
          <div className="section-kicker">BENGALURU · DONATION ACTIVITY</div>
          <h1>Food journeys</h1>
        </div>
        <button className="btn btn-outline btn-small" onClick={back}>
          Find food for pickup <ArrowUpRight size={15} />
        </button>
      </div>
      <p className="activity-note">
        Practice workspace · These scenarios stay in your browser. No collection
        or delivery is arranged.
      </p>
      <div className="activity-totals">
        {[
          ["All listings", -1],
          ["Awaiting approval", 0],
          ["Pickup scheduled", 4],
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
              {rows.filter((r) => value === -1 || r.state === value).length}
            </strong>
          </button>
        ))}
      </div>
      <div className="activity-tools">
        <input
          type="search"
          aria-label="Search listings"
          placeholder="Search dishes, places or partners"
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
          {stages.map((s, i) => (
            <option key={s} value={i}>
              {s}
            </option>
          ))}
        </select>
        <span>{shown.length} listings</span>
      </div>
      <details className="activity-model">
        <summary>Match model · {samples.length} training outcomes</summary>
        <p>
          Logistic regression ranks partners with enough capacity using
          distance, time, capacity, food fit and reliability. Scores use 40
          simulated outcomes plus completions and declines you record here. They
          are estimates, not measured success rates.
        </p>
        {Object.keys(edits).length > 0 && (
          <button className="mini-action" onClick={() => update({})}>
            Reset local changes
          </button>
        )}
      </details>
      <div className="journeys">
        {shown.slice(0, limit).map((r) => {
          const { state, id, partner } = r;
          const start =
            now +
            (r.state === 5
              ? -1800000
              : r.state >= 6
                ? -(1 + (id % 9)) * 86400000 + r.minutes * 60000
                : r.minutes * 60000);
          const time = (offset: number) =>
            new Date(start + offset * 60000).toLocaleTimeString("en-IN", {
              hour: "numeric",
              minute: "2-digit",
            });
          const advance = (stage: number) => {
            update({ ...edits, [id]: { stage, partner: partner.name } });
            if (filter !== -1) setFilter(stage);
          };
          return (
            <article key={id}>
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
                {now
                  ? new Date(start).toLocaleDateString("en-IN", {
                      month: "short",
                      day: "numeric",
                    }) +
                    " · " +
                    time(0) +
                    " – " +
                    time(60)
                  : "Pickup window"}
              </p>
              <details>
                <summary>
                  <span>
                    {state < 3 || state > 8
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
              </details>
              <footer>
                {steps[state] ? (
                  <>
                    <button
                      className="btn btn-dark btn-small"
                      onClick={() => advance(state + 1)}
                    >
                      {steps[state]}
                    </button>
                    {[0, 2].includes(state) && (
                      <button
                        className="mini-action"
                        onClick={() => advance(state === 0 ? 10 : 8)}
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
      {shown.length === 0 && (
        <p>No matching listings. Try another dish or stage.</p>
      )}
      {shown.length > limit && (
        <button className="btn btn-dark" onClick={() => setLimit(limit + 12)}>
          Show more listings
        </button>
      )}
    </main>
  );
}
