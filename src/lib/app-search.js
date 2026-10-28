// Ranks apps against a free-text query. Shared by the popup search box and
// the address-bar keyword ("ak <query>").
export function searchApps(apps, query) {
  const q = (query || "").trim().toLowerCase();
  if (!q) return [];
  const terms = q.split(/\s+/);

  const scored = [];
  for (const app of apps) {
    const name = app.name.toLowerCase();
    const haystack = `${name} ${app.group} ${app.description} ${app.slug}`.toLowerCase();
    if (!terms.every((t) => haystack.includes(t))) continue;

    let score = 0;
    if (name === q) score = 4;
    else if (name.startsWith(q)) score = 3;
    else if (name.split(/[\s\-_.]+/).some((word) => word.startsWith(terms[0]))) score = 2;
    else if (name.includes(terms[0])) score = 1;
    scored.push({ app, score });
  }

  return scored
    .sort((a, b) => b.score - a.score || a.app.name.localeCompare(b.app.name))
    .map((s) => s.app);
}
