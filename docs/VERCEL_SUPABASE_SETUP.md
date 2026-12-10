# Vercel and Supabase setup

The production web app lives in `web/`. The PHP/XAMPP application remains available as the legacy local edition while data is migrated.

## Supabase project

The replacement project is already provisioned as `Community Plate` (`krkpgmguizwcvbdiyvzz`) in `ArambhaGh’s Org`. Both migrations are applied. The project is in `ap-south-1`; Supabase quoted $0/month at creation, subject to usage and plan terms. The retired project `real` could not be restored.

The local `web/.env.local` is configured and ignored by Git. To run another checkout, copy the project URL and publishable key from Supabase into `web/.env.local`:

   ```dotenv
   NEXT_PUBLIC_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
   NEXT_PUBLIC_SUPABASE_ANON_KEY=YOUR_PUBLISHABLE_KEY
   ```

1. Configure Auth email confirmation and redirect URLs for the local app and eventual Vercel domain. If confirmation is enabled, new users must confirm their email before signing in.
2. Sign up the initial administrator through the app, then grant admin access to that exact Auth user ID in the Supabase SQL editor:

   ```sql
   insert into public.admin_roles (user_id, role)
   values ('AUTH_USER_UUID', 'admin')
   on conflict (user_id) do nothing;
   ```

   Admins cannot be self-assigned through public sign-up. Never promote an account based only on its user-editable profile metadata.
3. Import real historical records only after validating/mapping them. Do not use synthetic ML examples as production outcomes. Food categories and default matching weights are seeded by the migrations.

## Local web app

```bash
cd web
cp .env.example .env.local
npm ci
npm run dev
```

Use a fresh Supabase project and test accounts first. The legacy Vite client is available with `npm run dev:legacy`; it still needs the PHP API.

## Vercel

1. Import `ArambhaGh/CommunityPlate` from GitHub after the feature branch has been reviewed and merged.
2. Set the Vercel project root directory to `web` so Vercel reads the Next.js package and lockfile.
3. Add `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` (the publishable key) as Vercel environment variables for Preview and Production.
4. Deploy a Preview first. Verify sign-up, login for donor/recipient/admin, donation creation and approval, ranked NGO recommendations, accept/decline, pickup/delivery/completion, notifications, admin CSV tools, and the live leaderboard.
5. Promote to Production after Preview workflows pass with RLS enabled and any data migration is reconciled.

The web API does not need a Supabase service-role key. Never place a service-role/secret key in `NEXT_PUBLIC_*` variables or browser code.

## ML readiness

- Matching remains operational with the explainable weighted score immediately.
- Completed matches are the positive class. Declined and withdrawn suggestions are the negative class.
- Admin approval displays the top eligible NGO and ranked alternatives. If the production model is not trained, the explainable weighted score is used.
- When the database has no active listings, the site shows clearly labelled showcase data. Admin can run the matching flow against those examples; it uses a synthetic logistic model trained on generated examples, and the action remains in that browser rather than writing fabricated outcomes to Supabase.
- Admin > Analytics shows production model status and lets an administrator train only from recorded completed and declined/withdrawn match outcomes.
- Production logistic regression remains disabled until the database has at least 20 valid outcomes, including at least 5 positive and 5 negative examples.
