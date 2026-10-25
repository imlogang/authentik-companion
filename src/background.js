import { getSettings, originPattern } from "./lib/settings.js";
import {
  SignedOutError,
  appOrigins,
  getApplications,
  getCurrentSessionExpiry,
  getMe,
} from "./lib/authentik.js";

const ALARM = "refresh";
const CONTENT_SCRIPT_ID = "sso-detect";
const EXPIRY_NOTIFICATION = "session-expiring";
const APPS_MAX_AGE_MS = 10 * 60 * 1000;

const COLORS = { bad: "#d93025", warn: "#f29900", muted: "#80868b" };

let inFlight = null;

// Coalesces concurrent refreshes (alarm + popup opening at the same time).
function refresh(opts = {}) {
  if (!inFlight) inFlight = doRefresh(opts).finally(() => (inFlight = null));
  return inFlight;
}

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

async function getPopupData() {
  const state = await refresh();
  const { apps = [] } = await browser.storage.local.get("apps");
  const { baseUrl } = await getSettings();
  return { state, apps, baseUrl };
}

function setup() {
  browser.alarms.create(ALARM, { periodInMinutes: 1 });
  syncContentScript().catch(console.error);
  refresh().catch(console.error);
}

browser.runtime.onInstalled.addListener(setup);
browser.runtime.onStartup.addListener(setup);

browser.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM) refresh().catch(console.error);
});

browser.runtime.onMessage.addListener((msg, sender) => {
  switch (msg?.type) {
    case "ssoFound":
      return onSsoFound(sender.tab, msg.label);
    case "getPopupData":
      return getPopupData();
    case "settingsChanged":
      return syncContentScript().then(() => refresh({ forceApps: true }));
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

browser.permissions.onAdded.addListener(() => syncContentScript().catch(console.error));
browser.permissions.onRemoved.addListener(() => syncContentScript().catch(console.error));
