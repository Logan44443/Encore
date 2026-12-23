/** Friend requests, blocking, reporting, privacy settings, and what friends can see of each other. */
import assert from "node:assert/strict";
import { after, describe, test } from "node:test";
import { closeHarness, newPerson, rejectsWith, rowCount, sql, type TestPerson } from "./support/harness";

after(closeHarness);

async function befriend(a: TestPerson, b: TestPerson) {
  await a.api.friends.request({ username: b.user.username });
  const { incoming } = await b.api.friends.requests();
  await b.api.friends.accept(incoming.find((r) => r.user.id === a.user.id)!.id);
}

const rank = (p: TestPerson, tmdbId: number, genreId: number, extra: Record<string, unknown> = {}) =>
  p.api.entries.create({ mediaType: "movie", tmdbId, genreId, tier: "liked", aboveEntryId: null, score: 8, ...extra });

describe("friend requests", () => {
  test("send, see it on both sides, accept", async () => {
    const a = await newPerson();
    const b = await newPerson();
    assert.deepEqual(await a.api.friends.request({ username: `@${b.user.username.toUpperCase()}` }), { relationship: "requested" });
    const aSide = await a.api.friends.requests();
    const bSide = await b.api.friends.requests();
    assert.equal(aSide.outgoing[0].user.id, b.user.id);
    assert.equal(bSide.incoming[0].user.id, a.user.id);
    assert.equal((await b.api.users.profile(a.user.username)).relationship, "incoming");
    assert.equal((await a.api.users.profile(b.user.username)).relationship, "requested");
    await b.api.friends.accept(bSide.incoming[0].id);
    assert.deepEqual((await a.api.friends.list()).friends.map((f) => f.id), [b.user.id]);
    assert.deepEqual((await b.api.friends.list()).friends.map((f) => f.id), [a.user.id]);
    assert.deepEqual(await b.api.friends.requests(), { incoming: [], outgoing: [] }, "request cleared");
    assert.deepEqual(await a.api.friends.request({ username: b.user.username }), { relationship: "friend" }, "asking again is harmless");
  });

  test("asking someone who already asked you makes you friends", async () => {
    const a = await newPerson();
    const b = await newPerson();
    await a.api.friends.request({ username: b.user.username });
    assert.deepEqual(await b.api.friends.request({ username: a.user.username }), { relationship: "friend" });
    assert.equal((await a.api.friends.list()).friends.length, 1);
  });

  test("decline, cancel, and nobody else can accept or cancel your request", async () => {
    const a = await newPerson();
    const b = await newPerson();
    const c = await newPerson();
    await a.api.friends.request({ username: b.user.username });
    const id = (await b.api.friends.requests()).incoming[0].id;
    await rejectsWith(c.api.friends.accept(id), 404, "a third person accepting");
    await rejectsWith(a.api.friends.accept(id), 404, "the sender accepting their own request");
    await c.api.friends.dismissRequest(id);
    assert.equal((await b.api.friends.requests()).incoming.length, 1, "a third person can't delete it");
    await b.api.friends.dismissRequest(id);
    assert.equal((await a.api.friends.requests()).outgoing.length, 0, "declined");
    await a.api.friends.request({ username: b.user.username });
    await a.api.friends.dismissRequest((await a.api.friends.requests()).outgoing[0].id);
    assert.equal((await b.api.friends.requests()).incoming.length, 0, "cancelled");
  });

  test("yourself, unknown people, and people not taking requests", async () => {
    const a = await newPerson();
    const closed = await newPerson();
    await closed.api.account.updatePrivacy({ allowFriendRequests: false });
    await rejectsWith(a.api.friends.request({ username: a.user.username }), 400, "yourself");
    await rejectsWith(a.api.friends.request({ username: "no_such_person" }), 404);
    await rejectsWith(a.api.friends.request({ username: closed.user.username }), 403, "requests switched off");
    assert.equal((await a.api.users.profile(closed.user.username)).canRequest, false);
  });

  test("unfriend works from either side", async () => {
    const a = await newPerson();
    const b = await newPerson();
    await befriend(a, b);
    await b.api.friends.remove(a.user.id);
    assert.equal((await a.api.friends.list()).friends.length, 0);
    assert.equal((await b.api.friends.list()).friends.length, 0);
  });
});

