/** Sign up, sign in, sign out, password and email changes, password reset, and deleting an account. */
import assert from "node:assert/strict";
import { after, describe, test } from "node:test";
import {
  anonymousClient,
  closeHarness,
  fakeSupabase,
  newPerson,
  rejectsWith,
  rowCount,
  sentMail,
  sql,
} from "./support/harness";

after(closeHarness);

describe("sign up", () => {
  test("creates the account and signs straight in", async () => {
    const alice = await newPerson("Alice_Signup", { displayName: "Alice", country: "gb" });
    assert.equal(alice.user.username, "Alice_Signup");
    assert.equal(alice.user.displayName, "Alice");
    assert.equal(alice.user.country, "GB");
    assert.equal(alice.user.email, "alice_signup@example.test");
    const { user } = await alice.api.auth.me();
    assert.equal(user.id, alice.user.id);
    assert.equal(user.privacy.profileVisibility, "friends", "new profiles start friends-only");
  });

  test("refuses a taken email or username (ignoring case), bad usernames and short passwords", async () => {
    const taken = await newPerson("Taken_Name");
    const anon = anonymousClient();
    const base = { password: "long-enough-pw" };
    await rejectsWith(anon.auth.register({ ...base, email: taken.email.toUpperCase(), username: "fresh_name" }), 409, "email reuse");
    await rejectsWith(anon.auth.register({ ...base, email: "x1@example.test", username: "TAKEN_NAME" }), 409, "username in other case");
    await rejectsWith(anon.auth.register({ ...base, email: "x2@example.test", username: "no" }), 400, "too short");
    await rejectsWith(anon.auth.register({ ...base, email: "x3@example.test", username: "has space" }), 400, "space");
    await rejectsWith(anon.auth.register({ email: "x4@example.test", username: "short_pw", password: "1234567" }), 400, "7-char password");
    assert.equal(await rowCount("auth.users", "email", "x1@example.test"), 0, "nothing half-created");
  });

  test("signing up is rate limited per address", async () => {
    const anon = anonymousClient("10.250.250.250");
    for (let i = 0; i < 10; i++) {
      await anon.auth.register({ email: `burst${i}@example.test`, username: `burst_${i}`, password: "long-enough-pw" });
    }
    await rejectsWith(
      anon.auth.register({ email: "burst10@example.test", username: "burst_10", password: "long-enough-pw" }),
      429,
      "11th sign-up in an hour",
    );
  });
});

