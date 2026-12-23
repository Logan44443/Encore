/** Watchlist, "watched with" tags, reviews, live shows, profile top picks, catalog search and title pages. */
import assert from "node:assert/strict";
import { after, describe, test } from "node:test";
import { closeHarness, newPerson, rejectsWith, type TestPerson } from "./support/harness";

after(closeHarness);

const SCIFI = 878;

async function befriend(a: TestPerson, b: TestPerson) {
  await a.api.friends.request({ username: b.user.username });
  const { incoming } = await b.api.friends.requests();
  await b.api.friends.accept(incoming.find((r) => r.user.id === a.user.id)!.id);
}

const show = (extra: Record<string, unknown> = {}) => ({
  date: "2025-07-12",
  venue: { name: "Test Hall", city: "Manchester", country: "GB" },
  lineup: [
    { performer: { name: "Headline Act" }, role: "headliner" as const, songs: [{ title: "Opener" }, { title: "Closer", encore: true }] },
    { performer: { name: "Support Act" }, role: "support" as const, songs: [] },
  ],
  ...extra,
});

describe("watchlist", () => {
  test("add titles, artists and festivals; adding twice returns the same item", async () => {
    const p = await newPerson();
    const movie = await p.api.watchlist.add({ kind: "movie", tmdbId: 603, note: "Friday" });
    const again = await p.api.watchlist.add({ kind: "movie", tmdbId: 603 });
    assert.equal(again.item.id, movie.item.id);
    assert.equal(movie.item.title?.name, "The Matrix");
    await p.api.watchlist.add({ kind: "tv", tmdbId: 1396 });
    await p.api.watchlist.add({ kind: "performer", performer: { name: "Some Artist" } });
    const fest = await p.api.watchlist.add({ kind: "festival", name: "Glastonbury 2026", date: "2026-06-24", city: "Pilton" });
    assert.equal((await p.api.watchlist.add({ kind: "festival", name: "glastonbury 2026" })).item.id, fest.item.id, "same festival ignoring case");
    const filled = await p.api.watchlist.add({ kind: "festival", name: "Glastonbury 2026", country: "UK" });
    assert.deepEqual(filled.item.festival, { name: "Glastonbury 2026", date: "2026-06-24", city: "Pilton", country: "UK" }, "adding again fills in new details and keeps the rest");
    assert.equal((await p.api.watchlist.list()).items.length, 4);
    assert.deepEqual((await p.api.watchlist.list("movie")).items.map((i) => i.id), [movie.item.id], "filter by kind");

    const edited = await p.api.watchlist.update(fest.item.id, { note: "with Sam", city: "Somerset" });
    assert.equal(edited.item.note, "with Sam");
    assert.equal(edited.item.festival?.city, "Somerset");
    await p.api.watchlist.remove(movie.item.id);
    await rejectsWith(p.api.watchlist.remove(movie.item.id), 404, "already gone");
    const other = await newPerson();
    await rejectsWith(other.api.watchlist.remove(fest.item.id), 404, "someone else's item");
    await rejectsWith(other.api.watchlist.update(fest.item.id, { note: "mine now" }), 404);
  });

  test("ranking a title or logging a show crosses it off", async () => {
    const p = await newPerson();
    await p.api.watchlist.add({ kind: "movie", tmdbId: 603 });
    await p.api.watchlist.add({ kind: "tv", tmdbId: 1396 });
    await p.api.watchlist.add({ kind: "performer", performer: { name: "Headline Act" } });
    await p.api.watchlist.add({ kind: "festival", name: "Big Fest" });
    const page = await p.api.catalog.title("movie", 603);
    assert.ok(page.watchlistItemId, "title page knows it's on the list");
    await p.api.entries.create({ mediaType: "movie", tmdbId: 603, genreId: SCIFI, tier: "liked", aboveEntryId: null });
    await p.api.seasons.create({ tmdbId: 1396, seasonNumber: 1, tier: "liked", aboveEntryId: null });
    await p.api.live.create(show({ kind: "festival", name: "big fest" }));
    assert.deepEqual((await p.api.watchlist.list()).items, []);
  });
});

