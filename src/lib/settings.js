export const DEFAULTS = {
  baseUrl: "",
  warnMinutes: 10,
  autoSignIn: false,
  detectSignIn: false,
  showHealth: true,
};

export async function getSettings() {
  const stored = await browser.storage.local.get(Object.keys(DEFAULTS));
  return { ...DEFAULTS, ...stored };
}

// Accepts "auth.example.com" or "https://auth.example.com/if/user/" and
// returns the bare origin, or null if it can't be parsed.
export function normalizeBaseUrl(input) {
  const raw = (input || "").trim();
  if (!raw) return null;
  try {
    const url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    return url.origin;
  } catch {
    return null;
  }
}

export function originPattern(origin) {
  return `${origin}/*`;
}
