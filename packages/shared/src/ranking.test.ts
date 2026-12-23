import assert from "node:assert/strict";
import { test } from "node:test";
import {
  answerComparison,
  answerMixed,
  isMixedDone,
  mixedInsertionIndex,
  mixedNextIndex,
  startMixedComparison,
  averageScore,
  combineScores,
  insertionIndex,
  isComparisonDone,
  maxComparisons,
  nextComparisonIndex,
  scoreFromStars,
  starBounds,
  startComparisonBetween,
  scoreList,
  slotPosition,
  startComparison,
  tierForScore,
} from "./ranking";
import { TIER_RANGES } from "./constants";

function rank(list: number[], value: number) {
  let state = startComparison(list.length);
  let idx: number | null;
  while ((idx = nextComparisonIndex(state)) !== null) {
    state = answerComparison(state, value > list[idx] ? "new" : "existing");
  }
  return { index: insertionIndex(state), asked: state.asked };
}

test("binary insertion finds the correct slot in a best→worst list", () => {
  const list = [90, 80, 70, 60, 50, 40, 30];
  assert.equal(rank(list, 95).index, 0);
  assert.equal(rank(list, 65).index, 3);
  assert.equal(rank(list, 10).index, 7);
  assert.equal(rank([], 50).index, 0);
});

test("question count is logarithmic", () => {
  const list = Array.from({ length: 100 }, (_, i) => 1000 - i);
  const { asked } = rank(list, 500);
  assert.ok(asked <= maxComparisons(list.length));
});

test("scores stay inside tier ranges", () => {
  const ten = Array<null>(10).fill(null);
  assert.ok(scoreList("liked", ten).every((x) => x >= 5.5 && x <= 10));
  assert.ok(scoreList("fine", ten).every((x) => x >= 3 && x <= 5.4));
  assert.ok(scoreList("disliked", ten).every((x) => x >= 0 && x <= 2.9));
});

test("a liked title can score below 7", () => {
  // The bottom of a short liked list already sits under 7.
  assert.deepEqual(scoreList("liked", [null, null, null]), [8.9, 7.8, 6.6]);
  assert.ok(scoreList("liked", Array<null>(10).fill(null)).at(-1)! < 6);
});

test("a lone title with no score set sits mid-tier, not at the top", () => {
  assert.deepEqual(scoreList("liked", [null]), [7.8]);
});

test("set scores stay put and the rest fill in around them", () => {
  assert.deepEqual(scoreList("liked", [7.5]), [7.5]);
  assert.deepEqual(scoreList("liked", [9, 7.5]), [9, 7.5]);
  // One title ranked above a set 8.0 lands halfway to the top of the tier.
  assert.deepEqual(scoreList("liked", [null, 8]), [9, 8]);
  // Two titles between set scores of 9.4 and 7.0 split the gap evenly.
  assert.deepEqual(scoreList("liked", [9.4, null, null, 7]), [9.4, 8.6, 7.8, 7]);
  // Below the lowest set score, titles spread toward the bottom of the tier.
  assert.deepEqual(scoreList("liked", [8, null]), [8, 6.8]);
});

test("a set score out of order is clamped under the one above", () => {
  assert.deepEqual(scoreList("liked", [8, 9]), [8, 8]);
  assert.deepEqual(scoreList("fine", [9]), [5.4]);
});

test("roll-ups: averages, direct ranking wins, tiers from scores", () => {
  assert.equal(averageScore([]), null);
  assert.equal(averageScore([8, 9, 7.5]), 8.2);
  assert.equal(combineScores(null, null), null);
  assert.equal(combineScores(null, 7.6), 7.6);
  assert.equal(combineScores(9.1, null), 9.1);
  assert.equal(combineScores(9.1, 7.6), 9.1);
  assert.equal(tierForScore(5.5), "liked");
  assert.equal(tierForScore(5.4), "fine");
  assert.equal(tierForScore(3), "fine");
  assert.equal(tierForScore(2.9), "disliked");
});

