import { getSettings, originPattern } from "./lib/settings.js";
import {
  SignedOutError,
  appOrigins,
  getApplications,
  getCurrentSessionExpiry,
  getMe,
} from "./lib/authentik.js";
import { searchApps } from "./lib/app-search.js";
import { launcherEntries } from "./lib/bookmarks.js";
import { coalesce } from "./lib/coalesce.js";
import { checkApps } from "./lib/health.js";
import { noteLaunch } from "./lib/usage.js";

const ALARM = "refresh";
const CONTENT_SCRIPT_ID = "sso-detect";
const EXPIRY_NOTIFICATION = "session-expiring";
const APPS_MAX_AGE_MS = 10 * 60 * 1000;
// Health is re-checked in the background every few minutes, and sooner when
// the popup opens.
const HEALTH_MAX_AGE_MS = 5 * 60 * 1000;
const HEALTH_POPUP_MAX_AGE_MS = 60 * 1000;
const OMNIBOX_SUGGESTIONS = 6;

const COLORS = { bad: "#d93025", warn: "#f29900", muted: "#80868b" };

// Coalesces concurrent refreshes (alarm + popup opening at the same time). A
// forced refresh (after a settings change) that arrives mid-refresh runs again
// afterwards, since the in-flight one read the old settings.
const refresh = coalesce((opts) => doRefresh(opts), (opts) => Boolean(opts.forceApps));

async function doRefresh({ forceApps = false } = {}) {
  const settings = await getSettings();
  const state = await checkSession(settings, forceApps);
  state.checkedAt = Date.now();
  await browser.storage.session.set({ state });
  await updateBadge(state, settings);
  await updateExpiryNotification(state, settings);
  return state;
}

async function checkSession(settings, forceApps) {
  const { baseUrl } = settings;
  if (!baseUrl) return { status: "unconfigured" };
  if (!(await browser.permissions.contains({ origins: [originPattern(baseUrl)] }))) {
    return { status: "needs-permission" };
  }
  try {
    const user = await getMe(baseUrl);
    let expires = null;
    try {
      expires = await getCurrentSessionExpiry(baseUrl, user.username);
    } catch (err) {
      if (err instanceof SignedOutError) throw err;
      console.warn("Could not read session expiry", err);
    }
    await refreshApps(baseUrl, forceApps);
    return { status: "signed-in", user: { username: user.username, name: user.name }, expires };
  } catch (err) {
    if (err instanceof SignedOutError) return { status: "signed-out" };
    console.error(err);
    return { status: "error", error: err.message };
  }
}

async function refreshApps(baseUrl, force) {
  const { appsFetchedAt = 0, appsBaseUrl } = await browser.storage.local.get(["appsFetchedAt", "appsBaseUrl"]);
  if (!force && appsBaseUrl === baseUrl && Date.now() - appsFetchedAt < APPS_MAX_AGE_MS) return;
  const apps = await getApplications(baseUrl);
  await browser.storage.local.set({
    apps,
    appsBaseUrl: baseUrl,
    appsFetchedAt: Date.now(),
    appOrigins: appOrigins(apps, baseUrl),
  });
  await syncContentScript();
}

function minutesLeft(state) {
  if (state.status !== "signed-in" || !state.expires) return null;
  return Math.floor((new Date(state.expires).getTime() - Date.now()) / 60000);
}

async function updateBadge(state, settings) {
  let text = "";
  let color = COLORS.muted;
  let title = "authentik";
  const mins = minutesLeft(state);

  if (state.status === "signed-out") {
    text = "!";
    color = COLORS.bad;
    title = "authentik: signed out";
  } else if (state.status === "signed-in") {
    title = `authentik: signed in as ${state.user.username}`;
    if (mins !== null && mins <= settings.warnMinutes) {
      text = `${Math.max(mins, 0)}m`;
      color = COLORS.warn;
      title += ` (session expires in ${Math.max(mins, 0)} min)`;
    }
  } else if (state.status === "error") {
    text = "?";
    title = `authentik: ${state.error}`;
  } else {
    text = "?";
    title = "authentik: open the extension options to connect";
  }

  await browser.action.setBadgeText({ text });
  await browser.action.setBadgeBackgroundColor({ color });
  await browser.action.setTitle({ title });
}

async function updateExpiryNotification(state, settings) {
  const mins = minutesLeft(state);
  const { notifiedFor } = await browser.storage.session.get("notifiedFor");
  if (mins === null || mins > settings.warnMinutes) {
    if (notifiedFor) {
      await browser.notifications.clear(EXPIRY_NOTIFICATION);
      await browser.storage.session.remove("notifiedFor");
    }
    return;
  }
  if (notifiedFor === state.expires) return;
  await browser.notifications.create(EXPIRY_NOTIFICATION, {
    type: "basic",
    iconUrl: browser.runtime.getURL("icons/icon.svg"),
    title: "authentik session expiring",
    message: `Your session ends in ${Math.max(mins, 0)} minute(s). Click to open authentik.`,
  });
  await browser.storage.session.set({ notifiedFor: state.expires });
}

// Registers the sign-in detector on app origins the user has granted.
async function syncContentScript() {
  const settings = await getSettings();
  const { appOrigins: origins = [] } = await browser.storage.local.get("appOrigins");
  await browser.scripting.unregisterContentScripts({ ids: [CONTENT_SCRIPT_ID] }).catch(() => {});
  if (!settings.detectSignIn) return;

  const granted = new Set((await browser.permissions.getAll()).origins || []);
  const matches = origins.map(originPattern).filter((p) => granted.has(p));
  if (!matches.length) return;

  await browser.scripting.registerContentScripts([
    {
      id: CONTENT_SCRIPT_ID,
      matches,
      js: ["src/lib/sso-match.js", "src/content.js"],
      runAt: "document_idle",
      persistAcrossSessions: false,
    },
  ]);
}

