# HealthAI setup

Use Node.js 22.9+ and an **empty, dedicated PostgreSQL database** on Neon or locally.
The app uses Better Auth for email/password sessions, Drizzle SQL for application
queries and PostgreSQL row-level security. No browser database keys are needed.

## Start locally

1. Run `npm ci`. Copy `.env.example` to `.env.local`.
2. From Neon's Connect dialog, copy the pooled URL to `DATABASE_URL` and the
   direct connection string to `DIRECT_DATABASE_URL`. Keep TLS settings intact.
   For local PostgreSQL, a single direct `DATABASE_URL` works. Use the same
   database owner for both connections. Setup needs permission to create a role.
3. Generate a unique `BETTER_AUTH_SECRET` with
   `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.
   Set `NEXT_PUBLIC_SITE_URL` to the exact origin, initially http://localhost:3000.
4. Configure `RESEND_API_KEY` and `EMAIL_FROM` with a verified sender for
   verification links and password resets. Set `AUTH_REQUIRE_EMAIL_VERIFICATION=false`
   for instant registration in a demo with fictional data, including on Vercel.
   Otherwise verification is required by default. In instant mode a user can
   verify later from Settings. Emailed reports and clinic invitation acceptance
   require a verified address in either mode.
5. Run `npm run db:check`, then `npm run db:push`. The latter runs SQL in one
   transaction, recording checksums in healthai_migrations. Reruns skip applied
   files. Add new migrations instead of changing applied SQL.
6. Run `npm run dev`, sign up, then load fictional sample data in Settings.

## Deployment and existing accounts

The original Vercel production project uses the Neon integration prefix
`POSTGRES_URL_NON_POOLING_`. Its pooled variable is
`POSTGRES_URL_NON_POOLING_DATABASE_URL`. The app uses that as a production-only
fallback when `DATABASE_URL` is absent. Use the matching unpooled connection
for migrations. Set `HEALTHAI_SITE_URL` on production to override a shared
`NEXT_PUBLIC_SITE_URL` without changing preview deployments. Configure a
separate database and auth secret for previews.

Create a fresh Neon project for each environment. Use the migration command once
per database before deploying. Set the runtime variables above in Vercel with
the deployed origin. Keep the migration URL local or in CI. The database owner
connection also powers authorized jobs and API endpoints. User queries switch
to the restricted healthai_request role and set the verified ID inside each
transaction. Do not grant the role access to auth tables.

This initializes a fresh demo. It does not import historical data, passwords,
or sessions. Keep the original deployment and database available until cutover
is verified. If retaining existing accounts, plan a separate offline import with
stable user IDs, reconcile trigger-created profiles, settings and goals, verify
row counts and clinic memberships, and require password resets. Never import
old sessions. Rotate API and automation secrets when switching environments.

## Checks

Run `npm run typecheck`, `npm run build` and `npm run test:e2e`. Public tests
work without a database. Account tests create records. For those tests export
`E2E_DATABASE=1`, `DATABASE_URL`, `BETTER_AUTH_SECRET` and
`AUTH_REQUIRE_EMAIL_VERIFICATION=false` in the shell against a separate,
migrated test database. Playwright starts its own server on port 3100.
Run `npm run db:test` with that same test environment for an isolation check
that rolls back its fixtures. For a production build test set `E2E_PRODUCTION=1`
and build with `NEXT_PUBLIC_SITE_URL=http://localhost:3100`.
Optional AI, WhatsApp and billing integrations are described below.

## Project layout

```
app/
  page.tsx              landing page (public)
  login, signup, forgot-password
  api/auth/             verification and password reset callbacks
  (app)/                signed-in area, guarded by the layout
    dashboard, health, appointments, clinic, activity, settings, chat
  api/automation/       endpoints n8n calls (shared-secret auth)
  actions/              server actions: auth, health, appointments, settings
automations/            n8n workflows and integration docs
components/             landing, app shell, dashboard, activity, settings
lib/
  i18n/                 messages (en, es, pt) and the provider
  db/                   Better Auth, pooled Drizzle queries and table types
  data/                 database queries
  validation.ts         Zod schemas shared by forms and server
db/migrations/    SQL schema
```

## What works today

- Sign-up with explicit consent, email confirmation, sign-in, sign-out and
  password reset
- Health log saved per day, with validation of physiological ranges
- Dashboard and activity pages built from the signed-in user's own data
- Settings, preferences and goals persisted
- AI assistant answering from the user's own logged data
- Appointments, with 24h and 2h reminders queued automatically and a WhatsApp
  bot that confirms, cancels or flags a reschedule from the patient's reply
