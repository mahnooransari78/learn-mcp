// A last-resort name-resolution helper for the integration tests.
//
// Why this exists: these tests talk to Neon, whose endpoint names are long CNAME chains.
// Some home routers answer SERVFAIL for them now and then, which Node reports as
// `EAI_AGAIN`. `pg` does not retry a failed name lookup, so one unlucky lookup fails a
// whole test file even though the database is fine. This preload (loaded by `npm test`,
// never by the Worker) retries only transient resolver errors for `*.neon.tech`, and if
// the local resolver stays down it asks public DNS as a last resort.

import dns from "node:dns";

type LookupOptions = dns.LookupOptions;
type LookupCallback = (
  err: NodeJS.ErrnoException | null,
  address: string | dns.LookupAddress[],
  family?: number,
) => void;

// getaddrinfo codes that mean "try again later", not "this name does not exist".
const TRANSIENT = new Set(["EAI_AGAIN", "EAI_FAIL", "ETIMEOUT", "ESERVFAIL"]);
const RETRY_DELAYS_MS = [500, 1500];
const PUBLIC_DNS = ["1.1.1.1", "8.8.8.8"];
const RETRY_HOSTS = /(?:^|\.)neon\.tech$/i;
// A successful lookup is reused for the life of the test process. Neon endpoint IPs are
// stable, and this keeps a brief resolver outage from slowing every later connection.
const CACHE_TTL_MS = 5 * 60 * 1000;
const cache = new Map<string, { addresses: dns.LookupAddress[]; expires: number }>();

// The namespace import is read-only in TypeScript, so keep a small mutable alias.
const resolver = dns as unknown as { lookup: typeof dns.lookup };
const realLookup = resolver.lookup.bind(dns) as unknown as (
  hostname: string,
  options: LookupOptions,
  callback: LookupCallback,
) => void;

function normalize(
  options: LookupOptions | number | LookupCallback,
  callback?: LookupCallback,
): { options: LookupOptions; callback: LookupCallback } {
  if (typeof options === "function") return { options: {}, callback: options };
  if (typeof options === "number") return { options: { family: options }, callback: callback! };
  return { options: options ?? {}, callback: callback! };
}

function deliver(addresses: dns.LookupAddress[], options: LookupOptions, callback: LookupCallback): void {
  const ordered =
    options.order === "ipv4first"
      ? [...addresses].sort((a, b) => a.family - b.family)
      : options.order === "ipv6first"
        ? [...addresses].sort((a, b) => b.family - a.family)
        : addresses;

  if (options.all) {
    callback(null, ordered);
    return;
  }

  const first = ordered[0];
  if (!first) {
    const error: NodeJS.ErrnoException = new Error("getaddrinfo ENOTFOUND");
    error.code = "ENOTFOUND";
    callback(error, "");
    return;
  }
  callback(null, first.address, first.family);
}

// dns.setServers is process-wide: run one fallback at a time so two lookups cannot
// restore each other's server list in the wrong order.
let fallbackQueue: Promise<unknown> = Promise.resolve();

function lookupPublic(hostname: string, options: LookupOptions): Promise<dns.LookupAddress[]> {
  const family = options.family === 6 ? 6 : 4;
  const run = fallbackQueue.then(async () => {
    const previous = dns.getServers();
    dns.setServers(PUBLIC_DNS);
    try {
      const resolve = family === 6 ? dns.promises.resolve6 : dns.promises.resolve4;
      const addresses = await resolve(hostname);
      return addresses.map((address) => ({ address, family }));
    } finally {
      dns.setServers(previous);
    }
  });
  fallbackQueue = run.catch(() => undefined);
  return run;
}

function lookup(hostname: string, rawOptions: LookupOptions | number | LookupCallback, rawCallback?: LookupCallback): void {
  const { options, callback } = normalize(rawOptions, rawCallback);

  if (!RETRY_HOSTS.test(hostname)) {
    realLookup(hostname, options, callback);
    return;
  }

  const key = `${hostname}|${options.family ?? 0}`;
  const cached = cache.get(key);
  if (cached && cached.expires > Date.now()) {
    process.nextTick(() => deliver(cached.addresses, options, callback));
    return;
  }

  const attempt = (index: number): void => {
    // Always ask for every address so the cache can answer both lookup shapes and Node's
    // Happy Eyeballs can fall back to another Neon IP when one is slow or unreachable.
    realLookup(hostname, { ...options, all: true }, (error, address, family) => {
      if (!error) {
        const addresses = Array.isArray(address) ? address : [{ address, family: family ?? 4 }];
        cache.set(key, { addresses, expires: Date.now() + CACHE_TTL_MS });
        deliver(addresses, options, callback);
        return;
      }
      if (!TRANSIENT.has(error.code ?? "")) {
        callback(error, address, family);
        return;
      }
      if (index < RETRY_DELAYS_MS.length) {
        setTimeout(() => attempt(index + 1), RETRY_DELAYS_MS[index]);
        return;
      }
      console.error(`[dns] ${error.code} resolving ${hostname}; trying public DNS`);
      lookupPublic(hostname, options).then(
        (addresses) => {
          cache.set(key, { addresses, expires: Date.now() + CACHE_TTL_MS });
          deliver(addresses, options, callback);
        },
        () => callback(error, address, family),
      );
    });
  };

  attempt(0);
}

resolver.lookup = lookup as unknown as typeof dns.lookup;
