import { Hono } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import { COOKIE_NAME, SESSION_SECONDS, makeToken, passwordMatches, tokenValid } from "./auth";
import { BUILTIN_TAGS, MERGE_FIELDS, cleanFields, isEmptyField, tagKey, toItem, type Clean } from "./items";
// Only `version` is bundled (named JSON import); bump it in package.json for each release.
import { version } from "../package.json";

type Env = {
  DB: D1Database;
  PHOTOS: R2Bucket;
  ASSETS: Fetcher;
  SITE_PASSWORD: string;
  LOGIN_LIMIT?: RateLimit; // optional: without it, logins are only slowed down, not capped
};

const app = new Hono<{ Bindings: Env }>();

// Paths reachable without logging in.
// The asset server serves login.html at /login (it redirects /login.html there).
const PUBLIC = new Set(["/login", "/login.html", "/login.js", "/style.css", "/api/login", "/favicon.svg"]);
const MAX_PHOTO_BYTES = 8 * 1024 * 1024;
const IMAGE_TYPES: Record<string, string> = { "image/jpeg": "jpg", "image/webp": "webp" };
const MIN_PASSWORD_LENGTH = 12;

// Scripts and styles only from this site (+ Google Fonts); no framing, no inline scripts.
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' https://fonts.googleapis.com 'unsafe-inline'", // inline style attributes for colour swatches
  "font-src https://fonts.gstatic.com",
  "img-src 'self' blob: data:",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

// Background removal runs in a Web Worker (public/vendor/bg-worker.js) that gets its own policy, so the page
// keeps the strict one above. The bundled library needs 'unsafe-eval' (ndarray builds functions from strings) and
// 'wasm-unsafe-eval', imports its runtime from blob: URLs it creates itself, and downloads its model from staticimgly.com.
const BG_WORKER = "/vendor/bg-worker.js";
const WORKER_CSP = [
  "default-src 'none'",
  "script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval' blob:",
  "connect-src 'self' blob: https://staticimgly.com",
].join("; ");

app.use("*", async (c, next) => {
  await next();
  const h = c.res.headers;
  h.set("Content-Security-Policy", new URL(c.req.url).pathname === BG_WORKER ? WORKER_CSP : CSP);
  h.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  h.set("X-Content-Type-Options", "nosniff");
  h.set("Referrer-Policy", "same-origin");
  h.set("X-Frame-Options", "DENY");
  h.set("X-Robots-Tag", "noindex, nofollow");
  h.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  if (new URL(c.req.url).pathname.startsWith("/api/")) h.set("Cache-Control", "no-store");
});

/** The site refuses to work with a missing or weak password rather than run unprotected. */
function passwordProblem(env: Env): string | null {
  if (!env.SITE_PASSWORD) return "SITE_PASSWORD secret is not set.";
  if (env.SITE_PASSWORD.length < MIN_PASSWORD_LENGTH)
    return `SITE_PASSWORD is too short: use at least ${MIN_PASSWORD_LENGTH} characters.`;
  return null;
}

// ---- cross-site write protection ----------------------------------------------
// The cookie is SameSite=Lax already; this also rejects writes whose Origin is another site.
app.use("*", async (c, next) => {
  if (c.req.method === "GET" || c.req.method === "HEAD") return next();
  const origin = c.req.header("Origin");
  if (origin && origin !== new URL(c.req.url).origin) return c.json({ error: "Cross-site request blocked" }, 403);
  return next();
});

// ---- auth gate ---------------------------------------------------------------
app.use("*", async (c, next) => {
  const path = new URL(c.req.url).pathname;
  if (PUBLIC.has(path)) return next();
  const problem = passwordProblem(c.env);
  if (problem) return c.text(problem, 500);
  if (await tokenValid(c.env.SITE_PASSWORD, getCookie(c, COOKIE_NAME))) return next();
  if (path.startsWith("/api/") || path.startsWith("/img/")) return c.json({ error: "Not logged in" }, 401);
  return c.redirect("/login");
});

