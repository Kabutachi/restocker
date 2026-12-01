import { test, expect } from "@playwright/test";
import { resetDb, createItem } from "./helpers/seed";

const jpeg = (name: string) => ({ name, mimeType: "image/jpeg", buffer: Buffer.from([0xff, 0xd8, 0xff, 0xd9]) });

test.beforeEach(() => resetDb());

test("DELETE /api/items/:id removes the item, its photo rows and its files", async ({ request }) => {
  const item = await createItem(request, { name: "Delete me" });
  const up = await request.post(`/api/items/${item.id}/photos`, {
    multipart: { full: jpeg("f.jpg"), thumb: jpeg("t.jpg"), orig: jpeg("o.jpg") },
  });
  expect(up.status()).toBe(201);
  const photo = (await up.json()).photos[0];
  expect((await request.get(photo.url)).status()).toBe(200);

  const del = await request.delete(`/api/items/${item.id}`);
  expect(del.status()).toBe(200);
  expect(await del.json()).toMatchObject({ ok: true, id: item.id, files: 3 });

  expect((await request.get(`/api/items/${item.id}`)).status()).toBe(404);
  for (const url of [photo.url, photo.thumb, photo.orig]) expect((await request.get(url)).status()).toBe(404);
  expect((await request.delete(`/api/items/${item.id}`)).status()).toBe(404);
});

test("Delete button asks first and removes the item from the catalogue", async ({ page, request }) => {
  await createItem(request, { name: "Keep me" });
  const gone = await createItem(request, { name: "Remove me" });
  await page.goto("/");
  await page.getByText("Remove me").click();
  const dlg = page.locator("#dlg");
  await expect(dlg).toBeVisible();

  // Cancel keeps it.
  page.once("dialog", (d) => d.dismiss());
  await dlg.getByRole("button", { name: "Delete…" }).click();
  await expect(dlg).toBeVisible();
  expect((await request.get(`/api/items/${gone.id}`)).status()).toBe(200);

  // OK deletes it.
  page.once("dialog", (d) => {
    expect(d.message()).toContain('"Remove me"');
    d.accept();
  });
  await dlg.getByRole("button", { name: "Delete…" }).click();
  await expect(dlg).toBeHidden();
  await expect(page.locator("#grid").getByText("Remove me")).toHaveCount(0);
  await expect(page.locator("#grid").getByText("Keep me")).toBeVisible();
  expect((await request.get(`/api/items/${gone.id}`)).status()).toBe(404);
});
