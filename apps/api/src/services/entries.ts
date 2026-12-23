import {
  POSITION_GAP,
  PROFILE_TOP_SIZE,
  SET_SCORE_BELOW,
  TIER_RANGES,
  genreName,
  genresFor,
  scoreList,
  starBounds,
  slotPosition,
  type CreateEntryInput,
  type Entry,
  type EntryResult,
  type ImportCompareState,
  type MediaType,
  type RankCandidate,
  type RerankEntryInput,
  type Tier,
  type UpdateEntryInput,
} from "@encore/shared";
import { and, asc, desc, eq, inArray, ne, sql, type SQL } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { db, type DB } from "../db/client";
import { lockLists, titleListsLock } from "../db/locks";
import { entryReviews, titleEntries, titles } from "../db/schema";
import { resolveCompanions, withEntryCompanions, writeCompanions } from "./companions";
import { getTitle, toTitleSummary } from "./titles";
import { clearWatchedTitle } from "./watchlist-sync";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
type Executor = DB | Tx;

/**
 * One ranking list: every title of one media type you gave one reaction,
 * whatever its genre. A title's genre only decides which titles it's compared
 * against first (see startMixedComparison in @encore/shared).
 */
interface ListKey {
  userId: string;
  mediaType: MediaType;
  tier: Tier;
}

/** Ranking order inside one list: by position, with ties always in the same order. */
const rankOrder = [asc(titleEntries.position), asc(titleEntries.id)] as const;

const tierOrder = sql`CASE ${titleEntries.tier} WHEN 'liked' THEN 0 WHEN 'fine' THEN 1 ELSE 2 END`;

function inList(key: ListKey, excludeId?: string): SQL {
  return and(
    eq(titleEntries.userId, key.userId),
    eq(titleEntries.mediaType, key.mediaType),
    eq(titleEntries.tier, key.tier),
    excludeId ? ne(titleEntries.id, excludeId) : undefined,
  )!;
}

function assertGenre(mediaType: MediaType, genreId: number) {
  if (!genresFor(mediaType).some((g) => g.id === genreId)) {
    throw new HTTPException(400, { message: "Unknown genre for this media type" });
  }
}

/**
 * Fractional index for a new slot directly below `aboveEntryId` (null = top).
 * Reads the list in ranking order and renumbers it first when there's no room
 * there, such as when two titles share a position.
 */
async function positionFor(tx: Executor, key: ListKey, aboveEntryId: string | null, excludeId?: string): Promise<number> {
  const rows = await tx
    .select({ id: titleEntries.id, position: titleEntries.position })
    .from(titleEntries)
    .where(inList(key, excludeId))
    .orderBy(...rankOrder);
  const aboveIndex = aboveEntryId === null ? -1 : rows.findIndex((r) => r.id === aboveEntryId);
  if (aboveEntryId !== null && aboveIndex < 0) {
    throw new HTTPException(409, { message: "Ranking list changed — please compare again" });
  }
  const position = slotPosition(
    rows.map((r) => r.position),
    aboveIndex,
  );
  if (position !== null) return position;
  await renormalize(tx, key);
  return positionFor(tx, key, aboveEntryId, excludeId);
}

async function renormalize(tx: Executor, key: ListKey) {
  await tx.execute(sql`
    UPDATE title_entries AS e SET position = s.rn * ${POSITION_GAP}
    FROM (
      SELECT id, ROW_NUMBER() OVER (ORDER BY position, id) AS rn FROM title_entries
      WHERE user_id = ${key.userId} AND media_type = ${key.mediaType} AND tier = ${key.tier}
    ) AS s
    WHERE e.id = s.id`);
}

/** Rescore one list with `scoreList` from @encore/shared, in one UPDATE. */
async function recomputeScores(tx: Executor, key: ListKey) {
  const rows = await tx
    .select({ id: titleEntries.id, userScore: titleEntries.userScore })
    .from(titleEntries)
    .where(inList(key))
    .orderBy(asc(titleEntries.position), asc(titleEntries.id));
  await writeScores(tx, key.tier, rows);
}

