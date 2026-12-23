/**
 * Ranking titles the way the iOS app does it: candidates from the API, the
 * shared genre-first comparison run locally, then the chosen neighbour sent
 * back. Also scores and tiers, Unsure, re-ranking, shared positions, and TV
 * seasons and episodes.
 */
import assert from "node:assert/strict";
import { after, describe, test } from "node:test";
import {
  SET_SCORE_BELOW,
  TIER_RANGES,
  answerComparison,
  answerMixed,
  insertionIndex,
  mixedInsertionIndex,
  mixedNextIndex,
  nextComparisonIndex,
  scoreList,
  startComparison,
  startMixedComparison,
  type ComparisonAnswer,
  type MediaType,
  type RankCandidate,
  type Tier,
} from "@encore/shared";
import { closeHarness, newPerson, rejectsWith, sql, type TestPerson } from "./support/harness";

after(closeHarness);

const SCIFI = 878;
const THRILLER = 53;
const DRAMA = 18;
const CRIME = 80;
const HORROR = 27;

interface Pick {
  tmdbId: number;
  genreId: number;
}

/**
 * Ranks one title like RankSheet.tsx: the slider for the first two in a list,
 * otherwise genre-first comparisons answered from `prefer` (lower = better).
 * Returns the API's answer plus which candidates it was asked about.
 */
async function rankLikeTheApp(
  p: TestPerson,
  pick: Pick,
  tier: Tier,
  prefer: (tmdbId: number) => number,
  opts: { mediaType?: MediaType; unsureAt?: number; existingId?: string } = {},
) {
  const mediaType = opts.mediaType ?? "movie";
  const { candidates } = await p.api.entries.candidates({ mediaType, tier, excludeEntryId: opts.existingId });
  const asked: RankCandidate[] = [];
  let aboveEntryId: string | null = null;
  let score: number | null = null;
  if (candidates.length < SET_SCORE_BELOW) {
    // Slider: give scores that agree with `prefer`.
    const { min, max } = TIER_RANGES[tier];
    score = Math.round((max - ((max - min) * prefer(pick.tmdbId)) / 100) * 10) / 10;
  } else {
    let m = startMixedComparison(
      candidates.map((c) => c.genreId),
      pick.genreId,
    );
    for (let i = 0; ; i++) {
      const idx = mixedNextIndex(m);
      if (idx === null) break;
      const other = candidates[idx];
      asked.push(other);
      const answer: ComparisonAnswer =
        opts.unsureAt === i ? "tie" : prefer(pick.tmdbId) < prefer(other.title.tmdbId) ? "new" : "existing";
      m = answerMixed(m, answer);
    }
    const index = mixedInsertionIndex(m);
    aboveEntryId = index === 0 ? null : candidates[index - 1].entryId;
  }
  const body = { genreId: pick.genreId, tier, aboveEntryId, score };
  const result = opts.existingId
    ? await p.api.entries.rerank(opts.existingId, body)
    : await p.api.entries.create({ mediaType, tmdbId: pick.tmdbId, ...body });
  return { result, asked, candidates };
}

async function listOrder(p: TestPerson, tier: Tier, mediaType: MediaType = "movie") {
  return (await p.api.entries.candidates({ mediaType, tier })).candidates;
}

