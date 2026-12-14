#!/usr/bin/env node
// Live check for step 16's Events extension (poll delivery).
//
// It signs in through the real OAuth flow, connects to the deployed /mcp endpoint as a
// client that declares the Events extension, then proves four things:
//
//   1. events/list publishes order.created and sales.threshold_reached.
//   2. events/poll receives a new order.created after create_order saves an order.
//   3. events/poll receives sales.threshold_reached after a month crosses the target.
//   4. polling again with the cursor that delivered an event does not deliver it twice.
//
// The account needs one customer and one product before create_order can run. If
// DATABASE_URL is set (it is in .dev.vars), the script adds one of each to the account's
// own company, so it never touches another company's data. Without DATABASE_URL it falls
// back to ids that get_sales_summary returns.
//
// Run it from the step-16-security-hardening folder:
//
//   node --env-file=.dev.vars scripts/live-events-check.mjs
//
// The .dev.vars BETTER_AUTH_URL is deliberately not used: it points at localhost. The
// default here is the deployed step 16 Worker.
//
// Optional environment:
//   STEP16_BASE  override the deployed origin
//   EMAIL/PASSWORD  reuse an account instead of signing up a throwaway one
//   CLIENT_ID    reuse a registered OAuth client instead of registering one
//
// Tokens, cookies, passwords and the auth secret are never printed.

import { createHash, randomBytes } from 'node:crypto';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import * as z from 'zod/v4';
import { Pool } from '@neondatabase/serverless';

const BASE = (
  process.env.STEP16_BASE ??
  'https://learn-mcp-step-16.learn-mcp-steps.workers.dev'
).replace(/\/+$/, '');
const AUTH = `${BASE}/api/auth`;
const MCP_URL = `${BASE}/mcp`;
const REDIRECT = 'https://claude.ai/api/mcp/auth_callback';
const SCOPE = 'openid offline_access sales:read sales:write admin:members';
const EVENTS_EXT = 'io.modelcontextprotocol/events';
const ORDER_CREATED = 'order.created';
const SALES_THRESHOLD = 'sales.threshold_reached';
const THRESHOLD_TARGET = 0.01;
const THRESHOLD_MONTH = '2031-12';
const POLL_TIMEOUT_MS = 45_000;
const POLL_INTERVAL_MS = 1_500;

const PollResult = z
  .object({
    events: z.array(
      z.object({
        eventId: z.string(),
        name: z.string(),
        timestamp: z.string(),
        data: z.record(z.string(), z.unknown()),
      }),
    ),
    cursor: z.string().nullable(),
    truncated: z.boolean(),
    hasMore: z.boolean(),
    nextPollMs: z.number(),
  })
  .passthrough();