/** Rescores a list already read in ranking order. */
async function writeScores(tx: Executor, tier: Tier, rows: { id: string; userScore: number | null }[]) {
  if (rows.length === 0) return;
  // A score set with the slider only holds while the list is too short to compare against.
  // After that, every title's score comes from its place in the list.
  const scores = scoreList(
    tier,
    rows.map((r) => (rows.length > SET_SCORE_BELOW ? null : r.userScore)),
  );
  const values = sql.join(
    rows.map((r, i) => sql`(${r.id}::uuid, ${scores[i]}::real)`),
    sql`, `,
  );
  await tx.execute(sql`
    UPDATE title_entries AS e SET score = v.score
    FROM (VALUES ${values}) AS v(id, score)
    WHERE e.id = v.id`);
}

/**
 * For a score set with the slider: check it's allowed for this list and return
 * the entry it should sit under (by current score), or null for the top.
 */
async function placeBySetScore(tx: Executor, key: ListKey, score: number, excludeId?: string): Promise<string | null> {
  const { min, max } = TIER_RANGES[key.tier];
  if (score < min || score > max) {
    throw new HTTPException(400, { message: `Pick a score between ${min} and ${max} for this reaction` });
  }
  const others = await tx
    .select({ id: titleEntries.id, score: titleEntries.score })
    .from(titleEntries)
    .where(inList(key, excludeId))
    .orderBy(asc(titleEntries.position), asc(titleEntries.id));
  if (others.length >= SET_SCORE_BELOW) {
    throw new HTTPException(409, { message: "This list is big enough to compare instead — please rank it again" });
  }
  return others.filter((o) => o.score >= score).at(-1)?.id ?? null;
}

function roundScore(score: number | null | undefined): number | null {
  return score == null ? null : Math.round(score * 10) / 10;
}

export const entryColumns = {
  id: titleEntries.id,
  tier: titleEntries.tier,
  genreId: titleEntries.genreId,
  score: titleEntries.score,
  review: entryReviews.review,
  favoriteEpisode: titleEntries.favoriteEpisode,
  leastFavoriteEpisode: titleEntries.leastFavoriteEpisode,
  watchedAt: titleEntries.watchedAt,
  createdAt: titleEntries.createdAt,
  tmdbId: titles.tmdbId,
  mediaType: titles.mediaType,
  name: titles.name,
  year: titles.year,
  posterUrl: titles.posterUrl,
  author: titles.author,
};

type EntryRow = Awaited<ReturnType<typeof selectEntries>>[number];

export function toEntry(r: EntryRow): Entry {
  return {
    id: r.id,
    title: toTitleSummary(r),
    tier: r.tier,
    genreId: r.genreId,
    genreName: genreName(r.mediaType, r.genreId),
    score: r.score,
    review: r.review,
    favoriteEpisode: r.favoriteEpisode ?? null,
    leastFavoriteEpisode: r.leastFavoriteEpisode ?? null,
    watchedAt: r.watchedAt,
    createdAt: r.createdAt.toISOString(),
  };
}

export function selectEntries(tx: Executor) {
  return tx
    .select(entryColumns)
    .from(titleEntries)
    .innerJoin(titles, eq(titles.id, titleEntries.titleId))
    .leftJoin(entryReviews, eq(entryReviews.entryId, titleEntries.id));
}

/**
 * Sets the review on an entry (reviews live in their own table so the database
 * can hide them from people who may see the score). undefined leaves it alone;
 * null or blank removes it. `onlyIfMissing` never overwrites one already written.
 */
