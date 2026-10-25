const $ = (id) => document.getElementById(id);

let apps = [];
let baseUrl = "";

function openTab(url) {
  browser.tabs.create({ url });
  window.close();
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
    box.textContent = app.name.charAt(0).toUpperCase();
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
  return box;
}

function renderApps() {
  const container = $("apps");
  container.replaceChildren();
  const query = $("search").value.trim().toLowerCase();
  const visible = apps.filter(
    (a) => !query || `${a.name} ${a.group} ${a.description}`.toLowerCase().includes(query),
  );

  if (!visible.length) {
    if (apps.length || query) {
      const empty = document.createElement("div");
      empty.className = "empty";
      empty.textContent = query ? "No matching apps" : "No apps";
      container.append(empty);
    }
    return;
  }

  const groups = Map.groupBy(visible, (a) => a.group);
  const names = [...groups.keys()].sort((a, b) => (a === "") - (b === "") || a.localeCompare(b));
  for (const group of names) {
    if (group) {
      const heading = document.createElement("div");
      heading.className = "group";
      heading.textContent = group;
      container.append(heading);
    }
    for (const app of groups.get(group).sort((a, b) => a.name.localeCompare(b.name))) {
      const btn = document.createElement("button");
      btn.className = "app";
      btn.title = app.launchUrl;
      btn.onclick = () => openTab(app.launchUrl);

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
      container.append(btn);
    }
  }
}

function showApps(list) {
  apps = list;
  $("search").hidden = apps.length < 6;
  renderApps();
}

async function init() {
  $("options").onclick = () => browser.runtime.openOptionsPage();
  $("open-authentik").onclick = () => openTab(baseUrl);
  $("search").addEventListener("input", renderApps);
  $("search").addEventListener("keydown", (e) => {
    if (e.key === "Enter") document.querySelector(".app")?.click();
  });

  // Render the cached list immediately, then refresh in the background.
  const cached = await browser.storage.local.get(["apps", "baseUrl", "warnMinutes"]);
  baseUrl = cached.baseUrl || "";
  showApps(cached.apps || []);

  const data = await browser.runtime.sendMessage({ type: "getPopupData" });
  baseUrl = data.baseUrl;
  $("open-authentik").hidden = !baseUrl;
  renderStatus(data.state, cached.warnMinutes ?? 10);
  showApps(data.apps);
}

init();
