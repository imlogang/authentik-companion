// Favorites and recently opened apps, stored by app slug in storage.local.

export const MAX_RECENTS = 8;

export function recordLaunch(recents, slug, max = MAX_RECENTS) {
  return [slug, ...recents.filter((s) => s !== slug)].slice(0, max);
}

export function toggleFavorite(favorites, slug) {
  return favorites.includes(slug) ? favorites.filter((s) => s !== slug) : [...favorites, slug];
}

// Apps for the given slugs, in slug order, skipping slugs whose app is gone.
export function pickApps(apps, slugs) {
  const bySlug = new Map(apps.map((app) => [app.slug, app]));
  return slugs.map((slug) => bySlug.get(slug)).filter(Boolean);
}

export async function noteLaunch(slug) {
  const { recents = [] } = await browser.storage.local.get("recents");
  await browser.storage.local.set({ recents: recordLaunch(recents, slug) });
}