describe("blocking", () => {
  test("ends the friendship and hides both people from each other", async () => {
    const a = await newPerson();
    const b = await newPerson("Blocked_Person");
    await befriend(a, b);
    await rank(b, 27205, 878);
    await a.api.safety.block({ userId: b.user.id });
    assert.deepEqual((await a.api.safety.blocked()).users.map((u) => u.id), [b.user.id]);
    assert.equal((await a.api.friends.list()).friends.length, 0, "friendship ended");
    await rejectsWith(a.api.users.profile(b.user.username), 404, "blocker can't open their profile");
    await rejectsWith(b.api.users.profile(a.user.username), 404, "blocked person can't open the blocker's profile");
    await rejectsWith(b.api.friends.request({ username: a.user.username }), 404, "blocked person can't send a request");
    await rejectsWith(a.api.friends.request({ username: b.user.username }), 404, "nor the blocker");
    assert.equal((await b.api.users.search("Blocked")).users.length, 0, "not in each other's search");
    assert.equal((await a.api.users.search("Blocked_Person")).users.length, 0);
    await rejectsWith(b.api.users.entries(a.user.username), 404);
    await rejectsWith(a.api.safety.block({ userId: a.user.id }), 400, "can't block yourself");
    await a.api.safety.unblock(b.user.id);
    assert.equal((await a.api.users.profile(b.user.username)).relationship, "none");
  });

  test("removes 'watched with' tags between the two", async () => {
    const a = await newPerson();
    const b = await newPerson();
    await befriend(a, b);
    await rank(a, 27205, 878, { companions: [{ userId: b.user.id }] });
    assert.equal((await b.api.companions.pending()).tags.length, 1);
    await b.api.safety.block({ userId: a.user.id });
    assert.equal((await b.api.companions.pending()).tags.length, 0);
    assert.equal((await a.api.entries.list()).entries[0].companions?.length ?? 0, 0);
  });
});

describe("blocking hides people on other people's lists too", () => {
  test("someone you blocked isn't named in a friend's 'watched with'", async () => {
    const me = await newPerson();
    const friend = await newPerson();
    const blocked = await newPerson("Blocked_Tagged");
    await befriend(me, friend);
    await befriend(friend, blocked);
    await rank(friend, 603, 878, { companions: [{ userId: blocked.user.id }] });
    await blocked.api.companions.confirm((await blocked.api.companions.pending()).tags[0].id);
    const named = (await me.api.users.entries(friend.user.username)).entries[0].companions!.map((c) => c.user?.username);
    assert.deepEqual(named, ["Blocked_Tagged"], "shown before the block");

    await me.api.safety.block({ userId: blocked.user.id });
    assert.deepEqual((await me.api.users.entries(friend.user.username)).entries[0].companions, [], "friend's ranking");
    assert.deepEqual((await me.api.users.profile(friend.user.username)).topMovies[0].companions, [], "friend's profile");
    const activity = (await me.api.friends.activity()).items.find((i) => i.kind === "entry");
    assert.ok(activity?.kind === "entry");
    assert.deepEqual(activity.entry.companions, [], "activity feed");
    // And the other way round: the blocked person doesn't see you on that friend's lists.
    await rank(friend, 27205, 878, { companions: [{ userId: me.user.id }] });
    await me.api.companions.confirm((await me.api.companions.pending()).tags[0].id);
    await friend.api.account.updatePrivacy({ profileVisibility: "public" });
    const theirView = (await blocked.api.users.entries(friend.user.username)).entries.find((e) => e.title.tmdbId === 27205)!;
    assert.ok(!theirView.companions?.some((c) => c.user?.id === me.user.id));
    // The friend still sees everyone they tagged.
    assert.equal((await friend.api.entries.list()).entries.find((e) => e.title.tmdbId === 603)!.companions!.length, 1);
  });
});

