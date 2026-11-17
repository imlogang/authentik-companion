// Talks to the authentik API using the browser's own authentik session cookie,
// so the extension never stores a token of its own.

export class SignedOutError extends Error {
  constructor(status) {
    super(`Not signed in (HTTP ${status})`);
    this.status = status;
  }
}

async function apiGet(baseUrl, path) {
  const res = await fetch(new URL(`/api/v3${path}`, baseUrl), {
    credentials: "include",
    headers: { Accept: "application/json" },
  });
  if (res.status === 401 || res.status === 403) throw new SignedOutError(res.status);
  if (res.status === 404) {
    const err = new Error(`Not found: ${path}`);
    err.status = 404;
    throw err;
  }
  if (!res.ok) throw new Error(`authentik returned HTTP ${res.status} for ${path}`);
  // A proxy in front of authentik may bounce us to an HTML login flow instead.
  if (!(res.headers.get("content-type") || "").includes("json")) {
    throw new SignedOutError(res.status);
  }
  return res.json();
}

export async function getMe(baseUrl) {
  const data = await apiGet(baseUrl, "/core/users/me/");
  return data.user;
}

export const MAX_PAGES = 20;

// Yields each page's results in turn, up to MAX_PAGES pages.
async function* pages(baseUrl, path) {
  const sep = path.includes("?") ? "&" : "?";
  for (let page = 1; page <= MAX_PAGES; page++) {
    const data = await apiGet(baseUrl, `${path}${sep}page=${page}`);
    yield data.results || [];
    if (!data.pagination?.next) return;
  }
}

async function listAllPages(baseUrl, path) {
  const results = [];
  for await (const page of pages(baseUrl, path)) results.push(...page);
  return results;
}

// Returns the ISO expiry of the browser's current session, or null if unknown.
// Users with many sessions can have the current one past the first page.
export async function getCurrentSessionExpiry(baseUrl, username) {
  const query = new URLSearchParams({ page_size: "100", user__username: username });
  for await (const page of pages(baseUrl, `/core/authenticated_sessions/?${query}`)) {
    const current = page.find((s) => s.current);
    if (current) return current.expires ?? null;
  }
  return null;
}

// Newer authentik exposes the "My applications" list at @accessible; older
// releases filter the plain list endpoint by policy instead.
export async function getApplications(baseUrl) {
  const query = "only_with_launch_url=true&page_size=100";
  let apps;
  try {
    apps = await listAllPages(baseUrl, `/core/applications/@accessible/?${query}`);
  } catch (err) {
    if (err.status !== 404) throw err;
    apps = await listAllPages(baseUrl, `/core/applications/?${query}`);
  }
  return apps
    .filter((app) => app.launch_url && !app.meta_hide)
    .map((app) => ({
      slug: app.slug,
      name: app.name,
      group: app.group || "",
      description: app.meta_description || "",
      launchUrl: resolveUrl(baseUrl, app.launch_url),
      iconUrl: resolveUrl(baseUrl, app.meta_icon_url || app.meta_icon),
    }))
    .filter((app) => app.launchUrl);
}

function resolveUrl(baseUrl, value) {
  if (!value || value.startsWith("fa://")) return null;
  try {
    return new URL(value, baseUrl).href;
  } catch {
    return null;
  }
}

// Origins of apps that live outside authentik itself (where the sign-in
// detector would need to run).
export function appOrigins(apps, baseUrl) {
  const origins = new Set();
  for (const app of apps) {
    try {
      const { origin, protocol } = new URL(app.launchUrl);
      if (origin !== baseUrl && (protocol === "https:" || protocol === "http:")) origins.add(origin);
    } catch {
      // ignore unparseable launch URLs
    }
  }
  return [...origins].sort();
}
