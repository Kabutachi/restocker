import { expect, test } from "@playwright/test";
import { createItem, resetDb } from "./helpers/seed";

test.beforeEach(() => resetDb());

test("new items start as New", async ({ request }) => {
  const it = await createItem(request, { name: "Fresh" });
  expect(it.status).toBe("new");
  expect(it.listed_on).toEqual([]);
  expect(it.status_changed_at).toBeTruthy();
});

test("ticking a channel lists the item, unticking the last one sends it to Review", async ({ request }) => {
  const it = await createItem(request, { name: "Coat", status: "review" });
  const today = new Date().toISOString().slice(0, 10);

  let r = await request.patch(`/api/items/${it.id}`, { data: { listed_on: ["vinted"] } });
  expect(r.ok()).toBe(true);
  let got = await r.json();
  expect(got.status).toBe("listed");
  expect(got.listed_on).toEqual(["vinted"]);
  expect(got.listed_at).toBe(today);

  // A second channel keeps the first listing date.
  r = await request.patch(`/api/items/${it.id}`, { data: { listed_on: ["vinted", "willhaben"], listed_at: "2026-11-01" } });
  got = await r.json();
  expect(got.status).toBe("listed");
  expect(got.listed_at).toBe("2026-11-01");
  r = await request.patch(`/api/items/${it.id}`, { data: { listed_on: ["vinted", "willhaben", "ebay"] } });
  expect((await r.json()).listed_at).toBe("2026-11-01");

  r = await request.patch(`/api/items/${it.id}`, { data: { listed_on: [] } });
  got = await r.json();
  expect(got.status).toBe("review");
  expect(got.listed_at).toBeNull();
});

test("picking Kept by hand delists the item", async ({ request }) => {
  const it = await createItem(request, { name: "Bag", listed_on: ["ebay"] });
  expect(it.status).toBe("listed");
  const got = await (await request.patch(`/api/items/${it.id}`, { data: { status: "kept" } })).json();
  expect(got.status).toBe("kept");
  expect(got.listed_on).toEqual([]);
});

test("listed and sold cannot be picked by hand, and channels must exist", async ({ request }) => {
  const it = await createItem(request, { name: "Hat" });
  expect((await request.patch(`/api/items/${it.id}`, { data: { status: "listed" } })).status()).toBe(400);
  expect((await request.patch(`/api/items/${it.id}`, { data: { status: "sold" } })).status()).toBe(400);
  expect((await request.patch(`/api/items/${it.id}`, { data: { listed_on: ["nowhere"] } })).status()).toBe(400);
  expect((await request.patch(`/api/items/${it.id}`, { data: { listed_at: "1.12.2026" } })).status()).toBe(400);
});

test("selling takes the channel from Listed on, undo goes back to Listed", async ({ request }) => {
  const it = await createItem(request, { name: "Boots", listed_on: ["willhaben"] });
  let got = await (await request.post(`/api/items/${it.id}/sell`, { data: { sell_price: 30 } })).json();
  expect(got.status).toBe("sold");
  expect(got.sold_on).toBe("willhaben");
  expect(got.listed_on).toEqual(["willhaben"]);
  // A sold item cannot change status by hand.
  expect((await request.patch(`/api/items/${it.id}`, { data: { status: "review" } })).status()).toBe(400);
  got = await (await request.post(`/api/items/${it.id}/unsell`)).json();
  expect(got.status).toBe("listed");
  expect(got.sold_on).toBeNull();
});

test("checked marks a listed item, settings hold stale_days", async ({ request }) => {
  const it = await createItem(request, { name: "Scarf", listed_on: ["vinted"] });
  const got = await (await request.post(`/api/items/${it.id}/checked`)).json();
  expect(got.stale_checked_at).toBeTruthy();
  const other = await createItem(request, { name: "Not listed" });
  expect((await request.post(`/api/items/${other.id}/checked`)).status()).toBe(400);

  expect(await (await request.get("/api/settings")).json()).toEqual({ stale_days: 14 });
  expect(await (await request.put("/api/settings", { data: { stale_days: 21 } })).json()).toEqual({ stale_days: 21 });
  expect((await request.put("/api/settings", { data: { stale_days: 0 } })).status()).toBe(400);
  expect((await request.put("/api/settings", { data: { other: 1 } })).status()).toBe(400);
  await request.put("/api/settings", { data: { stale_days: 14 } });
});

test("the item form lists an item through Listed on", async ({ page, request }) => {
  const it = await createItem(request, { name: "Jacket UI", status: "review" });
  await page.goto("/");
  await page.getByRole("button", { name: /Jacket UI/ }).click();
  const field = page.locator('#info [data-field="listed_on"]');
  await field.getByRole("button", { name: "Vinted" }).click();
  await page.locator("#save").click();
  await page.locator("#ok").click();
  await expect(page.locator("#info .sub")).toContainText("Listed");
  const saved = await (await request.get(`/api/items/${it.id}`)).json();
  expect(saved.status).toBe("listed");
  expect(saved.listed_on).toEqual(["vinted"]);
});