export async function saveReview(
  tx: Executor,
  userId: string,
  entryId: string,
  review: string | null | undefined,
  opts: { onlyIfMissing?: boolean } = {},
) {
  if (review === undefined) return;
  const text = review?.trim();
  if (!text) {
    if (!opts.onlyIfMissing) await tx.delete(entryReviews).where(eq(entryReviews.entryId, entryId));
    return;
  }
  const insert = tx.insert(entryReviews).values({ entryId, userId, review: text });
  await (opts.onlyIfMissing
    ? insert.onConflictDoNothing()
    : insert.onConflictDoUpdate({ target: entryReviews.entryId, set: { review: text } }));
}

async function getEntryOrThrow(tx: Executor, userId: string, id: string): Promise<Entry> {
  const [row] = await selectEntries(tx).where(and(eq(titleEntries.id, id), eq(titleEntries.userId, userId)));
  if (!row) throw new HTTPException(404, { message: "Entry not found" });
  return toEntry(row);
}

async function withRank(tx: Executor, userId: string, entry: Entry): Promise<EntryResult> {
  const ids = await tx
    .select({ id: titleEntries.id })
    .from(titleEntries)
    .where(
      and(
        eq(titleEntries.userId, userId),
        eq(titleEntries.mediaType, entry.title.mediaType),
        eq(titleEntries.genreId, entry.genreId),
      ),
    )
    .orderBy(tierOrder, asc(titleEntries.position), asc(titleEntries.id));
  return { entry, rank: ids.findIndex((r) => r.id === entry.id) + 1, outOf: ids.length };
}

export async function listEntries(userId: string, filter: { mediaType?: MediaType; genreId?: number; limit?: number }) {
  const rows = await selectEntries(db)
    .where(
      and(
        eq(titleEntries.userId, userId),
        filter.mediaType ? eq(titleEntries.mediaType, filter.mediaType) : undefined,
        filter.genreId !== undefined ? eq(titleEntries.genreId, filter.genreId) : undefined,
      ),
    )
    .orderBy(desc(titleEntries.score), tierOrder, asc(titleEntries.position), asc(titleEntries.id))
    .limit(filter.limit ?? 1000);
  return rows.map(toEntry);
}

/**
 * The top list on someone's profile for one media type: the titles they picked, in their
 * order, or else their highest scores.
 */
export async function profileTop(userId: string, mediaType: MediaType): Promise<{ entries: Entry[]; picked: boolean }> {
  const picked = await selectEntries(db)
    .where(
      and(
        eq(titleEntries.userId, userId),
        eq(titleEntries.mediaType, mediaType),
        sql`${titleEntries.profilePick} is not null`,
      ),
    )
    .orderBy(asc(titleEntries.profilePick))
    .limit(PROFILE_TOP_SIZE);
  if (picked.length) return { entries: picked.map(toEntry), picked: true };
  return { entries: await listEntries(userId, { mediaType, limit: PROFILE_TOP_SIZE }), picked: false };
}

/** Replaces your picked top list for one media type. An empty list goes back to your highest scores. */
export async function setProfilePicks(userId: string, mediaType: MediaType, entryIds: string[]) {
  await db.transaction(async (tx) => {
    if (entryIds.length) {
      const owned = await tx
        .select({ id: titleEntries.id })
        .from(titleEntries)
        .where(
          and(
            eq(titleEntries.userId, userId),
            eq(titleEntries.mediaType, mediaType),
            inArray(titleEntries.id, entryIds),
          ),
        );
      if (owned.length !== entryIds.length) {
        throw new HTTPException(400, { message: "You can only pick titles you've ranked" });
      }
    }
    await tx
      .update(titleEntries)
      .set({ profilePick: null })
      .where(
        and(
          eq(titleEntries.userId, userId),
          eq(titleEntries.mediaType, mediaType),
          sql`${titleEntries.profilePick} is not null`,
        ),
      );
    for (const [i, id] of entryIds.entries()) {
      await tx
        .update(titleEntries)
        .set({ profilePick: i + 1 })
        .where(and(eq(titleEntries.id, id), eq(titleEntries.userId, userId)));
    }
  });
}

