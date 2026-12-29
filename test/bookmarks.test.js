import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_GROUP,
  bookmarkableTab,
  bookmarksFromStorage,
  findByUrl,
  makeBookmark,
  normalizeBookmarkUrl,
  toEntry,
} from "../src/lib/bookmarks.js";

describe("bookmarks", () => {
  test("normalizeBookmarkUrl adds https:// and keeps http(s) URLs", () => {
    assert.equal(normalizeBookmarkUrl("claude.ai"), "https://claude.ai/");
    assert.equal(normalizeBookmarkUrl(" https://claude.ai/new "), "https://claude.ai/new");
    assert.equal(normalizeBookmarkUrl("http://nas.lan:5000/x"), "http://nas.lan:5000/x");
    assert.equal(normalizeBookmarkUrl("localhost:3000"), "https://localhost:3000/");
  });

  test("normalizeBookmarkUrl rejects empty, unparseable and non-web URLs", () => {
    for (const input of ["", "   ", undefined, "ftp://files.example.com", "about://config", "https://"]) {
      assert.equal(normalizeBookmarkUrl(input), null, JSON.stringify(input));
    }
  });

  test("makeBookmark trims, defaults the name to the host and the group to Bookmarks", () => {
    assert.deepEqual(makeBookmark({ id: "1", name: "  ", url: "claude.ai" }), {
      id: "1",
      name: "claude.ai",
      url: "https://claude.ai/",
      group: DEFAULT_GROUP,
    });
    assert.deepEqual(makeBookmark({ id: "2", name: " Claude ", url: "claude.ai", group: " AI " }), {
      id: "2",
      name: "Claude",
      url: "https://claude.ai/",
      group: "AI",
    });
    assert.equal(makeBookmark({ id: "3", name: "x", url: "ftp://x" }), null);
  });

  test("makeBookmark keeps an explicitly empty group", () => {
    assert.equal(makeBookmark({ id: "1", url: "claude.ai", group: "" }).group, "");
  });

  test("bookmarksFromStorage keeps only bookmark keys, sorted by name", () => {
    const items = {
      "bookmark:b": { id: "b", name: "Zulip", url: "https://zulip.example/", group: "" },
      "bookmark:a": { id: "a", name: "Claude", url: "https://claude.ai/", group: "AI" },
      "bookmark:broken": { id: "broken" },
      somethingElse: { url: "https://nope/" },
    };
    assert.deepEqual(bookmarksFromStorage(items).map((b) => b.id), ["a", "b"]);
    assert.deepEqual(bookmarksFromStorage(undefined), []);
  });

  test("toEntry looks like an app, with a namespaced slug and the site's favicon", () => {
    assert.deepEqual(toEntry({ id: "a", name: "Claude", url: "https://claude.ai/new", group: "AI" }), {
      slug: "bookmark:a",
      name: "Claude",
      group: "AI",
      description: "claude.ai",
      launchUrl: "https://claude.ai/new",
      iconUrl: "https://claude.ai/favicon.ico",
      bookmark: true,
    });
  });

  test("bookmarkableTab only accepts http(s) pages", () => {
    assert.deepEqual(bookmarkableTab({ url: "https://claude.ai/new", title: " Claude " }), {
      url: "https://claude.ai/new",
      title: "Claude",
    });
    for (const url of ["about:addons", "moz-extension://x/src/popup/popup.html", "file:///tmp/a", undefined]) {
      assert.equal(bookmarkableTab({ url, title: "t" }), null, String(url));
    }
  });

  test("findByUrl matches after normalizing", () => {
    const list = [{ id: "a", url: "https://claude.ai/" }];
    assert.equal(findByUrl(list, "claude.ai").id, "a");
    assert.equal(findByUrl(list, "https://claude.ai/other"), null);
  });
});
