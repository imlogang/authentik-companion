// Adds a release to updates.json, the self-hosted update manifest Firefox polls
// via browser_specific_settings.gecko.update_url.
//
//   node scripts/update-json.js <updates.json> <signed .xpi>
//
// The .xpi must already sit at releases/<name> next to updates.json, which is
// the layout of the "updates" branch that Gitea mirrors.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";

export const UPDATES_BASE_URL =
  "https://gitea.logangodsey.com/imlogang/authentik-companion/raw/branch/updates";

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

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [updatesPath, xpiPath] = process.argv.slice(2);
  if (!updatesPath || !xpiPath) {
    console.error("usage: update-json.js <updates.json> <signed .xpi>");
    process.exit(2);
  }
  const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url)));
  const existing = existsSync(updatesPath) ? JSON.parse(readFileSync(updatesPath)) : {};
  const updated = addRelease(existing, {
    id: manifest.browser_specific_settings.gecko.id,
    version: manifest.version,
    link: `${UPDATES_BASE_URL}/releases/${basename(xpiPath)}`,
    hash: `sha256:${createHash("sha256").update(readFileSync(xpiPath)).digest("hex")}`,
  });
  writeFileSync(updatesPath, `${JSON.stringify(updated, null, 2)}\n`);
  console.log(`updates.json now lists ${manifest.version}`);
}
