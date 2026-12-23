import { sql } from "drizzle-orm";
import type { DB } from "./client";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

/**
 * Makes changes to the same ranking lists take turns: holds a lock on each
 * named list until the transaction ends. Without it, two changes at once (a
 * Letterboxd import running while you rank something, or two quick taps) each
 * rescore the list without seeing the other's title, leaving scores out of
 * order or a new title stuck at 0. Locks are taken in a fixed order so two
 * transactions can never wait on each other.
 */
export async function lockLists(tx: Tx | DB, ...lists: string[]) {
  for (const list of [...new Set(lists)].sort()) {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${list}, 0))`);
  }
}

/** Every title list (all reactions) of one media type for one person. */
export const titleListsLock = (userId: string, mediaType: string) => `title-lists:${userId}:${mediaType}`;
/** One person's season lists for one show. */
export const seasonListsLock = (userId: string, titleId: number) => `season-lists:${userId}:${titleId}`;
/** One person's episode lists for one show. */
export const episodeListsLock = (userId: string, titleId: number) => `episode-lists:${userId}:${titleId}`;
