import { getSettings, normalizeBaseUrl, originPattern } from "../lib/settings.js";
import {
  KEY_PREFIX,
  findByUrl,
  loadBookmarks,
  makeBookmark,
  removeBookmark,
  saveBookmark,
} from "../lib/bookmarks.js";

const $ = (id) => document.getElementById(id);

// Firefox only allows permissions.request() synchronously inside a click
// handler, so everything it needs is computed before the click.
let appPatterns = [];

function setStatus(id, text, kind = "") {
  const el = $(id);
  el.textContent = text;
  el.className = `status ${kind}`;
}

async function notifyBackground() {
  await browser.runtime.sendMessage({ type: "settingsChanged" });
  await render();
renderBookmarks();
}

async function render() {
  const settings = await getSettings();
  $("base-url").value = settings.baseUrl;
  $("warn-minutes").value = settings.warnMinutes;
  $("detect-sign-in").checked = settings.detectSignIn;
  $("auto-sign-in").checked = settings.autoSignIn;
  $("auto-sign-in").disabled = !settings.detectSignIn;
  $("show-health").checked = settings.showHealth;

  const { state } = await browser.storage.session.get("state");
  const messages = {
    "signed-in": [`Connected as ${state?.user?.username}.`, "ok"],
    "signed-out": ["Connected. You're currently signed out of authentik.", ""],
    "needs-permission": ["Click Connect to grant access to your authentik site.", "bad"],
    error: [`Couldn't reach authentik: ${state?.error}`, "bad"],
  };
  const [text, kind] = messages[state?.status] || ["", ""];
  setStatus("connection-status", text, kind);

  const { appOrigins = [] } = await browser.storage.local.get("appOrigins");
  appPatterns = appOrigins.map(originPattern);
  const granted = new Set((await browser.permissions.getAll()).origins || []);
  const missing = appPatterns.filter((p) => !granted.has(p));

  $("grant-apps").hidden = !settings.detectSignIn || missing.length === 0;
  $("grant-apps-health").hidden = !settings.showHealth || missing.length === 0;
  if (!settings.showHealth || !appPatterns.length) {
    setStatus("health-status", "");
  } else if (missing.length) {
    setStatus(
      "health-status",
      `Checking ${appPatterns.length - missing.length} of ${appPatterns.length} app sites.`,
      "bad",
    );
  } else {
    setStatus("health-status", `Checking all ${appPatterns.length} app sites.`, "ok");
  }

  if (!settings.detectSignIn) {
    setStatus("detect-status", "");
  } else if (!appPatterns.length) {
    setStatus("detect-status", "No apps with launch URLs found yet. Connect first.", "bad");
  } else if (missing.length) {
    setStatus(
      "detect-status",
      `Active on ${appPatterns.length - missing.length} of ${appPatterns.length} app sites.`,
      "bad",
    );
  } else {
    setStatus("detect-status", `Active on all ${appPatterns.length} app sites.`, "ok");
  }
}

$("connect").addEventListener("click", () => {
  const baseUrl = normalizeBaseUrl($("base-url").value);
  if (!baseUrl) {
    setStatus("connection-status", "Enter a valid URL, like https://auth.example.com", "bad");
    return;
  }
  browser.permissions
    .request({ origins: [originPattern(baseUrl)] })
    .then(async (granted) => {
      if (!granted) {
        setStatus("connection-status", "Permission was declined.", "bad");
        return;
      }
      await browser.storage.local.set({ baseUrl });
      setStatus("connection-status", "Checking…");
      await notifyBackground();
    })
    .catch((err) => setStatus("connection-status", err.message, "bad"));
});

$("warn-minutes").addEventListener("change", async () => {
  const value = Math.min(1440, Math.max(1, Number($("warn-minutes").value) || 10));
  await browser.storage.local.set({ warnMinutes: value });
  await notifyBackground();
});

function requestAppAccess() {
  return browser.permissions.request({ origins: appPatterns });
}

$("detect-sign-in").addEventListener("change", (e) => {
  const enabled = e.target.checked;
  const request = enabled && appPatterns.length ? requestAppAccess() : Promise.resolve(true);
  request
    .then(async () => {
      await browser.storage.local.set({ detectSignIn: enabled });
      await notifyBackground();
    })
    .catch((err) => setStatus("detect-status", err.message, "bad"));
});

