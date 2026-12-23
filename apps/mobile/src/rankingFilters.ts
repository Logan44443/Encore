import { tierForScore, type Tier } from "@encore/shared";
import { matchesSearch } from "./search";

/** "score" = best first (the ranking), "title" = A to Z. */
export type RankingSort = "score" | "title";

/** What the Rankings filter sheet narrows and orders a list by. Empty arrays mean "all". */
export interface RankingFilters {
  genres: number[];
  tiers: Tier[];
  sort: RankingSort;
}

export const NO_FILTERS: RankingFilters = { genres: [], tiers: [], sort: "score" };

/** How many filters are switched on (A to Z counts as one), for the badge on the Filter button. */
export function activeFilterCount(f: RankingFilters): number {
  return f.genres.length + f.tiers.length + (f.sort === "title" ? 1 : 0);
}

export interface FilterAccessors<T> {
  /** The item's genre; undefined when it has none, so a genre filter leaves it out. */
  genre: (item: T) => number | undefined;
  score: (item: T) => number;
  /** Text the name search looks through. */
  fields: (item: T) => (string | null | undefined)[];
  /** What A to Z sorts by, usually the title (a TV season adds its number so seasons stay in order). */
  sortKey: (item: T) => string;
}

export interface RankedItem<T> {
  item: T;
  rank: number;
}

/**
 * Filters a list that is already ordered best → worst by score.
 *
 * Genres decide which list you're looking at: with none picked it's everything, and with one or
 * more it's those genres together, numbered 1, 2, 3... in score order. Each title belongs to one
 * genre, so nothing appears twice. The reaction filter and the name search only hide rows, so a
 * title keeps the rank it has in that list (a "fine" title that's 12th stays 12th).
 * Sorting A to Z only reorders the rows; each still shows its rank by score.
 */
export function filterRanked<T>(items: T[], filters: RankingFilters, query: string, get: FilterAccessors<T>): RankedItem<T>[] {
  const genres = new Set(filters.genres);
  const tiers = new Set(filters.tiers);
  const inGenres = genres.size ? items.filter((item) => {
    const g = get.genre(item);
    return g !== undefined && genres.has(g);
  }) : items;
  const shown = inGenres
    .map((item, i) => ({ item, rank: i + 1 }))
    .filter(({ item }) => (!tiers.size || tiers.has(tierForScore(get.score(item)))) && matchesSearch(query, get.fields(item)));
  if (filters.sort !== "title") return shown;
  const keys = new Map(shown.map((r) => [r, alphabetKey(get.sortKey(r.item))]));
  return shown.sort((a, b) => COLLATOR.compare(keys.get(a)!, keys.get(b)!) || a.rank - b.rank);
}

/** Ignores case and accents, and reads numbers as numbers ("Season 2" before "Season 10"). */
const COLLATOR = new Intl.Collator("en", { sensitivity: "base", numeric: true });

/** Files "The Matrix" under M and "A Quiet Place" under Q, the way Letterboxd and libraries do. */
export function alphabetKey(title: string): string {
  return title.trim().replace(/^(the|a|an)\s+(?=\S)/i, "");
}

export interface GenreOption {
  id: number;
  name: string;
  count: number;
}

/** The genres in a list, most-used first, with how many titles each has. */
export function genreOptions<T>(items: T[], genre: (item: T) => { id: number; name: string } | undefined): GenreOption[] {
  const byId = new Map<number, GenreOption>();
  for (const item of items) {
    const g = genre(item);
    if (!g) continue;
    const option = byId.get(g.id) ?? { id: g.id, name: g.name, count: 0 };
    option.count++;
    byId.set(g.id, option);
  }
  return [...byId.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

/** Adds the value if it's missing, removes it if it's there. */
export function toggle<T>(list: T[], value: T): T[] {
  return list.includes(value) ? list.filter((v) => v !== value) : [...list, value];
}
