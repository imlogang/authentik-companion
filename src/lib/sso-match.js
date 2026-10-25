// Scores clickable elements on an app's login page to find its "sign in with
// SSO" button. Loaded as a classic content script (no imports/exports), and
// also by the unit tests via globalThis.
(() => {
  const OTHER_PROVIDERS =
    /\b(google|github|gitlab|microsoft|azure|apple|facebook|twitter|discord|okta|keycloak|passkey)\b/i;
  const SSO_TEXT =
    /\bsso\b|single[\s-]?sign[\s-]?on|\bopen\s?id\b|\boidc\b|\boauth\s?2?\b|\bsaml\b/i;
  const SSO_HREF = /\/(oauth2?|oidc|openid|sso|saml2?)(\/|\?|$)|[?&](provider|connector)=(authentik|oidc|sso|openid)/i;
  const MIN_SCORE = 60;

  function score(candidate, authentikHost) {
    if (!candidate.visible) return 0;
    const text = (candidate.text || "").replace(/\s+/g, " ").trim();
    const href = candidate.href || "";
    let host = "";
    try {
      host = href ? new URL(href).host : "";
    } catch {
      host = "";
    }

    if (authentikHost && host === authentikHost) return 100;
    if (/\bauthentik\b/i.test(text) || /\bauthentik\b/i.test(href)) return 90;
    if (text.length > 60) return 0;
    if (OTHER_PROVIDERS.test(text)) return 0;
    if (SSO_TEXT.test(text)) return SSO_HREF.test(href) ? 75 : 65;
    if (SSO_HREF.test(href) && /\b(log|sign)\s?in\b/i.test(text)) return 60;
    return 0;
  }

  // candidates: [{ text, href, visible }], returns { index, score } or null.
  function findSsoCandidate(candidates, authentikHost) {
    let best = null;
    candidates.forEach((candidate, index) => {
      const s = score(candidate, authentikHost);
      if (s >= MIN_SCORE && (!best || s > best.score)) best = { index, score: s };
    });
    return best;
  }

  globalThis.authentikSsoMatch = { findSsoCandidate, score };
})();
