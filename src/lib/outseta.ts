/**
 * Minimal server-side Outseta REST client.
 *
 * Only the four calls the spike needs. This deliberately does not use the
 * community `outseta-api-client` package: the point of the spike is to see
 * exactly what goes over the wire and exactly what comes back, and a wrapper
 * that throws away response bodies would defeat that.
 *
 * Every call here uses the server API key pair and must never run in the
 * browser.
 */

/** Outseta's AccountStage enum. 3 = Subscribing. */
export const ACCOUNT_STAGE_SUBSCRIBING = 3;

/**
 * Without this, Outseta omits the nested Person data from the account
 * response and verification looks like a failure when it isn't.
 */
const ACCOUNT_FIELDS = '*,PersonAccount.*,PersonAccount.Person.Uid,PersonAccount.Person.Email';

export interface Person {
  Uid: string;
  Email: string;
  FirstName?: string;
  LastName?: string;
}

export interface Account {
  Uid: string;
  Name: string;
  PersonAccount?: Array<{ Uid: string; IsPrimary: boolean; Person?: Person }>;
}

export interface Subscription {
  Uid: string;
  Plan?: { Uid: string; Name?: string };
  Account?: { Uid: string };
}

/** A non-2xx from Outseta, with the response body preserved. */
export class OutsetaError extends Error {
  constructor(
    readonly status: number,
    readonly method: string,
    readonly path: string,
    readonly body: unknown,
  ) {
    super(`Outseta ${method} ${path} -> ${status}: ${JSON.stringify(body)}`);
    this.name = 'OutsetaError';
  }
}

function env(name: string): string {
  // import.meta.env is what Astro populates from .env; process.env covers
  // real deployments where the value is injected by the host.
  const value = import.meta.env[name] ?? process.env[name];
  if (!value) throw new Error(`Missing required env var ${name} — copy .env.example to .env`);
  return String(value);
}

/**
 * Real runs hit https://{subdomain}.outseta.com. OUTSETA_BASE_URL overrides
 * that so the handler can be exercised against a local mock without
 * credentials (see scripts/mock-outseta.mjs).
 */
function baseUrl(): string {
  const override = import.meta.env.OUTSETA_BASE_URL ?? process.env.OUTSETA_BASE_URL;
  if (override) return String(override).replace(/\/$/, '');
  return `https://${env('OUTSETA_SUBDOMAIN')}.outseta.com/api/v1`;
}

async function outsetaFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const url = `${baseUrl()}/${path}`;
  const method = init.method ?? 'GET';

  const response = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Outseta ${env('OUTSETA_API_KEY')}:${env('OUTSETA_SECRET_KEY')}`,
      'Content-Type': 'application/json',
      ...init.headers,
    },
  });

  const raw = await response.text();
  let body: unknown;
  try {
    body = raw ? JSON.parse(raw) : null;
  } catch {
    body = raw;
  }

  // Outseta answers bad input with 400 + a validation body rather than an
  // exception. Swallowing that body is exactly how you misread a spike.
  if (!response.ok) throw new OutsetaError(response.status, method, path, body);

  return body as T;
}

/** Emails are unique per Person, so this is 0 or 1 result. */
export async function findPersonByEmail(email: string): Promise<Person | null> {
  const result = await outsetaFetch<{ items: Person[] }>(
    `crm/people?Email=${encodeURIComponent(email)}`,
  );
  return result.items?.[0] ?? null;
}

/**
 * The crux of the spike.
 *
 * `PersonAccount` accepts two shapes, which is what makes bypassing the
 * sign-up embed clean:
 *   - existing person -> link by Uid
 *   - new person      -> pass the fields, Outseta creates the Person inline
 *
 * Linking an existing Person to a second Account is precisely what the
 * embedded widget refuses to do.
 */
export async function createAccount(opts: {
  name: string;
  person: { uid: string } | { email: string; firstName: string; lastName: string };
}): Promise<Account> {
  const person =
    'uid' in opts.person
      ? { Uid: opts.person.uid }
      : {
          Email: opts.person.email,
          FirstName: opts.person.firstName,
          LastName: opts.person.lastName,
        };

  return outsetaFetch<Account>(`crm/accounts?fields=${encodeURIComponent(ACCOUNT_FIELDS)}`, {
    method: 'POST',
    body: JSON.stringify({
      Name: opts.name,
      AccountStage: ACCOUNT_STAGE_SUBSCRIBING,
      PersonAccount: [{ Person: person, IsPrimary: true }],
    }),
  });
}

/**
 * Note: PUT, not POST. Outseta's first-time subscription endpoint is a PUT.
 * For a $0 plan no payment details are required; a paid plan would need
 * billing info attached here, which this spike does not cover.
 */
export async function createSubscription(opts: {
  accountUid: string;
  planUid: string;
}): Promise<Subscription> {
  return outsetaFetch<Subscription>('billing/subscriptions/firsttimesubscription', {
    method: 'PUT',
    body: JSON.stringify({
      Account: { Uid: opts.accountUid },
      Plan: { Uid: opts.planUid },
      BillingRenewalTerm: 1,
    }),
  });
}

/** Read-only, used by scripts/verify.mjs and safe to call any time. */
export async function listAccounts(limit = 100): Promise<Account[]> {
  const result = await outsetaFetch<{ items: Account[] }>(
    `crm/accounts?fields=${encodeURIComponent(ACCOUNT_FIELDS)}&limit=${limit}`,
  );
  return result.items ?? [];
}