$("grant-apps").addEventListener("click", () => {
  requestAppAccess()
    .then(notifyBackground)
    .catch((err) => setStatus("detect-status", err.message, "bad"));
});

$("auto-sign-in").addEventListener("change", async (e) => {
  await browser.storage.local.set({ autoSignIn: e.target.checked });
});

$("show-health").addEventListener("change", (e) => {
  const enabled = e.target.checked;
  const request = enabled && appPatterns.length ? requestAppAccess() : Promise.resolve(true);
  request
    .then(async () => {
      await browser.storage.local.set({ showHealth: enabled });
      if (!enabled) await browser.storage.session.remove(["health", "healthCheckedAt"]);
      await notifyBackground();
    })
    .catch((err) => setStatus("health-status", err.message, "bad"));
});

$("grant-apps-health").addEventListener("click", () => {
  requestAppAccess()
    .then(notifyBackground)
    .catch((err) => setStatus("health-status", err.message, "bad"));
});

function textInput(value, label) {
  const input = document.createElement("input");
  input.type = "text";
  input.value = value;
  input.setAttribute("aria-label", label);
  return input;
}

function bookmarkRow(bookmark) {
  const row = document.createElement("div");
  row.className = "bookmark-row";
  row.dataset.id = bookmark.id;
  const fields = {
    name: textInput(bookmark.name, "Name"),
    url: textInput(bookmark.url, "URL"),
    group: textInput(bookmark.group, "Group"),
  };
  fields.url.spellcheck = false;
  const save = async () => {
    const updated = makeBookmark({
      id: bookmark.id,
      name: fields.name.value,
      url: fields.url.value,
      group: fields.group.value,
    });
    if (!updated) {
      setStatus("bookmark-status", "Enter a valid web address, like claude.ai", "bad");
      return;
    }
    setStatus("bookmark-status", "");
    await saveBookmark(updated);
  };
  for (const input of Object.values(fields)) input.addEventListener("change", save);

  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = "secondary";
  remove.textContent = "Remove";
  remove.onclick = () => removeBookmark(bookmark.id);

  row.append(fields.name, fields.url, fields.group, remove);
  return row;
}

async function renderBookmarks() {
  const list = $("bookmark-list");
  const bookmarks = await loadBookmarks();
  const rows = new Map([...list.children].map((row) => [row.dataset.id, row]));
  const next = bookmarks.map((bookmark) => {
    const row = rows.get(bookmark.id);
    if (!row) return bookmarkRow(bookmark);
    if (!row.contains(document.activeElement)) {
      const [name, url, group] = row.querySelectorAll("input");
      name.value = bookmark.name;
      url.value = bookmark.url;
      group.value = bookmark.group;
    }
    return row;
  });
  list.replaceChildren(...next);
}

$("bookmark-add").addEventListener("submit", async (e) => {
  e.preventDefault();
  const name = $("bookmark-name");
  const url = $("bookmark-url");
  const group = $("bookmark-group");
  const bookmark = makeBookmark({
    id: crypto.randomUUID(),
    name: name.value,
    url: url.value,
    group: group.value.trim() ? group.value : undefined,
  });
  if (!bookmark) {
    setStatus("bookmark-status", "Enter a valid web address, like claude.ai", "bad");
    return;
  }
  const existing = findByUrl(await loadBookmarks(), bookmark.url);
  if (existing) {
    setStatus("bookmark-status", `Already bookmarked as "${existing.name}".`, "bad");
    return;
  }
  await saveBookmark(bookmark);
  setStatus("bookmark-status", `Added "${bookmark.name}".`, "ok");
  name.value = url.value = group.value = "";
  name.focus();
});

browser.storage.onChanged.addListener((changes, area) => {
  if (area === "sync" && Object.keys(changes).some((key) => key.startsWith(KEY_PREFIX))) renderBookmarks();
});

$("version").textContent = `v${browser.runtime.getManifest().version}`;
render();
renderBookmarks();
