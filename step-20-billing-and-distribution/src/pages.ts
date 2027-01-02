// The three small pages the OAuth flow sends a person to: sign in (or create an account),
// choose a company, and approve the connection. They are plain HTML served by this Worker,
// with a little script that calls Better Auth's own endpoints. No framework, no build step.
//
// Each page is served with a strict Content-Security-Policy and a fresh nonce, and the script
// only ever puts text into the page with textContent, never as HTML, so a hostile client name
// or scope string cannot inject markup.

const STYLE = `
  :root { color-scheme: light dark; font-family: system-ui, sans-serif; }
  body { max-width: 26rem; margin: 3rem auto; padding: 0 1rem; line-height: 1.5; }
  h1 { font-size: 1.3rem; }
  label { display: block; margin-top: 1rem; font-weight: 600; }
  input[type=text], input[type=email], input[type=password] { width: 100%; padding: .5rem; box-sizing: border-box; }
  button { margin-top: 1.25rem; margin-right: .5rem; padding: .55rem 1rem; cursor: pointer; }
  .secondary { background: none; border: none; text-decoration: underline; padding: 0; margin: 1rem 0 0; }
  #message { margin-top: 1rem; min-height: 1.5rem; }
  .error { color: #b00020; }
  ul { padding-left: 1.2rem; }
  .company { display: block; margin-top: .6rem; font-weight: 400; }
`;

// Shared by every page. Better Auth finishes the OAuth flow when a request carries the signed
// query (oauth_query) the page was opened with, and answers with { redirect: true, url }.
const COMMON_SCRIPT = `
  const oauthQuery = location.search.slice(1);
  const params = new URLSearchParams(location.search);
  const message = document.getElementById('message');
  const TIMEOUT = 30000; // 30 seconds

  function say(text, isError) {
    message.textContent = text;
    message.className = isError ? 'error' : '';
  }

  function disableButtons(disabled) {
    document.querySelectorAll('button').forEach(btn => btn.disabled = disabled);
  }

  async function post(path, body) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), TIMEOUT);

    try {
      const response = await fetch('/api/auth' + path, {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'content-type': 'application/json',
          'accept': 'application/json' // Request JSON response, not HTTP 302
        },
        body: JSON.stringify({ ...body, oauth_query: oauthQuery }),
        signal: controller.signal
      });
      clearTimeout(timeoutId);

      let data = null;
      try { data = await response.json(); } catch (e) {
        console.error('Failed to parse response as JSON:', e);
      }
      return { ok: response.ok, data };
    } catch (error) {
      clearTimeout(timeoutId);
      console.error('Request failed:', error);
      if (error.name === 'AbortError') {
        return { ok: false, data: { message: 'Request timed out. Please try again.' } };
      }
      return { ok: false, data: { message: 'Network error. Check your connection and try again.' } };
    }
  }

  async function get(path) {
    try {
      const response = await fetch('/api/auth' + path, {
        credentials: 'same-origin',
        headers: { 'accept': 'application/json' }
      });
      return await response.json();
    } catch (error) {
      console.error('GET request failed:', error);
      return null;
    }
  }

  function followRedirect(data) {
    if (data && data.redirect && typeof data.url === 'string') {
      say('Redirecting back to your app…', false);
      setTimeout(() => {
        location.href = data.url;
      }, 500);
      return true;
    }
    return false;
  }

  function problem(result, fallback) {
    if (result.data && result.data.error === 'invalid_signature') {
      return 'This connection link has expired. Go back to your MCP client and start the connection again.';
    }
    return (result.data && (result.data.message || result.data.error_description)) || fallback;
  }
`;

