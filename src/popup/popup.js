import { searchApps } from "../lib/app-search.js";
import { noteLaunch, pickApps, toggleFavorite } from "../lib/usage.js";
import {
  KEY_PREFIX,
  bookmarkableTab,
  findByUrl,
  loadBookmarks,
  makeBookmark,
  saveBookmark,
  toEntry,
} from "../lib/bookmarks.js";

const $ = (id) => document.getElementById(id);

const TABS = ["all", "favorites", "recent"];
const EMPTY_TEXT = {
  all: "No apps",
  favorites: "Star an app to pin it here",
  recent: "Apps you open will show up here",
};
const HEALTH_TITLE = { up: "Reachable", down: "Not responding" };

let apps = [];
let bookmarks = [];
let currentTab = null;
let baseUrl = "";
let favorites = [];
let recents = [];
let health = {};
let showHealth = true;
let tab = "all";

function entries() {
  return [...apps, ...bookmarks.map(toEntry)];
}

function openTab(url) {
  browser.tabs.create({ url });
  window.close();
}

async function launch(app) {
  await noteLaunch(app.slug);
  openTab(app.launchUrl);
}

function renderStatus(state, settingsWarnMinutes = 10) {
  const status = $("status");
  const text = $("status-text");
  const primary = $("primary");
  status.className = "status";
  primary.hidden = true;

  switch (state.status) {
    case "signed-in": {
      const who = state.user.name || state.user.username;
      const mins = state.expires
        ? Math.floor((new Date(state.expires).getTime() - Date.now()) / 60000)
        : null;
      const expiring = mins !== null && mins <= settingsWarnMinutes;
      status.classList.add(expiring ? "warn" : "ok");
      text.textContent = expiring ? `${who} · expires in ${Math.max(mins, 0)}m` : who;
      text.title = state.expires ? `Session expires ${new Date(state.expires).toLocaleString()}` : "";
      break;
    }
    case "signed-out":
      status.classList.add("bad");
      text.textContent = "Signed out";
      primary.textContent = "Sign in";
      primary.hidden = false;
      primary.onclick = () => openTab(baseUrl);
      break;
    case "error":
      status.classList.add("bad");
      text.textContent = state.error;
      break;
    default:
      text.textContent = "Not connected";
      primary.textContent = "Set up";
      primary.hidden = false;
      primary.onclick = () => browser.runtime.openOptionsPage();
  }
}

function iconFor(app) {
  const box = document.createElement("span");
  box.className = "icon";
  const fallback = () => {
    box.prepend(app.name.charAt(0).toUpperCase());
  };
  if (app.iconUrl) {
    const img = document.createElement("img");
    img.alt = "";
    img.src = app.iconUrl;
    img.onerror = () => {
      img.remove();
      fallback();
    };
    box.append(img);
  } else {
    fallback();
  }

  const status = showHealth ? health[app.launchUrl] : undefined;
  if (status === "up" || status === "down") {
    const dot = document.createElement("span");
    dot.className = `health ${status}`;
    dot.title = HEALTH_TITLE[status];
    box.append(dot);
  }
  return box;
}

function appRow(app) {
  const row = document.createElement("div");
  row.className = "app-row";

  const btn = document.createElement("button");
  btn.className = "app";
  btn.title = app.launchUrl;
  btn.onclick = () => launch(app);

  const textBox = document.createElement("span");
  textBox.className = "app-text";
  const name = document.createElement("div");
  name.className = "app-name";
  name.textContent = app.name;
  textBox.append(name);
  if (app.description) {
    const desc = document.createElement("div");
    desc.className = "app-desc";
    desc.textContent = app.description;
    textBox.append(desc);
  }
  btn.append(iconFor(app), textBox);

  const starred = favorites.includes(app.slug);
  const star = document.createElement("button");
  star.className = "star";
  star.textContent = starred ? "★" : "☆";
  star.title = starred ? "Remove from favorites" : "Add to favorites";
  star.setAttribute("aria-pressed", String(starred));
  star.onclick = async () => {
    favorites = toggleFavorite(favorites, app.slug);
    await browser.storage.local.set({ favorites });
    renderApps();
  };

  row.append(btn, star);
  return row;
}

function showEmpty(container, text) {
  const empty = document.createElement("div");
  empty.className = "empty";
  empty.textContent = text;
  container.append(empty);
}

