# Outseta multi-event registration spike — runbook & results

## The question

NSA Hawaii sells every event registration as an Outseta **Plan** through Outseta's
**embedded sign-up widget**. That widget checks whether the submitted email already
exists as a Person and, if it does, refuses to continue and demands a login.

So a guest who registers for Event A cannot register for Event B — they hit a login
wall mid-checkout. This is the client's #1 stated problem.

**Hypothesis:** skip the embed and drive registration through the Outseta REST API
server-side. `PersonAccount` is a many-to-many join between Person and Account, so one
Person can legitimately hold several Accounts — no login wall, no duplicate Person records.

**The open risk:** does creating an Account this way still fire Outseta's automatic
"confirm your email / set a password" flow? That flow is documented as tied to the
sign-up embed and the "Send sign up confirmation email" setting. If it fires anyway it
is probably a settings toggle — but that needs an empirical answer, not a guess.

This is a throwaway spike, not the real site.

---

## What has been verified so far

Verified offline, against a local mock (`scripts/mock-outseta.mjs`) that mimics
Outseta's response envelopes:

- [x] Astro server build compiles and runs
- [x] **New email → `branch: "new-person"`**, Person + Account + Subscription created
- [x] **Same email again → `branch: "existing-person"`**, a *second* Account against the
      *same* `personUid`, no duplicate Person
- [x] `scripts/verify.mjs` correctly reports `1 person / 2 accounts / 2 subscriptions`
- [x] Error paths surface Outseta's response body verbatim rather than swallowing it

**This proves the handler's own logic is correct. It does not prove the hypothesis.**
The mock imitates Outseta's response shapes, not its behaviour — it cannot tell us
whether the real API imposes a login wall or sends an email. Everything below still
needs a live run.

### Blocker for running it from a Claude Code session

`https://*.outseta.com` is **not in this environment's network allowlist**
(`CONNECT tunnel failed, 403`). To run the live scenarios from a session rather than
locally, add `*.outseta.com` to the environment's network egress settings — see
https://code.claude.com/docs/en/claude-code-on-the-web. Running locally needs no such change.

---

## Setup

Outseta has no sandbox/staging mode — there is only one environment per account, and
every write against it is real. So "sandbox" here means a **separate, throwaway Outseta
account** (their free trial signup, unrelated to NSA Hawaii's account), not a feature
Outseta provides. That keeps the live scenarios against real API behavior while creating
zero risk to NSA Hawaii's actual members. **Never run this against NSA Hawaii's live
account** — it creates real People, Accounts and Subscriptions with no undo.

1. Sign up for a new, unrelated Outseta trial account at outseta.com (not NSA Hawaii's).
2. In that throwaway account, create two **$0** plans: "Test Event A" and "Test Event B". Note each `Uid`.
3. Settings → Integrations → API Keys → create a key pair.
4. `cp .env.example .env` and fill in all five values. `.env` is gitignored; keep it that way.
5. `npm install`
6. `npm run dev` → http://localhost:4321

When the spike is done, delete the throwaway account (or at minimum its test People/
Accounts/Subscriptions) rather than leaving it live.

Use an email address whose **inbox you can actually read** — scenario 3 is unanswerable otherwise.

### Offline sanity check (no credentials)

```bash
node scripts/mock-outseta.mjs 8787 &
# set OUTSETA_BASE_URL=http://localhost:8787/api/v1 in .env, plus dummy key values
npm run dev
```

---

## Scenarios — run in order, fill in as you go

### 1. New email → Event A

Submit the form with a never-before-used email.

| | |
|---|---|
| Expected | `branch: "new-person"`, Person + Account + Subscription created |
| Actual | _(fill in)_ |
| Pass? | _(fill in)_ |

### 2. Same email → Event B — **the core test**

Submit again with the **same** email, choosing Event B.

| | |
|---|---|
| Expected | `branch: "existing-person"`, a second Account + Subscription, **no login prompt**, **no second Person** |
| Actual | _(fill in)_ |
| Login wall appeared? | _(fill in — this is the headline finding)_ |
| Pass? | _(fill in)_ |

### 3. Confirmation email — check the inbox after **each** of the above

Record these separately. They may well differ, and the scenario-2 answer is the one that
matters for returning customers.

| | Email received? | Subject / content |
|---|---|---|
| After scenario 1 | _(fill in)_ | _(fill in)_ |
| After scenario 2 | _(fill in)_ | _(fill in)_ |

### 4. CRM check

```bash
node scripts/verify.mjs <the-email-you-used>
```

Expect `1 person / 2 accounts / 2 subscriptions`. Cross-check in Outseta's People and
Accounts views.

| | |
|---|---|
| Script output | _(paste)_ |
| Duplicate People? | _(fill in)_ |

---

## If the confirmation email does fire

Not a spike failure — it's the branch we expected might happen. Record it, then try in order:

1. Settings → the "Send sign up confirmation email" toggle
2. Per-plan email settings
3. Whether `POST /crm/accounts` accepts a suppression query param

Note which one worked. **If none does, that is a material finding for the quote** and
should be reported plainly rather than worked around quietly.

---

## Verdict

| Question | Answer |
|---|---|
| Multi-account-per-person works end to end? | _(fill in)_ |
| Any login wall? | _(fill in)_ |
| Confirmation email — first registration? | _(fill in)_ |
| Confirmation email — subsequent ones? | _(fill in)_ |
| Mitigation needed, and did it work? | _(fill in)_ |
| Anything affecting the 16–30 hr estimate? | _(fill in)_ |

---

## Scope

**Covered:** the identity question only — can a returning customer register for a second
event without hitting a login wall.

**Not covered, and still unvalidated for the build:**

- **Payment capture.** $0 plans only. A paid plan requires billing details at
  `firsttimesubscription`; that path is untested. Worth naming explicitly in the quote.
- Member vs non-member pricing logic
- Sanity content layer, real event modelling, production UI

---

## API notes (verified against the REST API and `tiltcamp/outseta-api-client`)

- Base: `https://{subdomain}.outseta.com/api/v1/`
- Auth: `Authorization: Outseta {apiKey}:{secretKey}` — server-side only
- Lookup: `GET /crm/people?Email={email}` → `{ items: [...] }`, length 0 or 1
- `POST /crm/accounts` — `PersonAccount` takes **two shapes**, which is what makes this clean:
  - existing person → `[{ Person: { Uid }, IsPrimary: true }]`
  - new person → `[{ Person: { Email, FirstName, LastName }, IsPrimary: true }]` (creates inline)
- Subscribe: `PUT /billing/subscriptions/firsttimesubscription` — **PUT, not POST**
- Always append `?fields=*,PersonAccount.*,PersonAccount.Person.Uid` — without it Outseta
  omits nested Person data and verification looks like a failure when it isn't
- `AccountStage`: `Trialing=2, Subscribing=3, Cancelling=4, Expired=5, TrialExpired=6, PastDue=7`
- Outseta answers bad input with **400 + a validation body**, not an exception