describe("reporting", () => {
  test("stores the report, optionally blocks, never yourself", async () => {
    const a = await newPerson();
    const b = await newPerson("Reported_One");
    const e = await rank(b, 27205, 878, { review: "A review" });
    await a.api.safety.report({ userId: b.user.id, reason: "spam", details: "  selling stuff  " });
    await a.api.safety.report({ userId: b.user.id, kind: "review", targetId: e.entry.id, reason: "hate", block: true });
    const rows = await sql`select kind, reason, details, target_username, target_id from reports where reporter_id = ${a.user.id} order by created_at`;
    assert.deepEqual(
      rows.map((r) => [r.kind, r.reason, r.details, r.target_username]),
      [
        ["user", "spam", "selling stuff", "Reported_One"],
        ["review", "hate", null, "Reported_One"],
      ],
    );
    assert.equal(rows[1].target_id, e.entry.id);
    assert.deepEqual((await a.api.safety.blocked()).users.map((u) => u.id), [b.user.id], "report and block in one step");
    await rejectsWith(a.api.safety.report({ userId: a.user.id, reason: "spam" }), 400, "yourself");
    await rejectsWith(a.api.safety.report({ userId: b.user.id, kind: "review", reason: "spam" }), 400, "review report needs the review");
  });
});

describe("privacy", () => {
  test("profile visibility: only me, friends, everyone", async () => {
    const owner = await newPerson("Private_Owner");
    const friend = await newPerson();
    const stranger = await newPerson();
    await befriend(owner, friend);
    await rank(owner, 27205, 878, { review: "Secret thoughts" });

    // Friends (the default)
    assert.equal((await friend.api.users.profile(owner.user.username)).canView, true);
    assert.equal((await friend.api.users.profile(owner.user.username)).topMovies.length, 1);
    const hidden = await stranger.api.users.profile(owner.user.username);
    assert.equal(hidden.canView, false);
    assert.deepEqual(hidden.topMovies, []);
    assert.equal(hidden.stats.movies, 0, "no counts leak either");
    await rejectsWith(stranger.api.users.entries(owner.user.username), 403);
    await rejectsWith(stranger.api.users.liveShows(owner.user.username), 403);
    await rejectsWith(stranger.api.users.compare(owner.user.username), 403);

    await owner.api.account.updatePrivacy({ profileVisibility: "private" });
    await rejectsWith(friend.api.users.entries(owner.user.username), 403, "only me hides it from friends");
    const asFriend = await friend.api.users.profile(owner.user.username);
    assert.equal(asFriend.canView, false, "a friend can't open an Only-me profile's lists");
    assert.deepEqual(asFriend.topMovies, []);
    assert.equal((await friend.api.friends.onTitle("movie", 27205)).rankings.length, 0, "nor see their score on the title page");
    assert.equal((await owner.api.users.profile(owner.user.username)).topMovies.length, 1, "you always see your own");

    await owner.api.account.updatePrivacy({ profileVisibility: "public" });
    const pub = await stranger.api.users.entries(owner.user.username);
    assert.equal(pub.entries.length, 1, "everyone can see rankings");
    assert.equal(pub.entries[0].review, null, "but reviews stay for friends");
    assert.equal((await friend.api.users.entries(owner.user.username)).entries[0].review, "Secret thoughts");
  });

  test("not sharing reviews hides them from friends too", async () => {
    const owner = await newPerson();
    const friend = await newPerson();
    await befriend(owner, friend);
    await rank(owner, 27205, 878, { review: "Only for me" });
    await owner.api.account.updatePrivacy({ shareReviews: false });
    assert.equal((await friend.api.users.entries(owner.user.username)).entries[0].review, null);
    assert.equal((await friend.api.users.profile(owner.user.username)).topMovies[0].review, null);
    const activity = await friend.api.friends.activity();
    for (const item of activity.items) if (item.kind === "entry") assert.equal(item.entry.review, null, "activity feed");
  });

  test("search: by username or name, hidden when not searchable except to friends", async () => {
    const shy = await newPerson("Shy_Searcher", { displayName: "Quiet Person" });
    const friend = await newPerson();
    const stranger = await newPerson();
    assert.deepEqual((await stranger.api.users.search("shy_sea")).users.map((u) => u.id), [shy.user.id]);
    assert.deepEqual((await stranger.api.users.search("quiet")).users.map((u) => u.id), [shy.user.id], "by display name");
    await shy.api.account.updatePrivacy({ searchable: false });
    await befriend(shy, friend);
    assert.equal((await stranger.api.users.search("shy_sea")).users.length, 0);
    const found = (await friend.api.users.search("shy_sea")).users;
    assert.deepEqual(found.map((u) => [u.id, u.relationship]), [[shy.user.id, "friend"]]);
    assert.equal((await stranger.api.users.search("%")).users.length, 0, "wildcards are taken literally");
    assert.ok(!(await shy.api.users.search("shy_sea")).users.some((u) => u.id === shy.user.id), "never yourself");
  });

  test("tags: only friends, and only those who allow it", async () => {
    const a = await newPerson();
    const friend = await newPerson("No_Tags_Friend");
    const stranger = await newPerson();
    await befriend(a, friend);
    await rejectsWith(rank(a, 27205, 878, { companions: [{ userId: stranger.user.id }] }), 400, "tagging a stranger");
    await friend.api.account.updatePrivacy({ allowTags: false });
    await rejectsWith(rank(a, 27205, 878, { companions: [{ userId: friend.user.id }] }), 400, "friend turned tags off");
    assert.equal(await rowCount("title_entries", "user_id", a.user.id), 0, "a refused tag saves nothing");
  });
});