describe("reviews", () => {
  test("write, edit and clear a review; slurs are refused", async () => {
    const p = await newPerson();
    const e = await p.api.entries.create({
      mediaType: "movie",
      tmdbId: 27205,
      genreId: SCIFI,
      tier: "liked",
      aboveEntryId: null,
      review: "  Dreams within dreams  ",
      watchedAt: "2024-05-01",
    });
    assert.equal(e.entry.review, "Dreams within dreams", "trimmed");
    assert.equal(e.entry.watchedAt, "2024-05-01");
    let { entry } = await p.api.entries.update(e.entry.id, { review: "Even better the second time" });
    assert.equal(entry.review, "Even better the second time");
    ({ entry } = await p.api.entries.update(e.entry.id, { watchedAt: "2024-06-01" }));
    assert.equal(entry.review, "Even better the second time", "editing the date leaves the review");
    ({ entry } = await p.api.entries.update(e.entry.id, { review: "" }));
    assert.equal(entry.review, null, "blank clears it");
    await rejectsWith(p.api.entries.update(e.entry.id, { watchedAt: "2024-02-31" }), 400, "impossible date");
    await rejectsWith(p.api.entries.update(e.entry.id, { review: "x".repeat(5001) }), 400, "too long");
    const blocked = await rejectsWith(p.api.entries.update(e.entry.id, { review: "what a faggot" }), 400, "slur");
    assert.match(blocked, /isn't allowed|not allowed|language/i);
    await rejectsWith(
      p.api.entries.create({ mediaType: "movie", tmdbId: 603, genreId: SCIFI, tier: "liked", aboveEntryId: null, review: "the villain is a total r3t4rd." }),
      400,
      "leet-spelled slur on create",
    );
  });
});

describe("watched with", () => {
  test("tag a friend; they confirm; both see it; names stay private", async () => {
    const a = await newPerson("Tagger_A");
    const b = await newPerson("Tagged_B");
    await befriend(a, b);
    const e = await a.api.entries.create({
      mediaType: "movie",
      tmdbId: 27205,
      genreId: SCIFI,
      tier: "liked",
      aboveEntryId: null,
      companions: [{ userId: b.user.id }, { name: "Grandma" }, { name: "grandma" }],
    });
    assert.deepEqual(
      e.entry.companions?.map((c) => c.user?.username ?? c.name),
      ["Tagged_B", "Grandma"],
      "owner sees everyone; duplicate names merged",
    );
    const { tags } = await b.api.companions.pending();
    assert.equal(tags.length, 1);
    assert.equal(tags[0].by.username, "Tagger_A");
    assert.equal(tags[0].title?.tmdbId, 27205);

    // Before confirming, a friend viewing the entry doesn't see the private name.
    const viewed = (await b.api.users.entries(a.user.username)).entries[0];
    assert.ok(!viewed.companions?.some((c) => c.name === "Grandma"), "private names never shown to others");
    await b.api.companions.confirm(tags[0].id);
    assert.equal((await b.api.companions.pending()).tags.length, 0);
    await rejectsWith(a.api.companions.confirm(tags[0].id), 404, "only the tagged person confirms");

    const together = await b.api.users.together(a.user.username);
    assert.deepEqual(together.entries.map((x) => x.title.tmdbId), [27205]);
    const mine = await a.api.users.together(b.user.username);
    assert.deepEqual(mine.entries.map((x) => x.title.tmdbId), [27205]);
  });

  test("both logging the same title and tagging each other confirms both tags", async () => {
    const a = await newPerson();
    const b = await newPerson();
    await befriend(a, b);
    await a.api.entries.create({ mediaType: "movie", tmdbId: 603, genreId: SCIFI, tier: "liked", aboveEntryId: null, companions: [{ userId: b.user.id }] });
    await b.api.entries.create({ mediaType: "movie", tmdbId: 603, genreId: SCIFI, tier: "liked", aboveEntryId: null, companions: [{ userId: a.user.id }] });
    assert.equal((await a.api.companions.pending()).tags.length, 0);
    assert.equal((await b.api.companions.pending()).tags.length, 0);
    assert.equal((await a.api.users.together(b.user.username)).entries.length, 1, "shown once, as your own entry");
  });

  test("the tagged friend can remove themselves; editing the list replaces it", async () => {
    const a = await newPerson();
    const b = await newPerson();
    const c = await newPerson();
    await befriend(a, b);
    await befriend(a, c);
    const e = await a.api.entries.create({
      mediaType: "movie",
      tmdbId: 438631,
      genreId: SCIFI,
      tier: "liked",
      aboveEntryId: null,
      companions: [{ userId: b.user.id }],
    });
    const tagId = (await b.api.companions.pending()).tags[0].id;
    await b.api.companions.remove(tagId);
    assert.equal((await a.api.entries.list()).entries[0].companions?.length ?? 0, 0);
    const { entry } = await a.api.entries.update(e.entry.id, { companions: [{ userId: c.user.id }, { name: "Jo" }] });
    assert.deepEqual(entry.companions?.map((x) => x.user?.id ?? x.name), [c.user.id, "Jo"]);
    const cleared = await a.api.entries.update(e.entry.id, { companions: [] });
    assert.equal(cleared.entry.companions?.length ?? 0, 0);
  });
});

describe("live shows", () => {
  test("log, read, edit and delete a show with lineup, setlist and notes", async () => {
    const p = await newPerson();
    const { show: created } = await p.api.live.create(
      show({ rating: 8.5, liked: "The encore", notes: "Front row", lineup: show().lineup }),
    );
    assert.equal(created.lineup[0].performer.name, "Headline Act");
    assert.equal(created.lineup[0].role, "headliner");
    assert.deepEqual(created.lineup[0].songs.map((s) => [s.title, s.encore]), [
      ["Opener", false],
      ["Closer", true],
    ]);
    assert.equal(created.venue?.city, "Manchester");
    assert.equal(created.rating, 8.5);
    assert.equal(created.notes, "Front row");
    assert.equal((await p.api.live.get(created.id)).show.id, created.id);
    assert.equal((await p.api.live.list()).shows.length, 1);

    const { show: edited } = await p.api.live.update(created.id, {
      rating: 9,
      notes: null,
      lineup: [{ performer: { name: "Headline Act" }, role: "headliner", songs: [{ title: "Only Song", reaction: "loved", note: "wow" }] }],
    });
    assert.equal(edited.rating, 9);
    assert.equal(edited.notes, null);
    assert.equal(edited.liked, "The encore", "untouched fields stay");
    assert.deepEqual(edited.lineup.map((l) => l.performer.name), ["Headline Act"]);
    assert.equal(edited.lineup[0].songs[0].reaction, "loved");
    assert.equal(edited.lineup[0].songs[0].note, "wow");

    const other = await newPerson();
    await rejectsWith(other.api.live.get(created.id), 404, "someone else's show");
    await rejectsWith(other.api.live.update(created.id, { rating: 1 }), 404);
    await rejectsWith(other.api.live.remove(created.id), 404);
    await rejectsWith(p.api.live.create(show({ date: "2025-02-30" })), 400, "impossible date");
    await rejectsWith(p.api.live.create(show({ lineup: [] })), 400, "no performers");
    await rejectsWith(p.api.live.create(show({ rating: 8.3 })), 400, "ratings go in halves");
    await rejectsWith(p.api.live.create(show({ notes: "faggot" })), 400, "slur in notes");
    const songTitle = await p.api.live.create(
      show({ lineup: [{ performer: { name: "Jay-Z & Kanye West" }, role: "headliner", songs: [{ title: "Niggas in Paris" }] }] }),
    );
    assert.ok(songTitle.show.id, "real song titles aren't filtered");

    const stats = (await p.api.users.profile(p.user.username)).stats;
    assert.equal(stats.liveShows, 2);
    assert.equal(stats.cities, 1);
    await p.api.live.remove(created.id);
    assert.equal((await p.api.live.list()).shows.length, 1);
  });

  test("friends see shows but not notes unless shared; a tagged friend can copy the show", async () => {
    const a = await newPerson();
    const b = await newPerson();
    await befriend(a, b);
    const { show: s } = await a.api.live.create(show({ notes: "Private-ish", companions: [{ userId: b.user.id }] }));
    let seen = await b.api.users.liveShow(a.user.username, s.id);
    assert.equal(seen.show.notes, "Private-ish", "friends see notes by default");
    await a.api.account.updatePrivacy({ shareReviews: false });
    seen = await b.api.users.liveShow(a.user.username, s.id);
    assert.equal(seen.show.notes, null);
    assert.equal((await b.api.users.liveShows(a.user.username)).shows[0].notes, null);

    const tag = (await b.api.companions.pending()).tags[0];
    assert.equal(tag.show?.id, s.id);
    assert.equal(tag.show?.name, "Headline Act", "named after the headliner");
    const { show: copy } = await b.api.live.copy(s.id);
    assert.equal(copy.userId, b.user.id);
    assert.equal(copy.date, s.date);
    assert.equal(copy.notes, null, "their notes aren't copied");
    assert.deepEqual(copy.lineup[0].songs.map((x) => x.title), ["Opener", "Closer"]);
    assert.equal((await b.api.companions.pending()).tags.length, 0, "copying confirms the tag");
    assert.equal((await b.api.live.copy(s.id)).show.id, copy.id, "copying twice returns the same show");
    const stranger = await newPerson();
    await rejectsWith(stranger.api.live.copy(s.id), 404, "only people tagged can copy");
    assert.equal((await a.api.users.together(b.user.username)).shows.length, 1);
  });
});

describe("profile top picks", () => {
  test("pick and order up to five; empty goes back to highest scores", async () => {
    const p = await newPerson();
    const ids: string[] = [];
    for (const [i, tmdbId] of [27205, 603, 438631, 157336, 76341, 545611].entries()) {
      const r = await p.api.entries.create({
        mediaType: "movie",
        tmdbId,
        genreId: SCIFI,
        tier: "liked",
        aboveEntryId: i < 2 ? null : ids.at(-1)!,
        score: i < 2 ? 9 - i : undefined,
      });
      ids.push(r.entry.id);
    }
    let profile = await p.api.users.profile(p.user.username);
    assert.equal(profile.topMovies.length, 5, "capped at five");
    assert.equal(profile.topPicked.movie, false);
    assert.deepEqual(profile.topMovies.map((e) => e.id), ids.slice(0, 5), "highest scores by default");

    const picks = [ids[5], ids[2], ids[0]];
    await p.api.entries.setProfilePicks({ mediaType: "movie", entryIds: picks });
    profile = await p.api.users.profile(p.user.username);
    assert.equal(profile.topPicked.movie, true);
    assert.deepEqual(profile.topMovies.map((e) => e.id), picks, "your order");

    await rejectsWith(p.api.entries.setProfilePicks({ mediaType: "movie", entryIds: ids }), 400, "six picks");
    await rejectsWith(p.api.entries.setProfilePicks({ mediaType: "movie", entryIds: [ids[0], ids[0]] }), 400, "duplicate");
    await rejectsWith(p.api.entries.setProfilePicks({ mediaType: "tv", entryIds: [ids[0]] }), 400, "a movie in the TV list");
    const other = await newPerson();
    await rejectsWith(other.api.entries.setProfilePicks({ mediaType: "movie", entryIds: [ids[0]] }), 400, "someone else's titles");

    await p.api.entries.remove(ids[2]);
    profile = await p.api.users.profile(p.user.username);
    assert.deepEqual(profile.topMovies.map((e) => e.id), [ids[5], ids[0]], "a deleted pick drops out");

    await p.api.entries.setProfilePicks({ mediaType: "movie", entryIds: [] });
    profile = await p.api.users.profile(p.user.username);
    assert.equal(profile.topPicked.movie, false);
    assert.equal(profile.topMovies.length, 5);
  });
});

describe("catalog", () => {
  test("search, title pages, seasons and genres (demo catalog)", async () => {
    const p = await newPerson();
    const { results } = await p.api.catalog.search("movie", "dune");
    assert.deepEqual(results.map((r) => r.tmdbId), [438631]);
    assert.deepEqual((await p.api.catalog.search("tv", "breaking")).results.map((r) => r.name), ["Breaking Bad"]);
    assert.deepEqual((await p.api.catalog.search("movie", "zzzz-nothing")).results, []);
    const page = await p.api.catalog.title("tv", 1396);
    assert.equal(page.title.seasons.length, 5);
    assert.equal(page.myEntry, null);
    assert.equal((await p.api.catalog.season(1396, 5)).episodes.length, 16);
    await p.api.entries.create({ mediaType: "tv", tmdbId: 1396, genreId: 18, tier: "liked", aboveEntryId: null });
    assert.equal((await p.api.catalog.title("tv", 1396)).myEntry?.tier, "liked");
    await rejectsWith(p.api.catalog.title("movie", 999999999), 404, "unknown title");
    const genres = await p.api.catalog.genres("movie");
    assert.ok(genres.genres.length > 0);
  });

  test("trending, top rated and the personal feed answer without outside services", async () => {
    const p = await newPerson();
    await p.api.entries.create({ mediaType: "movie", tmdbId: 27205, genreId: SCIFI, tier: "liked", aboveEntryId: null, score: 9 });
    assert.ok((await p.api.catalog.trending("movie")).results.length > 0);
    await p.api.catalog.topRated("movie");
    const feed = await p.api.catalog.feed();
    assert.ok(Array.isArray(feed.items));
    await p.api.catalog.dismiss({ mediaType: "movie", tmdbId: 603, genreIds: [SCIFI] });
    const after = await p.api.catalog.feed();
    assert.ok(!after.items.some((i) => i.title.tmdbId === 603), "a dismissed title stays hidden");
    await p.api.catalog.undismiss({ mediaType: "movie", tmdbId: 603 });
    const recs = await p.api.catalog.recommendations("movie", SCIFI);
    assert.ok(recs);
  });
});
