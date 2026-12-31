export const KEY_PREFIX = "bookmark:";
export const DEFAULT_GROUP = "Bookmarks";

export function normalizeBookmarkUrl(input) {
  const raw = (input || "").trim();
  if (!raw) return null;
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw);
  if (hasScheme && !/^https?:\/\//i.test(raw)) return null;
  try {
    const url = new URL(hasScheme ? raw : `https://${raw}`);
    return url.hostname ? url.href : null;
  } catch {
    return null;
  }
}

export function makeBookmark({ id, name = "", url = "", group }) {
  const href = normalizeBookmarkUrl(url);
  if (!href) return null;
  return {
    id,
    name: name.trim() || new URL(href).hostname,
    url: href,
    group: group === undefined ? DEFAULT_GROUP : group.trim(),
  };
}

export function bookmarksFromStorage(items) {
  return Object.entries(items || {})
    .filter(([key, value]) => key.startsWith(KEY_PREFIX) && value?.url)
    .map(([, value]) => value)
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function toEntry(bookmark) {
  const { hostname, origin } = new URL(bookmark.url);
  return {
    slug: `${KEY_PREFIX}${bookmark.id}`,
    name: bookmark.name,
    group: bookmark.group,
    description: hostname,
    launchUrl: bookmark.url,
    iconUrl: `${origin}/favicon.ico`,
    bookmark: true,
  };
}

export function bookmarkableTab(tab) {
  const url = normalizeBookmarkUrl(tab?.url);
  if (!url || !/^https?:\/\//i.test(tab.url)) return null;
  return { url, title: (tab.title || "").trim() };
}

export function findByUrl(bookmarks, url) {
  const href = normalizeBookmarkUrl(url);
  return bookmarks.find((b) => b.url === href) || null;
}

export async function loadBookmarks() {
  return bookmarksFromStorage(await browser.storage.sync.get(null));
}

export function saveBookmark(bookmark) {
  return browser.storage.sync.set({ [`${KEY_PREFIX}${bookmark.id}`]: bookmark });
}

export function removeBookmark(id) {
  return browser.storage.sync.remove(`${KEY_PREFIX}${id}`);
}

export async function launcherEntries(apps) {
  return [...apps, ...(await loadBookmarks()).map(toEntry)];
}