describe("friends' rankings", () => {
  test("activity feed shows friends only, and friends' scores on a title", async () => {
    const me = await newPerson();
    const f1 = await newPerson("Friend_One");
    const f2 = await newPerson("Friend_Two");
    const stranger = await newPerson();
    await befriend(me, f1);
    await befriend(me, f2);
    await rank(f1, 27205, 878, { score: 9 });
    await rank(f2, 27205, 878, { score: 6 });
    await rank(stranger, 27205, 878, { score: 10 });
    await f2.api.watchlist.add({ kind: "movie", tmdbId: 603 });
    await f2.api.account.updatePrivacy({ shareWatchlist: true });

    const items = (await me.api.friends.activity()).items;
    assert.deepEqual(new Set(items.map((i) => i.user.username)), new Set(["Friend_One", "Friend_Two"]));
    const on = await me.api.friends.onTitle("movie", 27205);
    assert.deepEqual(on.rankings.map((r) => r.user.username), ["Friend_One", "Friend_Two"], "highest score first");
    assert.equal(on.average, 7.5);
    assert.deepEqual((await me.api.friends.onTitle("movie", 603)).wantToWatch.map((u) => u.username), ["Friend_Two"]);

    await f1.api.account.updatePrivacy({ profileVisibility: "private" });
    assert.deepEqual((await me.api.friends.onTitle("movie", 27205)).rankings.map((r) => r.user.username), ["Friend_Two"], "only-me hides scores");
    assert.ok(!(await me.api.friends.activity()).items.some((i) => i.user.username === "Friend_One"), "and activity");
  });

  test("taste match compares titles you both ranked", async () => {
    const me = await newPerson();
    const f = await newPerson();
    await befriend(me, f);
    for (const [id, g] of [
      [27205, 878],
      [603, 878],
      [438631, 878],
    ] as const) {
      await me.api.entries.create({ mediaType: "movie", tmdbId: id, genreId: g, tier: "liked", aboveEntryId: null });
      await f.api.entries.create({ mediaType: "movie", tmdbId: id, genreId: g, tier: "liked", aboveEntryId: null });
    }
    await f.api.entries.create({ mediaType: "movie", tmdbId: 129, genreId: 16, tier: "liked", aboveEntryId: null });
    const cmp = await me.api.users.compare(f.user.username);
    assert.equal(cmp.both.length, 3);
    assert.equal(typeof cmp.match, "number");
    assert.deepEqual(cmp.theyLoved.map((e) => e.title.tmdbId), [129]);
    await rejectsWith(me.api.users.compare(me.user.username), 400, "comparing with yourself");
  });
});
