// Reachability checks for app launch URLs. This only answers "will it open?":
// any HTTP answer from the app (including a redirect to authentik or a 401)
// counts as up; gateway errors, timeouts and network failures count as down.

// 502-504 from a reverse proxy, 521-524 from Cloudflare: the proxy answered
// but the app behind it didn't.
const DOWN_STATUSES = new Set([502, 503, 504, 521, 522, 523, 524]);

export const TIMEOUT_MS = 5000;
const CONCURRENCY = 6;

export function classifyResponse(res) {
  // redirect: "manual" turns any 3xx into an opaque response with status 0.
  if (res.type === "opaqueredirect") return "up";
  return DOWN_STATUSES.has(res.status) ? "down" : "up";
}

export async function checkUrl(url, { fetchImpl = fetch, timeoutMs = TIMEOUT_MS } = {}) {
  try {
    const res = await fetchImpl(url, {
      method: "HEAD",
      redirect: "manual",
      credentials: "omit",
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
    });
    return classifyResponse(res);
  } catch {
    return "down";
  }
}

// Returns { [launchUrl]: "up" | "down" | "unknown" }. Apps whose origin the
// extension isn't allowed to reach are "unknown" and never requested.
export async function checkApps(apps, { canReach, ...opts }) {
  const health = {};
  const queue = [];
  for (const url of new Set(apps.map((app) => app.launchUrl))) {
    let origin;
    try {
      origin = new URL(url).origin;
    } catch {
      health[url] = "unknown";
      continue;
    }
    if (canReach(origin)) queue.push(url);
    else health[url] = "unknown";
  }

  async function worker() {
    for (let url = queue.shift(); url; url = queue.shift()) {
      health[url] = await checkUrl(url, opts);
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, queue.length) }, worker));
  return health;
}
