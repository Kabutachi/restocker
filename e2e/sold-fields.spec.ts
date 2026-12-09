import { test, expect } from "@playwright/test";
import { resetDb, createItem } from "./helpers/seed";

test.beforeEach(() => resetDb());

const SOLD_FIELDS = ["sell_price", "sold_at", "sold_on", "ship_cost"];

test("sale fields stay hidden until the item is sold, then appear filled", async ({ page, request }) => {
  await createItem(request, { name: "Wool coat", list_price: 40, buy_price: 10 });
  await page.goto("/");
  await page.getByText("Wool coat").click();
  const dlg = page.locator("#dlg");
  await expect(dlg).toBeVisible();
  await expect(dlg.locator('[data-field="list_price"]')).toBeVisible();
  for (const k of SOLD_FIELDS) await expect(dlg.locator(`[data-field="${k}"]`)).toHaveCount(0);

  await dlg.getByRole("button", { name: "Sold…" }).click();
  const sell = page.locator("#selldlg");
  await sell.locator("#s-price").fill("35");
  await sell.locator("#s-date").fill("2026-12-01");
  await sell.getByRole("button", { name: "Confirm sale" }).click();
  await expect(sell).toBeHidden();

  for (const k of SOLD_FIELDS) await expect(dlg.locator(`[data-field="${k}"]`)).toBeVisible();
  await expect(dlg.locator('[data-k="sell_price"]')).toHaveValue("35");
  await expect(dlg.locator('[data-k="sold_at"]')).toHaveValue("2026-12-01");
  await expect(dlg.getByRole("button", { name: "Save…" })).toBeDisabled();

  // Undo sale hides them again.
  page.once("dialog", (d) => d.accept());
  await dlg.getByRole("button", { name: "Undo sale" }).click();
  for (const k of SOLD_FIELDS) await expect(dlg.locator(`[data-field="${k}"]`)).toHaveCount(0);
});
