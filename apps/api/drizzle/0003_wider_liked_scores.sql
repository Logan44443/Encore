-- Score ranges changed from liked 6.8–10 / fine 3.5–6.7 / didn't like 0–3.4 to liked 5.5–10 /
-- fine 3–5.4 / didn't like 0–2.9, so a title you only just liked can land below 7.
-- Scores you set yourself with the slider keep their spot within their reaction's range
-- (liked ones are still inside the new range, so they stay as they are).
UPDATE "title_entries"
SET "user_score" = round((3 + ("user_score" - 3.5) * 2.4 / 3.2)::numeric, 1)
WHERE "tier" = 'fine' AND "user_score" IS NOT NULL;--> statement-breakpoint
UPDATE "title_entries"
SET "user_score" = round(("user_score" * 2.9 / 3.4)::numeric, 1)
WHERE "tier" = 'disliked' AND "user_score" IS NOT NULL;--> statement-breakpoint
-- Every movie, TV and book list is rescored by the API (scoreList) right after migrating.
INSERT INTO "private"."rescore_lists" ("user_id", "media_type", "genre_id", "tier")
SELECT DISTINCT "user_id", "media_type", "genre_id", "tier" FROM "title_entries"
ON CONFLICT DO NOTHING;--> statement-breakpoint
-- Season and episode lists have no set scores, so their scores are just their place in the
-- list, spaced evenly inside the range (the same sums as scoreList).
UPDATE "season_entries" AS e
SET "score" = round((r.hi - (r.hi - r.lo) * s.rn / (s.n + 1))::numeric, 1)
FROM (
  SELECT "id", "tier",
    ROW_NUMBER() OVER (PARTITION BY "user_id", "title_id", "tier" ORDER BY "position") AS rn,
    COUNT(*) OVER (PARTITION BY "user_id", "title_id", "tier") AS n
  FROM "season_entries"
) AS s,
(VALUES ('liked'::"tier", 5.5, 10.0), ('fine'::"tier", 3.0, 5.4), ('disliked'::"tier", 0.0, 2.9)) AS r(tier, lo, hi)
WHERE e."id" = s."id" AND r.tier = s."tier";--> statement-breakpoint
UPDATE "episode_entries" AS e
SET "score" = round((r.hi - (r.hi - r.lo) * s.rn / (s.n + 1))::numeric, 1)
FROM (
  SELECT "id", "tier",
    ROW_NUMBER() OVER (PARTITION BY "user_id", "title_id", "tier" ORDER BY "position") AS rn,
    COUNT(*) OVER (PARTITION BY "user_id", "title_id", "tier") AS n
  FROM "episode_entries"
) AS s,
(VALUES ('liked'::"tier", 5.5, 10.0), ('fine'::"tier", 3.0, 5.4), ('disliked'::"tier", 0.0, 2.9)) AS r(tier, lo, hi)
WHERE e."id" = s."id" AND r.tier = s."tier";