app.post("/api/login", async (c) => {
  const problem = passwordProblem(c.env);
  if (problem) return c.json({ error: problem }, 500);
  if (c.env.LOGIN_LIMIT) {
    const ip = c.req.header("CF-Connecting-IP") ?? "unknown";
    const { success } = await c.env.LOGIN_LIMIT.limit({ key: "login:" + ip });
    if (!success) return c.json({ error: "Too many attempts. Wait a minute and try again." }, 429);
  }
  const body = await c.req.json<{ password?: unknown }>().catch(() => ({}) as { password?: unknown });
  const given = typeof body.password === "string" ? body.password : "";
  if (!(await passwordMatches(given, c.env.SITE_PASSWORD))) {
    await new Promise((r) => setTimeout(r, 600)); // slow down guessing a little
    return c.json({ error: "Wrong password" }, 401);
  }
  setCookie(c, COOKIE_NAME, await makeToken(c.env.SITE_PASSWORD), {
    httpOnly: true,
    secure: true,
    sameSite: "Lax",
    path: "/",
    maxAge: SESSION_SECONDS,
  });
  return c.json({ ok: true });
});

app.post("/api/logout", (c) => {
  deleteCookie(c, COOKIE_NAME, { path: "/", secure: true });
  return c.json({ ok: true });
});

// ---- items -------------------------------------------------------------------
async function loadItem(db: D1Database, id: number) {
  const row = await db.prepare("SELECT * FROM items WHERE id = ?").bind(id).first();
  if (!row) return null;
  const [photos, dups] = await db.batch([
    db.prepare("SELECT * FROM photos WHERE item_id = ? ORDER BY position, created_at").bind(id),
    db.prepare("SELECT id FROM items WHERE duplicate_of = ? ORDER BY id").bind(id),
  ]);
  return { ...toItem(row, photos.results as Record<string, unknown>[]), merged_from: dups.results.map((d) => (d as { id: number }).id) };
}

function itemId(raw: string): number | null {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

/** Rejects a sold_on value that is not a known channel, with a readable message instead of a foreign-key error. */
async function channelProblem(db: D1Database, body: Record<string, unknown>): Promise<string | null> {
  const v = body.sold_on;
  if (v === undefined || v === null || v === "") return null;
  const row = await db.prepare("SELECT 1 FROM channels WHERE id = ?").bind(String(v)).first();
  return row ? null : "Unknown sales channel";
}

/** Rejects listed_on entries that are not known channels. */
async function listedOnProblem(db: D1Database, body: Record<string, unknown>): Promise<string | null> {
  const v = body.listed_on;
  if (!Array.isArray(v) || !v.length) return null;
  const { results } = await db.prepare("SELECT id FROM channels").all<{ id: string }>();
  const known = new Set(results.map((r) => r.id));
  const bad = v.filter((x) => !known.has(String(x)));
  return bad.length ? `Unknown sales channel: ${bad.join(", ")}` : null;
}

/**
 * A tag that differs from an existing one only in case, spacing or punctuation is saved with the
 * existing spelling, so "Vintage", "vintage " and "VIN-TAGE" stay one tag.
 */
async function canonTags(db: D1Database, clean: Clean) {
  const i = clean.cols.indexOf("tags_json");
  if (i < 0) return;
  const tags = listOf(clean.vals[i]) as string[];
  if (!tags.length) return;
  const { results } = await db
    .prepare("SELECT DISTINCT j.value AS tag FROM items, json_each(CASE WHEN json_valid(items.tags_json) THEN items.tags_json ELSE '[]' END) j WHERE j.type = 'text'")
    .all<{ tag: string }>();
  const known = new Map<string, string>();
  for (const t of [...BUILTIN_TAGS, ...results.map((r) => r.tag)]) if (!known.has(tagKey(t))) known.set(tagKey(t), t);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of tags) {
    const c = known.get(tagKey(t)) ?? t;
    if (seen.has(c)) continue;
    seen.add(c);
    out.push(c);
  }
  clean.vals[i] = JSON.stringify(out);
}

