#!/usr/bin/env node
/**
 * Read-only verification for the Outseta spike.
 *
 *   node scripts/verify.mjs someone@example.com
 *
 * Makes the "one person, two accounts, two subscriptions, no duplicates"
 * check objective instead of eyeballed in the Outseta dashboard. Creates
 * and modifies nothing.
 */

try {
  process.loadEnvFile('.env');
} catch {
  // Fine if the env is already exported into the shell.
}

const SUBDOMAIN = process.env.OUTSETA_SUBDOMAIN;
const API_KEY = process.env.OUTSETA_API_KEY;
const SECRET_KEY = process.env.OUTSETA_SECRET_KEY;

const email = process.argv[2];

if (!email) {
  console.error('usage: node scripts/verify.mjs <email>');
  process.exit(1);
}
if (!SUBDOMAIN || !API_KEY || !SECRET_KEY) {
  console.error('Missing OUTSETA_SUBDOMAIN / OUTSETA_API_KEY / OUTSETA_SECRET_KEY. Copy .env.example to .env.');
  process.exit(1);
}

// Mirrors src/lib/outseta.ts: OUTSETA_BASE_URL points this at a local mock.
const BASE_URL = process.env.OUTSETA_BASE_URL
  ? process.env.OUTSETA_BASE_URL.replace(/\/$/, '')
  : `https://${SUBDOMAIN}.outseta.com/api/v1`;

async function get(path) {
  const response = await fetch(`${BASE_URL}/${path}`, {
    headers: {
      Authorization: `Outseta ${API_KEY}:${SECRET_KEY}`,
      'Content-Type': 'application/json',
    },
  });
  const body = await response.text();
  if (!response.ok) {
    console.error(`GET ${path} -> ${response.status}`);
    console.error(body);
    process.exit(1);
  }
  return JSON.parse(body);
}

const people = await get(`crm/people?Email=${encodeURIComponent(email)}`);
const matches = people.items ?? [];

console.log(`\nPeople matching ${email}: ${matches.length}`);

if (matches.length === 0) {
  console.log('No person found — nothing further to check.');
  process.exit(0);
}
if (matches.length > 1) {
  // The failure mode the spike is meant to rule out.
  console.log('WARNING: more than one Person shares this email — duplicates were created.');
  for (const person of matches) console.log(`  - ${person.Uid}`);
}

const person = matches[0];
console.log(`Person Uid: ${person.Uid}  (${person.FirstName ?? ''} ${person.LastName ?? ''})`.trimEnd());

const fields = encodeURIComponent('*,PersonAccount.*,PersonAccount.Person.Uid');
const accounts = await get(`crm/accounts?fields=${fields}&limit=100`);

const linked = (accounts.items ?? []).filter((account) =>
  (account.PersonAccount ?? []).some((link) => link.Person?.Uid === person.Uid),
);

const subscriptions = await get(
  `billing/subscriptions?fields=${encodeURIComponent('*,Account.Uid,Plan.Name')}&limit=100`,
);

console.log(`\nAccounts linked to this person: ${linked.length}`);
for (const account of linked) {
  const subs = (subscriptions.items ?? []).filter((sub) => sub.Account?.Uid === account.Uid);
  console.log(`  - ${account.Name}  [${account.Uid}]`);
  if (subs.length === 0) {
    console.log('      (no subscription)');
  }
  for (const sub of subs) {
    console.log(`      subscription ${sub.Uid} -> plan "${sub.Plan?.Name ?? '?'}"`);
  }
}

console.log(
  `\nSummary: ${matches.length} person / ${linked.length} account(s) / ` +
    `${linked.reduce(
      (total, account) =>
        total + (subscriptions.items ?? []).filter((sub) => sub.Account?.Uid === account.Uid).length,
      0,
    )} subscription(s)\n`,
);
