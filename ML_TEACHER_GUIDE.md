# CommunityPlate ML matching: teacher walkthrough

## Quick demo

From the repository folder, run:

```bash
python3 ml-demo/matching_ml_demo.py
```

This standalone Python program generates fake examples, trains a small logistic-regression model, ranks sample organisations, and reports a held-out score. The examples and reported accuracy are for demonstrating the code only; they are not proof of real-world accuracy.

## Where to show the code

Open the repository in VS Code (`code .`) and use **Go to File** (`Cmd+P`) to open these files:

| File | What to point out |
| --- | --- |
| `web/src/lib/outcome-model.ts` | Feature list, logistic-regression training, prediction, and minimum-data checks. |
| `web/app/api/v1/[...path]/route.ts` | Admin model status/training/demo endpoints and the donation approval API route. |
| `supabase/migrations/202612090002_workflows_matching.sql` | Eligibility filters, feature scores, learned ranking, and recording of match outcomes. |
| `web/src/main.tsx` | The **Approve & find an NGO** action and the timeline that displays ranked suggestions. |
| `ml-demo/matching_ml_demo.py` | Small, runnable classroom example with generated data. |

## Explain the approve-and-match flow

1. The admin clicks **Approve & find an NGO** for a donation.
2. The server calls the matching function. It first filters organisations by verification, distance, pickup window, capacity, and food requirements.
3. For the demo cohort, if enough demo outcomes are available and the model is active, logistic regression ranks the eligible organisations. Otherwise the app uses its rule-based fallback.
4. The system stores suggestions and their ranking method. The suggested organisation still has to accept the donation.

The current live demo has 40 demo-cohort outcomes (20 positive and 20 negative). Those outcomes support a classroom demonstration, not claims about the model's accuracy for real users. Normal accounts continue on the fallback until their own cohort has enough real outcomes.

## One-minute explanation

> “CommunityPlate first removes organisations that cannot safely or practically take a donation. It then ranks the remaining organisations using distance, pickup timing, capacity, food compatibility, and reliability. The model is regularized logistic regression trained on recorded match outcomes. In this classroom demo, I use clearly labelled demo data so the approval flow can demonstrate learned ranking without treating synthetic examples as real-user evidence.”