const SIGN_IN = {
  title: "Sign in to Stockroom notes",
  body: `
    <h1>Sign in to Stockroom notes</h1>
    <p id="intro">Sign in to connect your notes.</p>
    <label for="name" id="name-label" hidden>Your name</label>
    <input type="text" id="name" autocomplete="name" hidden />
    <label for="email">Email</label>
    <input type="email" id="email" autocomplete="email" />
    <label for="password">Password (at least 10 characters)</label>
    <input type="password" id="password" autocomplete="current-password" />
    <button id="submit">Sign in</button>
    <button id="toggle" class="secondary" type="button">Create an account instead</button>
    <p style="margin-top: 2rem; font-size: 0.9rem; color: #666;">
      Already signed in? <a href="/sign-out" style="color: inherit;">Sign out</a>
    </p>
    <div id="message" role="status"></div>`,
  script: `
    let creating = false;
    const $ = (id) => document.getElementById(id);
    $('toggle').onclick = () => {
      creating = !creating;
      $('name').hidden = $('name-label').hidden = !creating;
      $('submit').textContent = creating ? 'Create account' : 'Sign in';
      $('toggle').textContent = creating ? 'I already have an account' : 'Create an account instead';
      $('password').autocomplete = creating ? 'new-password' : 'current-password';
    };
    async function signIn(email, password) {
      const result = await post('/sign-in/email', { email, password });
      disableButtons(false);
      if (followRedirect(result.data)) return;
      if (result.ok) say('You are signed in, but there is no connection waiting. Start the connection from your MCP client.', true);
      else say(problem(result, 'Sign in failed. Check your email and password.'), true);
    }
    $('submit').onclick = async () => {
      const email = $('email').value.trim(), password = $('password').value;
      disableButtons(true);
      say('Working…', false);
      if (!creating) return signIn(email, password);
      const name = $('name').value.trim() || email;
      const created = await post('/sign-up/email', { name, email, password });
      if (followRedirect(created.data)) return;
      if (!created.ok) {
        disableButtons(false);
        return say(problem(created, 'Could not create the account.'), true);
      }
      return signIn(email, password);
    };`,
};

const SELECT_COMPANY = {
  title: "Choose a company",
  body: `
    <h1>Choose a company</h1>
    <p>This connection will read and write notes for one company. Pick which one.</p>
    <form id="companies"></form>
    <button id="continue">Continue</button>
    <div id="message" role="status"></div>`,
  script: `
    (async () => {
      const list = await get('/organization/list');
      const form = document.getElementById('companies');
      if (!Array.isArray(list) || list.length === 0) return say('You do not belong to any company yet.', true);
      list.forEach((company, index) => {
        const label = document.createElement('label');
        label.className = 'company';
        const radio = document.createElement('input');
        radio.type = 'radio'; radio.name = 'company'; radio.value = company.id; radio.checked = index === 0;
        label.append(radio, ' ', document.createTextNode(company.name));
        form.append(label);
      });
    })();
    document.getElementById('continue').onclick = async () => {
      const chosen = document.querySelector('input[name=company]:checked');
      if (!chosen) return say('Choose a company first.', true);
      disableButtons(true);
      say('Working…', false);
      const set = await post('/organization/set-active', { organizationId: chosen.value });
      if (!set.ok) {
        disableButtons(false);
        return say(problem(set, 'Could not select that company.'), true);
      }
      const next = await post('/oauth2/continue', { postLogin: true });
      if (!followRedirect(next.data)) {
        disableButtons(false);
        say(problem(next, 'Could not continue.'), true);
      }
    };`,
};