describe("sign in and out", () => {
  test("by username in any case or by email; wrong details get the same answer", async () => {
    const p = await newPerson("Case_Login");
    const anon = anonymousClient();
    assert.equal((await anon.auth.login({ login: "case_LOGIN", password: p.password })).user.id, p.user.id);
    assert.equal((await anon.auth.login({ login: "@Case_Login".slice(1), password: p.password })).user.id, p.user.id);
    assert.equal((await anon.auth.login({ login: p.email.toUpperCase(), password: p.password })).user.id, p.user.id);
    const wrong = await rejectsWith(anon.auth.login({ login: "Case_Login", password: "nope-nope" }), 401);
    const missing = await rejectsWith(anon.auth.login({ login: "nobody_here", password: "nope-nope" }), 401);
    assert.equal(wrong, missing, "doesn't reveal which usernames exist");
  });

  test("5 wrong passwords lock the account for 15 minutes, by username or email, from any address", async () => {
    const p = await newPerson("Lock_Me");
    const anon = anonymousClient();
    for (let i = 0; i < 4; i++) await rejectsWith(anon.auth.login({ login: "Lock_Me", password: `wrong-${i}` }), 401);
    const locked = await rejectsWith(anon.auth.login({ login: p.email, password: "wrong-4" }), 429, "5th wrong password");
    assert.match(locked, /15 minutes/);
    await rejectsWith(anonymousClient().auth.login({ login: "lock_me", password: p.password }), 429, "right password, new address");
    await rejectsWith(anonymousClient().auth.login({ login: p.email, password: p.password }), 429, "by email");
    await p.api.auth.me(); // devices already signed in stay signed in
  });

  test("a made-up username locks the same way, so locks don't reveal who exists", async () => {
    const anon = anonymousClient();
    for (let i = 0; i < 4; i++) await rejectsWith(anon.auth.login({ login: "nobody_locked", password: `wrong-${i}` }), 401);
    await rejectsWith(anon.auth.login({ login: "nobody_locked", password: "wrong-4" }), 429);
  });

  test("signing in correctly starts the count again", async () => {
    const p = await newPerson();
    const anon = anonymousClient();
    for (let i = 0; i < 4; i++) await rejectsWith(anon.auth.login({ login: p.email, password: `wrong-${i}` }), 401);
    await anon.auth.login({ login: p.email, password: p.password });
    for (let i = 0; i < 4; i++) await rejectsWith(anon.auth.login({ login: p.email, password: `wrong-${i}` }), 401);
    await anon.auth.login({ login: p.email, password: p.password });
  });

  test("resetting the password lifts the lock", async () => {
    const p = await newPerson();
    const anon = anonymousClient();
    for (let i = 0; i < 5; i++) await rejectsWith(anon.auth.login({ login: p.email, password: `wrong-${i}` }), i < 4 ? 401 : 429);
    await anon.passwordReset.request({ email: p.email });
    const code = [...sentMail].reverse().find((m) => m.to === p.email)!.text.match(/\b(\d{6})\b/)![1];
    await anon.passwordReset.confirm({ email: p.email, code, password: "unlocked-pass-1" });
    await anon.auth.login({ login: p.email, password: "unlocked-pass-1" });
  });

  test("signed-out requests and bad tokens are refused", async () => {
    const anon = anonymousClient();
    await rejectsWith(anon.auth.me(), 401, "no token");
    await rejectsWith(anon.entries.list(), 401, "no token");
    const p = await newPerson();
    const forged = p.token.slice(0, -4) + (p.token.endsWith("AAAA") ? "BBBB" : "AAAA");
    p.token = forged;
    await rejectsWith(p.api.auth.me(), 401, "tampered signature");
  });

  test("an expired token is refused", async () => {
    const p = await newPerson();
    const [session] = await sql`select id from auth.sessions where user_id = ${p.user.id} limit 1`;
    p.token = await fakeSupabase.sign({
      sub: p.user.id,
      role: "authenticated",
      session_id: session.id,
      exp: Math.floor(Date.now() / 1000) - 60,
    });
    await rejectsWith(p.api.auth.me(), 401);
  });

  test("signing out ends that device's session at once", async () => {
    const p = await newPerson();
    const phone2 = await p.signInAgain();
    // What the app's supabase.auth.signOut() does.
    const res = await fetch("http://fake-supabase.test/auth/v1/logout?scope=local", {
      method: "POST",
      headers: { apikey: fakeSupabase.secretKey, Authorization: `Bearer ${p.token}` },
    });
    assert.equal(res.status, 204);
    await rejectsWith(p.api.auth.me(), 401, "signed-out device");
    assert.equal((await phone2.api.auth.me()).user.id, p.user.id, "the other device stays signed in");
  });

  test("sign out of other devices keeps this one", async () => {
    const p = await newPerson();
    const phone2 = await p.signInAgain();
    await p.api.account.signOutOthers();
    await rejectsWith(phone2.api.auth.me(), 401, "other device");
    await p.api.auth.me();
  });
});

