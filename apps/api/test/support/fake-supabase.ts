/**
 * A stand-in for Supabase Auth (GoTrue), just the parts the API calls, backed
 * by the test database's auth.users and auth.sessions tables so the database's
 * sign-up trigger and cascades run for real. Tokens are ES256 JWTs with a
 * published key, like a Supabase project with asymmetric signing keys, so the
 * API verifies them locally (getClaims) without asking this server.
 *
 * Never talks to the real Supabase: the harness routes the API's Supabase URL here.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { Hono, type Context } from "hono";
import type postgres from "postgres";

const enc = (s: string | Uint8Array) => Buffer.from(s).toString("base64url");
const hashPassword = (password: string) => createHash("sha256").update(`fake-gotrue:${password}`).digest("hex");

export interface FakeSupabase {
  url: string;
  secretKey: string;
  handle: (req: Request) => Promise<Response>;
  /** Signs a token as if Supabase issued it (for tests of expired or forged tokens). */
  sign: (payload: Record<string, unknown>) => Promise<string>;
}

export async function createFakeSupabase(sql: postgres.Sql, url: string, secretKey: string): Promise<FakeSupabase> {
  const keys = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const kid = randomUUID();
  const publicJwk = { ...(await crypto.subtle.exportKey("jwk", keys.publicKey)), kid, alg: "ES256", use: "sig" };
  const refreshTokens = new Map<string, { sessionId: string; userId: string }>();

  async function sign(payload: Record<string, unknown>) {
    const head = enc(JSON.stringify({ alg: "ES256", kid, typ: "JWT" }));
    const body = enc(JSON.stringify(payload));
    const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, keys.privateKey, Buffer.from(`${head}.${body}`));
    return `${head}.${body}.${enc(new Uint8Array(sig))}`;
  }

  async function verify(token: string): Promise<Record<string, unknown> | null> {
    const [head, body, sig] = token.split(".");
    if (!head || !body || !sig) return null;
    const ok = await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      keys.publicKey,
      Buffer.from(sig, "base64url"),
      Buffer.from(`${head}.${body}`),
    );
    if (!ok) return null;
    const claims = JSON.parse(Buffer.from(body, "base64url").toString()) as Record<string, unknown>;
    if (typeof claims.exp === "number" && claims.exp * 1000 < Date.now()) return null;
    return claims;
  }

  const fail = (c: Context, status: number, code: string, msg: string) =>
    c.json({ code, error_code: code, msg }, status as 400);

  type UserRow = { id: string; email: string; raw_user_meta_data: unknown; created_at: Date };
  const userJson = (u: UserRow) => ({
    id: u.id,
    aud: "authenticated",
    role: "authenticated",
    email: u.email,
    user_metadata: u.raw_user_meta_data ?? {},
    app_metadata: { provider: "email" },
    created_at: new Date(u.created_at).toISOString(),
  });

  async function newSession(user: UserRow) {
    const sessionId = randomUUID();
    await sql`insert into auth.sessions (id, user_id) values (${sessionId}, ${user.id})`;
    const now = Math.floor(Date.now() / 1000);
    const access = await sign({
      sub: user.id,
      role: "authenticated",
      aud: "authenticated",
      email: user.email,
      session_id: sessionId,
      iat: now,
      exp: now + 3600,
    });
    const refresh = randomBytes(16).toString("hex");
    refreshTokens.set(refresh, { sessionId, userId: user.id });
    return {
      access_token: access,
      refresh_token: refresh,
      token_type: "bearer",
      expires_in: 3600,
      expires_at: now + 3600,
      user: userJson(user),
    };
  }

  /** The caller's claims, if their token is good and their session still exists. */
  async function caller(c: Context) {
    const token = c.req.header("Authorization")?.replace(/^Bearer /, "") ?? "";
    const claims = await verify(token);
    if (!claims) return null;
    const [live] = await sql`select 1 from auth.sessions where id = ${claims.session_id as string}`;
    return live ? (claims as { sub: string; session_id: string }) : null;
  }

  const app = new Hono().basePath("/auth/v1");
  app.use(async (c, next) => {
    if (c.req.header("apikey") !== secretKey) return fail(c, 401, "no_api_key", "Invalid API key");
    await next();
    c.header("X-Supabase-Api-Version", "2024-01-01");
  });

  app.get("/.well-known/jwks.json", (c) => c.json({ keys: [publicJwk] }));

  app.post("/admin/users", async (c) => {
    const body = await c.req.json<{ email: string; password: string; user_metadata?: unknown }>();
    const email = body.email.toLowerCase();
    const [taken] = await sql`select 1 from auth.users where email = ${email}`;
    if (taken) return fail(c, 422, "email_exists", "A user with this email address has already been registered");
    try {
      const [user] = await sql<UserRow[]>`
        insert into auth.users (email, encrypted_password, raw_user_meta_data, email_confirmed_at)
        values (${email}, ${hashPassword(body.password)}, ${sql.json((body.user_metadata ?? {}) as postgres.JSONValue)}, now())
        returning id, email, raw_user_meta_data, created_at`;
      return c.json(userJson(user));
    } catch {
      // What Supabase says when a trigger on auth.users refuses the row.
      return fail(c, 500, "unexpected_failure", "Database error creating new user");
    }
  });

  app.put("/admin/users/:id", async (c) => {
    const id = c.req.param("id");
    const body = await c.req.json<{ password?: string; email?: string }>();
    if (body.email) await sql`update auth.users set email = ${body.email.toLowerCase()}, updated_at = now() where id = ${id}`;
    if (body.password) {
      await sql`update auth.users set encrypted_password = ${hashPassword(body.password)}, updated_at = now() where id = ${id}`;
      // A password set by the admin API ends every session the account has.
      await sql`delete from auth.sessions where user_id = ${id}`;
    }
    const [user] = await sql<UserRow[]>`select id, email, raw_user_meta_data, created_at from auth.users where id = ${id}`;
    if (!user) return fail(c, 404, "user_not_found", "User not found");
    return c.json(userJson(user));
  });

  app.delete("/admin/users/:id", async (c) => {
    const [user] = await sql<UserRow[]>`delete from auth.users where id = ${c.req.param("id")} returning id, email, raw_user_meta_data, created_at`;
    if (!user) return fail(c, 404, "user_not_found", "User not found");
    return c.json(userJson(user));
  });

  app.post("/token", async (c) => {
    const grant = c.req.query("grant_type");
    if (grant === "password") {
      const { email, password } = await c.req.json<{ email: string; password: string }>();
      const [user] = await sql<(UserRow & { encrypted_password: string })[]>`
        select id, email, raw_user_meta_data, created_at, encrypted_password from auth.users where email = ${email.toLowerCase()}`;
      if (!user || user.encrypted_password !== hashPassword(password)) {
        return fail(c, 400, "invalid_credentials", "Invalid login credentials");
      }
      return c.json(await newSession(user));
    }
    if (grant === "refresh_token") {
      const { refresh_token } = await c.req.json<{ refresh_token: string }>();
      const held = refreshTokens.get(refresh_token);
      refreshTokens.delete(refresh_token);
      const [live] = held ? await sql`delete from auth.sessions where id = ${held.sessionId} returning id` : [];
      if (!held || !live) return fail(c, 400, "refresh_token_not_found", "Invalid Refresh Token: Refresh Token Not Found");
      const [user] = await sql<UserRow[]>`select id, email, raw_user_meta_data, created_at from auth.users where id = ${held.userId}`;
      return c.json(await newSession(user));
    }
    return fail(c, 400, "validation_failed", "Unsupported grant type");
  });

  app.get("/user", async (c) => {
    const who = await caller(c);
    if (!who) return fail(c, 403, "session_not_found", "Session from session_id claim in JWT does not exist");
    const [user] = await sql<UserRow[]>`select id, email, raw_user_meta_data, created_at from auth.users where id = ${who.sub}`;
    if (!user) return fail(c, 403, "user_not_found", "User from sub claim in JWT does not exist");
    return c.json(userJson(user));
  });

  /** A signed-in person changing their own password: this session stays, the others end. */
  app.put("/user", async (c) => {
    const who = await caller(c);
    if (!who) return fail(c, 403, "session_not_found", "Session from session_id claim in JWT does not exist");
    const { password } = await c.req.json<{ password?: string }>();
    if (password) {
      const [user] = await sql`select encrypted_password from auth.users where id = ${who.sub}`;
      if (user.encrypted_password === hashPassword(password)) {
        return fail(c, 422, "same_password", "New password should be different from the old password.");
      }
      await sql`update auth.users set encrypted_password = ${hashPassword(password)}, updated_at = now() where id = ${who.sub}`;
      await sql`delete from auth.sessions where user_id = ${who.sub} and id <> ${who.session_id}`;
    }
    const [user] = await sql<UserRow[]>`select id, email, raw_user_meta_data, created_at from auth.users where id = ${who.sub}`;
    return c.json(userJson(user));
  });

  /** Ends this session (local), every session (global), or every session but this one (others). */
  app.post("/logout", async (c) => {
    const who = await caller(c);
    if (!who) return fail(c, 403, "session_not_found", "Session from session_id claim in JWT does not exist");
    const scope = c.req.query("scope") ?? "global";
    if (scope === "local") await sql`delete from auth.sessions where id = ${who.session_id}`;
    else if (scope === "others") await sql`delete from auth.sessions where user_id = ${who.sub} and id <> ${who.session_id}`;
    else await sql`delete from auth.sessions where user_id = ${who.sub}`;
    return c.body(null, 204);
  });

  app.all("*", (c) => fail(c, 404, "not_found", `The fake Supabase doesn't do ${c.req.method} ${c.req.path}`));

  return { url, secretKey, handle: (req) => Promise.resolve(app.fetch(req)), sign };
}
