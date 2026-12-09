import { test, expect } from "@playwright/test";
import { resetDb, createItem } from "./helpers/seed";

test.beforeEach(() => resetDb());

test("tags are tidied and saved with the spelling that already exists", async ({ request }) => {
  const a = await createItem(request, { name: "Coat", tags: ["  Vintage   80s ", "leather"] });
  expect(a.tags).toEqual(["Vintage 80s", "leather"]);

  // Case, spaces and punctuation do not make a new tag; repeats are dropped.
  const b = await createItem(request, { name: "Jacket", tags: ["vintage-80s", "VINTAGE 80S", "Leather", "Maybe keep"] });
  expect(b.tags).toEqual(["Vintage 80s", "leather", "maybe-keep"]);

  const r = await request.patch(`/api/items/${b.id}`, { data: { tags: ["vintage80s", "Wool"] } });
  expect((await r.json()).tags).toEqual(["Vintage 80s", "Wool"]);
});

test("plus adds an existing tag, creates a new one, and warns on a near match", async ({ page, request }) => {
  await createItem(request, { name: "Old coat", tags: ["Vintage"] });
  await createItem(request, { name: "Wool scarf" });
  await page.goto("/");
  await page.getByText("Wool scarf").click();
  const dlg = page.locator("#dlg");
  const field = dlg.locator('[data-field="tags"]');
  const input = field.locator(".tagbox input");

  // Typing part of a name suggests it.
  await field.getByRole("button", { name: "Add tag" }).click();
  await input.fill("vint");
  await expect(field.locator(".tagopt", { hasText: "Vintage" })).toBeVisible();

  // A near match warns and suggests the existing tag; Enter does not create it.
  await input.fill("Vintages");
  await expect(field.locator(".tagwarn")).toContainText("close to an existing tag");
  await input.press("Enter");
  await expect(field.locator('.picks .chip[data-v="Vintages"]')).toHaveCount(0);
  await expect(field.locator(".tagwarn")).toBeVisible();
  await field.locator(".tagwarn .tagopt", { hasText: "Vintage" }).click();
  await expect(field.locator('.picks .chip[data-v="Vintage"]')).toHaveAttribute("aria-pressed", "true");

  // Same name in other case uses the existing one.
  await field.getByRole("button", { name: "Add tag" }).click();
  await input.fill("VINTAGE");
  await expect(field.locator(".tagnote")).toContainText("already on this item");

  // A new name is created.
  await input.fill("Hand knitted");
  await expect(field.locator(".tagwarn")).toHaveCount(0);
  await input.press("Enter");
  await expect(field.locator('.picks .chip[data-v="Hand knitted"]')).toHaveAttribute("aria-pressed", "true");

  // A typo of a built-in tag warns too, and "anyway" still creates it.
  await field.getByRole("button", { name: "Add tag" }).click();
  await input.fill("Lether");
  await expect(field.locator(".tagwarn .tagopt", { hasText: "Leather" })).toBeVisible();
  await field.getByRole("button", { name: "Create “Lether” anyway" }).click();
  await expect(field.locator('.picks .chip[data-v="Lether"]')).toHaveAttribute("aria-pressed", "true");

  await dlg.getByRole("button", { name: "Save…" }).click();
  await page.locator("#ok").click();
  await expect(page.locator("#approve")).toBeHidden();
  const items = await request.get("/api/items").then((r) => r.json());
  const scarf = items.find((x: { name: string }) => x.name === "Wool scarf");
  expect(scarf.tags).toEqual(["Vintage", "Hand knitted", "Lether"]);

  // The new tags show up in the Tags filter.
  await page.keyboard.press("Escape");
  await page.locator("summary", { hasText: "Tags" }).click();
  await page.locator("#g-tag .chip", { hasText: "Hand knitted" }).click();
  await expect(page.locator(".card")).toHaveCount(1);
});
