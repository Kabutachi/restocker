// New-photo preview: the Background choice (Original / Colour with a colour picker).
// The background model (~44 MB, downloaded from imgly) is blocked here, so this covers the choice itself,
// the failure path and uploading the original. The real cut-out is checked by hand in a browser.
import { test, expect } from "@playwright/test";
import { resetDb, createItem } from "./helpers/seed";

const JPEG = Buffer.from(
  "/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/yQALCAABAAEBAREA/8wABgAQEAX/2gAIAQEAAD8A0s8g/9k=",
  "base64",
);

test.beforeAll(async ({ playwright, baseURL }) => {
  resetDb();
  const api = await playwright.request.newContext({ baseURL, storageState: "e2e/.auth/state.json" });
  await createItem(api, { name: "White tank top" });
  await api.dispose();
});

// resetDb() clears the tables but not stored photo files, and ids restart at 1, so a later spec's item would
// inherit this spec's files. Delete through the API, which removes the files too.
test.afterAll(async ({ playwright, baseURL }) => {
  const api = await playwright.request.newContext({ baseURL, storageState: "e2e/.auth/state.json" });
  for (const it of await (await api.get("/api/items")).json()) await api.delete(`/api/items/${it.id}`);
  await api.dispose();
});

test("preview offers Original and a colour picker; a failed cut-out falls back to Original", async ({ page, request }) => {
  await page.route("**/staticimgly.com/**", (r) => r.abort());
  await page.goto("/");
  await page.locator(".card").first().click();
  await page.locator("#addph").setInputFiles({ name: "tank.jpg", mimeType: "image/jpeg", buffer: JPEG });

  const bg = page.getByRole("group", { name: "Background" });
  for (const name of ["Original", "Colour"]) await expect(bg.getByRole("radio", { name })).toBeVisible();
  for (const name of ["White", "Grey", "Black"]) await expect(bg.getByRole("radio", { name })).toHaveCount(0);
  await expect(bg.getByLabel("Background colour")).toHaveValue("#ffffff");
  await expect(bg.getByRole("radio", { name: "Original" })).toBeChecked();
  await expect(page.getByRole("button", { name: "Approve" })).toBeEnabled();

  // Picking a colour selects Colour and needs the cut-out: when the model can't load, the preview says so and goes back to Original.
  await bg.getByLabel("Background colour").fill("#3366cc");
  await expect(page.locator("#pvstatus")).toContainText("Could not remove the background");
  await expect(bg.getByRole("radio", { name: "Original" })).toBeChecked();
  await expect(page.getByRole("button", { name: "Approve" })).toBeEnabled();
  await expect(bg.getByLabel("Background colour")).toHaveValue("#3366cc");

  await page.getByRole("button", { name: "Approve" }).click();
  await expect(page.locator("#phprev")).toBeHidden();
  const items = await (await request.get("/api/items")).json();
  expect(items[0].photos).toHaveLength(1);
});
