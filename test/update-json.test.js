import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { addRelease } from "../scripts/update-json.js";

describe("update-json", () => {
  const release = (version) => ({
    id: "ext@example",
    version,
    link: `https://example.com/releases/ext-${version}.xpi`,
    hash: `sha256:${version}`,
  });

  test("addRelease starts a new updates.json", () => {
    assert.deepEqual(addRelease({}, release("0.2.0")), {
      addons: {
        "ext@example": {
          updates: [
            {
              version: "0.2.0",
              update_link: "https://example.com/releases/ext-0.2.0.xpi",
              update_hash: "sha256:0.2.0",
            },
          ],
        },
      },
    });
  });

  test("addRelease appends and replaces a re-released version", () => {
    let updates = addRelease({}, release("0.2.0"));
    updates = addRelease(updates, release("0.3.0"));
    updates = addRelease(updates, { ...release("0.2.0"), hash: "sha256:new" });
    const entries = updates.addons["ext@example"].updates;
    assert.deepEqual(
      entries.map((e) => [e.version, e.update_hash]),
      [
        ["0.3.0", "sha256:0.3.0"],
        ["0.2.0", "sha256:new"],
      ],
    );
  });
});