const NOW_SQL = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";
const today = () => new Date().toISOString().slice(0, 10);
const listOf = (raw: unknown): string[] => {
  try {
    const v = JSON.parse(String(raw ?? "[]"));
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
};

/** Put `col = val` into a cleaned field set, replacing what the client sent for it. */
function force(clean: Clean, col: string, val: string | number | null) {
  const i = clean.cols.indexOf(col);
  if (i >= 0) clean.vals[i] = val;
  else {
    clean.cols.push(col);
    clean.vals.push(val);
  }
}

type Current = { status: string; listed_on_json: string; listed_at: string | null };

/**
 * Status rules for a save. Listed follows "Listed on": the first channel ticked lists the item
 * (listed_at defaults to today), unticking the last one sends it back to Review. Picking New,
 * Review or Kept by hand delists it. Sold only changes through /sell and /unsell.
 * Returns an error message, or null after adjusting `clean`.
 */
function applyStatusRules(clean: Clean, body: Record<string, unknown>, cur: Current | null): string | null {
  if (body.status === "listed") return "To list an item, tick where it is listed in “Listed on”";
  if (body.status === "sold") return "Use the Sold dialog to mark an item sold";
  const was = cur?.status ?? "new";
  const asked = typeof body.status === "string" ? body.status : undefined;
  if (was === "sold") {
    if (asked !== undefined && asked !== "sold") return "Undo the sale first";
    return null; // a sold item keeps its "Listed on" as a record; no status change
  }
  const listed = Array.isArray(body.listed_on) ? body.listed_on.map(String) : listOf(cur?.listed_on_json);
  let next = was;
  if (asked !== undefined) {
    next = asked;
    if (was === "listed" || listed.length) {
      // Picked by hand: the item comes off every channel.
      force(clean, "listed_on_json", "[]");
      force(clean, "listed_at", null);
    }
  } else if (listed.length) {
    next = "listed";
    if (was !== "listed" && !("listed_at" in body)) force(clean, "listed_at", today());
  } else if (was === "listed") {
    next = "review";
    force(clean, "listed_at", null);
  }
  if (next !== was || asked !== undefined) force(clean, "status", next);
  if (next !== was) force(clean, "status_changed_at", new Date().toISOString());
  // A new price or text on a listed item counts as dealing with it when it goes stale.
  if (next === "listed" && was === "listed" && ["list_price", "vinted_text"].some((k) => k in body))
    force(clean, "stale_checked_at", new Date().toISOString());
  return null;
}

app.get("/api/channels", async (c) => {
  const { results } = await c.env.DB.prepare("SELECT id, label FROM channels ORDER BY position, label").all();
  return c.json(results);
});

// The catalogue: items merged into another one as duplicates are left out.
app.get("/api/items", async (c) => {
  const [items, photos, dups] = await c.env.DB.batch([
    c.env.DB.prepare("SELECT * FROM items WHERE duplicate_of IS NULL ORDER BY id"),
    c.env.DB.prepare("SELECT * FROM photos ORDER BY item_id, position, created_at"),
    c.env.DB.prepare("SELECT id, duplicate_of FROM items WHERE duplicate_of IS NOT NULL ORDER BY id"),
  ]);
  const mergedFrom = new Map<unknown, number[]>();
  for (const d of dups.results as { id: number; duplicate_of: number }[])
    mergedFrom.set(d.duplicate_of, [...(mergedFrom.get(d.duplicate_of) ?? []), d.id]);
  const byItem = new Map<unknown, Record<string, unknown>[]>();
  for (const p of photos.results as Record<string, unknown>[]) {
    const list = byItem.get(p.item_id) ?? [];
    list.push(p);
    byItem.set(p.item_id, list);
  }
  return c.json(
    (items.results as Record<string, unknown>[]).map((r) => ({
      ...toItem(r, byItem.get(r.id) ?? []),
      merged_from: mergedFrom.get(r.id) ?? [],
    })),
  );
});

app.get("/api/items/:id", async (c) => {
  const id = itemId(c.req.param("id"));
  const item = id && (await loadItem(c.env.DB, id));
  return item ? c.json(item) : c.json({ error: "Not found" }, 404);
});

app.post("/api/items", async (c) => {
  const body = await c.req.json<Record<string, unknown>>().catch(() => ({}));
  const clean = cleanFields({ name: "New item", ...body });
  if (typeof clean === "string") return c.json({ error: clean }, 400);
  const badListed = await listedOnProblem(c.env.DB, body);
  if (badListed) return c.json({ error: badListed }, 400);
  const ruled = applyStatusRules(clean, body, null);
  if (ruled) return c.json({ error: ruled }, 400);
  await canonTags(c.env.DB, clean);
  force(clean, "status_changed_at", new Date().toISOString());
  const next = await c.env.DB.prepare("SELECT COALESCE(MAX(id), 0) + 1 AS id FROM items").first<{ id: number }>();
  const id = next!.id;
  const cols = ["id", ...clean.cols];
  await c.env.DB.prepare(`INSERT INTO items (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`)
    .bind(id, ...clean.vals)
    .run();
  return c.json(await loadItem(c.env.DB, id), 201);
});

// Save edited fields. The client sends `base_updated_at` (the version it edited);
// if someone saved in between, nothing is written and 409 is returned.
app.patch("/api/items/:id", async (c) => {
  const id = itemId(c.req.param("id"));
  if (!id) return c.json({ error: "Not found" }, 404);
  const body = await c.req.json<Record<string, unknown>>().catch(() => null);
  if (!body) return c.json({ error: "Expected JSON" }, 400);
  const clean = cleanFields(body);
  if (typeof clean === "string") return c.json({ error: clean }, 400);
  if (!clean.cols.length) return c.json({ error: "Nothing to change" }, 400);
  const badChannel = (await channelProblem(c.env.DB, body)) ?? (await listedOnProblem(c.env.DB, body));
  if (badChannel) return c.json({ error: badChannel }, 400);
  const cur = await c.env.DB.prepare("SELECT status, listed_on_json, listed_at FROM items WHERE id = ?")
    .bind(id)
    .first<Current>();
  if (!cur) return c.json({ error: "Not found" }, 404);
  const ruled = applyStatusRules(clean, body, cur);
  if (ruled) return c.json({ error: ruled }, 400);
  await canonTags(c.env.DB, clean);

  const set = clean.cols.map((col) => `${col} = ?`).join(", ");
  let sql = `UPDATE items SET ${set}, updated_at = ${NOW_SQL} WHERE id = ?`;
  const args: (string | number | null)[] = [...clean.vals, id];
  if (typeof body.base_updated_at === "string") {
    sql += " AND updated_at = ?";
    args.push(body.base_updated_at);
  }
  const res = await c.env.DB.prepare(sql).bind(...args).run();
  if (!res.meta.changes) {
    const current = await loadItem(c.env.DB, id);
    if (!current) return c.json({ error: "Not found" }, 404);
    return c.json({ error: "This item was changed on another device. Reload to see the latest.", current }, 409);
  }
  return c.json(await loadItem(c.env.DB, id));
});

app.post("/api/items/:id/sell", async (c) => {
  const id = itemId(c.req.param("id"));
  if (!id) return c.json({ error: "Not found" }, 404);
  const body = await c.req.json<Record<string, unknown>>().catch(() => ({}) as Record<string, unknown>);
  if (body.sold_on === undefined) {
    // Listed on exactly one channel: that is where it sold.
    const row = await c.env.DB.prepare("SELECT listed_on_json FROM items WHERE id = ?").bind(id).first<{ listed_on_json: string }>();
    const on = listOf(row?.listed_on_json);
    if (on.length === 1) body.sold_on = on[0];
  }
  const clean = cleanFields({
    interest: body.interest ?? "none",
    sold_at: body.sold_at ?? new Date().toISOString().slice(0, 10),
    sell_price: body.sell_price ?? null,
    sold_on: body.sold_on ?? null,
    ship_cost: body.ship_cost ?? null,
  });
  if (typeof clean === "string") return c.json({ error: clean }, 400);
  const badChannel = await channelProblem(c.env.DB, body);
  if (badChannel) return c.json({ error: badChannel }, 400);
  const [interest, soldAt, sellPrice, soldOn, shipCost] = clean.vals;
  const res = await c.env.DB.prepare(
    `UPDATE items SET
       prev_status = CASE WHEN status = 'sold' THEN prev_status ELSE status END,
       status_changed_at = CASE WHEN status = 'sold' THEN status_changed_at ELSE strftime('%Y-%m-%dT%H:%M:%fZ', 'now') END,
       status = 'sold', interest = ?, sold_at = ?, sell_price = ?, sold_on = ?, ship_cost = ?,
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     WHERE id = ?`,
  )
    .bind(interest, soldAt, sellPrice, soldOn, shipCost, id)
    .run();
  if (!res.meta.changes) return c.json({ error: "Not found" }, 404);
  return c.json(await loadItem(c.env.DB, id));
});

app.post("/api/items/:id/unsell", async (c) => {
  const id = itemId(c.req.param("id"));
  if (!id) return c.json({ error: "Not found" }, 404);
  await c.env.DB.prepare(
    `UPDATE items SET status = COALESCE(prev_status, CASE WHEN listed_on_json != '[]' THEN 'listed' ELSE 'review' END),
       prev_status = NULL, status_changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
       sold_at = NULL, sell_price = NULL, sold_on = NULL, ship_cost = NULL, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     WHERE id = ? AND status = 'sold'`,
  )
    .bind(id)
    .run();
  const item = await loadItem(c.env.DB, id);
  return item ? c.json(item) : c.json({ error: "Not found" }, 404);
});

// "Checked, leave it" on a stale listing: it leaves Needs attention for another stale period.
app.post("/api/items/:id/checked", async (c) => {
  const id = itemId(c.req.param("id"));
  if (!id) return c.json({ error: "Not found" }, 404);
  const res = await c.env.DB.prepare(
    `UPDATE items SET stale_checked_at = ${NOW_SQL}, updated_at = ${NOW_SQL} WHERE id = ? AND status = 'listed'`,
  )
    .bind(id)
    .run();
  if (!res.meta.changes) return c.json({ error: "Only a listed item can be marked as checked" }, 400);
  return c.json(await loadItem(c.env.DB, id));
});

// App settings. Only known keys, each with its own check.
const SETTINGS: Record<string, (v: unknown) => string | null> = {
  stale_days: (v) => {
    const n = Number(v);
    return Number.isInteger(n) && n >= 1 && n <= 365 ? String(n) : null;
  },
};
async function readSettings(db: D1Database) {
  const { results } = await db.prepare("SELECT key, value FROM settings").all<{ key: string; value: string }>();
  const out: Record<string, number> = {};
  for (const r of results) if (r.key in SETTINGS) out[r.key] = Number(r.value);
  return out;
}
app.get("/api/settings", async (c) => c.json(await readSettings(c.env.DB)));
app.put("/api/settings", async (c) => {
  const body = await c.req.json<Record<string, unknown>>().catch(() => null);
  if (!body || typeof body !== "object") return c.json({ error: "Expected JSON" }, 400);
  const writes: D1PreparedStatement[] = [];
  for (const [k, raw] of Object.entries(body)) {
    const check = SETTINGS[k];
    if (!check) return c.json({ error: `Unknown setting ${k}` }, 400);
    const v = check(raw);
    if (v === null) return c.json({ error: `${k} must be a whole number from 1 to 365` }, 400);
    writes.push(
      c.env.DB.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(k, v),
    );
  }
  if (writes.length) await c.env.DB.batch(writes);
  return c.json(await readSettings(c.env.DB));
});

// Delete an item for good: its row, its photo rows and every file it has in R2.
// D1 goes first, so a failed R2 delete leaves unused files behind instead of an item with broken photos.
app.delete("/api/items/:id", async (c) => {
  const id = itemId(c.req.param("id"));
  if (!id) return c.json({ error: "Not found" }, 404);
  const { results: photos } = await c.env.DB.prepare("SELECT r2_key, thumb_key, orig_key FROM photos WHERE item_id = ?")
    .bind(id)
    .all<{ r2_key: string; thumb_key: string; orig_key: string | null }>();
  const [, gone] = await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM photos WHERE item_id = ?").bind(id),
    c.env.DB.prepare("DELETE FROM items WHERE id = ?").bind(id),
  ]);
  if (!gone.meta.changes) return c.json({ error: "Not found" }, 404);

  // Keys from the photo rows, plus anything else under the item's folder (e.g. left over from a failed upload).
  // New items reuse the highest free id, so a clean folder keeps old files from showing up under a new item.
  const keys = new Set(photos.flatMap((p) => [p.r2_key, p.thumb_key, p.orig_key].filter((k): k is string => !!k)));
  let cursor: string | undefined;
  do {
    const page = await c.env.PHOTOS.list({ prefix: `items/${id}/`, cursor });
    for (const o of page.objects) keys.add(o.key);
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  const all = [...keys];
  for (let i = 0; i < all.length; i += 1000) await c.env.PHOTOS.delete(all.slice(i, i + 1000));
  return c.json({ ok: true, id, files: all.length });
});