export async function findEntryForTitle(userId: string, mediaType: MediaType, tmdbId: number): Promise<Entry | null> {
  const [row] = await selectEntries(db).where(
    and(eq(titleEntries.userId, userId), eq(titles.mediaType, mediaType), eq(titles.tmdbId, tmdbId)),
  );
  return row ? toEntry(row) : null;
}

export async function rankCandidates(key: ListKey, excludeEntryId?: string): Promise<RankCandidate[]> {
  const rows = await selectEntries(db)
    .where(inList(key, excludeEntryId))
    .orderBy(asc(titleEntries.position), asc(titleEntries.id));
  return rows.map((r) => ({ entryId: r.id, title: toTitleSummary(r), score: r.score, genreId: r.genreId }));
}

export async function createEntry(userId: string, input: CreateEntryInput): Promise<EntryResult> {
  assertGenre(input.mediaType, input.genreId);
  const title = await getTitle(input.mediaType, input.tmdbId);
  const key: ListKey = { userId, mediaType: input.mediaType, tier: input.tier };
  const companions = input.companions ? await resolveCompanions(userId, input.companions) : null;

  const result = await db.transaction(async (tx) => {
    await lockLists(tx, titleListsLock(userId, input.mediaType));
    const [dupe] = await tx
      .select({ id: titleEntries.id })
      .from(titleEntries)
      .where(and(eq(titleEntries.userId, userId), eq(titleEntries.titleId, title.id)));
    if (dupe) throw new HTTPException(409, { message: "You've already ranked this — re-rank it instead" });

    const userScore = roundScore(input.score);
    const aboveEntryId = userScore === null ? input.aboveEntryId : await placeBySetScore(tx, key, userScore);
    const position = await positionFor(tx, key, aboveEntryId);
    const [inserted] = await tx
      .insert(titleEntries)
      .values({
        userId,
        titleId: title.id,
        mediaType: input.mediaType,
        genreId: input.genreId,
        tier: input.tier,
        position,
        score: 0,
        userScore,
        favoriteEpisode: input.mediaType === "tv" ? (input.favoriteEpisode ?? null) : null,
        leastFavoriteEpisode: input.mediaType === "tv" ? (input.leastFavoriteEpisode ?? null) : null,
        watchedAt: input.watchedAt ?? null,
      })
      .returning({ id: titleEntries.id });
    await saveReview(tx, userId, inserted.id, input.review);
    await recomputeScores(tx, key);
    await clearWatchedTitle(tx, userId, title.id);
    return withRank(tx, userId, await getEntryOrThrow(tx, userId, inserted.id));
  });
  if (companions) await writeCompanions(userId, { entryId: result.entry.id }, companions);
  const [entry] = await withEntryCompanions([result.entry], userId, userId);
  return { ...result, entry };
}

/** The ranking genre an imported title goes into: its first genre Encore ranks by, else the first ranking genre. */
export function importGenreFor(title: { mediaType: MediaType; genres: { id: number }[] }): number {
  return title.genres.find((g) => genresFor(title.mediaType).some((k) => k.id === g.id))?.id ?? genresFor(title.mediaType)[0].id;
}

/**
 * Adds a title you rated somewhere else (a Letterboxd or Goodreads import) to its
 * ranking, under every entry with at least as many stars (for one you ranked in
 * Encore, its score halved), and marks it to be compared against the rest of the
 * list. Its score comes from that place, like any ranking: the stars only decide
 * where it starts, so a pile of 5★ films spreads out instead of all scoring 10.
 * `createdAt` backdates the entry so a big import doesn't flood friends' activity
 * or the trending charts. Returns false (and changes nothing) if you've already
 * ranked the title.
 */
