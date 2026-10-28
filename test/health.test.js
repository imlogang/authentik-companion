import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { checkApps, checkUrl, classifyResponse } from "../src/lib/health.js";

describe("health", () => {
  const res = (status, type = "basic") => ({ status, type });

  test("any answer from the app counts as up", () => {
    for (const status of [200, 204, 401, 403, 404, 405, 500]) {
      assert.equal(classifyResponse(res(status)), "up", `HTTP ${status}`);
    }
    // A 3xx (e.g. bounce to authentik) with redirect: "manual"
    assert.equal(classifyResponse(res(0, "opaqueredirect")), "up");
  });

  test("proxy gateway errors count as down", () => {
    for (const status of [502, 503, 504, 522]) {
      assert.equal(classifyResponse(res(status)), "down", `HTTP ${status}`);
    }
  });

  test("checkUrl sends a credential-free HEAD without following redirects", async () => {
    let seen;
    const status = await checkUrl("https://app.example.com/", {
      fetchImpl: async (url, init) => {
        seen = { url, init };
        return res(0, "opaqueredirect");
      },
    });
    assert.equal(status, "up");
    assert.equal(seen.url, "https://app.example.com/");
    assert.equal(seen.init.method, "HEAD");
    assert.equal(seen.init.redirect, "manual");
    assert.equal(seen.init.credentials, "omit");
    assert.ok(seen.init.signal);
  });

  test("checkUrl reports network errors and timeouts as down", async () => {
    assert.equal(
      await checkUrl("https://x.example.com/", {
        fetchImpl: async () => {
          throw new TypeError("NetworkError");
        },
      }),
      "down",
    );
    assert.equal(
      await checkUrl("https://x.example.com/", {
        timeoutMs: 10,
        fetchImpl: (url, { signal }) =>
          new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason))),
      }),
      "down",
    );
  });

  test("checkApps skips unreachable origins and dedupes launch URLs", async () => {
    const requested = [];
    const apps = [
      { launchUrl: "https://grafana.example.com/" },
      { launchUrl: "https://grafana.example.com/" },
      { launchUrl: "https://sonarr.example.com/" },
      { launchUrl: "https://private.example.com/" },
      { launchUrl: "not a url" },
    ];
    const health = await checkApps(apps, {
      canReach: (origin) => origin !== "https://private.example.com",
      fetchImpl: async (url) => {
        requested.push(url);
        return res(url.includes("sonarr") ? 502 : 200);
      },
    });
    assert.deepEqual(health, {
      "https://grafana.example.com/": "up",
      "https://sonarr.example.com/": "down",
      "https://private.example.com/": "unknown",
      "not a url": "unknown",
    });
    assert.deepEqual(requested.sort(), ["https://grafana.example.com/", "https://sonarr.example.com/"]);
  });
});
