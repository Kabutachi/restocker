import { test, expect } from "@playwright/test";
import { resetDb, createItem, createSold } from "./helpers/seed";

const jpeg = (name: string) => ({ name, mimeType: "image/jpeg", buffer: Buffer.from([0xff, 0xd8, 0xff, 0xd9]) });

test.beforeEach(() => resetDb());

async function addPhoto(request: import("@playwright/test").APIRequestContext, id: unknown, orig = false) {
  const res = await request.post(`/api/items/${id}/photos`, {
    multipart: orig ? { full: jpeg("f.jpg"), thumb: jpeg("t.jpg"), orig: jpeg("o.jpg") } : { full: jpeg("f.jpg"), thumb: jpeg("t.jpg") },
  });
  expect(res.status()).toBe(201);
  return res.json();
}

test("merge API moves photos and files, copies chosen fields, hides the duplicate", async ({ request }) => {
  const main = await createItem(request, { name: "Jacket", brand: "Levi's" });
  const dup = await createItem(request, { name: "Jacket copy", brand: "Other", size: "M", list_price: 30, note: "zip ok" });
  await addPhoto(request, main.id);
  const withPhotos = await addPhoto(request, dup.id, true);
  await addPhoto(request, dup.id);
  const oldUrls = (await request.get(`/api/items/${dup.id}`).then((r) => r.json())).photos.flatMap(
    (p: { url: string; thumb: string; orig: string | null }) => [p.url, p.thumb, p.orig].filter(Boolean),
  );
  expect(withPhotos.photos[0].orig).toBeTruthy();

  // A field already filled on main cannot be overwritten.
  const filled = await request.post(`/api/items/${main.id}/merge`, { data: { from: dup.id, fields: { brand: "Other" } } });
  expect(filled.status()).toBe(400);

  const res = await request.post(`/api/items/${main.id}/merge`, { data: { from: dup.id, fields: { size: "M", list_price: 30 } } });
  expect(res.status()).toBe(200);
  const { item, photos } = await res.json();
  expect(photos).toBe(2);
  expect(item).toMatchObject({ id: main.id, brand: "Levi's", size: "M", list_price: 30, note: null, merged_from: [dup.id] });
  expect(item.photos).toHaveLength(3);
  expect(item.photos.map((p: { position: number }) => p.position)).toEqual([0, 1, 2]);
  for (const p of item.photos) {
    expect(p.url).toContain(`/img/items/${main.id}/`);
    for (const u of [p.url, p.thumb, p.orig].filter(Boolean)) expect((await request.get(u)).status()).toBe(200);
  }
  expect(item.photos[1].orig).toBeTruthy();
  for (const u of oldUrls) expect((await request.get(u)).status()).toBe(404);

  // The duplicate stays as a record, without photos, and is left out of the catalogue.
  const d = await request.get(`/api/items/${dup.id}`).then((r) => r.json());
  expect(d).toMatchObject({ duplicate_of: main.id, note: "zip ok", photos: [] });
  const list = await request.get("/api/items").then((r) => r.json());
  expect(list.map((x: { id: number }) => x.id)).toEqual([main.id]);

  // Merging again, or into the hidden duplicate, is refused.
  expect((await request.post(`/api/items/${main.id}/merge`, { data: { from: dup.id } })).status()).toBe(400);
  expect((await request.post(`/api/items/${dup.id}/merge`, { data: { from: main.id } })).status()).toBe(400);
});

test("a sold item cannot be the duplicate; listed_on copies list the main item", async ({ request }) => {
  const sold = await createSold(request, { name: "Sold one" }, { sell_price: 20, sold_at: "2026-11-01" });
  const other = await createItem(request, { name: "Listed one", listed_on: ["vinted"], listed_at: "2026-10-01" });
  expect((await request.post(`/api/items/${other.id}/merge`, { data: { from: sold.id } })).status()).toBe(400);

  const fresh = await createItem(request, { name: "Fresh", status: "review" });
  const res = await request.post(`/api/items/${fresh.id}/merge`, {
    data: { from: other.id, fields: { listed_on: ["vinted"], listed_at: "2026-10-01" } },
  });
  expect(res.status()).toBe(200);
  expect((await res.json()).item).toMatchObject({ status: "listed", listed_on: ["vinted"], listed_at: "2026-10-01" });
});

test("Duplicate… dialog: pick the other copy, pick main, untick a field, merge", async ({ page, request }) => {
  const a = await createItem(request, { name: "Blue coat", size: "L" });
  const b = await createItem(request, { name: "Blue coat old", brand: "Zara", note: "small stain" });
  await addPhoto(request, b.id);
  await page.goto("/");
  await page.locator("#grid").getByText("Blue coat", { exact: true }).click();
  const dlg = page.locator("#dlg");
  await dlg.getByRole("button", { name: "Duplicate…" }).click();
  const m = page.locator("#mergedlg");
  await expect(m).toBeVisible();
  await m.locator(`.mrow[data-id="${b.id}"]`).click();

  // Current item is main by default: Zara and the note are offered, size (filled on main) is not.
  await expect(m.locator("input[data-k]")).toHaveCount(2);
  await expect(m.locator("#m-summary")).toContainText(`1 photo moves from #${b.id} to #${a.id}`);
  await m.locator('input[data-k="note"]').uncheck();
  await m.getByRole("button", { name: "Merge" }).click();
  await expect(m).toBeHidden();

  await expect(dlg.locator(".sub").first()).toContainText(`merged from #${b.id}`);
  await expect(dlg.locator('[data-k="brand"]')).toHaveValue("Zara");
  await expect(dlg.locator('[data-k="note"]')).toHaveValue("");
  await expect(dlg.locator("#strip img, #big")).not.toHaveCount(0);
  await page.locator("#x").click();
  await expect(page.locator("#grid").getByText("Blue coat old")).toHaveCount(0);
  const main = await request.get(`/api/items/${a.id}`).then((r) => r.json());
  expect(main.photos).toHaveLength(1);
});