const ListResult = z
  .object({ events: z.array(z.record(z.string(), z.unknown())) })
  .passthrough();

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function b64url(buffer) {
  return Buffer.from(buffer)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

async function readJson(res, label) {
  const body = await res.text();
  if (!res.ok) {
    let hint = body.slice(0, 300);
    try {
      const parsed = JSON.parse(body);
      hint = parsed.message ?? parsed.error_description ?? parsed.error ?? hint;
    } catch {
      // Keep the short text body.
    }
    throw new Error(`${label} failed: HTTP ${res.status} ${hint}`);
  }
  try {
    return JSON.parse(body);
  } catch {
    throw new Error(`${label} returned a non-JSON body (HTTP ${res.status}).`);
  }
}

// ---------------------------------------------------------------------------
// OAuth: dynamic client registration, PKCE code flow, sign-up/sign-in, token
// ---------------------------------------------------------------------------

async function authorize() {
  const cookies = new Map();
  const cookieHeader = () => [...cookies].map(([k, v]) => `${k}=${v}`).join('; ');

  const storeCookies = (res) => {
    const set = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
    for (const cookie of set) {
      const pair = cookie.split(';')[0];
      const at = pair.indexOf('=');
      const name = pair.slice(0, at).trim();
      const value = pair.slice(at + 1).trim();
      if (!value || /max-age=0/i.test(cookie)) cookies.delete(name);
      else cookies.set(name, value);
    }
  };

  const req = async (url, init = {}) => {
    const headers = new Headers(init.headers);
    if (cookies.size) headers.set('cookie', cookieHeader());
    if ((init.method ?? 'GET').toUpperCase() !== 'GET') {
      if (!headers.has('origin')) headers.set('origin', BASE);
      if (!headers.has('referer')) headers.set('referer', `${BASE}/`);
    }
    const res = await fetch(url, { ...init, headers, redirect: 'manual' });
    storeCookies(res);
    return res;
  };

  const reusingAccount = Boolean(process.env.EMAIL);
  if (reusingAccount && !process.env.PASSWORD) {
    throw new Error('EMAIL is set but PASSWORD is not. Set both to reuse an account.');
  }

  const email = process.env.EMAIL ?? `step16-live-${Date.now()}@example.com`;
  const password =
    process.env.PASSWORD ?? `Check-${randomBytes(9).toString('hex')}-15`;

  // 1. Register a public client allowed to come back to Claude's callback, unless the
  // caller supplied a client id from an earlier run (registration is rate limited).
  let clientId = process.env.CLIENT_ID;
  if (!clientId) {
    const registered = await readJson(
      await req(`${AUTH}/oauth2/register`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({
          client_name: 'step16-live-events-check',
          redirect_uris: [REDIRECT],
          grant_types: ['authorization_code', 'refresh_token'],
          response_types: ['code'],
          token_endpoint_auth_method: 'none',
          scope: SCOPE,
        }),
      }),
      'client registration',
    );
    clientId = registered.client_id;
    if (!clientId) throw new Error('Client registration returned no client_id.');
    console.log('setup: registered a public OAuth client');
  } else {
    console.log('setup: reusing CLIENT_ID from the environment');
  }

  // 2. Start the authorization request with PKCE.
  const verifier = b64url(randomBytes(32));
  const challenge = b64url(createHash('sha256').update(verifier).digest());
  const state = b64url(randomBytes(16));
  const authUrl = new URL(`${AUTH}/oauth2/authorize`);
  authUrl.search = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: REDIRECT,
    scope: SCOPE,
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    resource: MCP_URL,
  }).toString();

  const started = await req(authUrl.toString(), {
    headers: { accept: 'application/json' },
  });
  let next = await readJson(started, 'authorization request');

  // 3. Create a throwaway account on first use. Signing in later with the same
  // oauth_query resumes the authorization request.
  if (!reusingAccount) {
    const signUp = await req(`${AUTH}/sign-up/email`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ name: 'Step 16 live check', email, password }),
    });
    if (signUp.status === 429) {
      throw new Error(
        'sign-up is rate limited (10/hour per IP). Set EMAIL and PASSWORD to reuse an account.',
      );
    }
    await readJson(signUp, 'sign-up');
    console.log('setup: signed up a throwaway account for an empty company');
  }

  if (!next.redirect || !next.url) {
    throw new Error('The authorization request did not ask for a sign-in or redirect.');
  }

  if (new URL(next.url, BASE).searchParams.has('code')) {
    // A session already existed; nothing to sign in.
  } else {
    const oauthQuery = new URL(next.url, BASE).search.slice(1);
    const signedIn = await req(`${AUTH}/sign-in/email`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ email, password, oauth_query: oauthQuery }),
    });
    if (signedIn.status === 429) {
      throw new Error('sign-in is rate limited (10/minute per IP). Wait a minute and retry.');
    }
    next = await readJson(signedIn, 'sign-in');
  }

  // 4. Walk the remaining screens: choose a company, then consent.
  for (let step = 0; step < 6; step += 1) {
    if (!next.redirect || !next.url) break;
    const target = new URL(next.url, BASE);
    if (target.origin !== new URL(BASE).origin) break; // the callback itself

    if (target.pathname === '/select-company') {
      const orgs = await readJson(
        await req(`${AUTH}/organization/list`, { headers: { accept: 'application/json' } }),
        'company list',
      );
      const orgId = Array.isArray(orgs) ? orgs[0]?.id : undefined;
      if (!orgId) throw new Error('The account has no company to select.');
      await readJson(
        await req(`${AUTH}/organization/set-active`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify({ organizationId: orgId }),
        }),
        'company selection',
      );
      next = await readJson(
        await req(`${AUTH}/oauth2/continue`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify({ postLogin: true, oauth_query: target.search.slice(1) }),
        }),
        'authorization continue',
      );
      continue;
    }

    if (target.pathname === '/consent') {
      next = await readJson(
        await req(`${AUTH}/oauth2/consent`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify({ accept: true, oauth_query: target.search.slice(1) }),
        }),
        'consent',
      );
      continue;
    }

    break;
  }

  if (!next.redirect || !next.url) {
    throw new Error('The authorization flow stopped before returning a code.');
  }

  const callback = new URL(next.url);
  const code = callback.searchParams.get('code');
  if (!code) throw new Error('The callback URL did not contain an authorization code.');
  if (callback.searchParams.get('state') !== state) {
    throw new Error('The callback state did not match the request.');
  }
  if (callback.origin !== new URL(REDIRECT).origin) {
    throw new Error(`The callback went to an unexpected host: ${callback.host}.`);
  }

  // 5. Exchange the code for an access token.
  const tokenRes = await req(`${AUTH}/oauth2/token`, {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      accept: 'application/json',
    },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: REDIRECT,
      client_id: clientId,
      code_verifier: verifier,
      resource: MCP_URL,
    }),
  });
  const token = await readJson(tokenRes, 'token exchange');
  if (!token.access_token) throw new Error('The token response contained no access token.');

  const claims = JSON.parse(
    Buffer.from(token.access_token.split('.')[1], 'base64url').toString('utf8'),
  );
  const orgId = claims.org_id ?? claims.orgId ?? claims.organization_id;
  if (!orgId) throw new Error('The access token does not carry a company id.');

  console.log(
    `setup: authorized a ${claims.scope ?? 'unknown'} token for an account in a company`,
  );
  return { accessToken: token.access_token, orgId };
}