describe("password and email", () => {
  test("change password: checks the old one, signs out other devices, old password stops working", async () => {
    const p = await newPerson();
    const phone2 = await p.signInAgain();
    await rejectsWith(p.api.account.changePassword({ currentPassword: "wrong-one", newPassword: "brand-new-pass" }), 403);
    await p.api.auth.me(); // a wrong password doesn't sign you out
    await rejectsWith(p.api.account.changePassword({ currentPassword: p.password, newPassword: "short" }), 400, "too short");
    await rejectsWith(
      p.api.account.changePassword({ currentPassword: p.password, newPassword: p.password }),
      400,
      "same as the old one",
    );
    await p.api.account.changePassword({ currentPassword: p.password, newPassword: "brand-new-pass" });
    await p.api.auth.me();
    await rejectsWith(phone2.api.auth.me(), 401, "other device signed out");
    const anon = anonymousClient();
    await rejectsWith(anon.auth.login({ login: p.email, password: p.password }), 401, "old password");
    await anon.auth.login({ login: p.email, password: "brand-new-pass" });
    assert.ok(sentMail.some((m) => m.to === p.email && /password was changed/.test(m.subject)), "security email sent");
    // Checking the password mustn't leave extra sessions behind.
    assert.equal(await rowCount("auth.sessions", "user_id", p.user.id), 2, "this device + the sign-in just now");
  });

  test("password checks are rate limited per account", async () => {
    const p = await newPerson();
    for (let i = 0; i < 5; i++) {
      await rejectsWith(p.api.account.changePassword({ currentPassword: `wrong-${i}`, newPassword: "brand-new-pass" }), 403);
    }
    await rejectsWith(p.api.account.changePassword({ currentPassword: p.password, newPassword: "brand-new-pass" }), 429);
  });

  test("change email: needs the password, refuses a taken one, then signs in with the new one", async () => {
    const p = await newPerson();
    const other = await newPerson();
    await rejectsWith(p.api.account.changeEmail({ email: "new@example.test", password: "wrong-pass" }), 403);
    await rejectsWith(p.api.account.changeEmail({ email: other.email, password: p.password }), 409);
    const { user } = await p.api.account.changeEmail({ email: "New.Address@example.test", password: p.password });
    assert.equal(user.email, "new.address@example.test");
    await anonymousClient().auth.login({ login: "new.address@example.test", password: p.password });
    assert.ok(sentMail.some((m) => m.to === p.email && /email was changed/.test(m.subject)), "old address told");
  });

  test("password reset by emailed code", async () => {
    const p = await newPerson();
    const anon = anonymousClient();
    await anon.passwordReset.request({ email: "nobody@example.test" });
    assert.ok(!sentMail.some((m) => m.to === "nobody@example.test"), "no email for an unknown address");
    await anon.passwordReset.request({ email: p.email });
    const mail = [...sentMail].reverse().find((m) => m.to === p.email && /reset code/.test(m.subject));
    const code = mail?.text.match(/\b(\d{6})\b/)?.[1];
    assert.ok(code, "code emailed");
    const wrongCode = code === "000000" ? "111111" : "000000";
    await rejectsWith(anon.passwordReset.confirm({ email: p.email, code: wrongCode, password: "reset-password-1" }), 400);
    await anon.passwordReset.confirm({ email: p.email, code, password: "reset-password-1" });
    await rejectsWith(p.api.auth.me(), 401, "every session ends after a reset");
    await rejectsWith(
      anon.passwordReset.confirm({ email: p.email, code, password: "reset-password-2" }),
      400,
      "a code only works once",
    );
    await anon.auth.login({ login: p.email, password: "reset-password-1" });
  });

  test("a reset code is burned after five wrong guesses", async () => {
    const p = await newPerson();
    const anon = anonymousClient();
    await anon.passwordReset.request({ email: p.email });
    const code = [...sentMail].reverse().find((m) => m.to === p.email)!.text.match(/\b(\d{6})\b/)![1];
    const wrong = code === "000000" ? "111111" : "000000";
    for (let i = 0; i < 5; i++) await rejectsWith(anon.passwordReset.confirm({ email: p.email, code: wrong, password: "x-password-1" }), 400);
    await rejectsWith(anon.passwordReset.confirm({ email: p.email, code, password: "x-password-1" }), 400, "right code, too late");
  });
});

