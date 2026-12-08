import { test, expect } from "@playwright/test";
import { resetDb, seedBase, createItem } from "./helpers/seed";

// seedBase: 3 sold (€40 + €30 + €30), 1 for sale, 1 listed (€20), 1 kept.
test.beforeAll(async ({ playwright, baseURL }) => {
  resetDb();
  const api = await playwright.request.newContext({ baseURL, storageState: "e2e/.auth/state.json" });
  await seedBase(api);
  await createItem(api, { name: "Willhaben jacket", status: "listed", list_price: 30, min_price: 25, where_sell: "willhaben", interest: "high" });
  await api.dispose();
});

const tabs = (page) => page.getByRole("navigation", { name: "Status" });
const tab = (page, name: string) => tabs(page).getByRole("button", { name: new RegExp("^" + name) });

test("status tabs show counts and filter the grid", async ({ page }) => {
  await page.goto("/");
  await expect(tab(page, "All")).toHaveAttribute("aria-pressed", "true");
  await expect(tab(page, "All")).toContainText("7");
  await expect(tab(page, "Listed")).toContainText("2");
  await expect(tab(page, "Sold")).toContainText("3");
  await expect(page.locator("#grid .card")).toHaveCount(7);

  await tab(page, "Listed").click();
  await expect(tab(page, "Listed")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#grid .card")).toHaveCount(2);
  const stats = page.getByTestId("header-stats");
  await expect(stats).toContainText("Listed now");
  await expect(stats).toContainText("€50"); // list value 20 + 30
  await expect(stats).toContainText("willhaben 1");
});

test("counts follow the search, and the sold tab shows revenue", async ({ page }) => {
  await page.goto("/");
  await page.locator("#q").fill("willhaben");
  await expect(tab(page, "All")).toContainText("1");
  await expect(tab(page, "Listed")).toContainText("1");
  await expect(tab(page, "Sold")).toContainText("0");
  await page.locator("#q").fill("");
  await tab(page, "Sold").click();
  const stats = page.getByTestId("header-stats");
  await expect(stats).toContainText("Revenue");
  await expect(stats).toContainText("€100");
});

test("filter dropdown marks the pill and Clear filters resets it", async ({ page }) => {
  await page.goto("/");
  await page.locator("#filters summary", { hasText: "Interest" }).click();
  await page.locator("#g-int").getByRole("button", { name: "High" }).click();
  await expect(page.locator("#filters summary", { hasText: "Interest" })).toHaveText("Interest · 1");
  await expect(page.locator("#grid .card")).toHaveCount(1);
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(page.locator("#filters summary", { hasText: "Interest" })).toHaveText("Interest");
  await expect(page.locator("#grid .card")).toHaveCount(7);
});
