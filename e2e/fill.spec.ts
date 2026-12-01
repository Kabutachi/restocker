// "Fill with Claude": input checks on the API, and the form filling only empty fields.
// The real Claude API is never called here: the UI test answers /api/fill itself.
import { test, expect, type APIRequestContext } from "@playwright/test";
import { resetDb, createItem } from "./helpers/seed";

// 1x1 JPEG, enough for the upload and resize path.
const JPEG = Buffer.from(
  "/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/yQALCAABAAEBAREA/8wABgAQEAX/2gAIAQEAAD8A0s8g/9k=",
  "base64",
);

async function addPhoto(api: APIRequestContext, id: unknown) {
  const file = { name: "p.jpg", mimeType: "image/jpeg", buffer: JPEG };
  const res = await api.post(`/api/items/${id}/photos`, { multipart: { full: file, thumb: file } });
  if (!res.ok()) throw new Error("photo upload failed: " + (await res.text()));
}

test.describe("Fill with Claude", () => {
  let id: unknown;

  test.beforeAll(async ({ playwright, baseURL }) => {
    resetDb();
    const api = await playwright.request.newContext({ baseURL, storageState: "e2e/.auth/state.json" });
    // A fresh item: placeholder name, a brand typed by hand, everything else empty.
    id = (await createItem(api, { name: "New item", brand: "Typed by hand" })).id;
    await addPhoto(api, id);
    await api.dispose();
  });

  test("API rejects requests without usable photos, before any Claude call", async ({ request }) => {
    const none = await request.post("/api/fill", { data: { images: [] } });
    expect(none.status()).toBe(400);
    expect((await none.json()).error).toContain("photo");
    const png = await request.post("/api/fill", { data: { images: [{ media_type: "image/png", data: "AAAA" }] } });
    expect(png.status()).toBe(400);
    const tooMany = await request.post("/api/fill", {
      data: { images: Array.from({ length: 7 }, () => ({ media_type: "image/jpeg", data: "AAAA" })) },
    });
    expect(tooMany.status()).toBe(400);
  });

  test("without an API key the API says it isn't set up", async ({ request }) => {
    test.skip(!!process.env.ANTHROPIC_API_KEY, "a real key is configured");
    const res = await request.post("/api/fill", { data: { images: [{ media_type: "image/jpeg", data: JPEG.toString("base64") }] } });
    expect(res.status()).toBe(503);
    expect((await res.json()).error).toContain("isn't set up");
  });

  test("button fills only empty fields from Claude's answer and saves nothing by itself", async ({ page, request }) => {
    let sent: { images: { media_type: string; data: string }[]; note: string } | undefined;
    await page.route("**/api/fill", async (route) => {
      sent = route.request().postDataJSON();
      await route.fulfill({
        json: {
          fields: {
            name: "Cord blazer", brand: "Wild & Wald", size: "M", type: "jacket",
            colors: ["green"], tags: [], season: "now",
            vinted_text: "Wild & Wald Cordsakko Herren oliv", note: "Check the elbows for wear.",
          },
        },
      });
    });

    await page.goto("/");
    await page.locator(".card").first().click();
    await page.getByLabel("Optional note for Claude").fill("size M, worn twice");
    await page.getByRole("button", { name: "Fill with Claude" }).click();
    await expect(page.locator('#info [data-k="name"]')).toHaveValue("Cord blazer");

    // The browser sent the photo (re-encoded) and the note.
    expect(sent!.images).toHaveLength(1);
    expect(["image/webp", "image/jpeg"]).toContain(sent!.images[0].media_type);
    expect(sent!.note).toBe("size M, worn twice");

    // Empty fields filled; the brand typed by hand stays.
    await expect(page.locator('#info [data-k="brand"]')).toHaveValue("Typed by hand");
    await expect(page.locator('#info [data-k="size"]')).toHaveValue("M");
    await expect(page.locator('#info [data-k="type"]')).toHaveValue("jacket");
    await expect(page.locator('#info [data-k="vinted_text"]')).toHaveValue("Wild & Wald Cordsakko Herren oliv");
    await expect(page.locator('#info [data-k="colors"] [data-v="green"]')).toHaveAttribute("aria-pressed", "true");

    // Only filled into the form: Save is offered, the database is unchanged.
    await expect(page.getByRole("button", { name: "Save…" })).toBeEnabled();
    expect((await (await request.get(`/api/items/${id}`)).json()).name).toBe("New item");
  });
});