describe("profile and privacy settings", () => {
  test("edit name and username; usernames stay unique ignoring case", async () => {
    const p = await newPerson();
    await newPerson("Someone_Else");
    await rejectsWith(p.api.account.updateProfile({ username: "someone_ELSE" }), 409);
    const { user } = await p.api.account.updateProfile({ username: "Renamed_User", displayName: "New Name" });
    assert.equal(user.username, "Renamed_User");
    assert.equal(user.displayName, "New Name");
    await anonymousClient().auth.login({ login: "renamed_user", password: p.password });
    // Changing only the capitals of your own username is fine.
    await p.api.account.updateProfile({ username: "RENAMED_user" });
  });

  test("a username that matches a page name (\"search\") still has a working profile", async () => {
    const owner = await newPerson("search");
    await owner.api.account.updatePrivacy({ profileVisibility: "public" });
    const viewer = await newPerson();
    const profile = await viewer.api.users.profile("search");
    assert.equal(profile.user.id, owner.user.id);
    assert.equal(profile.canView, true);
    assert.ok(Array.isArray((await viewer.api.users.search("sea")).users), "people search still works");
  });

  test("privacy switches save", async () => {
    const p = await newPerson();
    const { user } = await p.api.account.updatePrivacy({ profileVisibility: "public", searchable: false, allowTags: false });
    assert.equal(user.privacy.profileVisibility, "public");
    assert.equal(user.privacy.searchable, false);
    assert.equal(user.privacy.allowTags, false);
    assert.equal(user.privacy.shareReviews, true, "untouched settings stay");
  });

  test("country and streaming services", async () => {
    const p = await newPerson();
    let { user } = await p.api.auth.setCountry({ country: "us", manual: false });
    assert.equal(user.country, "US");
    ({ user } = await p.api.auth.setCountry({ country: "FR", manual: true }));
    ({ user } = await p.api.auth.setCountry({ country: "DE", manual: false }));
    assert.equal(user.country, "FR", "a device sync doesn't override a country you picked");
    ({ user } = await p.api.auth.setCountry({ country: "DE", manual: false, reset: true }));
    assert.equal(user.country, "DE");
    ({ user } = await p.api.auth.setServices({ providerIds: [8, 9, 8] }));
    assert.deepEqual(user.services, [8, 9]);
  });
});

