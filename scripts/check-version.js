// Fails if the release tag (CIRCLE_TAG, e.g. v1.2.3) doesn't match manifest.json.
import { readFileSync } from "node:fs";

const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url)));
const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url)));
const tag = (process.env.CIRCLE_TAG || "").replace(/^v/, "");

const problems = [];
if (pkg.version !== manifest.version) {
  problems.push(`package.json (${pkg.version}) != manifest.json (${manifest.version})`);
}
if (tag && tag !== manifest.version) {
  problems.push(`tag v${tag} != manifest.json (${manifest.version})`);
}
if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log(`Version ${manifest.version} OK`);