test("scoreFromStars doubles Letterboxd stars and keeps every score inside its tier", () => {
  assert.deepEqual(scoreFromStars(5), { tier: "liked", score: 10 });
  assert.deepEqual(scoreFromStars(3.5), { tier: "liked", score: 7 });
  assert.deepEqual(scoreFromStars(3), { tier: "fine", score: 5.4 });
  assert.deepEqual(scoreFromStars(2), { tier: "fine", score: 4 });
  assert.deepEqual(scoreFromStars(1.5), { tier: "disliked", score: 2.9 });
  assert.deepEqual(scoreFromStars(0.5), { tier: "disliked", score: 1 });
  for (let stars = 0.5; stars <= 5; stars += 0.5) {
    const { tier, score } = scoreFromStars(stars);
    assert.ok(score >= TIER_RANGES[tier].min && score <= TIER_RANGES[tier].max, `${stars}★ → ${score} outside ${tier}`);
  }
});

test("starBounds only leaves titles with the same stars, or ranked in Encore, to compare", () => {
  // 5★, 4½★, 4★, 4★, 3½★
  const list = [5, 4.5, 4, 4, 3.5];
  assert.deepEqual(starBounds(4, list), { lo: 2, hi: 4 });
  assert.deepEqual(starBounds(5, list), { lo: 0, hi: 1 });
  assert.deepEqual(starBounds(3, list), { lo: 5, hi: 5 });
  assert.deepEqual(starBounds(4.25, list), { lo: 2, hi: 2 });
  // Titles ranked in Encore (null) are always asked about.
  assert.deepEqual(starBounds(4, [5, null, null, 3]), { lo: 1, hi: 3 });
  assert.deepEqual(starBounds(4, []), { lo: 0, hi: 0 });
  // Out of star order (a 3★ moved above a 5★): the range closes instead of inverting.
  assert.deepEqual(starBounds(4, [3, 5]), { lo: 2, hi: 2 });
});

test("startComparisonBetween asks only inside its range", () => {
  let s = startComparisonBetween(2, 4);
  assert.equal(nextComparisonIndex(s), 3);
  s = answerComparison(s, "new");
  assert.equal(nextComparisonIndex(s), 2);
  s = answerComparison(s, "existing");
  assert.equal(isComparisonDone(s), true);
  assert.equal(insertionIndex(s), 3);
  assert.equal(s.asked, 2);
  assert.equal(isComparisonDone(startComparisonBetween(3, 1)), true);
});

test("slotPosition puts a new title between its neighbours, at the top, or at the bottom", () => {
  assert.equal(slotPosition([], -1), 0);
  assert.equal(slotPosition([0, 1024], -1), -1024);
  assert.equal(slotPosition([0, 1024], 0), 512);
  assert.equal(slotPosition([0, 1024], 1), 2048);
});

test("slotPosition asks for a renumber when two titles share a position", () => {
  // Bob's Sci-Fi list: Dune: Part Two and Dune both at 0 (from the Letterboxd import), then Catching Fire.
  assert.equal(slotPosition([0, 0, 256], 0), null);
  assert.equal(slotPosition([0, 1e-9], 0), null);
  // Under the second of the tied pair there's room.
  assert.equal(slotPosition([0, 0, 256], 1), 128);
});

test("a title picked over the lower of two tied titles stays above it (Dune regression)", () => {
  type Row = { name: string; position: number };
  const list: Row[] = [
    { name: "Dune: Part Two", position: 0 },
    { name: "Dune", position: 0 },
    { name: "Catching Fire", position: 256 },
  ];
  // You said Part Three beat Dune but not Part Two, so it goes directly under Part Two.
  const aboveIndex = 0;
  let position = slotPosition(
    list.map((r) => r.position),
    aboveIndex,
  );
  if (position === null) {
    // What the API does: renumber the list (keeping its order), then ask again.
    list.forEach((r, i) => (r.position = (i + 1) * 1024));
    position = slotPosition(
      list.map((r) => r.position),
      aboveIndex,
    );
  }
  assert.notEqual(position, null);
  const ranked = [...list, { name: "Dune: Part Three", position: position! }].sort((a, b) => a.position - b.position);
  assert.deepEqual(
    ranked.map((r) => r.name),
    ["Dune: Part Two", "Dune: Part Three", "Dune", "Catching Fire"],
  );
});