const CONSENT = {
  title: "Approve connection",
  body: `
    <h1>Approve this connection</h1>
    <p><strong id="client">An application</strong> wants to connect to Stockroom notes
       for the company <strong id="company">…</strong>.</p>
    <p>After you approve, it will be sent back to <strong id="host">…</strong>.
       Only continue if you just started this from your MCP client.</p>
    <p>It will be able to:</p>
    <ul id="scopes"></ul>
    <button id="accept">Approve</button>
    <button id="deny" class="secondary" type="button">Deny</button>
    <div id="message" role="status"></div>`,
  script: `
    const scopeText = {
      'sales:read': 'View your sales data: summaries, orders, products, policies and events.',
      'sales:write': 'Create and update orders, import spreadsheets, and start sales reports.',
      'admin:members': 'Manage company members, SSO, settings and report approvals (admin only).',
      'openid': 'Know who you are.',
      'offline_access': 'Stay connected without asking you again.',
    };
    (async () => {
      const wanted = (params.get('scope') || '').split(' ').filter(Boolean);
      const list = document.getElementById('scopes');
      for (const scope of wanted) {
        const item = document.createElement('li');
        item.textContent = scopeText[scope] || ('Permission: ' + scope);
        list.append(item);
      }
      try { document.getElementById('host').textContent = new URL(params.get('redirect_uri')).host; } catch (_) {}
      const client = await get('/oauth2/public-client?client_id=' + encodeURIComponent(params.get('client_id') || ''));
      if (client && (client.client_name || client.name)) {
        document.getElementById('client').textContent = client.client_name || client.name;
      }
      const session = await get('/get-session');
      const companies = await get('/organization/list');
      const active = session && session.session && session.session.activeOrganizationId;
      const match = Array.isArray(companies) ? companies.find((company) => company.id === active) : null;
      if (match) document.getElementById('company').textContent = match.name;
    })();
    async function decide(accept) {
      disableButtons(true);
      say('Working…', false);
      const result = await post('/oauth2/consent', { accept });
      if (!followRedirect(result.data)) {
        disableButtons(false);
        say(problem(result, 'Could not complete the connection.'), true);
      }
    }
    document.getElementById('accept').onclick = () => decide(true);
    document.getElementById('deny').onclick = () => decide(false);`,
};

const SIGN_OUT = {
  title: "Sign out",
  body: `
    <h1>Sign out</h1>
    <p>You are currently signed in to Stockroom notes.</p>
    <p>Signing out will end your session and require you to sign in again to reconnect.</p>
    <button id="signout">Sign out</button>
    <button id="cancel" class="secondary" type="button">Cancel</button>
    <div id="message" role="status"></div>`,
  script: `
    document.getElementById('cancel').onclick = () => {
      location.href = '/sign-in';
    };
    document.getElementById('signout').onclick = async () => {
      disableButtons(true);
      say('Signing out…', false);
      try {
        const response = await fetch('/api/auth/sign-out', {
          method: 'POST',
          credentials: 'same-origin',
          headers: {
            'content-type': 'application/json',
            'accept': 'application/json'
          },
          body: JSON.stringify({})
        });
        if (response.ok) {
          say('You have been signed out.', false);
          setTimeout(() => {
            location.href = '/sign-in';
          }, 1000);
        } else {
          disableButtons(false);
          say('Could not sign out. Please try again.', true);
        }
      } catch (error) {
        disableButtons(false);
        say('Network error. Please try again.', true);
      }
    };`,
};

const BILLING_SUCCESS = {
  title: "Checkout complete",
  body: `
    <h1>Checkout complete</h1>
    <p>Stripe has sent the payment to Stockroom. The company's plan updates as soon as
       Stripe's signed webhook is processed; it does not change until Stripe confirms it.</p>
    <p>You can close this tab and return to your MCP client.</p>
    <div id="message" role="status"></div>`,
  script: "",
};

const BILLING_CANCEL = {
  title: "Checkout cancelled",
  body: `
    <h1>Checkout cancelled</h1>
    <p>Nothing was charged and the company's plan did not change.</p>
    <p>You can close this tab and return to your MCP client when you are ready.</p>
    <div id="message" role="status"></div>`,
  script: "",
};

const PAGES = {
  "/sign-in": SIGN_IN,
  "/sign-out": SIGN_OUT,
  "/select-company": SELECT_COMPANY,
  "/consent": CONSENT,
  "/billing/success": BILLING_SUCCESS,
  "/billing/cancel": BILLING_CANCEL,
} as const;

export function isPagePath(pathname: string): pathname is keyof typeof PAGES {
  return pathname in PAGES;
}

export function renderPage(pathname: keyof typeof PAGES): Response {
  const page = PAGES[pathname];
  const nonce = crypto.randomUUID().replace(/-/g, "");
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${page.title}</title>
<style nonce="${nonce}">${STYLE}</style></head>
<body>${page.body}
<script nonce="${nonce}">${COMMON_SCRIPT}${page.script}</script>
</body></html>`;
  return new Response(html, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      // Only this page's own inline script and style, and only calls back to this Worker.
      "content-security-policy":
        `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; ` +
        "connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
    },
  });
}