describe("scores and tiers", () => {
  test("first two titles use the slider, then every score comes from list position", async () => {
    const p = await newPerson();
    const a = await p.api.entries.create({ mediaType: "movie", tmdbId: 27205, genreId: SCIFI, tier: "liked", aboveEntryId: null, score: 7 });
    assert.equal(a.entry.score, 7, "a lone slider score is kept");
    const b = await p.api.entries.create({ mediaType: "movie", tmdbId: 603, genreId: SCIFI, tier: "liked", aboveEntryId: null, score: 9.2 });
    assert.equal(b.rank, 1, "placed by its score");
    assert.deepEqual((await listOrder(p, "liked")).map((c) => c.score), [9.2, 7]);
    await rejectsWith(
      p.api.entries.create({ mediaType: "movie", tmdbId: 438631, genreId: SCIFI, tier: "liked", aboveEntryId: null, score: 8 }),
      409,
      "slider once the list has two titles",
    );
    await p.api.entries.create({ mediaType: "movie", tmdbId: 438631, genreId: SCIFI, tier: "liked", aboveEntryId: b.entry.id });
    const list = await listOrder(p, "liked");
    assert.deepEqual(list.map((c) => c.title.tmdbId), [603, 438631, 27205]);
    assert.deepEqual(list.map((c) => c.score), scoreList("liked", [null, null, null]), "evenly spread by position");
  });

  test("slider scores must sit inside their reaction's range", async () => {
    const p = await newPerson();
    const base = { mediaType: "movie" as const, tmdbId: 27205, genreId: SCIFI, aboveEntryId: null };
    await rejectsWith(p.api.entries.create({ ...base, tier: "liked", score: 5.4 }), 400, "liked below 5.5");
    await rejectsWith(p.api.entries.create({ ...base, tier: "fine", score: 5.5 }), 400, "fine above 5.4");
    await rejectsWith(p.api.entries.create({ ...base, tier: "disliked", score: 3 }), 400, "didn't like above 2.9");
    await rejectsWith(p.api.entries.create({ ...base, tier: "liked", score: 11 }), 400, "over 10");
    const ok = await p.api.entries.create({ ...base, tier: "liked", score: 5.5 });
    assert.equal(ok.entry.score, 5.5, "the new liked floor");
  });

  test("every liked title outscores every fine one, which outscore every didn't-like", async () => {
    const p = await newPerson();
    const prefer = (id: number) => [27205, 603, 438631, 76341, 545611, 157336, 155, 680, 238].indexOf(id);
    const tiers: [number, number, Tier][] = [
      [27205, SCIFI, "liked"],
      [603, SCIFI, "liked"],
      [438631, SCIFI, "liked"],
      [76341, SCIFI, "fine"],
      [545611, SCIFI, "fine"],
      [157336, SCIFI, "fine"],
      [155, THRILLER, "disliked"],
      [680, THRILLER, "disliked"],
      [238, DRAMA, "disliked"],
    ];
    for (const [tmdbId, genreId, tier] of tiers) await rankLikeTheApp(p, { tmdbId, genreId }, tier, prefer);
    const { entries } = await p.api.entries.list({ mediaType: "movie" });
    for (const e of entries) {
      const { min, max } = TIER_RANGES[e.tier];
      assert.ok(e.score >= min && e.score <= max, `${e.title.name} ${e.score} inside ${e.tier}`);
    }
    const lowestLiked = Math.min(...entries.filter((e) => e.tier === "liked").map((e) => e.score));
    const highestFine = Math.max(...entries.filter((e) => e.tier === "fine").map((e) => e.score));
    const lowestFine = Math.min(...entries.filter((e) => e.tier === "fine").map((e) => e.score));
    const highestDisliked = Math.max(...entries.filter((e) => e.tier === "disliked").map((e) => e.score));
    assert.ok(lowestLiked > highestFine && lowestFine > highestDisliked);
    assert.deepEqual(
      entries.map((e) => e.title.tmdbId),
      [27205, 603, 438631, 76341, 545611, 157336, 155, 680, 238],
      "the list endpoint is best first",
    );
  });
});

