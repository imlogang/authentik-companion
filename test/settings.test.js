import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { normalizeBaseUrl } from "../src/lib/settings.js";
import { appOrigins } from "../src/lib/authentik.js";

describe("settings", () => {
  test("normalizeBaseUrl reduces input to an origin", () => {
    assert.equal(normalizeBaseUrl("auth.example.com"), "https://auth.example.com");
    assert.equal(normalizeBaseUrl(" https://auth.example.com/if/user/#/library "), "https://auth.example.com");
    assert.equal(normalizeBaseUrl("http://10.0.0.5:9000"), "http://10.0.0.5:9000");
    assert.equal(normalizeBaseUrl(""), null);
    assert.equal(normalizeBaseUrl("not a url"), null);
  });

  test("appOrigins dedupes and skips authentik itself", () => {
    const apps = [
      { launchUrl: "https://grafana.example.com/" },
      { launchUrl: "https://grafana.example.com/d/abc" },
      { launchUrl: "https://auth.example.com/if/user/" },
      { launchUrl: "http://nas.lan:5000/" },
      { launchUrl: "ssh://box" },
    ];
    assert.deepEqual(appOrigins(apps, "https://auth.example.com"), [
      "http://nas.lan:5000",
      "https://grafana.example.com",
    ]);
  });
});