- Clinics with staff roles, a patient CRM (pipeline, notes, bookings) and
  per-clinic data isolation enforced in the database
- Team management: invite colleagues with a single-use link, assign roles,
  remove members
- Subscriptions with plan limits that are actually enforced, including seats
- A public API with per-clinic keys and signed webhooks, documented in
  [automations/api/](automations/api/)
- Data export and account deletion, as the LGPD and GDPR require
- Patient list export to CSV for clinic owners, with localized headers and
  cells escaped so spreadsheets never run a formula typed into a record
- Full interface in English, Spanish and Portuguese
- Privacy policy (`/privacy`) and terms of use (`/terms`) in the three
  languages, linked from the footer and from the sign-up consent. They describe
  this demo as it actually runs; a real deployment needs them reviewed by a
  lawyer and completed with the operator's identity and contact details
- **WhatsApp simulator** (Clinic → WhatsApp simulator): reminders and
  patient replies on a phone-like screen, running through the same logic as
  the live integration, for demos without a WhatsApp provider
- **Sample data for demos**: Settings → *Sample data* fills the account with
  30 days of fictitious vitals, sleep and activity, plus sample patients,
  notes and appointments in the active clinic. Days the user logged are never
  overwritten, and *Remove sample data* deletes only what it added (vitals
  marked `sample-…`, patients on `@sample.example.com`). No reminders are
  queued for sample appointments, and the phone numbers are in the
  +1 202 555 01xx range reserved for fiction.

## The AI assistant

`app/api/chat/route.ts` streams answers from Claude (`claude-opus-5`). It does
not receive a dump of the user's records: it calls read-only tools
(`get_measurements`, `get_sleep`, `get_activity`, `get_goals`) that query
PostgreSQL server-side, scoped to the signed-in user, so the model cannot widen
the search. Conversations and messages are stored per user.

Three safeguards:

- **Emergency escalation.** Messages mentioning possible emergencies (chest
  pain, stroke signs, self-harm, in any of the three languages) never reach the
  model; the user is told to seek urgent care.
- **Clinical limits in the system prompt.** No diagnosis, no medication advice,
  no reassurance about symptoms, and abnormal readings are never softened.
- **Rate limit.** 40 messages per user per hour, checked before any spend.

On the Claude API, server-side fallbacks are enabled for Opus 5, so if the model declines a
request it is retried on a fallback model instead of failing.

**Choosing a model.** `ANTHROPIC_MODEL` switches the model without code
changes; the default is `claude-opus-5`. Rough cost per question, assuming about
4K input and 1K output tokens including one tool call:

| Model | Approx. per question | Answers per US$ 5 |
|---|---|---|
| `claude-opus-5` | ~US$ 0.05 | ~100 |
| `claude-sonnet-5` | ~US$ 0.02 | ~250 |
| `claude-haiku-4-5` | ~US$ 0.006 | ~800 |

These are estimates; the Anthropic console shows the real usage. Cost scales with use: each
answer is one or more Claude calls, so watch usage in the Anthropic console.

### Running on Google Gemini (free tier, no card)

For demos without any payment method, the assistant can use Google's Gemini
API instead of Claude. Its free tier covers the Flash models and needs no card.