describe("genre-first comparisons, end to end", () => {
  const ORDER = [
    // A made-up taste: the "true" order of 14 films, best first, across five genres.
    { tmdbId: 27205, genreId: SCIFI },
    { tmdbId: 807, genreId: THRILLER },
    { tmdbId: 238, genreId: DRAMA },
    { tmdbId: 603, genreId: SCIFI },
    { tmdbId: 694, genreId: HORROR },
    { tmdbId: 1949, genreId: CRIME },
    { tmdbId: 146233, genreId: THRILLER },
    { tmdbId: 157336, genreId: SCIFI },
    { tmdbId: 872585, genreId: DRAMA },
    { tmdbId: 493922, genreId: HORROR },
    { tmdbId: 210577, genreId: THRILLER },
    { tmdbId: 438631, genreId: SCIFI },
    { tmdbId: 550, genreId: DRAMA },
    { tmdbId: 419430, genreId: HORROR },
  ];
  const prefer = (id: number) => ORDER.findIndex((o) => o.tmdbId === id);

  test("titles added in any order end up in the true order, asking their own genre first", async () => {
    for (const seed of [1, 2, 3]) {
      const p = await newPerson();
      // A shuffled adding order, different for each person.
      const adding = [...ORDER].sort((x, y) => ((x.tmdbId * seed * 7919) % 101) - ((y.tmdbId * seed * 7919) % 101));
      for (const pick of adding) {
        const { asked, candidates } = await rankLikeTheApp(p, pick, "liked", prefer);
        const sameGenre = candidates.filter((c) => c.genreId === pick.genreId).length;
        // Round one only asks about the same genre; once another genre comes up, it never goes back.
        const firstOther = asked.findIndex((c) => c.genreId !== pick.genreId);
        if (firstOther >= 0) assert.ok(asked.slice(firstOther).every((c) => c.genreId !== pick.genreId));
        if (sameGenre > 0 && asked.length > 0) assert.equal(asked[0].genreId, pick.genreId, "first question is apples to apples");
        assert.ok(asked.length <= Math.ceil(Math.log2(candidates.length + 1)) + 2, `few questions (${asked.length} for ${candidates.length})`);
      }
      const final = await listOrder(p, "liked");
      assert.deepEqual(
        final.map((c) => c.title.tmdbId),
        ORDER.map((o) => o.tmdbId),
        `person ${seed}: list matches their taste`,
      );
      const scores = final.map((c) => c.score);
      assert.deepEqual(scores, [...scores].sort((a, b) => b - a), "scores fall down the list");
      assert.deepEqual(scores, scoreList("liked", ORDER.map(() => null)));
    }
  });

  test("Unsure puts the new title right above the one on screen and stops asking", async () => {
    const p = await newPerson();
    for (const pick of ORDER.slice(0, 7)) await rankLikeTheApp(p, pick, "liked", prefer);
    // Gone Girl against the thrillers already there: Unsure to the first question.
    const before = await listOrder(p, "liked");
    const { asked, result } = await rankLikeTheApp(p, { tmdbId: 210577, genreId: THRILLER }, "liked", prefer, { unsureAt: 0 });
    assert.equal(asked.length, 1, "no more questions after Unsure");
    const after = (await listOrder(p, "liked")).map((c) => c.entryId);
    const onScreen = asked[0].entryId;
    assert.equal(after[after.indexOf(onScreen) - 1], result.entry.id, "sits directly above the one it was compared with");
    assert.equal(after.length, before.length + 1);
  });

  test("Unsure in the second round (other genres) also lands right above", async () => {
    const p = await newPerson();
    const prefs = [27205, 694, 238, 603].map((tmdbId, i) => ({ tmdbId, i }));
    const pr = (id: number) => prefs.find((x) => x.tmdbId === id)?.i ?? 1.5;
    await rankLikeTheApp(p, { tmdbId: 27205, genreId: SCIFI }, "liked", pr);
    await rankLikeTheApp(p, { tmdbId: 694, genreId: HORROR }, "liked", pr);
    await rankLikeTheApp(p, { tmdbId: 238, genreId: DRAMA }, "liked", pr);
    await rankLikeTheApp(p, { tmdbId: 603, genreId: SCIFI }, "liked", pr);
    // Interstellar (sci-fi) between Inception and The Matrix, so round two asks about The Shining and The Godfather.
    const { asked, result } = await rankLikeTheApp(p, { tmdbId: 157336, genreId: SCIFI }, "liked", pr, { unsureAt: 2 });
    assert.equal(asked.length, 3);
    assert.notEqual(asked[2].genreId, SCIFI, "third question is another genre");
    const after = (await listOrder(p, "liked")).map((c) => c.entryId);
    assert.equal(after[after.indexOf(asked[2].entryId) - 1], result.entry.id);
  });

  test("the rank shown is within the title's genre, across reactions", async () => {
    const p = await newPerson();
    const prefs = (id: number) => [807, 27205, 146233, 603, 210577].indexOf(id);
    await rankLikeTheApp(p, { tmdbId: 807, genreId: THRILLER }, "liked", prefs);
    await rankLikeTheApp(p, { tmdbId: 27205, genreId: SCIFI }, "liked", prefs);
    const r = await rankLikeTheApp(p, { tmdbId: 146233, genreId: THRILLER }, "liked", prefs);
    assert.deepEqual([r.result.rank, r.result.outOf], [2, 2], "#2 of 2 thrillers");
    const d = await p.api.entries.create({ mediaType: "movie", tmdbId: 419430, genreId: THRILLER, tier: "disliked", aboveEntryId: null });
    assert.deepEqual([d.rank, d.outOf], [3, 3], "a didn't-like thriller ranks below the liked ones");
    assert.equal((await p.api.entries.list({ genreId: THRILLER })).entries.length, 3, "genre filter");
  });
});

