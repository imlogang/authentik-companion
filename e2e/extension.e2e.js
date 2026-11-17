// End-to-end tests: the real extension in a real Firefox, against the fake
// authentik in ./fake-authentik.js. Run with `npm run test:e2e`.
//
// The tests share one browser and run in order; later tests build on the
// connection and permissions set up by earlier ones.

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { By, until } from "selenium-webdriver";
import { readFileSync } from "node:fs";
import { AUTH_URL, startFakeAuthentik } from "./fake-authentik.js";
import { inExtension, openExtensionPage, screenshot, startFirefox, waitFor, waitForText } from "./firefox.js";

let fake;
let driver;

// Wraps a test so a failure leaves a screenshot in reports/e2e/.
function e2e(name, fn) {
  test(name, { timeout: 60_000 }, async () => {
    try {
      await fn();
    } catch (err) {
      const file = await screenshot(driver, name).catch(() => null);
      if (file) err.message += `\n  screenshot: ${file}`;
      throw err;
    }
  });
}

async function openOptions() {
  await openExtensionPage(driver, "options/options.html");
  // render() fills the form after reading settings; typing before that would
  // be overwritten. It sets warn-minutes at the same time as the URL field.
  const warn = await driver.wait(until.elementLocated(By.id("warn-minutes")));
  await waitFor(driver, async () => (await warn.getAttribute("value")) !== "", "options never rendered");
}

// Opening the popup page asks the background script to refresh, just like
// clicking the toolbar button.
async function openPopup() {
  await openExtensionPage(driver, "popup/popup.html");
  await driver.wait(until.elementLocated(By.id("status-text")));
}

async function appNames() {
  const els = await driver.findElements(By.css("#apps .app-name"));
  return Promise.all(els.map((el) => el.getText()));
}

async function appRow(name) {
  return driver.findElement(By.xpath(`//div[@class="app-row"][.//div[@class="app-name"][text()="${name}"]]`));
}

function badgeText() {
  return inExtension(driver, () => browser.action.getBadgeText({}));
}

async function waitForBadge(expected) {
  let last;
  await waitFor(driver, async () => (last = await badgeText()) === expected).catch(() => {
    throw new Error(`Badge never became ${JSON.stringify(expected)}; last: ${JSON.stringify(last)}`);
  });
}

// Same as the options page saving a setting: forces a refetch of apps.
async function settingsChanged() {
  await openOptions();
  await inExtension(driver, () => browser.runtime.sendMessage({ type: "settingsChanged" }));
}

