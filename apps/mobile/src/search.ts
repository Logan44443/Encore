/** Lowercase, drop accents, and turn punctuation into spaces: "Amélie!" → "amelie". */
function normalize(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\u00c0-\uffff]+/g, " ")
    .trim();
}

/**
 * True when every word of the query appears somewhere in the fields, in any order, so
 * "knight dark" finds "The Dark Knight". Spaces and punctuation are also ignored as a whole,
 * so "spiderman" finds "Spider-Man". An empty query matches everything.
 */
export function matchesSearch(query: string, fields: (string | null | undefined)[]): boolean {
  const q = normalize(query);
  if (!q) return true;
  const haystack = normalize(fields.filter(Boolean).join(" "));
  if (q.split(" ").every((word) => haystack.includes(word))) return true;
  return haystack.replace(/ /g, "").includes(q.replace(/ /g, ""));
}