describe("re-ranking", () => {
  test("move within a list, to another reaction, and change genre", async () => {
    const p = await newPerson();
    const prefer = (id: number) => [27205, 603, 438631, 157336].indexOf(id);
    for (const id of [27205, 603, 438631, 157336]) await rankLikeTheApp(p, { tmdbId: id, genreId: SCIFI }, "liked", prefer);
    const [first, , , last] = await listOrder(p, "liked");

    // Interstellar to the top by comparison.
    const top = await p.api.entries.rerank(last.entryId, { genreId: SCIFI, tier: "liked", aboveEntryId: null });
    assert.equal(top.rank, 1);
    assert.deepEqual((await listOrder(p, "liked")).map((c) => c.title.tmdbId), [157336, 27205, 603, 438631]);

    // Inception down to "fine": the liked list closes up and rescored; Inception is alone in fine.
    const moved = await p.api.entries.rerank(first.entryId, { genreId: SCIFI, tier: "fine", aboveEntryId: null });
    assert.equal(moved.entry.tier, "fine");
    assert.ok(moved.entry.score <= TIER_RANGES.fine.max && moved.entry.score >= TIER_RANGES.fine.min);
    assert.deepEqual((await listOrder(p, "liked")).map((c) => c.score), scoreList("liked", [null, null, null]));

    // New genre for the first round of future comparisons.
    const regenred = await p.api.entries.rerank(first.entryId, { genreId: 12, tier: "fine", aboveEntryId: null });
    assert.equal(regenred.entry.genreName, "Adventure");

    // Candidates for re-ranking leave out the title being moved.
    const { candidates } = await p.api.entries.candidates({ mediaType: "movie", tier: "liked", excludeEntryId: top.entry.id });
    assert.ok(!candidates.some((c) => c.entryId === top.entry.id));
  });

  test("re-ranking with the full comparison flow lands where you say", async () => {
    const p = await newPerson();
    let order = [27205, 807, 603, 146233, 438631, 210577];
    const genre = (id: number) => (id === 807 || id === 146233 || id === 210577 ? THRILLER : SCIFI);
    for (const id of order) await rankLikeTheApp(p, { tmdbId: id, genreId: genre(id) }, "liked", (x) => order.indexOf(x));
    // Change of heart: Gone Girl is now second best.
    order = [27205, 210577, 807, 603, 146233, 438631];
    const gone = (await listOrder(p, "liked")).find((c) => c.title.tmdbId === 210577)!;
    await rankLikeTheApp(p, { tmdbId: 210577, genreId: THRILLER }, "liked", (x) => order.indexOf(x), { existingId: gone.entryId });
    assert.deepEqual((await listOrder(p, "liked")).map((c) => c.title.tmdbId), order);
  });

  test("bad moves are refused", async () => {
    const p = await newPerson();
    const other = await newPerson();
    const a = await p.api.entries.create({ mediaType: "movie", tmdbId: 27205, genreId: SCIFI, tier: "liked", aboveEntryId: null, score: 8 });
    const b = await p.api.entries.create({ mediaType: "movie", tmdbId: 603, genreId: SCIFI, tier: "liked", aboveEntryId: null, score: 7 });
    const theirs = await other.api.entries.create({ mediaType: "movie", tmdbId: 603, genreId: SCIFI, tier: "liked", aboveEntryId: null, score: 7 });
    await rejectsWith(p.api.entries.rerank(a.entry.id, { genreId: SCIFI, tier: "liked", aboveEntryId: a.entry.id }), 400, "above itself");
    await rejectsWith(p.api.entries.rerank(a.entry.id, { genreId: 10759, tier: "liked", aboveEntryId: null }), 400, "a TV genre on a movie");
    await rejectsWith(
      p.api.entries.create({ mediaType: "movie", tmdbId: 438631, genreId: SCIFI, tier: "liked", aboveEntryId: theirs.entry.id }),
      409,
      "someone else's entry as the neighbour",
    );
    await rejectsWith(p.api.entries.rerank(theirs.entry.id, { genreId: SCIFI, tier: "liked", aboveEntryId: null }), 404, "someone else's entry");
    await rejectsWith(other.api.entries.remove(a.entry.id), 404, "deleting someone else's entry");
    await rejectsWith(
      p.api.entries.create({ mediaType: "movie", tmdbId: 27205, genreId: SCIFI, tier: "fine", aboveEntryId: null }),
      409,
      "ranking the same title twice",
    );
    await rejectsWith(
      p.api.entries.create({ mediaType: "movie", tmdbId: 999999999, genreId: SCIFI, tier: "fine", aboveEntryId: null }),
      404,
      "a title that doesn't exist",
    );
    // The neighbour was deleted on another device while comparing.
    await p.api.entries.remove(b.entry.id);
    await rejectsWith(
      p.api.entries.create({ mediaType: "movie", tmdbId: 438631, genreId: SCIFI, tier: "liked", aboveEntryId: b.entry.id }),
      409,
      "stale neighbour",
    );
  });

  test("deleting a title rescores the rest of its list", async () => {
    const p = await newPerson();
    const order = [27205, 603, 438631, 157336];
    for (const id of order) await rankLikeTheApp(p, { tmdbId: id, genreId: SCIFI }, "liked", (x) => order.indexOf(x));
    const list = await listOrder(p, "liked");
    await p.api.entries.remove(list[1].entryId);
    assert.deepEqual((await listOrder(p, "liked")).map((c) => c.score), scoreList("liked", [null, null, null]));
  });
});

