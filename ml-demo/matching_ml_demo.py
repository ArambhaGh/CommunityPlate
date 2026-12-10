#!/usr/bin/env python3
"""CommunityPlate matching demo: deterministic, synthetic classroom example.

Run with: python3 matching_ml_demo.py
This script has no dependencies and does not connect to Supabase or alter the website.
"""
from __future__ import annotations

import math
from typing import Iterable

FEATURES = ("distance", "timeliness", "capacity", "compatibility", "reliability")

# Read-only snapshot of the active demo configuration in Supabase.
# These coefficients were fitted to 40 synthetic classroom outcomes (20 positive,
# 20 negative). They are not evidence of real-world performance.
DEPLOYED_DEMO_MODEL = {
    "trained_examples": 40,
    "positive_examples": 20,
    "negative_examples": 20,
    "bias": -2.8881,
    "weights": {
        "distance": 1.0636,
        "timeliness": 1.7094,
        "capacity": 0.3177,
        "compatibility": 1.4013,
        "reliability": 1.1934,
    },
}


def sigmoid(z: float) -> float:
    z = max(-35.0, min(35.0, z))
    return 1.0 / (1.0 + math.exp(-z))


def score(features: Iterable[float], bias: float, weights: Iterable[float]) -> float:
    values = tuple(features)
    coefficients = tuple(weights)
    if len(values) != len(FEATURES) or len(coefficients) != len(FEATURES):
        raise ValueError("Provide one value for each of the five model features.")
    if any(not 0.0 <= value <= 1.0 for value in values):
        raise ValueError("Demo features must be normalized between 0 and 1.")
    return sigmoid(bias + sum(x * w for x, w in zip(values, coefficients)))


def make_classroom_rows() -> list[tuple[list[float], int]]:
    """Create 100 fixed, fake examples; the labels are generated from a rule."""
    rows = []
    for i in range(100):
        x = [((i * (17 + j * 6) + 13 + j * 29) % 100) / 99.0 for j in range(5)]
        signal = 0.17 * x[0] + 0.25 * x[1] + 0.18 * x[2] + 0.25 * x[3] + 0.15 * x[4]
        rows.append((x, int(signal >= 0.51)))
    return rows


def fit_logistic_regression(
    rows: list[tuple[list[float], int]],
    epochs: int = 500,
    learning_rate: float = 0.25,
    l2: float = 0.02,
) -> tuple[float, list[float]]:
    """Small batch-gradient-descent logistic regression for teaching."""
    bias = 0.0
    weights = [0.0] * len(FEATURES)
    count = len(rows)
    for _ in range(epochs):
        bias_gradient = 0.0
        gradients = [0.0] * len(FEATURES)
        for x, label in rows:
            error = sigmoid(bias + sum(a * b for a, b in zip(x, weights))) - label
            bias_gradient += error
            for j in range(len(FEATURES)):
                gradients[j] += error * x[j]
        bias -= learning_rate * bias_gradient / count
        for j in range(len(FEATURES)):
            gradients[j] = gradients[j] / count + l2 * weights[j]
            weights[j] -= learning_rate * gradients[j]
    return bias, weights


def accuracy(rows: list[tuple[list[float], int]], bias: float, weights: list[float]) -> float:
    if not rows:
        return 0.0
    correct = sum((score(x, bias, weights) >= 0.5) == bool(label) for x, label in rows)
    return correct / len(rows)


def pct(value: float) -> str:
    return f"{100.0 * value:5.1f}%"


def run() -> None:
    print("=" * 72)
    print("COMMUNITYPLATE · NGO MATCHING MODEL · CLASSROOM DEMO")
    print("=" * 72)
    print("IMPORTANT: all training rows below are generated fake examples.")
    print("The live coefficients shown next were fitted to 40 synthetic outcomes.")
    print("Neither score is a validated real-world probability or impact claim.\n")

    print("1) What the live matching model uses")
    print("   First, hard eligibility filters remove unsuitable organisations:")
    print("   verification/active status, pickup timing, distance, food compatibility")
    print("   and capacity. Eligible NGOs are then ranked using these five features:")
    for name in FEATURES:
        print(f"   • {name.capitalize()}")
    print(
        f"   Live demo cohort: {DEPLOYED_DEMO_MODEL['trained_examples']} records "
        f"({DEPLOYED_DEMO_MODEL['positive_examples']} positive / "
        f"{DEPLOYED_DEMO_MODEL['negative_examples']} negative)"
    )
    print("   Weights: " + ", ".join(
        f"{key}={value:+.4f}" for key, value in DEPLOYED_DEMO_MODEL["weights"].items()
    ))
    print(f"   Bias: {DEPLOYED_DEMO_MODEL['bias']:+.4f}\n")

    print("2) Example: rank eligible NGOs for one donation")
    candidates = [
        ("Eastside Community Kitchen", [0.89, 0.92, 0.70, 0.95, 0.84]),
        ("Hope Family Centre", [0.72, 0.88, 0.90, 0.82, 0.91]),
        ("North Market Relief Hub", [0.95, 0.60, 0.60, 0.70, 0.76]),
    ]
    weights = list(DEPLOYED_DEMO_MODEL["weights"].values())
    ranked = sorted(
        ((name, score(features, DEPLOYED_DEMO_MODEL["bias"], weights)) for name, features in candidates),
        key=lambda item: item[1],
        reverse=True,
    )
    for rank, (name, value) in enumerate(ranked, start=1):
        print(f"   #{rank} {name:<31} model score {pct(value)}")
    print("   These example feature values and NGO names are also fictional.")
    print("   Admin approval creates suggestions; an NGO must still accept.\n")

    print("3) Train a separate reproducible toy model")
    rows = make_classroom_rows()
    training, held_out = rows[:80], rows[80:]
    bias, learned_weights = fit_logistic_regression(training)
    labels = [label for _, label in rows]
    print(f"   Generated examples: {len(rows)} (training 80, held-out 20)")
    print(f"   Label balance: {sum(labels)} positive / {len(labels) - sum(labels)} negative")
    print(f"   Training accuracy: {pct(accuracy(training, bias, learned_weights))}")
    print(f"   Held-out accuracy: {pct(accuracy(held_out, bias, learned_weights))}")
    print("   Toy learned weights: " + ", ".join(
        f"{name}={value:+.3f}" for name, value in zip(FEATURES, learned_weights)
    ))
    print("\nHow it learns: logistic regression predicts sigmoid(bias + weighted features).")
    print("Training repeatedly nudges each weight to reduce prediction error, with a")
    print("small L2 penalty. This toy's deterministic rule creates the labels, so its")
    print("held-out accuracy only shows the code runs; it is not real-world validation.")
    print("For meaningful training, replace fake rows with verified match outcomes.")


if __name__ == "__main__":
    run()
