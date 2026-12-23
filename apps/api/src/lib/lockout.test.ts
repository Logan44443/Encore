import assert from "node:assert/strict";
import { test } from "node:test";
import { Lockout } from "./lockout";

const MIN = 60_000;

test("5 failures lock for the full 15 minutes from the 5th", () => {
  const lock = new Lockout(5, 15 * MIN);
  const t0 = 1_000_000;
  for (let i = 0; i < 4; i++) assert.equal(lock.fail("a", t0 + i * 3 * MIN), 0);
  // 5th failure 12 minutes after the first still counts, and the lock runs 15 minutes from it.
  assert.equal(lock.fail("a", t0 + 12 * MIN), 15 * 60);
  assert.equal(lock.wait("a", t0 + 12 * MIN), 15 * 60);
  assert.equal(lock.wait("a", t0 + 26 * MIN), 60);
  assert.equal(lock.wait("a", t0 + 27 * MIN), 0, "unlocked after 15 minutes");
  assert.equal(lock.wait("b", t0), 0, "other keys unaffected");
});

test("after a lock ends, it takes 5 new failures to lock again", () => {
  const lock = new Lockout(5, 15 * MIN);
  for (let i = 0; i < 5; i++) lock.fail("a", 0);
  for (let i = 0; i < 4; i++) assert.equal(lock.fail("a", 16 * MIN), 0);
  assert.equal(lock.wait("a", 16 * MIN), 0);
  assert.equal(lock.fail("a", 16 * MIN), 15 * 60);
});

test("failures older than 15 minutes are forgotten", () => {
  const lock = new Lockout(5, 15 * MIN);
  for (let i = 0; i < 4; i++) lock.fail("a", 0);
  assert.equal(lock.fail("a", 15 * MIN), 0, "a fresh count, not the 5th");
});

test("reset clears failures and a lock", () => {
  const lock = new Lockout(5, 15 * MIN);
  for (let i = 0; i < 4; i++) lock.fail("a", 0);
  lock.reset("a");
  assert.equal(lock.fail("a", 0), 0);
  for (let i = 0; i < 4; i++) lock.fail("a", 0);
  assert.ok(lock.wait("a", 0) > 0);
  lock.reset("a");
  assert.equal(lock.wait("a", 0), 0);
});