// Merge a duplicate into this item (the main one). Body: { from: <duplicate id>, fields: {...}, base_updated_at? }.
// `fields` are values the user chose to copy from the duplicate; each must go into a field that is empty on main.
// The duplicate's photos (R2 files and rows) move to main, after main's own. The duplicate stays as a record
// with duplicate_of = main and drops out of the catalogue. Files are copied first and the old ones deleted last,
// so a failure part-way leaves spare files, never photo rows that point at missing files.
app.post("/api/items/:id/merge", async (c) => {
  const into = itemId(c.req.param("id"));
  if (!into) return c.json({ error: "Not found" }, 404);
  const body = await c.req.json<Record<string, unknown>>().catch(() => null);
  if (!body) return c.json({ error: "Expected JSON" }, 400);
  const from = itemId(String(body.from ?? ""));
  if (!from) return c.json({ error: "Pick the duplicate item" }, 400);
  if (from === into) return c.json({ error: "An item cannot be merged into itself" }, 400);
  const [mainRow, dupRow] = await Promise.all(
    [into, from].map((id) => c.env.DB.prepare("SELECT * FROM items WHERE id = ?").bind(id).first<Record<string, unknown>>()),
  );
  if (!mainRow) return c.json({ error: `Item #${into} not found` }, 404);
  if (!dupRow) return c.json({ error: `Item #${from} not found` }, 404);
  if (mainRow.duplicate_of != null) return c.json({ error: `#${into} is already merged into #${mainRow.duplicate_of}` }, 400);
  if (dupRow.duplicate_of != null) return c.json({ error: `#${from} is already merged into #${dupRow.duplicate_of}` }, 400);
  if (dupRow.status === "sold")
    return c.json({ error: `#${from} is sold. Keep the sold one as the main item, or undo its sale first.` }, 400);
  if (typeof body.base_updated_at === "string" && body.base_updated_at !== mainRow.updated_at)
    return c.json({ error: "This item was changed on another device. Reload to see the latest." }, 409);

  const fields = (body.fields && typeof body.fields === "object" ? body.fields : {}) as Record<string, unknown>;
  for (const k of Object.keys(fields)) {
    if (!(MERGE_FIELDS as readonly string[]).includes(k)) return c.json({ error: `${k} cannot be copied in a merge` }, 400);
    if (!isEmptyField(k, mainRow)) return c.json({ error: `${k} is already filled on #${into}` }, 400);
  }
  if ("listed_at" in fields && !("listed_on" in fields)) return c.json({ error: "listed_at is copied only with listed_on" }, 400);
  const clean = cleanFields(fields);
  if (typeof clean === "string") return c.json({ error: clean }, 400);
  const badListed = await listedOnProblem(c.env.DB, fields);
  if (badListed) return c.json({ error: badListed }, 400);
  if (clean.cols.length) {
    const ruled = applyStatusRules(clean, fields, mainRow as unknown as Current);
    if (ruled) return c.json({ error: ruled }, 400);
  }

  const { results: photos } = await c.env.DB.prepare(
    "SELECT id, r2_key, thumb_key, orig_key FROM photos WHERE item_id = ? ORDER BY position, created_at",
  )
    .bind(from)
    .all<{ id: string; r2_key: string; thumb_key: string; orig_key: string | null }>();
  const moveKey = (k: string) =>
    k.startsWith(`items/${from}/`) ? `items/${into}/` + k.slice(`items/${from}/`.length) : `items/${into}/` + k.split("/").pop();
  const moves = photos.flatMap((p) => [p.r2_key, p.thumb_key, p.orig_key].filter((k): k is string => !!k).map((k) => [k, moveKey(k)]));
  for (const [oldKey, newKey] of moves) {
    const obj = await c.env.PHOTOS.get(oldKey);
    if (!obj) continue; // a missing file stays missing; the row still moves
    await c.env.PHOTOS.put(newKey, obj.body, { httpMetadata: obj.httpMetadata });
  }

  const db = c.env.DB;
  const writes: D1PreparedStatement[] = [];
  if (clean.cols.length)
    writes.push(
      db.prepare(`UPDATE items SET ${clean.cols.map((col) => `${col} = ?`).join(", ")}, updated_at = ${NOW_SQL} WHERE id = ?`)
        .bind(...clean.vals, into),
    );
  else writes.push(db.prepare(`UPDATE items SET updated_at = ${NOW_SQL} WHERE id = ?`).bind(into));
  photos.forEach((p, i) =>
    writes.push(
      db.prepare(
        `UPDATE photos SET item_id = ?, r2_key = ?, thumb_key = ?, orig_key = ?,
           position = (SELECT COALESCE(MAX(position), -1) + 1 FROM photos WHERE item_id = ?)
         WHERE id = ?`,
      ).bind(into, moveKey(p.r2_key), moveKey(p.thumb_key), p.orig_key ? moveKey(p.orig_key) : null, into, p.id),
    ),
  );
  writes.push(
    db.prepare(`UPDATE items SET duplicate_of = ?, merged_at = ${NOW_SQL}, updated_at = ${NOW_SQL} WHERE id = ?`).bind(into, from),
    // Items that were merged into the duplicate earlier now point at main.
    db.prepare("UPDATE items SET duplicate_of = ? WHERE duplicate_of = ?").bind(into, from),
  );
  await db.batch(writes);

  const old = moves.map(([k]) => k);
  for (let i = 0; i < old.length; i += 1000) await c.env.PHOTOS.delete(old.slice(i, i + 1000));
  return c.json({ item: await loadItem(db, into), from, photos: photos.length });
});

