import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { searchApps } from "../src/lib/app-search.js";

describe("app-search", () => {
  const app = (name, extra = {}) => ({
    slug: name.toLowerCase().replace(/\s+/g, "-"),
    name,
    group: "",
    description: "",
    ...extra,
  });

  const APPS = [
    app("Sonarr", { group: "Media" }),
    app("Jellyseerr", { group: "Media" }),
    app("Uptime Kuma", { group: "Monitoring" }),
    app("Grafana", { group: "Monitoring", description: "Dashboards" }),
    app("Home Assistant"),
  ];

  const names = (list) => list.map((a) => a.name);

  test("empty query matches nothing", () => {
    assert.deepEqual(searchApps(APPS, ""), []);
    assert.deepEqual(searchApps(APPS, "   "), []);
  });

  test("name prefix beats a match elsewhere in the name", () => {
    assert.deepEqual(names(searchApps(APPS, "son")), ["Sonarr"]);
    // Grafana only matches through its description ("Dashboards"), so it ranks last.
    assert.deepEqual(names(searchApps(APPS, "s")), ["Sonarr", "Home Assistant", "Jellyseerr", "Grafana"]);
  });

  test("matches the start of a later word", () => {
    assert.deepEqual(names(searchApps(APPS, "kuma")), ["Uptime Kuma"]);
    assert.deepEqual(names(searchApps(APPS, "assist")), ["Home Assistant"]);
  });

  test("matches group and description, all terms required", () => {
    assert.deepEqual(names(searchApps(APPS, "monitoring")), ["Grafana", "Uptime Kuma"]);
    assert.deepEqual(names(searchApps(APPS, "dashboards")), ["Grafana"]);
    assert.deepEqual(names(searchApps(APPS, "media seerr")), ["Jellyseerr"]);
    assert.deepEqual(searchApps(APPS, "media grafana"), []);
  });

  test("is case-insensitive and exact name ranks first", () => {
    assert.deepEqual(names(searchApps([app("Graf"), ...APPS], "GRAF")), ["Graf", "Grafana"]);
  });
});
