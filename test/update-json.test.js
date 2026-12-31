import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { UPDATES_BASE_URL, addRelease, rebaseLinks } from "../scripts/update-json.js";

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

  test("rebaseLinks moves every download link to the new base, keeping the file names", () => {
    let updates = addRelease({}, { ...release("0.2.0"), link: "https://gitea.example/raw/branch/updates/releases/ext-0.2.0.xpi" });
    updates = addRelease(updates, release("0.3.0"));
    const rebased = rebaseLinks(updates, "https://raw.example/updates");
    assert.deepEqual(
      rebased.addons["ext@example"].updates.map((e) => [e.version, e.update_link, e.update_hash]),
      [
        ["0.2.0", "https://raw.example/updates/releases/ext-0.2.0.xpi", "sha256:0.2.0"],
        ["0.3.0", "https://raw.example/updates/releases/ext-0.3.0.xpi", "sha256:0.3.0"],
      ],
    );
    assert.deepEqual(rebaseLinks({}, "https://raw.example/updates"), { addons: {} });
  });

  test("downloads come from the same place as the manifest's update_url", async () => {
    const { readFile } = await import("node:fs/promises");
    const manifest = JSON.parse(await readFile(new URL("../manifest.json", import.meta.url), "utf8"));
    assert.equal(manifest.browser_specific_settings.gecko.update_url, `${UPDATES_BASE_URL}/updates.json`);
  });
});