/** Runs a genre-first comparison, answering by `value` against a best → worst list of [value, genre]. */
function rankMixed(list: [number, number][], value: number, genre: number, lo?: number, hi?: number) {
  let m = startMixedComparison(
    list.map(([, g]) => g),
    genre,
    lo,
    hi,
  );
  const askedAbout: number[] = [];
  let idx: number | null;
  while ((idx = mixedNextIndex(m)) !== null) {
    askedAbout.push(idx);
    m = answerMixed(m, value > list[idx][0] ? "new" : "existing");
  }
  assert.ok(isMixedDone(m));
  return { index: mixedInsertionIndex(m), askedAbout, asked: m.asked };
}

test("genre-first comparison asks its own genre first, then only the other genres in between", () => {
  // Sci-Fi = 1, Comedy = 2. Best → worst.
  const list: [number, number][] = [
    [95, 1], // Dune: Part Two
    [90, 2], // a comedy
    [85, 2], // a comedy
    [80, 1], // Dune
    [70, 2],
    [60, 1],
  ];
  const { index, askedAbout } = rankMixed(list, 87, 1);
  assert.equal(index, 2);
  // Sci-Fi titles first (0, 3, 5 in some order), then only the comedies between Part Two and Dune.
  const firstOther = askedAbout.findIndex((i) => list[i][1] !== 1);
  assert.ok(askedAbout.slice(0, firstOther).every((i) => list[i][1] === 1));
  assert.ok(askedAbout.slice(firstOther).every((i) => i === 1 || i === 2));
});

test("genre-first comparison always lands in the true spot of the whole list", () => {
  for (let trial = 0; trial < 500; trial++) {
    const n = Math.floor(Math.random() * 40);
    const list: [number, number][] = Array.from({ length: n }, () => [Math.random(), Math.floor(Math.random() * 4)]);
    list.sort((a, b) => b[0] - a[0]);
    const value = Math.random();
    const genre = Math.floor(Math.random() * 4);
    const { index, asked } = rankMixed(list, value, genre);
    assert.equal(index, list.filter(([v]) => v > value).length);
    // At most one binary search over its genre plus one over the rest.
    const same = list.filter(([, g]) => g === genre).length;
    assert.ok(asked <= maxComparisons(same) + maxComparisons(n - same), `asked ${asked} for ${n}`);
  }
});

test("genre-first comparison stays inside lo/hi bounds", () => {
  for (let trial = 0; trial < 300; trial++) {
    const n = 1 + Math.floor(Math.random() * 30);
    const list: [number, number][] = Array.from({ length: n }, () => [Math.random(), Math.floor(Math.random() * 3)]);
    list.sort((a, b) => b[0] - a[0]);
    const lo = Math.floor(Math.random() * n);
    const hi = lo + Math.floor(Math.random() * (n - lo + 1));
    // A value that truly belongs between lo and hi.
    const above = lo > 0 ? list[lo - 1][0] : 1;
    const below = hi < n ? list[hi][0] : 0;
    const value = below + Math.random() * (above - below);
    const { index, askedAbout } = rankMixed(list, value, Math.floor(Math.random() * 3), lo, hi);
    assert.ok(askedAbout.every((i) => i >= lo && i < hi));
    assert.equal(index, list.filter(([v]) => v > value).length);
  }
});

test("unsure (a tie) puts it right above the title on screen, in either round", () => {
  const list: [number, number][] = [
    [90, 1],
    [80, 2],
    [70, 2],
    [60, 2],
    [50, 1],
  ];
  const genres = list.map(([, g]) => g);
  let m = startMixedComparison(genres, 1);
  // First question is a same-genre one.
  const first = mixedNextIndex(m)!;
  assert.equal(list[first][1], 1);
  const tied = answerMixed(m, "tie");
  assert.deepEqual([isMixedDone(tied), mixedInsertionIndex(tied)], [true, first]);

  // Better than the 50 but worse than the 90, then unsure about the first title asked in round two.
  m = startMixedComparison(genres, 1);
  while (m.phase === "genre") m = answerMixed(m, list[mixedNextIndex(m)!][0] === 90 ? "existing" : "new");
  assert.equal(m.phase, "all");
  const shown = mixedNextIndex(m)!;
  const unsure = answerMixed(m, "tie");
  assert.deepEqual([isMixedDone(unsure), mixedInsertionIndex(unsure)], [true, shown]);
});