describe("shared positions (Dune regression)", () => {
  test("a title picked over the lower of two tied titles stays above it", async () => {
    const p = await newPerson();
    for (const [id, s] of [
      [27205, 9],
      [603, 8],
    ] as const) {
      await p.api.entries.create({ mediaType: "movie", tmdbId: id, genreId: SCIFI, tier: "liked", aboveEntryId: null, score: s });
    }
    await p.api.entries.create({ mediaType: "movie", tmdbId: 438631, genreId: SCIFI, tier: "liked", aboveEntryId: null });
    // Force two titles onto one position, as old imports could.
    const [x, y] = (await listOrder(p, "liked")).slice(1);
    await sql`update title_entries set position = 5000 where id in (${x.entryId}, ${y.entryId})`;
    const tied = await listOrder(p, "liked");
    const [upper, lower] = tied.slice(1);
    // New title goes under the first tied title and above the second.
    const r = await p.api.entries.create({ mediaType: "movie", tmdbId: 157336, genreId: SCIFI, tier: "liked", aboveEntryId: upper.entryId });
    const after = (await listOrder(p, "liked")).map((c) => c.entryId);
    assert.deepEqual(after.slice(1), [upper.entryId, r.entry.id, lower.entryId]);
  });
});

describe("saving at the same time", () => {
  test("rankings saved at once (an import running while you rank) all get scores that match the list", async () => {
    const p = await newPerson();
    await p.api.entries.create({ mediaType: "movie", tmdbId: 27205, genreId: SCIFI, tier: "liked", aboveEntryId: null, score: 9 });
    await p.api.entries.create({ mediaType: "movie", tmdbId: 603, genreId: SCIFI, tier: "liked", aboveEntryId: null, score: 8 });
    const ids = [438631, 157336, 76341, 545611, 155, 680, 238, 550];
    const results = await Promise.all(
      ids.map((tmdbId) => p.api.entries.create({ mediaType: "movie", tmdbId, genreId: SCIFI, tier: "liked", aboveEntryId: null })),
    );
    const list = await listOrder(p, "liked");
    assert.equal(list.length, 10);
    assert.deepEqual(list.map((c) => c.score), scoreList("liked", list.map(() => null)), "scores follow the list order");
    assert.equal(new Set(results.map((r) => r.entry.id)).size, ids.length);
    // The same title from two devices at once: one saves, the other is told it's already ranked.
    const twice = await Promise.allSettled(
      [1, 2].map(() => p.api.entries.create({ mediaType: "movie", tmdbId: 8363, genreId: 35, tier: "fine", aboveEntryId: null })),
    );
    assert.deepEqual(twice.map((r) => (r.status === "fulfilled" ? 201 : (r.reason as { status: number }).status)).sort(), [201, 409]);
  });

  test("season and episode rankings saved at once keep their scores in order", async () => {
    const p = await newPerson();
    await Promise.all([1, 2, 3, 4, 5].map((n) => p.api.seasons.create({ tmdbId: 1396, seasonNumber: n, tier: "liked", aboveEntryId: null })));
    const seasons = (await p.api.seasons.candidates({ tmdbId: 1396, tier: "liked" })).candidates;
    assert.deepEqual(seasons.map((c) => c.score), scoreList("liked", seasons.map(() => null)));
    await Promise.all([1, 2, 3, 4].map((e) => p.api.episodes.create({ tmdbId: 1396, seasonNumber: 1, episodeNumber: e, tier: "fine", aboveEntryId: null })));
    const episodes = (await p.api.episodes.candidates({ tmdbId: 1396, tier: "fine" })).candidates;
    assert.deepEqual(episodes.map((c) => c.score), scoreList("fine", episodes.map(() => null)));
  });
});