// ---------------------------------------------------------------------------
// MCP client and tool helpers
// ---------------------------------------------------------------------------

let client;

async function callTool(name, args) {
  const res = await client.callTool({ name, arguments: args });
  const content = Array.isArray(res.content) ? res.content : [];
  const text = content
    .filter((part) => part.type === 'text')
    .map((part) => part.text)
    .join('\n');
  if (res.isError) {
    throw new Error(`${name} failed: ${(text || 'no message').slice(0, 400)}`);
  }
  let structured = res.structuredContent;
  if (!structured) {
    try {
      structured = JSON.parse(text);
    } catch {
      structured = undefined;
    }
  }
  return { structured, text };
}

async function poll(name, args, cursor, maxEvents = 25) {
  return client.request(
    {
      method: 'events/poll',
      params: { name, arguments: args, cursor, maxEvents },
    },
    PollResult,
  );
}

// Poll until `predicate` matches one event, or throw after the timeout. Returns the
// matching event and the cursor from the poll that returned it.
async function pollUntil(name, args, cursor, predicate, label) {
  const deadline = Date.now() + POLL_TIMEOUT_MS;
  let seen = 0;
  while (Date.now() < deadline) {
    const res = await poll(name, args, cursor);
    seen += res.events.length;
    const hit = res.events.find(predicate);
    if (hit) {
      return { hit, cursor: res.cursor ?? cursor, polled: res };
    }
    cursor = res.cursor ?? cursor;
    if (res.hasMore) continue;
    await sleep(POLL_INTERVAL_MS);
  }
  throw new Error(
    `no matching ${name} event within ${POLL_TIMEOUT_MS / 1000}s (${seen} other events seen)`,
  );
}

// Keep polling from `cursor` and collect every event id seen until one matches `predicate`
// or time runs out. Used to prove an older event is never delivered a second time.
async function collectUntil(name, args, cursor, predicate) {
  const deadline = Date.now() + POLL_TIMEOUT_MS;
  const events = [];
  let found = false;
  while (Date.now() < deadline) {
    const res = await poll(name, args, cursor);
    events.push(...res.events);
    cursor = res.cursor ?? cursor;
    if (events.some(predicate)) {
      found = true;
      break;
    }
    if (res.hasMore) continue;
    await sleep(POLL_INTERVAL_MS);
  }
  return { events, found, cursor };
}

// ---------------------------------------------------------------------------
// Company data: one customer and one product, scoped to this account's company
// ---------------------------------------------------------------------------