export async function importRatedEntry(
  userId: string,
  title: { id: number; mediaType: MediaType; genres: { id: number }[] },
  input: { tier: Tier; stars: number; watchedAt: string | null; review: string | null; createdAt: Date | null },
): Promise<boolean> {
  const genreId = importGenreFor(title);
  const key: ListKey = { userId, mediaType: title.mediaType, tier: input.tier };
  // Imports are mostly waiting on the database, so independent queries are sent together (postgres.js pipelines
  // them on the transaction's connection): about 5 round trips per film instead of 10.
  return db.transaction(async (tx) => {
    await lockLists(tx, titleListsLock(userId, title.mediaType));
    const [[dupe], others] = await Promise.all([
      tx
        .select({ id: titleEntries.id })
        .from(titleEntries)
        .where(and(eq(titleEntries.userId, userId), eq(titleEntries.titleId, title.id))),
      tx
        .select({
          id: titleEntries.id,
          score: titleEntries.score,
          userScore: titleEntries.userScore,
          importStars: titleEntries.importStars,
          position: titleEntries.position,
        })
        .from(titleEntries)
        .where(inList(key))
        .orderBy(asc(titleEntries.position), asc(titleEntries.id)),
    ]);
    if (dupe) return false;

    // Under the last entry with at least as many stars, worked out from the list just read (as positionFor would).
    let at = -1;
    others.forEach((o, i) => {
      if ((o.importStars ?? o.score / 2) >= input.stars) at = i;
    });
    const position =
      slotPosition(
        others.map((o) => o.position),
        at,
      ) ?? (await positionFor(tx, key, others[at].id));
    const [inserted] = await tx
      .insert(titleEntries)
      .values({
        userId,
        titleId: title.id,
        mediaType: title.mediaType,
        genreId,
        tier: input.tier,
        position,
        score: 0,
        importStars: input.stars,
        comparePending: true,
        watchedAt: input.watchedAt,
        ...(input.createdAt ? { createdAt: input.createdAt } : {}),
      })
      .returning({ id: titleEntries.id });
    // Renormalizing moves positions but keeps the order, so this is still the list in ranking order.
    const ranked = [...others.slice(0, at + 1), { id: inserted.id, userScore: null }, ...others.slice(at + 1)];
    await Promise.all([
      saveReview(tx, userId, inserted.id, input.review),
      writeScores(tx, key.tier, ranked),
      clearWatchedTitle(tx, userId, title.id),
    ]);
    return true;
  });
}

export async function rerankEntry(userId: string, id: string, input: RerankEntryInput): Promise<EntryResult> {
  if (input.aboveEntryId === id) throw new HTTPException(400, { message: "An entry can't sit above itself" });
  return db.transaction(async (tx) => {
    // Read again once the lists are locked: the reaction may have just changed on another device.
    await lockLists(tx, titleListsLock(userId, (await getEntryOrThrow(tx, userId, id)).title.mediaType));
    const current = await getEntryOrThrow(tx, userId, id);
    assertGenre(current.title.mediaType, input.genreId);
    const oldKey: ListKey = { userId, mediaType: current.title.mediaType, tier: current.tier };
    const newKey: ListKey = { ...oldKey, tier: input.tier };

    const userScore = roundScore(input.score);
    const aboveEntryId = userScore === null ? input.aboveEntryId : await placeBySetScore(tx, newKey, userScore, id);
    if (aboveEntryId === id) throw new HTTPException(400, { message: "An entry can't sit above itself" });
    const position = await positionFor(tx, newKey, aboveEntryId, id);
    await tx
      .update(titleEntries)
      .set({ genreId: input.genreId, tier: newKey.tier, position, userScore, comparePending: false })
      .where(eq(titleEntries.id, id));
    await recomputeScores(tx, newKey);
    if (oldKey.tier !== newKey.tier) await recomputeScores(tx, oldKey);
    return withRank(tx, userId, await getEntryOrThrow(tx, userId, id));
  });
}

