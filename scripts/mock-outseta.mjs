#!/usr/bin/env node
/**
 * In-memory stand-in for the three Outseta endpoints the spike uses.
 *
 *   node scripts/mock-outseta.mjs [port]
 *
 * This exists to prove the handler's own logic — branch selection, request
 * shapes, error surfacing — without credentials and without creating real
 * records. It mimics Outseta's response envelopes, NOT its behaviour.
 *
 * It cannot answer the two questions the spike actually exists to answer:
 * whether the real API imposes a login wall, and whether it sends a
 * confirmation email. Those require the live run against a real (throwaway) account.
 */

import { createServer } from 'node:http';

const port = Number(process.argv[2] ?? 8787);

const people = new Map(); // email -> person
const accounts = [];
const subscriptions = [];

let counter = 0;
const uid = (prefix) => `${prefix}${(++counter).toString().padStart(6, '0')}`;

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${port}`);
  const path = url.pathname.replace(/^\/api\/v1\//, '');

  let body = '';
  for await (const chunk of req) body += chunk;
  const payload = body ? JSON.parse(body) : null;

  const send = (status, data) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(data));
  };

  if (!req.headers.authorization?.startsWith('Outseta ')) {
    return send(401, { Message: 'Unauthorized' });
  }

  if (req.method === 'GET' && path === 'crm/people') {
    const email = url.searchParams.get('Email');
    const match = people.get(email);
    return send(200, { items: match ? [match] : [], metadata: { total: match ? 1 : 0 } });
  }

  if (req.method === 'POST' && path === 'crm/accounts') {
    const link = payload?.PersonAccount?.[0]?.Person;
    if (!link) return send(400, { ErrorMessage: 'PersonAccount is required' });

    let person;
    if (link.Uid) {
      person = [...people.values()].find((candidate) => candidate.Uid === link.Uid);
      if (!person) return send(400, { ErrorMessage: `No person with Uid ${link.Uid}` });
    } else {
      // Mirrors Outseta's inline-person creation.
      person = {
        Uid: uid('person'),
        Email: link.Email,
        FirstName: link.FirstName,
        LastName: link.LastName,
      };
      people.set(person.Email, person);
    }

    const account = {
      Uid: uid('account'),
      Name: payload.Name,
      AccountStage: payload.AccountStage,
      PersonAccount: [{ Uid: uid('pa'), IsPrimary: true, Person: person }],
    };
    accounts.push(account);
    return send(200, account);
  }

  if (req.method === 'PUT' && path === 'billing/subscriptions/firsttimesubscription') {
    const accountUid = payload?.Account?.Uid;
    const planUid = payload?.Plan?.Uid;
    if (!accountUid || !planUid) {
      return send(400, { ErrorMessage: 'Account.Uid and Plan.Uid are required' });
    }
    const subscription = {
      Uid: uid('sub'),
      Account: { Uid: accountUid },
      Plan: { Uid: planUid, Name: `Mock plan ${planUid}` },
    };
    subscriptions.push(subscription);
    return send(200, subscription);
  }

  if (req.method === 'GET' && path === 'billing/subscriptions') {
    return send(200, { items: subscriptions, metadata: { total: subscriptions.length } });
  }

  if (req.method === 'GET' && path === 'crm/accounts') {
    return send(200, { items: accounts, metadata: { total: accounts.length } });
  }

  send(404, { ErrorMessage: `No mock for ${req.method} ${path}` });
});

server.listen(port, () => console.log(`mock outseta listening on http://localhost:${port}`));
