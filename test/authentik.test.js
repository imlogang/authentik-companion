import { afterEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  MAX_PAGES,
  SignedOutError,
  appOrigins,
  getApplications,
  getCurrentSessionExpiry,
  getMe,
} from "../src/lib/authentik.js";

const BASE = "https://auth.example.com";
const realFetch = globalThis.fetch;

// Replaces fetch with `handler(url)`, which returns { status, body, type }.
// Returns the list of requested URLs.
function stubFetch(handler) {
  const calls = [];
  globalThis.fetch = async (input, init) => {
    const url = new URL(input);
    calls.push({ url, init });
    const { status = 200, body = {}, type = "application/json" } = handler(url) ?? { status: 404 };
    return new Response(typeof body === "string" ? body : JSON.stringify(body), {
      status,
      headers: { "Content-Type": type },
    });
  };
  return calls;
}

const page = (results, next = 0) => ({ pagination: { next }, results });
const pageNumber = (url) => Number(url.searchParams.get("page"));

afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("authentik API", () => {
  describe("getMe", () => {
    test("returns the user and sends the browser session cookie", async () => {
      const calls = stubFetch((url) =>
        url.pathname === "/api/v3/core/users/me/" ? { body: { user: { username: "akadmin" } } } : null,
      );
      assert.deepEqual(await getMe(BASE), { username: "akadmin" });
      assert.equal(calls[0].init.credentials, "include");
    });

    for (const status of [401, 403]) {
      test(`HTTP ${status} means signed out`, async () => {
        stubFetch(() => ({ status, body: { detail: "no" } }));
        await assert.rejects(getMe(BASE), (err) => err instanceof SignedOutError && err.status === status);
      });
    }

    test("an HTML login page from a proxy means signed out", async () => {
      stubFetch(() => ({ body: "<html>log in</html>", type: "text/html" }));
      await assert.rejects(getMe(BASE), SignedOutError);
    });

    test("other errors are not mistaken for signed out", async () => {
      stubFetch(() => ({ status: 500, body: {} }));
      await assert.rejects(getMe(BASE), (err) => !(err instanceof SignedOutError) && /HTTP 500/.test(err.message));
    });
  });

  describe("getCurrentSessionExpiry", () => {
    const session = (i, current = false) => ({
      uuid: `s${i}`,
      current,
      expires: `2030-01-01T00:00:${String(i % 60).padStart(2, "0")}Z`,
    });

    test("finds the current session on the first page", async () => {
      const calls = stubFetch(() => ({ body: page([session(1), session(2, true)]) }));
      assert.equal(await getCurrentSessionExpiry(BASE, "akadmin"), session(2).expires);
      assert.equal(calls.length, 1);
      assert.equal(calls[0].url.searchParams.get("user__username"), "akadmin");
    });

    test("keeps paging until it finds the current session, then stops", async () => {
      // 250 sessions, 100 per page; the current one is on page 2 of 3.
      const all = Array.from({ length: 250 }, (_, i) => session(i, i === 180));
      const calls = stubFetch((url) => {
        const n = pageNumber(url);
        return { body: page(all.slice((n - 1) * 100, n * 100), n < 3 ? n + 1 : 0) };
      });
      assert.equal(await getCurrentSessionExpiry(BASE, "akadmin"), all[180].expires);
      assert.deepEqual(calls.map((c) => pageNumber(c.url)), [1, 2]);
    });

    test("returns null when no session is marked current", async () => {
      const calls = stubFetch((url) => ({ body: page([session(pageNumber(url))], pageNumber(url) < 2 ? 2 : 0) }));
      assert.equal(await getCurrentSessionExpiry(BASE, "akadmin"), null);
      assert.equal(calls.length, 2);
    });

    test(`gives up after ${MAX_PAGES} pages`, async () => {
      const calls = stubFetch((url) => ({ body: page([session(1)], pageNumber(url) + 1) }));
      assert.equal(await getCurrentSessionExpiry(BASE, "akadmin"), null);
      assert.equal(calls.length, MAX_PAGES);
    });

    test("a current session without an expiry is null", async () => {
      stubFetch(() => ({ body: page([{ uuid: "s", current: true, expires: null }]) }));
      assert.equal(await getCurrentSessionExpiry(BASE, "akadmin"), null);
    });
  });

  describe("getApplications", () => {
    const app = (over) => ({
      slug: "grafana",
      name: "Grafana",
      group: "Monitoring",
      launch_url: "https://grafana.example.com/",
      meta_description: "Dashboards",
      meta_icon: "/media/grafana.png",
      meta_hide: false,
      ...over,
    });

    test("maps apps and resolves icon and launch URLs against authentik", async () => {
      const calls = stubFetch((url) =>
        url.pathname === "/api/v3/core/applications/@accessible/"
          ? { body: page([app({ launch_url: "/if/user/" })]) }
          : null,
      );
      assert.deepEqual(await getApplications(BASE), [
        {
          slug: "grafana",
          name: "Grafana",
          group: "Monitoring",
          description: "Dashboards",
          launchUrl: `${BASE}/if/user/`,
          iconUrl: `${BASE}/media/grafana.png`,
        },
      ]);
      assert.equal(calls[0].url.searchParams.get("only_with_launch_url"), "true");
    });

    test("skips hidden apps and apps without a launch URL", async () => {
      stubFetch(() => ({
        body: page([app({ slug: "a" }), app({ slug: "b", meta_hide: true }), app({ slug: "c", launch_url: "" })]),
      }));
      assert.deepEqual((await getApplications(BASE)).map((a) => a.slug), ["a"]);
    });

    test("prefers meta_icon_url, and ignores font-awesome icons", async () => {
      stubFetch(() => ({
        body: page([
          app({ slug: "url", meta_icon_url: "https://cdn.example.com/x.svg" }),
          app({ slug: "fa", meta_icon: "fa://fa-chart" }),
        ]),
      }));
      const [withUrl, withFa] = await getApplications(BASE);
      assert.equal(withUrl.iconUrl, "https://cdn.example.com/x.svg");
      assert.equal(withFa.iconUrl, null);
    });

    test("falls back to the plain list on authentik without @accessible", async () => {
      const calls = stubFetch((url) =>
        url.pathname === "/api/v3/core/applications/" ? { body: page([app()]) } : { status: 404, body: {} },
      );
      assert.equal((await getApplications(BASE)).length, 1);
      assert.deepEqual(calls.map((c) => c.url.pathname), [
        "/api/v3/core/applications/@accessible/",
        "/api/v3/core/applications/",
      ]);
    });

    test("does not fall back when signed out", async () => {
      const calls = stubFetch(() => ({ status: 403, body: {} }));
      await assert.rejects(getApplications(BASE), SignedOutError);
      assert.equal(calls.length, 1);
    });

    test("reads every page", async () => {
      stubFetch((url) => {
        const n = pageNumber(url);
        return { body: page([app({ slug: `app${n}` })], n < 3 ? n + 1 : 0) };
      });
      assert.deepEqual((await getApplications(BASE)).map((a) => a.slug), ["app1", "app2", "app3"]);
    });
  });

  describe("appOrigins", () => {
    test("returns sorted, unique origins of apps outside authentik", () => {
      const apps = [
        { launchUrl: "https://wiki.example.com/start" },
        { launchUrl: "https://grafana.example.com/" },
        { launchUrl: "https://wiki.example.com/other" },
        { launchUrl: `${BASE}/if/user/` },
        { launchUrl: "ftp://files.example.com/" },
        { launchUrl: "not a url" },
      ];
      assert.deepEqual(appOrigins(apps, BASE), ["https://grafana.example.com", "https://wiki.example.com"]);
    });
  });
});
