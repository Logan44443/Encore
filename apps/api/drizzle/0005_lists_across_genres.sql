-- Ranking lists used to be one per genre and reaction. Now there's one per reaction (movies, TV
-- and books each have their own): a new title is compared against its own genre first, then against
-- the other-genre titles around it. Each user's genre lists are merged by score, best first. Within
-- a genre, scores never rise down the list, so the old order inside each genre is kept.
UPDATE "title_entries" AS e
SET "position" = s.rn * 1024
FROM (
  SELECT "id",
    ROW_NUMBER() OVER (PARTITION BY "user_id", "media_type", "tier" ORDER BY "score" DESC, "genre_id", "position", "id") AS rn
  FROM "title_entries"
) AS s
WHERE e."id" = s."id";--> statement-breakpoint
DROP INDEX "entries_rank_list_idx";--> statement-breakpoint
CREATE INDEX "entries_rank_list_idx" ON "title_entries" USING btree ("user_id","media_type","tier","position");--> statement-breakpoint
-- The rescore queue now names whole lists, without a genre.
DELETE FROM "private"."rescore_lists";--> statement-breakpoint
ALTER TABLE "private"."rescore_lists" DROP CONSTRAINT "rescore_lists_pkey";--> statement-breakpoint
ALTER TABLE "private"."rescore_lists" DROP COLUMN "genre_id";--> statement-breakpoint
ALTER TABLE "private"."rescore_lists" ADD PRIMARY KEY ("user_id", "media_type", "tier");--> statement-breakpoint
-- Every merged list is rescored by the API (scoreList) right after migrating.
INSERT INTO "private"."rescore_lists" ("user_id", "media_type", "tier")
SELECT DISTINCT "user_id", "media_type", "tier" FROM "title_entries"
ON CONFLICT DO NOTHING;