describe("TV: seasons and episodes", () => {
  /** Like SeasonRank/EpisodeRank: plain binary insertion within one show. */
  async function rankSeason(p: TestPerson, tmdbId: number, seasonNumber: number, tier: Tier, prefer: (n: number) => number) {
    const { candidates } = await p.api.seasons.candidates({ tmdbId, tier });
    let s = startComparison(candidates.length);
    for (let i = nextComparisonIndex(s); i !== null; i = nextComparisonIndex(s)) {
      s = answerComparison(s, prefer(seasonNumber) < prefer(candidates[i].seasonNumber) ? "new" : "existing");
    }
    const index = insertionIndex(s);
    return p.api.seasons.create({ tmdbId, seasonNumber, tier, aboveEntryId: index === 0 ? null : candidates[index - 1].entryId });
  }

  test("seasons rank against the same show's seasons and roll up into the show", async () => {
    const p = await newPerson();
    const BB = 1396;
    const prefer = (n: number) => [5, 4, 2, 3, 1].indexOf(n);
    for (const n of [1, 2, 3, 4, 5]) await rankSeason(p, BB, n, "liked", prefer);
    const { candidates } = await p.api.seasons.candidates({ tmdbId: BB, tier: "liked" });
    assert.deepEqual(candidates.map((c) => c.seasonNumber), [5, 4, 2, 3, 1]);
    assert.deepEqual(candidates.map((c) => c.score), scoreList("liked", [null, null, null, null, null]));
    // Another show's seasons are a separate list.
    await rankSeason(p, 60059, 1, "liked", () => 0);
    assert.equal((await p.api.seasons.candidates({ tmdbId: 60059, tier: "liked" })).candidates.length, 1);

    const tv = await p.api.tv(BB);
    assert.equal(tv.shows.length, 1);
    assert.equal(tv.shows[0].source, "seasons", "show score comes from its seasons when not ranked itself");
    assert.equal(tv.shows[0].rankedSeasons, 5);
    // Ranking the show directly wins over the roll-up (ROLLUP_RULE "direct").
    await p.api.entries.create({ mediaType: "tv", tmdbId: BB, genreId: DRAMA, tier: "fine", aboveEntryId: null, score: 4 });
    const after = await p.api.tv(BB);
    assert.equal(after.shows[0].score, 4);
    assert.equal(after.shows[0].source, "ranked");

    await rejectsWith(p.api.seasons.create({ tmdbId: BB, seasonNumber: 9, tier: "liked", aboveEntryId: null }), 400, "no season 9");
    await rejectsWith(p.api.seasons.create({ tmdbId: BB, seasonNumber: 1, tier: "fine", aboveEntryId: null }), 409, "season twice");

    // Re-rank season 1 to the top, then remove it.
    const s1 = candidates.find((c) => c.seasonNumber === 1)!;
    const moved = await p.api.seasons.rerank(s1.entryId, { tier: "liked", aboveEntryId: null });
    assert.equal(moved.rank, 1);
    await p.api.seasons.remove(s1.entryId);
    assert.equal((await p.api.seasons.list(BB)).seasons.length, 4);
  });

  test("episodes rank across a show's seasons and roll up into seasons", async () => {
    const p = await newPerson();
    const BB = 1396;
    const eps: [number, number][] = [
      [5, 14],
      [5, 16],
      [3, 7],
      [1, 1],
    ];
    for (const [i, [season, episode]] of eps.entries()) {
      const { candidates } = await p.api.episodes.candidates({ tmdbId: BB, tier: "liked" });
      // Each new one is worse than all before it.
      await p.api.episodes.create({
        tmdbId: BB,
        seasonNumber: season,
        episodeNumber: episode,
        tier: "liked",
        aboveEntryId: candidates.at(-1)?.entryId ?? null,
      });
      assert.equal(candidates.length, i);
    }
    const listed = (await p.api.episodes.list(BB)).episodes;
    assert.deepEqual(
      listed.map((e) => `${e.seasonNumber}x${e.episodeNumber}`),
      ["5x14", "5x16", "3x7", "1x1"],
    );
    await rejectsWith(
      p.api.episodes.create({ tmdbId: BB, seasonNumber: 1, episodeNumber: 99, tier: "liked", aboveEntryId: null }),
      400,
      "no episode 99 in season 1",
    );
    await rejectsWith(
      p.api.episodes.create({ tmdbId: BB, seasonNumber: 1, episodeNumber: 1, tier: "liked", aboveEntryId: null }),
      409,
      "same episode twice",
    );
    const tv = await p.api.tv(BB);
    const s5 = tv.seasons.find((s) => s.seasonNumber === 5)!;
    assert.equal(s5.source, "episodes");
    assert.equal(s5.rankedEpisodes, 2);
    assert.equal(s5.score, Math.round(((listed[0].score + listed[1].score) / 2) * 10) / 10);
    assert.equal(tv.shows[0].source, "seasons");

    const last = listed.at(-1)!;
    const moved = await p.api.episodes.rerank(last.id, { tier: "disliked", aboveEntryId: null });
    assert.equal(moved.entry.tier, "disliked");
    assert.ok(moved.entry.score <= TIER_RANGES.disliked.max);
    await p.api.episodes.remove(last.id);
    assert.equal((await p.api.episodes.list(BB)).episodes.length, 3);
  });

  test("favourite and least favourite episode are kept on TV entries only", async () => {
    const p = await newPerson();
    const fav = { season: 5, episode: 14, name: "Ozymandias" };
    const tv = await p.api.entries.create({
      mediaType: "tv",
      tmdbId: 1396,
      genreId: DRAMA,
      tier: "liked",
      aboveEntryId: null,
      favoriteEpisode: fav,
    });
    assert.deepEqual(tv.entry.favoriteEpisode, fav);
    const movie = await p.api.entries.create({
      mediaType: "movie",
      tmdbId: 27205,
      genreId: SCIFI,
      tier: "liked",
      aboveEntryId: null,
      favoriteEpisode: fav,
    });
    assert.equal(movie.entry.favoriteEpisode, null);
  });
});