function renderGrouped(container, list) {
  const groups = Map.groupBy(list, (a) => a.group);
  const names = [...groups.keys()].sort((a, b) => (a === "") - (b === "") || a.localeCompare(b));
  for (const group of names) {
    if (group) {
      const heading = document.createElement("div");
      heading.className = "group";
      heading.textContent = group;
      container.append(heading);
    }
    for (const app of groups.get(group).sort((a, b) => a.name.localeCompare(b.name))) {
      container.append(appRow(app));
    }
  }
}

function renderApps() {
  const container = $("apps");
  container.replaceChildren();
  const query = $("search").value.trim();

  // Searching always covers every app, whichever tab is open.
  $("tabs").classList.toggle("searching", Boolean(query));
  const all = entries();
  if (query) {
    const matches = searchApps(all, query);
    if (!matches.length) return showEmpty(container, "No matching apps");
    for (const app of matches) container.append(appRow(app));
    return;
  }

  if (!all.length) return;
  if (tab === "all") return renderGrouped(container, all);

  const list =
    tab === "favorites"
      ? pickApps(all, favorites).sort((a, b) => a.name.localeCompare(b.name))
      : pickApps(all, recents);
  if (!list.length) return showEmpty(container, EMPTY_TEXT[tab]);
  for (const app of list) container.append(appRow(app));
}

function selectTab(name) {
  tab = TABS.includes(name) ? name : "all";
  for (const btn of $("tabs").querySelectorAll("[data-tab]")) {
    btn.setAttribute("aria-selected", String(btn.dataset.tab === tab));
  }
  renderApps();
}

function showApps(list = apps) {
  apps = list;
  const count = entries().length;
  $("search").hidden = count < 6;
  $("tabs").hidden = !count;
  renderApps();
}

function updateBookmarkButton() {
  const btn = $("bookmark-tab");
  btn.hidden = !currentTab;
  if (!currentTab) return;
  const saved = Boolean(findByUrl(bookmarks, currentTab.url));
  btn.disabled = saved;
  btn.textContent = saved ? "Bookmarked" : "Bookmark this tab";
}

async function bookmarkCurrentTab() {
  const bookmark = makeBookmark({ id: crypto.randomUUID(), name: currentTab.title, url: currentTab.url });
  await saveBookmark(bookmark);
  bookmarks = await loadBookmarks();
  updateBookmarkButton();
  showApps();
}

async function init() {
  $("options").onclick = () => browser.runtime.openOptionsPage();
  $("open-authentik").onclick = () => openTab(baseUrl);
  $("search").addEventListener("input", renderApps);
  $("search").addEventListener("keydown", (e) => {
    if (e.key === "Enter") document.querySelector(".app")?.click();
  });
  for (const btn of $("tabs").querySelectorAll("[data-tab]")) {
    btn.onclick = () => {
      selectTab(btn.dataset.tab);
      browser.storage.local.set({ popupTab: tab });
    };
  }
  $("bookmark-tab").onclick = () => bookmarkCurrentTab();
  browser.storage.onChanged.addListener(async (changes, area) => {
    if (area === "session" && changes.health) {
      health = changes.health.newValue || {};
      renderApps();
    }
    if (area === "sync" && Object.keys(changes).some((key) => key.startsWith(KEY_PREFIX))) {
      bookmarks = await loadBookmarks();
      updateBookmarkButton();
      showApps();
    }
  });

  // Render the cached list immediately, then refresh in the background.
  const cached = await browser.storage.local.get([
    "apps",
    "baseUrl",
    "warnMinutes",
    "favorites",
    "recents",
    "popupTab",
    "showHealth",
  ]);
  ({ health = {} } = await browser.storage.session.get("health"));
  baseUrl = cached.baseUrl || "";
  favorites = cached.favorites || [];
  recents = cached.recents || [];
  showHealth = cached.showHealth ?? true;
  tab = TABS.includes(cached.popupTab) ? cached.popupTab : "all";
  bookmarks = await loadBookmarks();
  selectTab(tab);
  showApps(cached.apps || []);
  const [active] = await browser.tabs.query({ active: true, currentWindow: true });
  currentTab = bookmarkableTab(active);
  updateBookmarkButton();

  const data = await browser.runtime.sendMessage({ type: "getPopupData" });
  baseUrl = data.baseUrl;
  $("open-authentik").hidden = !baseUrl;
  renderStatus(data.state, cached.warnMinutes ?? 10);
  showApps(data.apps);
}

init();