async function discoverIds(orgId) {
  const ids = { customerId: undefined, productId: undefined, source: undefined };

  if (process.env.DATABASE_URL) {
    const pool = new Pool({ connectionString: process.env.DATABASE_URL });
    try {
      const category = await pool.query(
        `INSERT INTO public.categories (org_id, name)
         VALUES ($1, $2)
         ON CONFLICT (org_id, name) DO UPDATE SET name = EXCLUDED.name
         RETURNING category_id`,
        [orgId, 'Live check category'],
      );
      const product = await pool.query(
        `INSERT INTO public.products (org_id, category_id, name, current_price, description)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (org_id, name) DO UPDATE SET current_price = EXCLUDED.current_price
         RETURNING product_id`,
        [
          orgId,
          category.rows[0].category_id,
          'Live check widget',
          '25.00',
          'Live check widget - a product the events check sells',
        ],
      );
      const customer = await pool.query(
        `INSERT INTO public.customers (org_id, name, email, city)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (org_id, email) DO UPDATE SET name = EXCLUDED.name
         RETURNING customer_id`,
        [orgId, 'Live check customer', 'live-check@example.com', 'Karachi'],
      );
      ids.customerId = customer.rows[0].customer_id;
      ids.productId = product.rows[0].product_id;
      ids.source = 'database';
    } finally {
      await pool.end();
    }
  }

  if (!ids.customerId || !ids.productId) {
    const customers = await callTool('get_sales_summary', { by: 'customer', limit: 1 });
    const products = await callTool('get_sales_summary', { by: 'product', limit: 1 });
    const customerRows = customers.structured?.rows ?? [];
    const productRows = products.structured?.rows ?? [];
    ids.customerId = customerRows[0]?.customer_id;
    ids.productId = productRows[0]?.product_id;
    ids.source = 'existing sales data';
    if (!ids.customerId || !ids.productId) {
      throw new Error(
        'the company has no sales data and DATABASE_URL is not set. Set DATABASE_URL ' +
          '(the step-16 Neon branch) or pass EMAIL/PASSWORD for a company that has data.',
      );
    }
  }

  return ids;
}

