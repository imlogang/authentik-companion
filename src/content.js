// Runs on the login pages of your authentik-protected apps (only on origins you
// granted in the options page). Looks for an SSO button and reports it to the
// background script, which shows the address-bar "Sign in with authentik" icon.
(() => {
  const SELECTOR = 'a[href], button, input[type="submit"], input[type="button"], [role="button"]';
  const WATCH_MS = 15000;
  const AUTO_CLICK_COOLDOWN_MS = 60000;
  const COOLDOWN_KEY = "authentik-companion:last-auto-click";

  let found = null;
  let authentikHost = "";

  function describe(el) {
    const text = el.innerText || el.value || el.getAttribute("aria-label") || el.title || "";
    const href = el.href || el.formAction || "";
    const visible = el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden";
    return { text, href, visible };
  }

  function scan() {
    const elements = [...document.querySelectorAll(SELECTOR)];
    const match = globalThis.authentikSsoMatch.findSsoCandidate(elements.map(describe), authentikHost);
    if (!match) return false;
    found = elements[match.index];
    const label = describe(found).text.replace(/\s+/g, " ").trim().slice(0, 60);
    browser.runtime.sendMessage({ type: "ssoFound", label }).catch(() => {});
    return true;
  }

  function click() {
    if (found?.isConnected) found.click();
  }

  function autoClickAllowed() {
    try {
      const last = Number(sessionStorage.getItem(COOLDOWN_KEY) || 0);
      if (Date.now() - last < AUTO_CLICK_COOLDOWN_MS) return false;
      sessionStorage.setItem(COOLDOWN_KEY, String(Date.now()));
      return true;
    } catch {
      return false;
    }
  }

  browser.runtime.onMessage.addListener((msg) => {
    if (msg?.type === "ssoClick") click();
    if (msg?.type === "ssoAutoClick" && autoClickAllowed()) click();
  });

  async function start() {
    try {
      const { baseUrl } = await browser.storage.local.get("baseUrl");
      authentikHost = baseUrl ? new URL(baseUrl).host : "";
    } catch {
      authentikHost = "";
    }
    if (scan()) return;

    // Single-page apps often render the login form after load.
    let pending = null;
    const observer = new MutationObserver(() => {
      if (pending) return;
      pending = setTimeout(() => {
        pending = null;
        if (scan()) observer.disconnect();
      }, 250);
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
    setTimeout(() => observer.disconnect(), WATCH_MS);
  }

  start();
})();