// ---- photos ------------------------------------------------------------------
// The browser resizes photos before upload (full ~1600px + thumbnail), so the Worker only stores them.
// With a white background, the browser also sends "orig": the same photo before the background was removed.
app.post("/api/items/:id/photos", async (c) => {
  const id = itemId(c.req.param("id"));
  if (!id) return c.json({ error: "Not found" }, 404);
  const exists = await c.env.DB.prepare("SELECT 1 FROM items WHERE id = ?").bind(id).first();
  if (!exists) return c.json({ error: "Not found" }, 404);

  const form = await c.req.formData().catch(() => null);
  const full = form?.get("full");
  const thumb = form?.get("thumb");
  const orig = form?.get("orig");
  if (!(full instanceof File) || !(thumb instanceof File)) return c.json({ error: "Expected full and thumb files" }, 400);
  if (orig != null && !(orig instanceof File)) return c.json({ error: "Expected orig to be a file" }, 400);
  for (const f of orig ? [full, thumb, orig] : [full, thumb]) {
    if (!IMAGE_TYPES[f.type]) return c.json({ error: "Photos must be JPEG or WebP" }, 400);
    if (f.size > MAX_PHOTO_BYTES) return c.json({ error: "Photo is too large" }, 400);
  }

  const pid = crypto.randomUUID();
  const fullKey = `items/${id}/${pid}.${IMAGE_TYPES[full.type]}`;
  const thumbKey = `items/${id}/${pid}-t.${IMAGE_TYPES[thumb.type]}`;
  const origKey = orig ? `items/${id}/${pid}-o.${IMAGE_TYPES[orig.type]}` : null;
  await Promise.all([
    c.env.PHOTOS.put(fullKey, full.stream(), { httpMetadata: { contentType: full.type } }),
    c.env.PHOTOS.put(thumbKey, thumb.stream(), { httpMetadata: { contentType: thumb.type } }),
    orig && origKey && c.env.PHOTOS.put(origKey, orig.stream(), { httpMetadata: { contentType: orig.type } }),
  ]);
  await c.env.DB.prepare(
    `INSERT INTO photos (id, item_id, r2_key, thumb_key, orig_key, position)
     VALUES (?, ?, ?, ?, ?, (SELECT COALESCE(MAX(position), -1) + 1 FROM photos WHERE item_id = ?))`,
  )
    .bind(pid, id, fullKey, thumbKey, origKey, id)
    .run();
  return c.json(await loadItem(c.env.DB, id), 201);
});