describe("delete account", () => {
  test("wrong password deletes nothing", async () => {
    const p = await newPerson();
    await rejectsWith(p.api.account.delete({ password: "not-it" }), 403);
    await p.api.auth.me();
  });

  test("removes the account and everything it logged, and nobody else's", async () => {
    const gone = await newPerson("Leaving_User");
    const friend = await newPerson("Staying_Friend");
    const stranger = await newPerson("Stranger_Here");

    // Friends, a pending request, a block, a report each way.
    await gone.api.friends.request({ username: friend.user.username });
    const { incoming } = await friend.api.friends.requests();
    await friend.api.friends.accept(incoming[0].id);
    await stranger.api.friends.request({ username: gone.user.username }).catch(() => undefined);
    await gone.api.account.updatePrivacy({ allowFriendRequests: true });
    await gone.api.safety.block({ userId: (await newPerson()).user.id });
    await gone.api.safety.report({ userId: stranger.user.id, reason: "spam" });
    await stranger.api.safety.report({ userId: gone.user.id, reason: "harassment" });

    // Rankings with a review and a friend tagged, seasons, episodes, a live show, watchlist, a hidden pick, top picks.
    const e = await gone.api.entries.create({
      mediaType: "movie",
      tmdbId: 27205,
      genreId: 878,
      tier: "liked",
      aboveEntryId: null,
      score: 9,
      review: "Loved it",
      companions: [{ userId: friend.user.id }, { name: "Mum" }],
    });
    await friend.api.entries.create({
      mediaType: "movie",
      tmdbId: 27205,
      genreId: 878,
      tier: "liked",
      aboveEntryId: null,
      score: 8,
      companions: [{ userId: gone.user.id }],
    });
    await gone.api.entries.setProfilePicks({ mediaType: "movie", entryIds: [e.entry.id] });
    await gone.api.seasons.create({ tmdbId: 1396, seasonNumber: 1, tier: "liked", aboveEntryId: null });
    await gone.api.episodes.create({ tmdbId: 1396, seasonNumber: 1, episodeNumber: 1, tier: "liked", aboveEntryId: null });
    await gone.api.live.create({
      date: "2025-06-01",
      venue: { name: "Leaving Arena", city: "London" },
      notes: "Great night",
      lineup: [{ performer: { name: "A Band" }, role: "headliner", songs: [{ title: "Song One", note: "goosebumps" }] }],
      companions: [{ userId: friend.user.id }],
    });
    await gone.api.watchlist.add({ kind: "movie", tmdbId: 603, note: "soon" });
    await gone.api.catalog.dismiss({ mediaType: "movie", tmdbId: 8363, genreIds: [35] });

    const friendEntriesBefore = await rowCount("title_entries", "user_id", friend.user.id);
    await gone.api.account.delete({ password: gone.password });

    await rejectsWith(gone.api.auth.me(), 401, "token stops working");
    await rejectsWith(anonymousClient().auth.login({ login: gone.email, password: gone.password }), 401, "can't sign in");
    assert.equal(await rowCount("auth.users", "id", gone.user.id), 0);
    assert.equal(await rowCount("auth.sessions", "user_id", gone.user.id), 0);

    // No row anywhere still points at them, in any uuid column of any table.
    const columns = await sql<{ table_schema: string; table_name: string; column_name: string }[]>`
      select c.table_schema, c.table_name, c.column_name from information_schema.columns c
      join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name and t.table_type = 'BASE TABLE'
      where c.table_schema in ('public', 'private', 'auth') and c.data_type = 'uuid'`;
    const leftovers: string[] = [];
    for (const col of columns) {
      const [row] = await sql.unsafe(
        `select count(*)::int as n from "${col.table_schema}"."${col.table_name}" where "${col.column_name}" = $1`,
        [gone.user.id],
      );
      if (row.n > 0) leftovers.push(`${col.table_schema}.${col.table_name}.${col.column_name} (${row.n})`);
    }
    assert.deepEqual(leftovers, [], "rows still linked to the deleted account");

    // Their writing is gone too: the review, show notes and song notes.
    assert.equal(Number((await sql`select count(*) from entry_reviews where review = 'Loved it'`)[0].count), 0);
    assert.equal(Number((await sql`select count(*) from live_show_notes where notes = 'Great night'`)[0].count), 0);
    assert.equal(Number((await sql`select count(*) from live_show_song_notes where note = 'goosebumps'`)[0].count), 0);

    // Reports about them keep the username for moderators but lose the link.
    const [report] = await sql`select target_user_id, target_username from reports where reason = 'harassment'`;
    assert.equal(report.target_user_id, null);
    assert.equal(report.target_username, "Leaving_User");

    // Everyone else is untouched, minus the tag of the deleted person.
    assert.equal(await rowCount("title_entries", "user_id", friend.user.id), friendEntriesBefore);
    assert.deepEqual((await friend.api.friends.list()).friends, []);
    const friendEntry = (await friend.api.entries.list({ mediaType: "movie" })).entries[0];
    assert.equal(friendEntry.companions?.length ?? 0, 0, "tag of the deleted person removed");
    await rejectsWith(friend.api.users.profile("Leaving_User"), 404);

    // The username and email are free again.
    const again = await newPerson("Leaving_User");
    assert.notEqual(again.user.id, gone.user.id);
    assert.deepEqual((await again.api.entries.list()).entries, [], "a new account starts empty");
  });
});
