/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";
import { activeFilterCount, alphabetKey, filterRanked, genreOptions, NO_FILTERS, toggle, type RankingFilters } from "./rankingFilters";

type Item = { name: string; genre: number; score: number };
const HORROR = 27;
const COMEDY = 35;
const DRAMA = 18;
// Already best → worst, as the API sends it.
const items: Item[] = [
  { name: "Alien", genre: HORROR, score: 9.5 },
  { name: "Heat", genre: DRAMA, score: 9.1 },
  { name: "Airplane!", genre: COMEDY, score: 8.2 },
  { name: "The Thing", genre: HORROR, score: 6 },
  { name: "Clue", genre: COMEDY, score: 4.4 },
  { name: "Saw X", genre: HORROR, score: 1.5 },
];
const get = { genre: (i: Item) => i.genre, score: (i: Item) => i.score, fields: (i: Item) => [i.name], sortKey: (i: Item) => i.name };
const f = (over: Partial<RankingFilters>): RankingFilters => ({ ...NO_FILTERS, ...over });
const view = (r: { item: Item; rank: number }[]) => r.map(({ item, rank }) => `${rank} ${item.name}`);

test("no filters shows everything with its overall rank", () => {
  assert.deepEqual(view(filterRanked(items, NO_FILTERS, "", get)), ["1 Alien", "2 Heat", "3 Airplane!", "4 The Thing", "5 Clue", "6 Saw X"]);
});

test("several genres merge into one list by score, numbered within those genres", () => {
  const r = filterRanked(items, f({ genres: [COMEDY, HORROR] }), "", get);
  assert.deepEqual(view(r), ["1 Alien", "2 Airplane!", "3 The Thing", "4 Clue", "5 Saw X"]);
});

test("reaction filter and search hide rows without renumbering", () => {
  assert.deepEqual(view(filterRanked(items, f({ genres: [HORROR], tiers: ["fine", "disliked"] }), "", get)), ["3 Saw X"]);
  assert.deepEqual(view(filterRanked(items, f({ tiers: ["fine"] }), "", get)), ["5 Clue"]);
  assert.deepEqual(view(filterRanked(items, f({ genres: [HORROR, COMEDY] }), "thing", get)), ["3 The Thing"]);
});

test("items without a genre drop out once a genre is picked", () => {
  const r = filterRanked(items, f({ genres: [HORROR] }), "", { ...get, genre: (i: Item) => (i.name === "Alien" ? undefined : i.genre) });
  assert.deepEqual(view(r), ["1 The Thing", "2 Saw X"]);
});

test("genre options are most-used first with counts", () => {
  const names: Record<number, string> = { [HORROR]: "Horror", [COMEDY]: "Comedy", [DRAMA]: "Drama" };
  assert.deepEqual(
    genreOptions(items, (i) => ({ id: i.genre, name: names[i.genre] })).map((g) => `${g.name} ${g.count}`),
    ["Horror 3", "Comedy 2", "Drama 1"],
  );
});

test("toggle and count", () => {
  assert.deepEqual(toggle([1, 2], 2), [1]);
  assert.deepEqual(toggle([1], 2), [1, 2]);
  assert.equal(activeFilterCount(f({ genres: [1, 2], tiers: ["liked"] })), 3);
  assert.equal(activeFilterCount(f({ sort: "title" })), 1);
});

test("A to Z reorders rows but keeps each rank by score, skipping a leading The/A/An", () => {
  assert.deepEqual(view(filterRanked(items, f({ sort: "title" }), "", get)), [
    "3 Airplane!",
    "1 Alien",
    "5 Clue",
    "2 Heat",
    "6 Saw X",
    "4 The Thing",
  ]);
  assert.deepEqual(view(filterRanked(items, f({ sort: "title", genres: [HORROR] }), "", get)), ["1 Alien", "3 Saw X", "2 The Thing"]);
});

test("alphabet keys", () => {
  assert.equal(alphabetKey("The Matrix"), "Matrix");
  assert.equal(alphabetKey("A Quiet Place"), "Quiet Place");
  assert.equal(alphabetKey("Anora"), "Anora");
  assert.equal(alphabetKey("The"), "The");
  const seasons = ["Lost 10", "Lost 2", "lost 1"].map((k) => ({ ...items[0], name: k }));
  assert.deepEqual(filterRanked(seasons, f({ sort: "title" }), "", get).map((r) => r.item.name), ["lost 1", "Lost 2", "Lost 10"]);
});
