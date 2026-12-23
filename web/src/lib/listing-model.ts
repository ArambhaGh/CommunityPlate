import { FEATURES, fit, probability } from "./outcome-model";
import outcomes from "./practice-outcomes.json";
import type { Features } from "./outcome-model";
type Option = {
  name: string;
  capacity: number;
  features: Features;
  km: number;
};
export type Listing = {
  id: number;
  state: number;
  frequency?: string;
  assigned: string | null;
  start: string;
  title: string;
  donor: string;
  area: string;
  portions: number;
  options: Option[];
  offers: string[];
  waiting: string[];
  respond_by: string | null;
  history: {
    others?: string[];
    organisation?: string;
    at: string;
    role: string;
    stage: number;
  }[];
};
const base = outcomes.map((v) => ({ x: v.slice(0, 5), y: v[5] as 0 | 1 }));

export const codes = [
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

export function rankListings(seed: Listing[]) {
  const samples = base.concat(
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
  );
  const model = fit(samples);
  const rows = seed.map((d) => {
    const ranking = d.options
      .filter((o) => o.capacity >= d.portions)
      .map((o) => ({
        ...o,
        score: probability(o.features, model.weights, model.bias),
      }))
      .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
    return {
      ...d,
      ranking,
      partner: ranking.find((o) => o.name === d.assigned),
    };
  });
  return { rows, count: samples.length };
}
