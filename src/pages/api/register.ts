import type { APIRoute } from 'astro';
import {
  createAccount,
  createSubscription,
  findPersonByEmail,
  OutsetaError,
} from '../../lib/outseta';

export const prerender = false;

/**
 * Events are resolved server-side from a fixed map so the browser can't post
 * an arbitrary plan Uid. The real build would read these from Sanity.
 */
const EVENTS: Record<string, { label: string; envVar: string }> = {
  a: { label: 'Test Event A', envVar: 'PLAN_UID_EVENT_A' },
  b: { label: 'Test Event B', envVar: 'PLAN_UID_EVENT_B' },
};

function planUidFor(envVar: string): string {
  const value = import.meta.env[envVar] ?? process.env[envVar];
  if (!value) throw new Error(`Missing required env var ${envVar} — copy .env.example to .env`);
  return String(value);
}

function json(body: unknown, status: number) {
  return new Response(JSON.stringify(body, null, 2), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

export const POST: APIRoute = async ({ request }) => {
  // A running trace, returned on both success and failure, so a partial run
  // shows exactly which of the three calls broke.
  const steps: string[] = [];

  try {
    const { firstName, lastName, email, event } = await request.json();

    if (!firstName || !lastName || !email || !event) {
      return json({ error: 'firstName, lastName, email and event are all required' }, 400);
    }

    const selected = EVENTS[event];
    if (!selected) {
      return json({ error: `Unknown event "${event}" — expected one of: ${Object.keys(EVENTS).join(', ')}` }, 400);
    }
    const planUid = planUidFor(selected.envVar);

    // 1. Does this email already exist as a Person? This is the exact check
    //    the sign-up embed uses to slam the door — here it only picks a branch.
    const existing = await findPersonByEmail(email);
    const branch = existing ? 'existing-person' : 'new-person';
    steps.push(`lookup: ${branch}${existing ? ` (${existing.Uid})` : ''}`);

    // 2. New Account either way. For a returning email this is a SECOND
    //    account against the SAME person — the thing under test.
    const account = await createAccount({
      name: `${firstName} ${lastName} — ${selected.label}`,
      person: existing ? { uid: existing.Uid } : { email, firstName, lastName },
    });
    steps.push(`account created: ${account.Uid}`);

    // 3. Attach the $0 plan.
    const subscription = await createSubscription({ accountUid: account.Uid, planUid });
    steps.push(`subscription created: ${subscription.Uid}`);

    const personUid = existing?.Uid ?? account.PersonAccount?.[0]?.Person?.Uid ?? null;

    return json(
      {
        ok: true,
        // The single most important signal in the spike.
        branch,
        event: selected.label,
        personUid,
        accountUid: account.Uid,
        subscriptionUid: subscription.Uid,
        steps,
      },
      200,
    );
  } catch (error) {
    if (error instanceof OutsetaError) {
      return json(
        {
          ok: false,
          error: 'Outseta rejected the request',
          status: error.status,
          request: `${error.method} ${error.path}`,
          // Verbatim — this body is the finding when something fails.
          outsetaResponse: error.body,
          steps,
        },
        502,
      );
    }

    return json(
      { ok: false, error: error instanceof Error ? error.message : String(error), steps },
      500,
    );
  }
};