export async function updateEntry(userId: string, id: string, input: UpdateEntryInput): Promise<Entry> {
  const current = await getEntryOrThrow(db, userId, id);
  const isTv = current.title.mediaType === "tv";
  const changes = Object.fromEntries(
    Object.entries({
      watchedAt: input.watchedAt,
      favoriteEpisode: isTv ? input.favoriteEpisode : undefined,
      leastFavoriteEpisode: isTv ? input.leastFavoriteEpisode : undefined,
    }).filter(([, v]) => v !== undefined),
  );
  const companions = input.companions ? await resolveCompanions(userId, input.companions) : null;
  await db.transaction(async (tx) => {
    if (Object.keys(changes).length > 0) await tx.update(titleEntries).set(changes).where(eq(titleEntries.id, id));
    await saveReview(tx, userId, id, input.review);
  });
  if (companions) await writeCompanions(userId, { entryId: id }, companions);
  const [entry] = await withEntryCompanions([await getEntryOrThrow(db, userId, id)], userId, userId);
  return entry;
}

export async function deleteEntry(userId: string, id: string) {
  await db.transaction(async (tx) => {
    await lockLists(tx, titleListsLock(userId, (await getEntryOrThrow(tx, userId, id)).title.mediaType));
    const current = await getEntryOrThrow(tx, userId, id);
    await tx.delete(titleEntries).where(eq(titleEntries.id, id));
    await recomputeScores(tx, { userId, mediaType: current.title.mediaType, tier: current.tier });
  });
}

/** Rescores the lists a migration queued in private.rescore_lists (scoreList only runs here), then clears the queue. */
export async function rescoreQueuedLists() {
  await db.transaction(async (tx) => {
    const queued = (await tx.execute(sql`DELETE FROM private.rescore_lists RETURNING user_id, media_type, tier`)) as unknown as {
      user_id: string;
      media_type: MediaType;
      tier: Tier;
    }[];
    await lockLists(tx, ...queued.map((q) => titleListsLock(q.user_id, q.media_type)));
    for (const q of queued) await recomputeScores(tx, { userId: q.user_id, mediaType: q.media_type, tier: q.tier });
  });
}

const compareColumns = {
  id: titleEntries.id,
  genreId: titleEntries.genreId,
  tier: titleEntries.tier,
  score: titleEntries.score,
  importStars: titleEntries.importStars,
  comparePending: titleEntries.comparePending,
  position: titleEntries.position,
  tmdbId: titles.tmdbId,
  mediaType: titles.mediaType,
  name: titles.name,
  year: titles.year,
  posterUrl: titles.posterUrl,
  author: titles.author,
};

/** Takes an imported title off the to-compare list, first moving it directly under `aboveEntryId` (null = top) unless that's undefined. */
async function settleImported(tx: Executor, key: ListKey, entryId: string, aboveEntryId: string | null | undefined) {
  await lockLists(tx, titleListsLock(key.userId, key.mediaType));
  if (aboveEntryId === undefined) {
    await tx.update(titleEntries).set({ comparePending: false }).where(eq(titleEntries.id, entryId));
    return;
  }
  const position = await positionFor(tx, key, aboveEntryId, entryId);
  await tx.update(titleEntries).set({ position, comparePending: false }).where(eq(titleEntries.id, entryId));
  await recomputeScores(tx, key);
}

/**
 * The next imported title to compare into its list, against everything there
 * that isn't itself still waiting. Ones with nothing to ask about (the first in
 * their list, or the only one with their stars) are settled on the way, so
 * every question returned is a real one.
 */