app.put("/api/items/:id/photo-order", async (c) => {
  const id = itemId(c.req.param("id"));
  if (!id) return c.json({ error: "Not found" }, 404);
  const body = await c.req.json<{ ids?: unknown }>().catch(() => ({}) as { ids?: unknown });
  const ids = body.ids;
  if (!Array.isArray(ids) || !ids.every((x) => typeof x === "string")) return c.json({ error: "Expected ids" }, 400);
  if (ids.length)
    await c.env.DB.batch(
      ids.map((pid, i) =>
        c.env.DB.prepare("UPDATE photos SET position = ? WHERE id = ? AND item_id = ?").bind(i, pid, id),
      ),
    );
  return c.json(await loadItem(c.env.DB, id));
});

app.delete("/api/photos/:pid", async (c) => {
  const row = await c.env.DB.prepare("SELECT * FROM photos WHERE id = ?")
    .bind(c.req.param("pid"))
    .first<{ id: string; item_id: number; r2_key: string; thumb_key: string; orig_key: string | null }>();
  if (!row) return c.json({ error: "Not found" }, 404);
  await c.env.PHOTOS.delete(row.orig_key ? [row.r2_key, row.thumb_key, row.orig_key] : [row.r2_key, row.thumb_key]);
  await c.env.DB.prepare("DELETE FROM photos WHERE id = ?").bind(row.id).run();
  return c.json(await loadItem(c.env.DB, row.item_id));
});