1. Open [Google AI Studio → API Keys](https://aistudio.google.com/apikey) and
   create a key. "Set up billing" is not needed for the free tier.
2. In Vercel (and `.env.local`), set:

   ```
   AI_PROVIDER=gemini
   GEMINI_API_KEY=<the key>
   ```

   `GEMINI_MODEL` is optional and defaults to `gemini-3.5-flash`.
3. Redeploy.

The same read-only tools, scoping and safety rules apply; the emergency check
runs before any model is called, whichever provider is set. Two differences:

- **Fallback.** Free-tier models are sometimes overloaded or retired for new
  accounts. When the chosen model answers 503, 429 or 404, the next one is
  tried (`gemini-3.5-flash`, then `gemini-3-flash-preview`) before any error is
  shown.
- **Speed.** Gemini 3 models are asked to think at the *low* level
  (`GEMINI_THINKING` changes it), because every level up adds seconds, twice
  per question when the assistant reads data. The SDK's own retries are off:
  an overloaded model is replaced by the next one straight away and skipped
  for five minutes. Each answer logs a line such as
  `chat timing: provider=gemini model=gemini-3.5-flash rounds=2 prepare=180ms first_text=2900ms total=4100ms`,
  so the deployment logs show where the time went.
- **Limits.** The free tier allows a small number of requests per minute and
  per day, which suits a demo, not production. When it is used up, the
  assistant shows its usual error message.
- **Data use.** On the free tier Google may use prompts and answers to improve
  its products. Fine for the synthetic demo data; do not use it with real
  patients. A paid Gemini key or Claude does not have this condition.

### Running Claude on Amazon Bedrock (AWS credits)

New AWS accounts receive promotional credits that Bedrock accepts, so a demo
can run on Claude without a card charge until they run out. (Google Cloud's
free-trial credit does not cover Claude, so Vertex AI is not an alternative
here.)

1. Create an AWS account and open **Amazon Bedrock** in the `us-east-1`
   region. Under **Billing → Credits**, check that the credits are there.
2. In Bedrock, open **Model catalog**, pick the Claude model you want (Haiku
   4.5 makes the credits last longest) and request access if asked. Anthropic
   models ask for a short use-case form the first time.
3. Create a **Bedrock API key** (Bedrock console → **API keys**). Alternatively,
   create an IAM user with the `AmazonBedrockLimitedAccess` policy and an
   access key pair.
4. In Vercel (and `.env.local`), set:

   ```
   AI_PROVIDER=bedrock
   BEDROCK_REGION=us-east-1
   BEDROCK_API_KEY=<the Bedrock API key>
   ANTHROPIC_MODEL=claude-haiku-4-5
   ```

   or `BEDROCK_ACCESS_KEY_ID` and `BEDROCK_SECRET_ACCESS_KEY` instead of the
   API key. `ANTHROPIC_API_KEY` is not needed. The model name is written as on
   the Claude API; the app adds Bedrock's `anthropic.` prefix itself.
5. Redeploy.

The variables deliberately avoid the `AWS_*` names: Vercel reserves them, and
its functions already hold AWS credentials of their own that would otherwise
be picked up by mistake.

On Bedrock, server-side fallbacks are not available, so a declined request
shows the usual error message instead of being retried on another model.

## Weekly report and email (optional)

`/report` shows the last seven days next to the seven before: sleep, steps and
goals, workouts, heart rate, blood pressure, weight and symptoms. It needs no
configuration and is linked from the dashboard.

To also send it by email:

1. Create an account at [resend.com](https://resend.com) (free tier) and an API
   key, then set `RESEND_API_KEY`.
2. Verify a domain you own in Resend and set `EMAIL_FROM`, for example
   `HealthAI <reports@your-domain.com>`. Without a verified domain Resend only
   delivers to the address you signed up with, which is enough to try it on
   yourself but not for other users.
3. Redeploy.

Then the report page gets a *Send to my email* button, and a Vercel Cron job
(`/api/cron/weekly-report`, Mondays 09:00 UTC) emails everyone who has
*Weekly health report* on in Settings. Weeks with nothing logged are skipped,
and a run handles at most 100 people. The job accepts `CRON_SECRET` like the
other cron route, or the automation key, so n8n can run it instead.

## Billing (optional)

Leave the Stripe variables empty and the app still runs: every clinic stays on
the starter plan and the billing page says so. To turn subscriptions on:

1. Create two recurring prices in the Stripe dashboard and put their ids in
   `STRIPE_PRICE_STARTER` and `STRIPE_PRICE_CLINIC`.
2. Add `STRIPE_SECRET_KEY`.
3. Point a webhook endpoint at `https://<your-domain>/api/stripe/webhook` for
   `checkout.session.completed`, `customer.subscription.*` and
   `invoice.payment_failed`, then put its signing secret in
   `STRIPE_WEBHOOK_SECRET`. Locally: `stripe listen --forward-to localhost:3000/api/stripe/webhook`.

Stripe owns the billing state; the `subscriptions` table mirrors it so the app
can check a plan without calling Stripe on every request. With Stripe
configured, **plan limits are enforced**, not just displayed: adding a patient
or inviting a colleague beyond the plan's limit is refused with an upgrade
prompt.

Without Stripe, the patient limit is **not** enforced. Nobody could upgrade in
that case, so enforcing it would only lock people out of features — a dead end
in a public demo. The billing page says so, and shows that usage as unlimited.

Team seats are the exception and always apply: the free plan is the owner plus
two teammates, and pending invitations count as taken seats. A third invitation
is refused with "You can add up to two people on the free plan; please upgrade
your plan to add more."

## Not built yet

- **Device sync**: Apple Health, Fitbit and Google Fit are shown as disabled.
- **Sending invitation emails**: the invitation link is generated and shown to
  the owner to share; no email is sent yet.

## Working with health data

Health data is sensitive personal data under the LGPD (art. 11) and the GDPR.
Before using this with real people: record consent (the sign-up form already
does), publish a real privacy policy, add data export and deletion, and confirm
the compliance terms of every vendor in the stack. The demo content in this
repository is synthetic.
