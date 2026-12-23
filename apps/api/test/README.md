# API end-to-end tests

These run the whole API in-process, through the same typed client the iOS app
uses (`@encore/shared`), against a throwaway local Postgres and a stand-in for
Supabase Auth (`support/fake-supabase.ts`). Nothing reaches the internet or the
real Supabase project: TMDB falls back to the demo catalog, and any other
outside call (Open Library, Deezer, MusicBrainz, setlist.fm) fails fast, as if
offline.

```bash
# any empty local Postgres 15+ database; it is wiped at the start of every file
TEST_DATABASE_URL=postgres://postgres@localhost:5432/encore_test npm run test:e2e -w @encore/api
```

`docker compose up -d` (repo root) gives you a Postgres on localhost:5432 if you
don't have one. The harness refuses any URL that looks like Supabase.

| File | Covers |
| --- | --- |
| `accounts.test.ts` | Sign up, sign in, sign out, other devices, password change, email change, reset codes, privacy settings, deleting an account (and that nothing of it is left) |
| `friends.test.ts` | Requests, accepting, unfriending, blocking, reporting, profile visibility, search, tags, friends' rankings, taste match |
| `rankings.test.ts` | Ranking like the app (genre first, then the rest), Unsure, scores and tiers, re-ranking, shared positions, saving at the same time, TV seasons and episodes |
| `lists.test.ts` | Watchlist, reviews, "watched with", live shows, profile top picks, catalog and title pages |
| `imports.test.ts` | Letterboxd ZIP/CSV and Goodreads CSV imports, comparing imported titles in, fixing unmatched ones, importing twice |

Not covered here, because they need the real services or a phone: real
Supabase sign-in emails and its own rate limits, TMDB/Open Library/Deezer/
MusicBrainz/setlist.fm results, and anything on screen in the iOS app.