describe("authentik Companion", () => {
  before(async () => {
    fake = await startFakeAuthentik();
    driver = await startFirefox({ proxyPort: fake.port });
  });

  after(async () => {
    await driver?.quit();
    await fake?.close();
  });

  e2e("popup asks to set up before connecting", async () => {
    await openPopup();
    await waitForText(driver, By.id("status-text"), "Not connected");
    assert.equal(await driver.findElement(By.id("primary")).getText(), "Set up");
    await waitForBadge("?");
  });

  e2e("settings page shows the installed version", async () => {
    const { version } = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8"));
    await openOptions();
    assert.equal(await driver.findElement(By.id("version")).getText(), `v${version}`);
  });

  e2e("rejects an invalid authentik URL", async () => {
    await openOptions();
    await driver.findElement(By.id("base-url")).sendKeys("not a url");
    await driver.findElement(By.id("connect")).click();
    await waitForText(driver, By.id("connection-status"), "Enter a valid URL");
  });

  e2e("connects from the options page", async () => {
    await openOptions();
    const input = driver.findElement(By.id("base-url"));
    await input.clear();
    await input.sendKeys(AUTH_URL);
    await driver.findElement(By.id("connect")).click();
    await waitForText(driver, By.id("connection-status"), "Connected as akadmin.");
    assert.ok(fake.requests.some((r) => r.host === "auth.test" && r.path === "/api/v3/core/users/me/"));
  });

  e2e("popup lists accessible apps by group and skips hidden ones", async () => {
    await openPopup();
    await waitForText(driver, By.id("status-text"), "Test Admin");
    await waitFor(driver, async () => (await appNames()).length === 3, "apps never rendered");

    const groups = await Promise.all(
      (await driver.findElements(By.css("#apps .group"))).map((el) => el.getText()),
    );
    assert.deepEqual(groups.map((g) => g.toLowerCase()), ["docs", "monitoring"]);
    assert.deepEqual(await appNames(), ["Wiki", "Broken App", "Dashboards"]);
    assert.equal(await badgeText(), "");
  });

  e2e("falls back to the legacy applications endpoint", async () => {
    fake.state.legacyAppsEndpoint = true;
    fake.requests.length = 0;
    await settingsChanged();
    const paths = fake.requests.map((r) => r.path.split("?")[0]);
    assert.ok(paths.includes("/api/v3/core/applications/@accessible/"));
    assert.ok(paths.includes("/api/v3/core/applications/"));

    await openPopup();
    await waitFor(driver, async () => (await appNames()).length === 3, "apps missing after fallback");
    fake.state.legacyAppsEndpoint = false;
  });

  e2e("a settings change during a refresh still refetches apps", async () => {
    await openOptions();
    // Hold a refresh open, as when the popup opens or the alarm fires.
    fake.state.meDelayMs = 1500;
    fake.requests.length = 0;
    await inExtension(driver, async () => {
      browser.runtime.sendMessage({ type: "getPopupData" });
    });
    await waitFor(driver, async () => fake.requests.some((r) => r.path === "/api/v3/core/users/me/"));

    // A new app appears and the settings change while that refresh is running.
    fake.state.apps = [...fake.state.apps, { ...fake.state.apps[1], slug: "notes", name: "Notes" }];
    fake.state.meDelayMs = 0;
    await inExtension(driver, () => browser.runtime.sendMessage({ type: "settingsChanged" }));

    await openPopup();
    await waitFor(driver, async () => (await appNames()).includes("Notes"), "apps weren't refetched");
    fake.reset();
    await settingsChanged();
  });

  e2e("search filters the list", async () => {
    // The search box only appears with six or more apps.
    fake.state.apps = [
      ...fake.state.apps,
      ...["Mail", "Photos", "Recipes"].map((name) => ({
        slug: name.toLowerCase(),
        name,
        group: "Home",
        launch_url: `https://${name.toLowerCase()}.test/`,
        meta_description: "",
        meta_hide: false,
      })),
    ];
    await settingsChanged();
    await openPopup();
    const search = await driver.wait(until.elementIsVisible(driver.findElement(By.id("search"))));
    await search.sendKeys("dash");
    await waitFor(driver, async () => (await appNames()).join() === "Dashboards", "search didn't filter");

    fake.reset();
    await settingsChanged();
  });

  e2e("signed out shows a badge and a sign-in button", async () => {
    fake.state.signedIn = false;
    await openPopup();
    await waitForText(driver, By.id("status-text"), "Signed out");
    assert.equal(await driver.findElement(By.id("primary")).getText(), "Sign in");
    await waitForBadge("!");
    fake.state.signedIn = true;
  });

  e2e("counts down when the session is about to expire", async () => {
    fake.state.expiresInMinutes = 5.5;
    await openPopup();
    await waitForText(driver, By.id("status-text"), "Test Admin · expires in 5m");
    await waitForBadge("5m");

    fake.state.expiresInMinutes = 120;
    await openPopup();
    await waitForText(driver, By.id("status-text"), /^Test Admin$/);
    await waitForBadge("");
  });

  e2e("health dots show which apps are down", async () => {
    await openOptions();
    // Health is on by default, but needs access to the app sites.
    const grant = await driver.wait(until.elementIsVisible(driver.findElement(By.id("grant-apps-health"))));
    await grant.click();
    await waitForText(driver, By.id("health-status"), "Checking all 3 app sites.");

    await openPopup();
    const dot = (name) => appRow(name).then((row) => row.findElement(By.css(".health")));
    await waitFor(driver, async () => (await driver.findElements(By.css(".health"))).length === 3, "no health dots");
    assert.match(await (await dot("Broken App")).getAttribute("class"), /\bdown\b/);
    assert.match(await (await dot("Dashboards")).getAttribute("class"), /\bup\b/);
    assert.match(await (await dot("Wiki")).getAttribute("class"), /\bup\b/);
  });

  e2e("favorites and recent tabs", async () => {
    await openPopup();
    await waitFor(driver, async () => (await appNames()).length === 3, "apps never rendered");
    // The star only shows while hovering the row.
    const wiki = await appRow("Wiki");
    await driver.actions().move({ origin: wiki }).perform();
    await wiki.findElement(By.css(".star")).click();
    await driver.findElement(By.css('[data-tab="favorites"]')).click();
    await waitFor(driver, async () => (await appNames()).join() === "Wiki", "favorites tab wrong");

    // Launching opens the app in a new tab. (The real popup then closes; a
    // popup page opened in a tab can't close itself.)
    const before = await driver.getAllWindowHandles();
    await driver.findElement(By.css('[data-tab="all"]')).click();
    await (await appRow("Dashboards")).findElement(By.css(".app")).click();
    let opened;
    await waitFor(driver, async () => {
      [opened] = (await driver.getAllWindowHandles()).filter((h) => !before.includes(h));
      return Boolean(opened);
    }, "app tab never opened");
    await driver.switchTo().window(opened);
    await waitFor(driver, async () => (await driver.getCurrentUrl()).startsWith("https://dash.test/"), "app didn't open");

    await openPopup();
    await driver.findElement(By.css('[data-tab="recent"]')).click();
    await waitFor(driver, async () => (await appNames()).join() === "Dashboards", "recent tab wrong");
  });

  e2e("finds the SSO button and clicks it automatically", async () => {
    await openOptions();
    await driver.findElement(By.id("detect-sign-in")).click();
    await waitForText(driver, By.id("detect-status"), "Active on all 3 app sites.");

    const optionsHandle = await driver.getWindowHandle();
    await driver.switchTo().newWindow("tab");
    const appHandle = await driver.getWindowHandle();
    await driver.get("https://dash.test/login");
    await driver.switchTo().window(optionsHandle);
    let shown = false;
    await waitFor(driver, async () => {
      shown = await inExtension(driver, async () => {
        const [tab] = await browser.tabs.query({ url: "https://dash.test/*" });
        return Boolean(tab) && browser.pageAction.isShown({ tabId: tab.id });
      });
      return shown;
    }, "address-bar SSO icon never appeared");

    await driver.findElement(By.id("auto-sign-in")).click();
    await waitFor(driver, () => inExtension(driver, async () => (await browser.storage.local.get("autoSignIn")).autoSignIn));
    await driver.switchTo().window(appHandle);
    await driver.navigate().refresh();
    await waitFor(
      driver,
      async () => (await driver.getCurrentUrl()).startsWith(`${AUTH_URL}/application/o/authorize/`),
      "auto sign-in didn't follow the SSO link",
    );
  });
});
