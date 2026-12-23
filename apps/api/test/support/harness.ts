/**
 * Runs the whole API in-process against a throwaway local Postgres and a fake
 * Supabase Auth, and gives each test person their own typed client (the same
 * @encore/shared client the iOS app uses).
 *
 * Needs TEST_DATABASE_URL: an empty local Postgres 15+ database. It is wiped
 * first, so this refuses anything that looks like Supabase. Nothing here reaches
 * the internet: TMDB falls back to the demo catalog, and every other outside
 * call fails fast the way it would offline.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createApiClient, type ApiClient, type ApiError, type User } from "@encore/shared";
import postgres from "postgres";
import { createFakeSupabase } from "./fake-supabase";

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("Set TEST_DATABASE_URL to an empty local Postgres database (it gets wiped).");
if (/supabase\.(co|com)|pooler/.test(url)) throw new Error("TEST_DATABASE_URL points at Supabase. Use a throwaway local database.");

const SUPABASE_URL = "http://fake-supabase.test";
const API_URL = "http://encore-api.test";
const SECRET = "sb_secret_test_only";

// The API reads its settings when first imported, so these go in before it loads.
Object.assign(process.env, {
  NODE_ENV: "test",
  DATABASE_URL: url,
  DATABASE_POOL_SIZE: "4",
  SUPABASE_URL,
  SUPABASE_SECRET_KEY: SECRET,
  TRUST_PROXY: "1",
  MIGRATIONS_DIR: new URL("../../drizzle", import.meta.url).pathname,
});
for (const key of ["TMDB_API_KEY", "TMDB_READ_TOKEN", "SETLISTFM_API_KEY", "GOOGLE_BOOKS_API_KEY"]) delete process.env[key];

/** Direct database access, for checking what the API really stored or deleted. */
export const sql = postgres(url, { max: 2, onnotice: () => {} });

await sql.unsafe(`
  drop schema if exists public, private, auth, drizzle cascade;
  create schema public;
  do $$ begin create role anon nologin; exception when duplicate_object then null; end $$;
  do $$ begin create role authenticated nologin; exception when duplicate_object then null; end $$;
  do $$ begin create role service_role nologin bypassrls; exception when duplicate_object then null; end $$;
  create schema auth;
  create table auth.users (
    id uuid primary key default gen_random_uuid(), email varchar(255), phone text unique, raw_user_meta_data jsonb,
    encrypted_password text, email_confirmed_at timestamptz, phone_confirmed_at timestamptz, last_sign_in_at timestamptz,
    created_at timestamptz default now(), updated_at timestamptz default now());
  create table auth.sessions (id uuid primary key, user_id uuid not null references auth.users(id) on delete cascade);
  create function auth.uid() returns uuid language sql stable as $$
    select nullif(current_setting('request.jwt.claims', true)::jsonb ->> 'sub', '')::uuid $$;
  grant usage on schema auth to anon, authenticated;
  grant execute on function auth.uid() to anon, authenticated;
  grant usage on schema public to anon, authenticated;
`);

export const fakeSupabase = await createFakeSupabase(sql, SUPABASE_URL, SECRET);

/** Hosts the API tried to reach outside this machine (all refused). */
export const outsideCalls: string[] = [];
let api: { fetch: (req: Request) => Response | Promise<Response> } | null = null;
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const req = new Request(input, init);
  const { origin, host } = new URL(req.url);
  if (origin === SUPABASE_URL) return fakeSupabase.handle(req);
  if (origin === API_URL && api) return api.fetch(req);
  outsideCalls.push(host);
  throw new TypeError(`fetch failed: ${host} is offline in tests`);
}) as typeof fetch;

const { migrateDatabase } = await import("../../src/db/migrate");
await migrateDatabase();
const { app } = await import("../../src/app");
api = app;

/** Emails the API "sent" (password reset codes, security notices). */
export const sentMail: { to: string; subject: string; text: string }[] = [];
const { setMailer } = await import("../../src/lib/mailer");
setMailer({ send: async (mail) => void sentMail.push(mail) });

/** A client with no one signed in, from its own address so rate limits don't spill between tests. */
export function anonymousClient(ip = randomIp()) {
  return createApiClient({ baseUrl: API_URL, fetch: withIp(ip), timeoutMs: 30_000 });
}

function randomIp() {
  return `10.${(Math.random() * 255) | 0}.${(Math.random() * 255) | 0}.${(Math.random() * 255) | 0}`;
}

function withIp(ip: string): typeof fetch {
  return (input, init) => {
    const headers = new Headers(init?.headers);
    headers.set("X-Forwarded-For", ip);
    return globalThis.fetch(input, { ...init, headers });
  };
}

export interface TestPerson {
  api: ApiClient;
  user: User;
  email: string;
  password: string;
  token: string;
  /** Another device signing in to the same account. */
  signInAgain: () => Promise<{ api: ApiClient; token: string }>;
}

let counter = 0;

/** Signs up a new person through the API (the way the app does) and returns their signed-in client. */
export async function newPerson(name?: string, extra: { displayName?: string; country?: string } = {}): Promise<TestPerson> {
  const username = name ?? `user_${++counter}_${Math.random().toString(36).slice(2, 6)}`;
  const email = `${username.toLowerCase()}@example.test`;
  const password = "correct-horse-battery";
  const ip = randomIp();
  let token: string | null = null;
  const client = createApiClient({ baseUrl: API_URL, fetch: withIp(ip), getToken: () => token, timeoutMs: 30_000 });
  const res = await client.auth.register({ email, username, password, ...extra });
  token = res.token;
  const person: TestPerson = {
    api: client,
    user: res.user,
    email,
    password,
    get token() {
      return token!;
    },
    set token(t: string) {
      token = t;
    },
    signInAgain: async () => {
      let other: string | null = null;
      const second = createApiClient({ baseUrl: API_URL, fetch: withIp(randomIp()), getToken: () => other, timeoutMs: 30_000 });
      other = (await second.auth.login({ login: username, password: person.password })).token;
      return { api: second, token: other };
    },
  };
  return person;
}

/** Fails unless the promise rejects with this HTTP status. Returns the error message. */
export async function rejectsWith(promise: Promise<unknown>, status: number, what?: string): Promise<string> {
  try {
    await promise;
  } catch (err) {
    const e = err as ApiError;
    assert.equal(e.status, status, `${what ?? "request"}: expected ${status}, got ${e.status} (${e.message})`);
    return e.message;
  }
  assert.fail(`${what ?? "request"}: expected HTTP ${status}, but it succeeded`);
}

/** Row count for a table, optionally filtered by a user id column. */
export async function rowCount(table: string, column?: string, value?: string): Promise<number> {
  const [row] = column
    ? await sql.unsafe(`select count(*)::int as n from ${table} where ${column} = $1`, [value!])
    : await sql.unsafe(`select count(*)::int as n from ${table}`);
  return row.n as number;
}

/** Closes the database connections so the test process can exit. */
export async function closeHarness() {
  const { database } = await import("../../src/db/client");
  await database.close();
  await sql.end();
}
