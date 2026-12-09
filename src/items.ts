// Item fields the API accepts, with their validation. Anything not listed here is ignored.

export const STATUSES = ["new", "review", "listed", "sold", "kept"] as const;
/** Statuses picked by hand. Listed follows listed_on; Sold goes through /sell. */
export const MANUAL_STATUSES = ["new", "review", "kept"] as const;
export const INTERESTS = ["none", "low", "mid", "high"] as const;
export const SEASONS = ["now", "spring"] as const;

type Kind = "text" | "num" | "int" | "json";
const FIELDS: Record<string, { col: string; kind: Kind; values?: readonly string[] }> = {
  name: { col: "name", kind: "text" },
  brand: { col: "brand", kind: "text" },
  size: { col: "size", kind: "text" },
  where_sell: { col: "where_sell", kind: "text" },
  note: { col: "note", kind: "text" },
  owner_note: { col: "owner_note", kind: "text" },
  vinted_text: { col: "vinted_text", kind: "text" },
  type: { col: "type", kind: "text" },
  sold_at: { col: "sold_at", kind: "text" },
  sold_on: { col: "sold_on", kind: "text" }, // channel id; checked against the channels table in index.ts
  season: { col: "season", kind: "text", values: SEASONS },
  status: { col: "status", kind: "text", values: MANUAL_STATUSES },
  listed_on: { col: "listed_on_json", kind: "json" }, // channel ids; checked against the channels table in index.ts
  listed_at: { col: "listed_at", kind: "text" },
  interest: { col: "interest", kind: "text", values: INTERESTS },
  list_price: { col: "list_price", kind: "num" },
  min_price: { col: "min_price", kind: "num" },
  buy_price: { col: "buy_price", kind: "num" },
  sell_price: { col: "sell_price", kind: "num" },
  ship_cost: { col: "ship_cost", kind: "num" },
  views: { col: "views", kind: "int" },
  likes: { col: "likes", kind: "int" },
  pieces: { col: "pieces", kind: "int" },
  colors: { col: "colors_json", kind: "json" },
  tags: { col: "tags_json", kind: "json" },
};

/** Tags that ship with the app (ids). The client shows them with their labels. */
export const BUILTIN_TAGS = ["leather", "faux", "trachten", "outdoor", "maybe-keep"] as const;

/** What makes two tags the same tag: case, spaces, hyphens and other punctuation are ignored. */
export function tagKey(s: string): string {
  return s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
}

/** Trim and collapse spaces, drop empty tags and repeats (by tagKey), keep the first spelling. */
export function tidyTags(tags: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of tags) {
    const t = raw.replace(/\s+/g, " ").trim();
    const k = tagKey(t);
    if (!k || seen.has(k)) continue;
    seen.add(k);
    out.push(t);
  }
  return out;
}

const NOT_NULL = new Set(["name", "season", "status", "interest", "pieces"]);

export type Clean = { cols: string[]; vals: (string | number | null)[] };

/** Validate a partial item. Returns columns/values to write, or an error message. */
export function cleanFields(body: Record<string, unknown>): Clean | string {
  const cols: string[] = [];
  const vals: (string | number | null)[] = [];
  for (const [field, raw] of Object.entries(body)) {
    const f = FIELDS[field];
    if (!f) continue;
    let v: string | number | null;
    if (raw === null || raw === "") {
      if (NOT_NULL.has(field)) return `${field} cannot be empty`;
      v = f.kind === "json" ? "[]" : null;
    } else if (f.kind === "text") {
      if (typeof raw !== "string") return `${field} must be text`;
      if (raw.length > 5000) return `${field} is too long`;
      if (f.values && !f.values.includes(raw)) return `${field} must be one of ${f.values.join(", ")}`;
      if ((field === "sold_at" || field === "listed_at") && !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return `${field} must be YYYY-MM-DD`;
      if (field === "sold_on" && !/^[a-z0-9_-]{1,40}$/.test(raw)) return "sold_on must be a channel id";
      v = raw;
    } else if (f.kind === "num" || f.kind === "int") {
      const n = typeof raw === "number" ? raw : Number(String(raw).replace(",", "."));
      if (!Number.isFinite(n) || n < 0 || n > 1_000_000) return `${field} must be a number ≥ 0`;
      if (f.kind === "int" && !Number.isInteger(n)) return `${field} must be a whole number`;
      v = f.kind === "num" ? Math.round(n * 100) / 100 : n;
    } else {
      if (!Array.isArray(raw) || !raw.every((x) => typeof x === "string" && x.length <= 40) || raw.length > 30)
        return `${field} must be a list of short words`;
      v = JSON.stringify(field === "tags" ? tidyTags(raw) : raw);
    }
    cols.push(f.col);
    vals.push(v);
  }
  return { cols, vals };
}

type Row = Record<string, unknown>;

/** One malformed row must not take the whole list down. */
function list(raw: unknown): string[] {
  try {
    const v = JSON.parse(String(raw ?? "[]"));
    return Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}

export function toItem(r: Row, photos: Row[]) {
  const { colors_json, tags_json, listed_on_json, ...rest } = r;
  return {
    ...rest,
    colors: list(colors_json),
    tags: list(tags_json),
    listed_on: list(listed_on_json),
    photos: photos.map((p) => ({
      id: p.id,
      url: "/img/" + p.r2_key,
      thumb: "/img/" + p.thumb_key,
      orig: p.orig_key ? "/img/" + p.orig_key : null,
      position: p.position,
    })),
  };
}

/**
 * Fields a merge may copy from the duplicate to the main item, and only into a main field that is still empty.
 * Status, season, pieces and the sale fields are left out: they describe this copy of the item, not the thing.
 */
export const MERGE_FIELDS = [
  "name", "brand", "size", "type", "where_sell", "list_price", "min_price", "buy_price",
  "interest", "views", "likes", "colors", "tags", "listed_on", "listed_at", "vinted_text", "note", "owner_note",
] as const;

/** True when a main item's field counts as empty for a merge ("New item" is the name a blank item gets). */
export function isEmptyField(field: string, raw: unknown): boolean {
  const col = FIELDS[field]?.col;
  if (!col) return false;
  const v = (raw as Row)[col];
  if (v === null || v === undefined || v === "" || v === "[]") return true;
  if (field === "interest") return v === "none";
  if (field === "name") return v === "New item";
  return false;
}