export async function nextImportComparison(userId: string, mediaType: "movie" | "book"): Promise<ImportCompareState> {
  for (;;) {
    // Every list holding something still to compare, in one read: each list's titles are consecutive and best → worst.
    const rows = await db
      .select(compareColumns)
      .from(titleEntries)
      .innerJoin(titles, eq(titles.id, titleEntries.titleId))
      .where(
        and(
          eq(titleEntries.userId, userId),
          eq(titleEntries.mediaType, mediaType),
          sql`${titleEntries.tier} IN (
            SELECT tier FROM title_entries
            WHERE user_id = ${userId} AND media_type = ${mediaType} AND compare_pending)`,
        ),
      )
      .orderBy(tierOrder, asc(titleEntries.position), asc(titleEntries.id));
    const lists: (typeof rows)[] = [];
    for (const r of rows) {
      const last = lists.at(-1);
      if (last && last[0].tier === r.tier) last.push(r);
      else lists.push([r]);
    }
    const starsOf = (r: (typeof rows)[number]) => r.importStars ?? r.score / 2;

    // Settle what needs no questions. Settling only adds to what the rest are compared against,
    // so a title that needs asking about still does after this.
    const settled = new Set(rows.filter((r) => !r.comparePending).map((r) => r.id));
    const quiet: string[] = [];
    let move: { key: ListKey; id: string; aboveEntryId: string | null } | null = null;
    for (const list of lists) {
      for (const r of list) {
        if (settled.has(r.id)) continue;
        const others = list.filter((o) => settled.has(o.id));
        const { lo, hi } = starBounds(starsOf(r), others.map((o) => o.importStars));
        if (lo < hi) continue;
        const at = list.slice(0, list.indexOf(r)).filter((o) => settled.has(o.id)).length;
        if (at === lo) {
          settled.add(r.id);
          quiet.push(r.id);
        } else {
          // Its known place isn't where it sits (something was moved out of star order): move it there.
          move ??= { key: { userId, mediaType, tier: r.tier }, id: r.id, aboveEntryId: others[lo - 1]?.id ?? null };
        }
      }
    }
    if (quiet.length > 0) {
      await db.update(titleEntries).set({ comparePending: false }).where(inArray(titleEntries.id, quiet));
    }
    if (move) {
      const m = move;
      await db.transaction((tx) => settleImported(tx, m.key, m.id, m.aboveEntryId));
      continue;
    }

    const waiting = rows.filter((r) => !settled.has(r.id));
    const first = waiting[0];
    if (!first) return { remaining: 0, next: null };
    const others = rows.filter((o) => o.tier === first.tier && settled.has(o.id));
    const stars = starsOf(first);
    return {
      remaining: waiting.length,
      next: {
        entryId: first.id,
        title: toTitleSummary(first),
        stars,
        genreId: first.genreId,
        genreName: genreName(mediaType, first.genreId),
        tier: first.tier,
        candidates: others.map((o) => ({ entryId: o.id, title: toTitleSummary(o), score: o.score, genreId: o.genreId })),
        ...starBounds(stars, others.map((o) => o.importStars)),
      },
    };
  }
}

/** Saves where a compared import goes (`aboveEntryId`; undefined leaves it where its stars put it) and returns the next one. */
export async function placeImportedEntry(
  userId: string,
  mediaType: "movie" | "book",
  entryId: string,
  aboveEntryId: string | null | undefined,
): Promise<ImportCompareState> {
  await db.transaction(async (tx) => {
    // Before the row lock below, in the same order as every other change to these lists.
    await lockLists(tx, titleListsLock(userId, mediaType));
    const [entry] = await tx
      .select({ tier: titleEntries.tier })
      .from(titleEntries)
      .where(
        and(
          eq(titleEntries.id, entryId),
          eq(titleEntries.userId, userId),
          eq(titleEntries.mediaType, mediaType),
          eq(titleEntries.comparePending, true),
        ),
      )
      .for("update");
    if (!entry) throw new HTTPException(409, { message: "That one's already been compared. Here's the next." });
    const key: ListKey = { userId, mediaType, tier: entry.tier };
    if (aboveEntryId) {
      const [above] = await tx
        .select({ pending: titleEntries.comparePending })
        .from(titleEntries)
        .where(and(inList(key, entryId), eq(titleEntries.id, aboveEntryId)));
      if (!above || above.pending) throw new HTTPException(409, { message: "Ranking list changed — please compare again" });
    }
    await settleImported(tx, key, entryId, aboveEntryId);
  });
  return nextImportComparison(userId, mediaType);
}
