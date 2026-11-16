// Starts Firefox (via geckodriver) with the extension loaded as a temporary
// add-on, routed through the fake authentik proxy.

import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Builder, until } from "selenium-webdriver";
import firefox from "selenium-webdriver/firefox.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const MANIFEST = JSON.parse(readFileSync(join(ROOT, "manifest.json"), "utf8"));
export const ADDON_ID = MANIFEST.browser_specific_settings.gecko.id;
// Pinned so tests can open extension pages by URL.
export const ADDON_UUID = "7b0e2c8e-5d1a-4c3f-9a51-2f3c1c0de2e2";
export const EXTENSION_URL = `moz-extension://${ADDON_UUID}`;
export const SCREENSHOT_DIR = join(ROOT, "reports", "e2e");

const TIMEOUT_MS = 15_000;

function buildExtension() {
  const dir = mkdtempSync(join(tmpdir(), "authentik-companion-e2e-"));
  execFileSync(
    join(ROOT, "node_modules", ".bin", "web-ext"),
    ["build", "--source-dir", ROOT, "--artifacts-dir", dir, "--filename", "extension.zip", "--overwrite-dest"],
    { cwd: ROOT, stdio: "ignore" },
  );
  return join(dir, "extension.zip");
}

export async function startFirefox({ proxyPort }) {
  const options = new firefox.Options();
  // The fake authentik uses a self-signed certificate.
  options.setAcceptInsecureCerts(true);
  if (process.env.E2E_HEADFUL !== "1") options.addArguments("-headless");
  if (process.env.FIREFOX_BIN) options.setBinary(process.env.FIREFOX_BIN);

  const prefs = {
    // Everything goes through the fake authentik server.
    "network.proxy.type": 1,
    "network.proxy.http": "127.0.0.1",
    "network.proxy.http_port": proxyPort,
    "network.proxy.ssl": "127.0.0.1",
    "network.proxy.ssl_port": proxyPort,
    "network.proxy.no_proxies_on": "",
    "network.proxy.allow_hijacking_localhost": true,
    // Grant permissions.request() without the doorhanger prompt.
    "extensions.webextOptionalPermissionPrompts": false,
    "extensions.webextensions.uuids": JSON.stringify({ [ADDON_ID]: ADDON_UUID }),
    // Keep Firefox's own background traffic down.
    "network.captive-portal-service.enabled": false,
    "network.connectivity-service.enabled": false,
    "browser.shell.checkDefaultBrowser": false,
    "datareporting.policy.dataSubmissionEnabled": false,
    "toolkit.telemetry.reportingpolicy.firstRun": false,
  };
  for (const [name, value] of Object.entries(prefs)) options.setPreference(name, value);

  // --allow-system-access enables the chrome context that openExtensionPage()
  // uses; Firefox only accepts it from geckodriver, not from capabilities.
  const service = new firefox.ServiceBuilder().addArguments("--allow-system-access");
  const driver = await new Builder()
    .forBrowser("firefox")
    .setFirefoxOptions(options)
    .setFirefoxService(service)
    .build();
  await driver.manage().setTimeouts({ script: TIMEOUT_MS });
  await driver.installAddon(buildExtension(), true);
  return driver;
}

export function extensionPage(path) {
  return `${EXTENSION_URL}/src/${path}`;
}

// Marionette refuses driver.get() to moz-extension:// pages, so the current
// tab is pointed at the page from the browser chrome instead.
export async function openExtensionPage(driver, path) {
  const url = extensionPage(path);
  // Make the driver's tab the selected one, since the chrome script loads into
  // the selected tab. Start from a blank page so reopening the same page is a
  // real reload.
  await driver.switchTo().window(await driver.getWindowHandle());
  await driver.get("about:blank");
  await driver.setContext(firefox.Context.CHROME);
  try {
    await driver.executeScript(
      `gBrowser.selectedBrowser.fixupAndLoadURIString(arguments[0], {
         triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal(),
       });`,
      url,
    );
  } finally {
    await driver.setContext(firefox.Context.CONTENT);
  }
  await driver.wait(async () => (await driver.getCurrentUrl()) === url, TIMEOUT_MS, `${url} never loaded`);
}

// Runs `browser.*` calls from an extension page. `fn` is serialized, so it
// can only use its arguments.
export async function inExtension(driver, fn, ...args) {
  const current = await driver.getCurrentUrl();
  if (!current.startsWith(EXTENSION_URL)) throw new Error(`Not on an extension page: ${current}`);
  return driver.executeAsyncScript(
    `const done = arguments[arguments.length - 1];
     (${fn})(...Array.from(arguments).slice(0, -1))
       .then((value) => done({ value }), (err) => done({ error: String(err) }));`,
    ...args,
  ).then((result) => {
    if (result.error) throw new Error(result.error);
    return result.value;
  });
}

export async function waitFor(driver, condition, message, timeoutMs = TIMEOUT_MS) {
  return driver.wait(condition, timeoutMs, message);
}

export async function waitForText(driver, locator, matcher, timeoutMs = TIMEOUT_MS) {
  const el = await driver.wait(until.elementLocated(locator), timeoutMs);
  let last = "";
  await driver
    .wait(async () => {
      last = await el.getText();
      return typeof matcher === "string" ? last.includes(matcher) : matcher.test(last);
    }, timeoutMs)
    .catch(() => {
      throw new Error(`Timed out waiting for ${locator} to match ${matcher}; last text: ${JSON.stringify(last)}`);
    });
  return last;
}

export async function screenshot(driver, name) {
  mkdirSync(SCREENSHOT_DIR, { recursive: true });
  const file = join(SCREENSHOT_DIR, `${name.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}.png`);
  writeFileSync(file, await driver.takeScreenshot(), "base64");
  return file;
}
