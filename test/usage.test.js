import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { MAX_RECENTS, pickApps, recordLaunch, toggleFavorite } from "../src/lib/usage.js";

describe("usage", () => {
  test("recordLaunch moves the app to the front without duplicates", () => {
    assert.deepEqual(recordLaunch([], "a"), ["a"]);
    assert.deepEqual(recordLaunch(["a", "b", "c"], "c"), ["c", "a", "b"]);
    assert.deepEqual(recordLaunch(["a", "b"], "a"), ["a", "b"]);
  });

  test("recordLaunch keeps at most MAX_RECENTS", () => {
    let recents = [];
    for (let i = 0; i < MAX_RECENTS + 3; i++) recents = recordLaunch(recents, `app${i}`);
    assert.equal(recents.length, MAX_RECENTS);
    assert.equal(recents[0], `app${MAX_RECENTS + 2}`);
  });

  test("toggleFavorite adds and removes", () => {
    assert.deepEqual(toggleFavorite([], "a"), ["a"]);
    assert.deepEqual(toggleFavorite(["a", "b"], "a"), ["b"]);
  });

  test("pickApps keeps slug order and drops apps that no longer exist", () => {
    const apps = [{ slug: "a" }, { slug: "b" }, { slug: "c" }];
    assert.deepEqual(pickApps(apps, ["c", "gone", "a"]), [{ slug: "c" }, { slug: "a" }]);
  });
});
