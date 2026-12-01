// "Fill with Claude": photos of one item (plus an optional note) -> suggested catalogue fields.
// Nothing is saved here; the browser puts the suggestions into the form, and the user saves with Approve.

import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";

export const MAX_IMAGES = 6;
const MAX_IMAGE_CHARS = 1_500_000; // base64 of one resized photo; the browser sends ~1024 px WebP/JPEG
const MAX_NOTE = 500;
const MEDIA_TYPES = ["image/webp", "image/jpeg"] as const;

const TYPES = ["jacket", "trousers", "dress", "top", "knit", "shoes", "bag", "swim", "other"] as const;
const COLORS = ["black", "white", "grey", "brown", "red", "pink", "blue", "green", "purple", "yellow", "print"] as const;
const TAGS = ["leather", "faux", "trachten", "outdoor"] as const;

const Suggestion = z.object({
  name: z.string().describe("Short English item name, e.g. 'Cord blazer', 'Wide-leg cargo trousers'"),
  brand: z.string().describe("Brand exactly as on a visible label; empty string if not visible"),
  size: z.string().describe("Size exactly as on a visible size label, e.g. 'M', '38', 'W31 L34'; empty string if not visible"),
  type: z.enum([...TYPES, "unknown"]),
  colors: z.array(z.enum(COLORS)).describe("Main colours; use 'print' for a visible pattern"),
  tags: z.array(z.enum(TAGS)).describe("leather = real leather, faux = leather look, trachten = Austrian traditional wear, outdoor = ski/hiking/outdoor"),
  season: z.enum(["now", "spring"]).describe("'spring' only for clearly spring/summer items (swimwear, linen, light dresses); otherwise 'now'"),
  vinted_text: z.string().describe("German listing title for Vinted"),
  note: z.string().describe("English: visible flaws and what to check or photograph before listing; empty string if nothing"),
});
export type FillSuggestion = z.infer<typeof Suggestion>;

const SYSTEM = `You help catalogue second-hand clothing and accessories for resale in Austria (Vinted, willhaben).
You get photos of ONE item, and sometimes a short note from the seller. Fill in the catalogue fields.

Rules:
- Only state what the photos or the note show. If a brand or size label is not readable, leave that field empty and say so in "note". Never guess sizes.
- The seller's note is the truth: if it gives a size, brand, condition or other detail, use it.
- "name": short English, like the catalogue's existing names: "Leather blazer, bordeaux", "Racing jacket", "Pointelle knit dress".
- "vinted_text": German, in this style: brand, item, gender, size, colour, material, notable details. Examples:
  "Wild & Wald Cordsakko Herren Jagdsakko oliv"
  "Liu Jo Hose Damen schwarz Satinbund Bundfalten elegant IT 46 / DE 42"
  "Vintage 90er Gore-Tex Anorak Schlupfjacke rot lila Colorblock Windbreaker Unisex"
  Leave out the brand or size if unknown. Do not invent materials you cannot see or read.
- "note": English, one or two short sentences: visible flaws (stains, pilling, missing buttons) and what to check or photograph before listing. Empty string if nothing stands out.`;

export type FillRequest = { images: { media_type: (typeof MEDIA_TYPES)[number]; data: string }[]; note: string };

/** Validates the browser's request body. Returns a readable error, or the cleaned request. */
export function parseFillRequest(body: unknown): FillRequest | string {
  if (!body || typeof body !== "object") return "Expected JSON";
  const { images, note } = body as { images?: unknown; note?: unknown };
  if (!Array.isArray(images) || images.length === 0) return "Add at least one photo first";
  if (images.length > MAX_IMAGES) return `At most ${MAX_IMAGES} photos`;
  const clean: FillRequest["images"] = [];
  for (const img of images) {
    const { media_type, data } = (img ?? {}) as { media_type?: unknown; data?: unknown };
    if (typeof media_type !== "string" || !(MEDIA_TYPES as readonly string[]).includes(media_type)) return "Photos must be WebP or JPEG";
    if (typeof data !== "string" || !data.length || data.length > MAX_IMAGE_CHARS || !/^[A-Za-z0-9+/]+=*$/.test(data))
      return "A photo could not be read";
    clean.push({ media_type: media_type as FillRequest["images"][number]["media_type"], data });
  }
  if (note !== undefined && typeof note !== "string") return "Note must be text";
  const n = (note ?? "").trim();
  if (n.length > MAX_NOTE) return `Note is too long (max ${MAX_NOTE} characters)`;
  return { images: clean, note: n };
}

/** Asks Claude for the fields. Throws Anthropic API errors; returns null if Claude declined. */
export async function suggestFields(apiKey: string, req: FillRequest): Promise<FillSuggestion | null> {
  const client = new Anthropic({ apiKey });
  // Server-side fallback: if this model declines (rare for clothing photos), the API retries on a fallback model in the same call.
  const response = await client.beta.messages.parse({
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    model: "claude-opus-5-5",
    max_tokens: 4000,
    output_config: { effort: "medium", format: betaZodOutputFormat(Suggestion) },
    system: SYSTEM,
    messages: [
      {
        role: "user",
        content: [
          ...req.images.map((img) => ({ type: "image" as const, source: { type: "base64" as const, ...img } })),
          { type: "text", text: req.note ? `Seller's note: ${req.note}` : "No note from the seller; use only the photos." },
        ],
      },
    ],
  });
  if (response.stop_reason === "refusal") return null;
  return response.parsed_output ?? null;
}