async function onSsoFound(tab, label) {
  if (!tab?.id) return;
  await browser.pageAction.show(tab.id);
  await browser.pageAction.setTitle({
    tabId: tab.id,
    title: label ? `Sign in with authentik (clicks “${label}”)` : "Sign in with authentik",
  });

  const settings = await getSettings();
  if (!settings.autoSignIn) return;
  const { state } = await browser.storage.session.get("state");
  if (state?.status === "signed-in") {
    await browser.tabs.sendMessage(tab.id, { type: "ssoAutoClick" });
  }
}

// Same for health checks: a maxAgeMs: 0 request (permissions or settings just
// changed) must not be absorbed by a check that started before the change.
const refreshHealth = coalesce((opts) => doRefreshHealth(opts), (opts) => opts.maxAgeMs === 0);

async function doRefreshHealth({ maxAgeMs = HEALTH_MAX_AGE_MS } = {}) {
  const settings = await getSettings();
  if (!settings.showHealth || !settings.baseUrl) return;
  const { healthCheckedAt = 0 } = await browser.storage.session.get("healthCheckedAt");
  if (Date.now() - healthCheckedAt < maxAgeMs) return;

  const { apps = [] } = await browser.storage.local.get("apps");
  const granted = new Set((await browser.permissions.getAll()).origins || []);
  const health = await checkApps(apps, { canReach: (origin) => granted.has(originPattern(origin)) });
  await browser.storage.session.set({ health, healthCheckedAt: Date.now() });
}

async function getPopupData() {
  const state = await refresh();
  const { apps = [] } = await browser.storage.local.get("apps");
  const { baseUrl } = await getSettings();
  // The popup picks up results from storage when they land.
  refreshHealth({ maxAgeMs: HEALTH_POPUP_MAX_AGE_MS }).catch(console.error);
  return { state, apps, baseUrl };
}

function openUrl(url, disposition) {
  switch (disposition) {
    case "newForegroundTab":
      return browser.tabs.create({ url });
    case "newBackgroundTab":
      return browser.tabs.create({ url, active: false });
    default:
      return browser.tabs.update({ url });
  }
}

// Picking a suggestion hands us its launch URL; pressing Enter on plain text
// opens the best match, or authentik itself when nothing matches.
async function onOmniboxEntered(text, disposition) {
  const { apps: cached = [] } = await browser.storage.local.get("apps");
  const apps = await launcherEntries(cached);
  const app = apps.find((a) => a.launchUrl === text) || searchApps(apps, text)[0];
  if (app) {
    await noteLaunch(app.slug);
    return openUrl(app.launchUrl, disposition);
  }
  const { baseUrl } = await getSettings();
  if (baseUrl) return openUrl(baseUrl, disposition);
  return browser.runtime.openOptionsPage();
}

async function onOmniboxChanged(text, suggest) {
  const { apps: cached = [] } = await browser.storage.local.get("apps");
  const apps = await launcherEntries(cached);
  suggest(
    searchApps(apps, text)
      .slice(0, OMNIBOX_SUGGESTIONS)
      .map((app) => ({
        content: app.launchUrl,
        description: app.group ? `${app.name} (${app.group})` : app.name,
      })),
  );
}

function setup() {
  browser.alarms.create(ALARM, { periodInMinutes: 1 });
  syncContentScript().catch(console.error);
  refresh().catch(console.error);
}

browser.runtime.onInstalled.addListener(setup);
browser.runtime.onStartup.addListener(setup);

browser.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name !== ALARM) return;
  refresh()
    .then(() => refreshHealth())
    .catch(console.error);
});

browser.omnibox.setDefaultSuggestion({ description: "Open an authentik app (type to search)" });
browser.omnibox.onInputChanged.addListener((text, suggest) => {
  onOmniboxChanged(text, suggest).catch(console.error);
});
browser.omnibox.onInputEntered.addListener((text, disposition) => {
  onOmniboxEntered(text, disposition).catch(console.error);
});

browser.runtime.onMessage.addListener((msg, sender) => {
  switch (msg?.type) {
    case "ssoFound":
      return onSsoFound(sender.tab, msg.label);
    case "getPopupData":
      return getPopupData();
    case "settingsChanged":
      return syncContentScript()
        .then(() => refresh({ forceApps: true }))
        .then(() => refreshHealth({ maxAgeMs: 0 }));
    default:
      return undefined;
  }
});

browser.pageAction.onClicked.addListener((tab) => {
  browser.tabs.sendMessage(tab.id, { type: "ssoClick" }).catch(console.error);
});

browser.notifications.onClicked.addListener(async (id) => {
  if (id !== EXPIRY_NOTIFICATION) return;
  const { baseUrl } = await getSettings();
  if (baseUrl) browser.tabs.create({ url: baseUrl });
});

function onPermissionsChanged() {
  syncContentScript()
    .then(() => refreshHealth({ maxAgeMs: 0 }))
    .catch(console.error);
}

browser.permissions.onAdded.addListener(onPermissionsChanged);
browser.permissions.onRemoved.addListener(onPermissionsChanged);
