# Community Plate migration report

## Repositories inspected

- **Final target:** `ArambhaGh/CommunityPlate`, local canonical checkout at `/Applications/XAMPP/xamppfiles/htdocs/food_surplus_review`, originally on `main` at `885bb6c5700f4896afd8779da486941aa90ed72f`. Work is on `codex-supabase-vercel-migration`.
- **Reference:** `ArambhaGh/CommunityPlate-EthioDeploy`, local checkout on `codex/ml-safe-classroom-demo` at `18c27e805b0d6a14c1acc5d3487cefde28ff3713`.
- A second CommunityPlate clone exists on Desktop at the same original commit. It is not modified.

## Feature mapping

| Area | CommunityPlate baseline | EthioDeploy reference | Migration outcome |
|---|---|---|---|
| Website | React/Vite app with role dashboards and maps | React/Vite refinement and production bundle | Existing UI is preserved and mounted in Next App Router; Vite commands remain available for legacy use. |
| API | PHP API with bearer tokens and MariaDB workflow service | PHP API hardening, location safety, workflow repair | Core API contract is reimplemented as Next route handlers and Supabase Auth/Postgres calls. PHP files remain for the XAMPP edition. |
| Matching | Explainable weighted engine and hard eligibility rules | OutcomeRankingModel logistic regression | Matching weights and constraints are retained in Postgres. The logistic regression model is ported to TypeScript and only trains on recorded real outcomes. |
| Matching model | No separated supervised model UI | Deterministic synthetic logistic regression demo | Admin approval now returns ranked, eligible organisations with scores and explanations. Real donations use the trained production model when enough real outcomes exist, otherwise the explainable weighted score. Empty databases get clearly marked showcase listings; their synthetic logistic ranking is isolated from Supabase outcomes and the live leaderboard. |
| Donation workflow | Transactional lifecycle and race-safe single acceptance | Workflow schema repair and additional checks | Supabase RPC performs workflow transitions transactionally and the partial unique index prevents multiple accepted recipients. |
| Leaderboard | PHP leaderboard based on completed donations | Similar legacy PHP view | Public Next API and React page aggregate completed records from Postgres. |
| Admin data tools | PHP admin CRUD and React moderation | Added demo account and repair tools | Admin dashboard now has moderation, analytics, reporting, CSV import/export, search, and safe archive/update tools. |
| Database | MariaDB numbered migrations | MariaDB migration additions | New Supabase Postgres migrations cover auth profiles, donors, recipients, categories, donations, matches, pickups, history, notifications, reports, model outcomes and RLS. |
| Mobile | Expo client uses the PHP API | API updates | The existing mobile client is preserved; it still targets the PHP API and is not yet migrated to Supabase. |
| Deployment | XAMPP local runtime | Static frontend deployment helpers | Next is Vercel-compatible. No Vercel project or production URL has been configured or verified. |

## Current implementation

- `web/app` contains the Next.js application shell and API route handler.
- `supabase/migrations` contains the new PostgreSQL schema and workflow/matching functions.
- The API uses Supabase Auth access tokens and caller-scoped PostgREST requests. It does not use a service-role key in the web runtime.
- Row-level policies limit data by user role. Exact donor location and pickup instructions are returned only to the donor, an accepted recipient, or an administrator.
- ML training records only completed matches as positive examples and declined/withdrawn matches as negative examples. Training requires at least 20 examples and 5 in each class. Before that, the weighted explainable ranker remains active.
- When the database has no live listings, the API supplies sample listings, organisations, moderation cases, analytics and a separate showcase leaderboard. Sample approvals are saved in the current browser only and never write synthetic records to Supabase or the production impact leaderboard.

## Supabase deployment status

- The existing Supabase project `real` (`smzwzdjcmjfwcuabrqof`) was paused for more than 400 days and could not be restored.
- With the user's approval, a replacement project `Community Plate` (`krkpgmguizwcvbdiyvzz`) was created in `ArambhaGh’s Org`, region `ap-south-1`. Supabase reported an estimated $0 monthly cost at creation; actual charges depend on ongoing usage and plan terms.
- Both migrations are applied and recorded: `20261209144357 initial_schema` and `20261209145144 workflows_matching_security`. The active project has 13 public application tables, all with RLS enabled, seeded food categories/default matching config, and the workflow/matching/leaderboard/privacy RPCs.
- The new database is effectively empty of application records. No MariaDB data was imported; there is no claim that old accounts, donations, or historical outcomes were migrated.
- The local web app has `web/.env.local` configured with the project's API URL and publishable key. This ignored file is not committed. The runtime uses no service-role key.

## Not complete / external blockers

- Vercel project linking, hosted deployment, production environment variables, and live verification remain pending. No Vercel project credentials or link were available in the checkout.
- The Expo app remains on the legacy PHP API. It has not been represented as a Supabase/Vercel client.
- Existing MariaDB records have not been exported or imported. Import requires an accessible source database and a reviewed mapping, followed by row-count and privacy checks.
- The first administrator must be granted through the Supabase SQL editor after their user signs up; public registration cannot grant admin access.

## Verification

- `cd web && npm run build` — passed for Next.js production build; `npm audit --omit=dev` reports 0 vulnerabilities.
- PHP static checks: 4 passed; unit tests: 311 passed; API static checks: 12 passed.
- Live Supabase checks confirmed both migrations and all 12 expected public routines. Database records are still empty apart from migration seeds. No end-to-end browser workflow against hosted Auth was completed.