// Photo files, only for logged-in browsers. Keys are unique per upload, so they can be cached forever.
app.get("/img/*", async (c) => {
  const key = decodeURIComponent(new URL(c.req.url).pathname.slice("/img/".length));
  if (!key.startsWith("items/") || key.includes("..")) return c.notFound();
  const obj = await c.env.PHOTOS.get(key, { onlyIf: c.req.raw.headers });
  if (!obj) return c.notFound();
  const headers = new Headers();
  obj.writeHttpMetadata(headers);
  headers.set("etag", obj.httpEtag);
  headers.set("cache-control", "private, max-age=31536000, immutable");
  if (!("body" in obj)) return new Response(null, { status: 304, headers });
  return new Response(obj.body, { headers });
});

// ---- static frontend ---------------------------------------------------------
// Asset responses have immutable headers; copy so the security-header middleware can add to them.
app.all("*", async (c) => {
  const res = await c.env.ASSETS.fetch(c.req.raw);
  const copy = new Response(res.body, res);
  // Pages show the app version in #appversion, filled in here so package.json is the only place it lives.
  if (!(res.headers.get("content-type") ?? "").includes("text/html")) return copy;
  return new HTMLRewriter().on("#appversion", { element: (el) => { el.setInnerContent("v" + version); } }).transform(copy);
});

export default app;
