/**
 * Letterboxd and Goodreads imports through the API: upload, background
 * matching (demo catalog), where stars put titles, comparing them in, fixing
 * unmatched ones, and importing the same file twice.
 */
import assert from "node:assert/strict";
import { after, describe, test } from "node:test";
import { deflateRawSync } from "node:zlib";
import {
  TIER_RANGES,
  answerMixed,
  mixedInsertionIndex,
  mixedNextIndex,
  startMixedComparison,
  type ApiClient,
  type ImportSource,
} from "@encore/shared";
import { closeHarness, newPerson, rejectsWith } from "./support/harness";

after(closeHarness);

/** A ZIP of deflated files, laid out like Letterboxd's export. */
function zipOf(files: Record<string, string>): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const data = Buffer.from(content);
    const packed = deflateRawSync(data);
    const nameBuf = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(packed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBuf, packed);
    centrals.push(central, nameBuf);
    offset += local.length + nameBuf.length + packed.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

function upload(files: Record<string, Buffer | string>) {
  const form = new FormData();
  for (const [name, data] of Object.entries(files)) form.append("files", new Blob([typeof data === "string" ? data : new Uint8Array(data)]), name);
  return form;
}

async function waitForImport(api: ApiClient, source: ImportSource) {
  for (let i = 0; i < 200; i++) {
    const { import: job } = await api[source].status();
    if (job && job.status !== "running") return job;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("import never finished");
}

const RATINGS = [
  "Date,Name,Year,Letterboxd URI,Rating",
  "2024-01-01,The Matrix,1999,u,5",
  "2024-01-02,Inception,2010,u,4.5",
  "2024-01-03,Interstellar,2014,u,4.5",
  "2024-01-04,Dune,2021,u,4.5",
  "2024-01-05,Mad Max: Fury Road,2015,u,4.5",
  "2024-01-06,Superbad,2007,u,2.5",
  "2024-01-07,Get Out,2017,u,1",
  "2024-01-08,A Film That Isn't In The Catalog,1990,u,4",
].join("\n");
const WATCHED = ["Date,Name,Year,Letterboxd URI", "2023-05-01,Prisoners,2013,u", "2023-05-02,The Matrix,1999,u"].join("\n");
const WATCHLIST = ["Date,Name,Year,Letterboxd URI", "2024-03-01,Hereditary,2018,u", "2024-03-02,Barbie,2023,u"].join("\n");
const REVIEWS = [
  "Date,Name,Year,Letterboxd URI,Rating,Rewatch,Review,Tags,Watched Date",
  "2024-01-02,Inception,2010,u,4.5,,Dreams <i>within</i> dreams,,2023-12-30",
  "2024-01-05,Mad Max: Fury Road,2015,u,4.5,,what a faggot,,2023-12-31",
].join("\n");

describe("Letterboxd", () => {
  test("imports ratings, watched and watchlist from the ZIP, then compares the ties in", async () => {
    const p = await newPerson();
    // Something already ranked in Encore keeps its ranking.
    const encoreRanked = await p.api.entries.create({ mediaType: "movie", tmdbId: 27205, genreId: 878, tier: "liked", aboveEntryId: null, score: 7 });

    const zip = zipOf({ "ratings.csv": RATINGS, "watched.csv": WATCHED, "watchlist.csv": WATCHLIST, "reviews.csv": REVIEWS });
    const started = await p.api.letterboxd.start(upload({ "letterboxd-export.zip": zip }));
    assert.equal(started.import.status, "running");
    const job = await waitForImport(p.api, "letterboxd");
    assert.equal(job.status, "done", job.error ?? "");
    assert.deepEqual(job.counts, { ranked: 6, alreadyRanked: 1, watchlisted: 2, notRated: 1, unmatched: 1 });
    assert.deepEqual(job.unmatched.map((u) => u.name), ["A Film That Isn't In The Catalog"]);
    assert.deepEqual(job.notRated.map((t) => t.name), ["Prisoners"]);

    const { entries } = await p.api.entries.list({ mediaType: "movie" });
    const by = Object.fromEntries(entries.map((e) => [e.title.name, e]));
    assert.equal(by.Inception.id, encoreRanked.entry.id, "an Encore ranking is kept, not replaced by the import");
    assert.equal(by.Inception.review, "Dreams within dreams", "but an empty review is filled in");
    assert.equal(by.Inception.watchedAt, "2023-12-30");
    assert.equal(by["Mad Max: Fury Road"].review, null, "an offensive review is dropped, the film still imported");
    assert.equal(by.Superbad.tier, "fine");
    assert.equal(by["Get Out"].tier, "disliked");
    for (const e of entries) {
      const { min, max } = TIER_RANGES[e.tier];
      assert.ok(e.score >= min && e.score <= max, `${e.title.name} ${e.score} inside ${e.tier}`);
    }
    assert.ok(by["The Matrix"].score > by.Interstellar.score, "5★ above 4½★ before comparing");
    assert.deepEqual(
      (await p.api.watchlist.list("movie")).items.map((i) => i.title?.name).sort(),
      ["Barbie", "Hereditary"],
    );

    // Compare the imports in like ImportFlow.tsx, with a taste of our own.
    const taste = ["The Matrix", "Mad Max: Fury Road", "Dune", "Inception", "Interstellar"];
    let state = await p.api.letterboxd.compare();
    let rounds = 0;
    while (state.next) {
      const next = state.next;
      assert.ok(next.lo <= next.hi && next.hi <= next.candidates.length);
      let m = startMixedComparison(
        next.candidates.map((c) => c.genreId),
        next.genreId,
        next.lo,
        next.hi,
      );
      for (let i = mixedNextIndex(m); i !== null; i = mixedNextIndex(m)) {
        assert.ok(i >= next.lo && i < next.hi, "never asked about a title with different stars");
        const other = next.candidates[i].title.name;
        m = answerMixed(m, taste.indexOf(next.title.name) < taste.indexOf(other) ? "new" : "existing");
      }
      const index = mixedInsertionIndex(m);
      state = await p.api.letterboxd.place({ entryId: next.entryId, aboveEntryId: index === 0 ? null : next.candidates[index - 1].entryId });
      assert.ok(++rounds < 20);
    }
    assert.equal(state.remaining, 0);
    const liked = (await p.api.entries.candidates({ mediaType: "movie", tier: "liked" })).candidates.map((c) => c.title.name);
    assert.deepEqual(liked, taste, "the list follows your answers, with 5★ still on top");

    // Fix the unmatched film by picking the right title.
    const fixed = await p.api.letterboxd.fix({ key: job.unmatched[0].key, tmdbId: 1949 });
    assert.equal(fixed.import.unmatched.length, 0);
    assert.equal(fixed.import.counts.ranked, 7);
    assert.ok((await p.api.entries.list({ mediaType: "movie" })).entries.some((e) => e.title.name === "Zodiac"));
    await rejectsWith(p.api.letterboxd.fix({ key: job.unmatched[0].key, tmdbId: 1949 }), 404, "fixing twice");

    // Importing the same export again changes nothing.
    const before = await p.api.entries.list({ mediaType: "movie" });
    await p.api.letterboxd.start(upload({ "letterboxd-export.zip": zip }));
    const again = await waitForImport(p.api, "letterboxd");
    assert.equal(again.counts.ranked, 0);
    assert.equal(again.counts.watchlisted, 0);
    const afterAgain = await p.api.entries.list({ mediaType: "movie" });
    assert.deepEqual(
      afterAgain.entries.map((e) => [e.id, e.score]),
      before.entries.map((e) => [e.id, e.score]),
    );
    assert.equal((await p.api.letterboxd.compare()).next, null, "nothing new to compare");
  });

  test("a loose CSV works too; other files are refused with a clear message", async () => {
    const p = await newPerson();
    await p.api.letterboxd.start(upload({ "ratings.csv": RATINGS }));
    const job = await waitForImport(p.api, "letterboxd");
    assert.equal(job.counts.ranked, 7);
    await rejectsWith(p.api.letterboxd.start(upload({ "notes.txt": "hello" })), 400, "not an export");
    await rejectsWith(p.api.letterboxd.start(upload({ "broken.zip": Buffer.from("PK\u0003\u0004garbage") })), 400, "broken zip");
    await rejectsWith(p.api.letterboxd.start(new FormData()), 400, "no file");
    const other = await newPerson();
    assert.equal((await other.api.letterboxd.status()).import, null, "imports are per person");
    await rejectsWith(other.api.letterboxd.place({ entryId: "00000000-0000-0000-0000-000000000000" }), 409, "nothing of theirs to place");
  });

  test("someone else's entries can't be placed through your import", async () => {
    const a = await newPerson();
    const b = await newPerson();
    await a.api.letterboxd.start(upload({ "ratings.csv": RATINGS }));
    await waitForImport(a.api, "letterboxd");
    const { next } = await a.api.letterboxd.compare();
    assert.ok(next);
    await rejectsWith(b.api.letterboxd.place({ entryId: next.entryId, aboveEntryId: null }), 409);
  });
});

describe("Goodreads", () => {
  const HEADER =
    "Book Id,Title,Author,Author l-f,Additional Authors,ISBN,ISBN13,My Rating,Average Rating,Publisher,Binding,Number of Pages,Year Published,Original Publication Year,Date Read,Date Added,Bookshelves,Bookshelves with positions,Exclusive Shelf,My Review,Spoiler,Private Notes,Read Count,Owned Copies";
  const CSV = [
    HEADER,
    '1,"The Hunger Games (The Hunger Games, #1)",Suzanne Collins,"Collins, Suzanne",,"=""0439023483""","=""9780439023481""",4,4.31,Scholastic,Hardcover,374,2008,2008,2019/05/21,2019/05/01,,,read,,,,1,0',
    '2,Dune,Frank Herbert,"Herbert, Frank",,"=""""","=""""",0,4.27,Ace,Paperback,604,1990,1965,,2020/01/02,to-read,to-read (#1),to-read,,,,0,0',
  ].join("\n");

  test("parses the export; with Open Library unreachable, books wait to be matched instead of failing", async () => {
    const p = await newPerson();
    await p.api.goodreads.start(upload({ "goodreads_library_export.csv": CSV }));
    const job = await waitForImport(p.api, "goodreads");
    assert.equal(job.status, "done");
    assert.equal(job.total, 2);
    assert.deepEqual(job.unmatched.map((u) => [u.name, u.kind]).sort(), [
      ["Dune", "watchlist"],
      ["The Hunger Games (The Hunger Games, #1)", "watched"],
    ]);
    await p.api.goodreads.fix({ key: job.unmatched[0].key });
    assert.equal((await p.api.goodreads.status()).import?.unmatched.length, 1, "skipping one removes it");
    await rejectsWith(p.api.goodreads.start(upload({ "ratings.csv": RATINGS })), 400, "a Letterboxd file isn't a Goodreads export");
  });
});

