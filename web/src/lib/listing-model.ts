import { FEATURES, probability } from "./outcome-model";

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

export function rankListings(seed: Listing[], config: Record<string, number>) {
  const weights = FEATURES.map(key => config["ml_" + key]);
  const rows = seed.map((d) => {
    const ranking = d.options
      .filter((o) => o.capacity >= d.portions)
      .map((o) => ({
        ...o,
        score: probability(o.features, weights, config.ml_bias),
      }))
      .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
    return {
      ...d,
      ranking,
      partner: ranking.find((o) => o.name === d.assigned),
    };
  });
  return { rows, count: config.ml_trained_examples };
}
