# Changelog

Versions follow [semantic versioning](https://semver.org). The version lives in `package.json`; the Worker shows it at the bottom of the sidebar.

## Unreleased

- **Tags** on items. The Tags field in the item form (was Material & theme) keeps the built-in chips and adds the item's own tags plus a **+** button. Typing after **+** suggests existing tags with how many items use each. A new name is created on Enter, unless it is close to an existing tag (a plural or a typo, 1 letter off, 2 for words of 8+ letters): then a warning offers the existing tag and a **Create anyway** button. The server saves a tag that differs from an existing one only in case, spaces or punctuation with the existing spelling. The **Tags** filter (was Material & theme) lists the added tags too, and search matches them. No migration: tags use the item's existing tags list.
- **Duplicate…** button in the item dialog merges two copies of the same item (migration 0005). Pick the other copy (closest names first, or search), then pick which one to keep as main. Every field filled on the duplicate but empty on main is listed with a tick box to copy it over. The duplicate's photos, with their files and pre-background originals, move to main after its own photos. The duplicate stays in the database with `duplicate_of` pointing at main and drops out of the catalogue and stats; main shows "merged from #N". A sold item can only be the main one.
- The item form shows **Sold for**, **Sold date**, **Sold on** and **Shipping paid** only for sold items. Before a sale they stay hidden; the Sold dialog fills them and they appear once the sale is saved. **Undo sale** hides them again.
- **Item statuses** are now New, Review, Listed, Sold and Kept (migration 0004). "For sale" items became Review; "Maybe keep" became Review with a **Maybe keep** tag. New items start as New.
- **Listed on** in the item form: tick each channel an item is up on, with a **Listed since** date. The first tick makes the item Listed, unticking the last sends it back to Review, and picking New, Review or Kept by hand delists it. Listed items from before had their channels guessed from "Sell on" (now **Plan to sell on**), with the date unknown. The Sold dialog starts on the listed channel.
- API groundwork for stale listings: `stale_checked_at`, `POST /api/items/:id/checked`, and `GET`/`PUT /api/settings` with `stale_days` (14).
- **Catalogue header** redone. Status tabs (All, New, Review, Listed, Sold, Kept) show how many items each has, following the search and filters, and pick which items the grid shows. Under them, the numbers change with the tab: list value and min total for items not yet sold, plus where they are listed and how many have been up 30+ days on Listed; revenue, profit, average price and a split by channel for Sold. The filter rows became dropdown buttons that show how many options are picked, with new **Listed on** and **Listed since** filters.

- **Item window** is almost full screen: photos on the left 40%, all fields on the right 60% with their own scrolling and the Save bar pinned at the bottom. On phones it is full screen with the photo on top.

- **Delete…** button in the item dialog removes the whole item: its row, its photos and their files in storage (full, thumbnail and pre-white-background original). The browser asks for confirmation first, naming the item and its photo count.
- **Any background colour** for new photos. The preview has a **Background** choice of **Original** or **Colour**; the round swatch on Colour opens the system colour picker and the cut-out sits on whatever colour is picked. The item is cut out once, so changing the colour is instant. The last colour is remembered on the device (white the first time). **Erase leftovers** erases to the picked colour.

## 0.2.0

First versioned release.

- Sidebar navigation with **Main** (Catalogue, Sold stats) and **Settings** (Log out) sections and icons. On desktop it collapses to an icon rail with tooltips, remembered per browser; on phones it is a **Menu** drawer. Log out moved here from the catalogue header.
- **Sold stats** view: items sold, revenue, profit (after shipping), average sale price, sell-through, sale vs list price, data-quality counts, revenue per month (last 12) and revenue by type.
- App version shown in the sidebar.
- Playwright end-to-end tests (`npm run e2e`).

## 0.1.0

Everything before versioning: password-protected catalogue on Cloudflare Workers, D1 and R2; editing with approval; sold/undo; sales channel and shipping; photo upload, white background and downloads; import from the original catalogue.
