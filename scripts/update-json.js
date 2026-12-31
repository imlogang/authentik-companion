// node scripts/update-json.js <updates.json> <signed .xpi>
// The .xpi must already sit at releases/<name> next to updates.json, the
// layout of the "updates" branch.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";

export const UPDATES_BASE_URL = "https://raw.githubusercontent.com/imlogang/authentik-companion/updates";

export function addRelease(updates, { id, version, link, hash }) {
  const entries = updates?.addons?.[id]?.updates || [];
  const release = { version, update_link: link, update_hash: hash };
  return {
    addons: {
      ...updates?.addons,
      [id]: { updates: [...entries.filter((e) => e.version !== version), release] },
    },
  };
}

export function rebaseLinks(updates, base) {
  const addons = Object.fromEntries(
    Object.entries(updates?.addons || {}).map(([id, addon]) => [
      id,
      {
        ...addon,
        updates: (addon.updates || []).map((entry) => ({
          ...entry,
          update_link: `${base}/releases/${entry.update_link.split("/").pop()}`,
        })),
      },
    ]),
  );
  return { ...updates, addons };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [updatesPath, xpiPath] = process.argv.slice(2);
  if (!updatesPath || !xpiPath) {
    console.error("usage: update-json.js <updates.json> <signed .xpi>");
    process.exit(2);
  }
  const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url)));
  const existing = rebaseLinks(existsSync(updatesPath) ? JSON.parse(readFileSync(updatesPath)) : {}, UPDATES_BASE_URL);
  const updated = addRelease(existing, {
    id: manifest.browser_specific_settings.gecko.id,
    version: manifest.version,
    link: `${UPDATES_BASE_URL}/releases/${basename(xpiPath)}`,
    hash: `sha256:${createHash("sha256").update(readFileSync(xpiPath)).digest("hex")}`,
  });
  writeFileSync(updatesPath, `${JSON.stringify(updated, null, 2)}\n`);
  console.log(`updates.json now lists ${manifest.version}`);
}