async function findEmptyMonth() {
  const candidates = [THRESHOLD_MONTH, '2031-11', '2030-12'];
  for (const month of candidates) {
    const summary = await callTool('get_sales_summary', {
      by: 'month',
      start_date: `${month}-01`,
      end_date: `${month}-28`,
      limit: 1,
    });
    const rows = summary.structured?.rows ?? [];
    if (rows.length === 0) return month;
  }
  throw new Error(
    `no empty month among ${candidates.join(', ')} to cross the threshold in.`,
  );
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

const results = [];

async function check(number, title, run) {
  try {
    const detail = await run();
    results.push({ number, ok: true });
    console.log(`PASS ${number}. ${title}${detail ? ` — ${detail}` : ''}`);
  } catch (error) {
    results.push({ number, ok: false, error: error.message });
    console.log(`FAIL ${number}. ${title} — ${error.message}`);
  }
}

async function main() {
  console.log(`live events check against ${BASE}`);

  const { accessToken, orgId } = await authorize();

  client = new Client(
    { name: 'step16-live-events-check', version: '1.0.0' },
    {
      capabilities: { extensions: { [EVENTS_EXT]: { listChanged: false } } },
      versionNegotiation: { mode: { pin: '2026-07-28' } },
    },
  );
  const transport = new StreamableHTTPClientTransport(new URL(MCP_URL), {
    requestInit: { headers: { Authorization: `Bearer ${accessToken}` } },
  });
  await client.connect(transport);
  console.log('setup: connected to /mcp with the Events extension declared');

  const ids = await discoverIds(orgId);
  const emptyMonth = await findEmptyMonth();
  console.log(`setup: using one customer and one product (${ids.source}); target month ${emptyMonth}`);

  const stamp = Date.now().toString(36).toUpperCase();
  const orderRef = `LIVE-${stamp}`;
  const thresholdRef = `LIVE-${stamp}-T`;
  const today = new Date().toISOString().slice(0, 10);

  // Check 1: the catalog.
  await check(1, 'events/list publishes both events', async () => {
    const list = await client.request(
      { method: 'events/list', params: {} },
      ListResult,
    );
    const names = list.events.map((event) => event.name);
    for (const expected of [ORDER_CREATED, SALES_THRESHOLD]) {
      if (!names.includes(expected)) {
        throw new Error(`events/list did not include ${expected} (got ${names.join(', ')})`);
      }
    }
    for (const event of list.events) {
      const delivery = Array.isArray(event.delivery) ? event.delivery : [];
      if (!delivery.includes('poll')) {
        throw new Error(`${event.name} does not advertise poll delivery`);
      }
      if (!event.payloadSchema) {
        throw new Error(`${event.name} has no payloadSchema`);
      }
    }
    return `${names.join(', ')}; both advertise poll and carry a payloadSchema`;
  });

  let orderEvent;
  let orderCursor;

  // Check 2: order.created after a saved order.
  await check(2, 'events/poll receives a new order.created', async () => {
    const baseline = await poll(ORDER_CREATED, {}, null);
    if (baseline.events.length !== 0) {
      throw new Error(`the first poll (cursor null) replayed ${baseline.events.length} events`);
    }
    const created = await callTool('create_order', {
      customer_id: ids.customerId,
      order_date: today,
      source_ref: orderRef,
      items: [{ product_id: ids.productId, quantity: 2 }],
    });
    const order = created.structured;
    if (!order?.order_id) throw new Error('create_order returned no saved order id');

    const { hit, cursor } = await pollUntil(
      ORDER_CREATED,
      {},
      baseline.cursor,
      (event) => event.data?.orderId === order.order_id,
      'order.created for the new order',
    );
    if (hit.data.total !== order.total) {
      throw new Error(
        `event total ${String(hit.data.total)} does not match the saved order total ${order.total}`,
      );
    }
    if (hit.data.customerId !== order.customer_id) {
      throw new Error('event customerId does not match the saved order');
    }
    orderEvent = hit;
    orderCursor = cursor;
    return `eventId ${hit.eventId}, orderId ${hit.data.orderId}, total ${hit.data.total}`;
  });

  // Check 3: sales.threshold_reached after crossing the month's target.
  await check(3, 'events/poll receives sales.threshold_reached', async () => {
    const saved = await callTool('update_company_settings', {
      currency: 'USD',
      fiscal_year_start_month: 1,
      sales_threshold: THRESHOLD_TARGET,
    });
    if (saved.structured?.sales_threshold !== THRESHOLD_TARGET) {
      throw new Error(
        `update_company_settings returned sales_threshold ${String(saved.structured?.sales_threshold)}`,
      );
    }

    const baseline = await poll(SALES_THRESHOLD, {}, null);
    if (baseline.events.length !== 0) {
      throw new Error(`the first threshold poll replayed ${baseline.events.length} events`);
    }

    const created = await callTool('create_order', {
      customer_id: ids.customerId,
      order_date: `${emptyMonth}-15`,
      source_ref: thresholdRef,
      items: [{ product_id: ids.productId, quantity: 2 }],
    });
    const order = created.structured;
    if (!order?.order_id) throw new Error('the threshold order was not saved');

    const { hit } = await pollUntil(
      SALES_THRESHOLD,
      {},
      baseline.cursor,
      (event) => event.data?.period === emptyMonth,
      `sales.threshold_reached for ${emptyMonth}`,
    );
    if (hit.data.threshold !== String(THRESHOLD_TARGET)) {
      throw new Error(
        `event threshold ${String(hit.data.threshold)} is not ${String(THRESHOLD_TARGET)}`,
      );
    }
    if (hit.data.total !== order.total) {
      throw new Error(
        `event total ${String(hit.data.total)} does not match the month total ${order.total}`,
      );
    }
    if (!hit.data.crossedAt) throw new Error('the threshold event has no crossedAt');
    return `eventId ${hit.eventId}, period ${hit.data.period}, total ${hit.data.total}, threshold ${hit.data.threshold}`;
  });

  // Check 4: the cursor that delivered an event never delivers it again.
  await check(4, 'polling with the returned cursor does not repeat an event', async () => {
    if (!orderEvent || !orderCursor) {
      throw new Error('check 2 did not deliver an order.created event to compare against');
    }

    const again = await poll(ORDER_CREATED, {}, orderCursor);
    if (again.events.some((event) => event.eventId === orderEvent.eventId)) {
      throw new Error('the same event came back on an immediate re-poll');
    }

    // The threshold order has since created a newer order.created: polling from the old
    // cursor must return that newer event and still never repeat the delivered one.
    const newer = await collectUntil(
      ORDER_CREATED,
      {},
      orderCursor,
      (event) => event.data?.orderId && event.data.orderId !== orderEvent.data.orderId,
    );
    if (newer.events.some((event) => event.eventId === orderEvent.eventId)) {
      throw new Error('the delivered event came back while newer events were read');
    }
    if (!newer.found) {
      throw new Error('no newer order.created arrived, so cursor advance could not be proven');
    }
    return `immediate re-poll repeated nothing; from the same cursor, newer events arrived and ${orderEvent.eventId} stayed unique`;
  });

  await client.close().catch(() => undefined);

  const passed = results.filter((result) => result.ok).length;
  console.log(`summary: ${passed}/${results.length} checks passed`);
  if (passed !== results.length) process.exitCode = 1;
}

main().catch((error) => {
  console.log(`FAIL setup — ${error.message}`);
  process.exitCode = 1;
});
