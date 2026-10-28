#!/bin/bash
# Commits the signed .xpi and a refreshed updates.json to the "updates" branch.
# Gitea mirrors that branch, and installed copies poll it through update_url.
# Needs GITHUB_UPDATES_TOKEN (fine-grained, Contents: read and write on this repo).
set -euo pipefail

: "${GITHUB_UPDATES_TOKEN:?GITHUB_UPDATES_TOKEN is not set}"
repo_url="https://x-access-token:${GITHUB_UPDATES_TOKEN}@github.com/imlogang/authentik-companion.git"

shopt -s nullglob
xpis=(web-ext-artifacts/*.xpi)
if [ "${#xpis[@]}" -ne 1 ]; then
    echo "Expected exactly one signed .xpi in web-ext-artifacts, found ${#xpis[@]}"
    exit 1
fi
version=$(node -p 'require("./manifest.json").version')
name="authentik-companion-${version}.xpi"

dir=$(mktemp -d)
if git ls-remote --exit-code --heads "$repo_url" updates > /dev/null; then
    git clone --quiet --depth 1 --branch updates "$repo_url" "$dir"
else
    git init --quiet --initial-branch updates "$dir"
fi

mkdir -p "$dir/releases"
cp "${xpis[0]}" "$dir/releases/$name"
node scripts/update-json.js "$dir/updates.json" "$dir/releases/$name"

cd "$dir"
git add updates.json "releases/$name"
git -c user.name="CircleCI" -c user.email="circleci@users.noreply.github.com" \
    commit --quiet -m "Release v${version}"
git push --quiet "$repo_url" HEAD:updates
echo "Published v${version} to the updates branch"
