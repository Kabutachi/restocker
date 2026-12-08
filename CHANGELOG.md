# Changelog

Versions follow [semantic versioning](https://semver.org). The version lives in `package.json`; the Worker shows it at the bottom of the sidebar.

## Unreleased

- **Catalogue header** redone. Status tabs (All, For sale, Listed, Keeping, Maybe keep, Sold) show how many items each has, following the search and filters, and pick which items the grid shows. Under them, the numbers change with the tab: list value, min total and where items are listed for items on sale; revenue, profit, average price and a split by channel for Sold. The filter rows became dropdown buttons that show how many options are picked.
- **Item window** is almost full screen: photos on the left 40%, all fields on the right 60% with their own scrolling and the Save bar pinned at the bottom. On phones it is full screen with the photo on top.

- **Delete…** button in the item dialog removes the whole item: its row, its photos and their files in storage (full, thumbnail and pre-white-background original). The browser asks for confirmation first, naming the item and its photo count.
- **Grey and black backgrounds** for new photos, next to white, for white or light items. The preview has a **Background** choice (Original, White, Grey, Black); the item is cut out once and switching colours is instant. **Erase leftovers** now erases to whichever colour is chosen.

## 0.2.0

First versioned release.

- Sidebar navigation with **Main** (Catalogue, Sold stats) and **Settings** (Log out) sections and icons. On desktop it collapses to an icon rail with tooltips, remembered per browser; on phones it is a **Menu** drawer. Log out moved here from the catalogue header.
- **Sold stats** view: items sold, revenue, profit (after shipping), average sale price, sell-through, sale vs list price, data-quality counts, revenue per month (last 12) and revenue by type.
- App version shown in the sidebar.
- Playwright end-to-end tests (`npm run e2e`).

## 0.1.0

Everything before versioning: password-protected catalogue on Cloudflare Workers, D1 and R2; editing with approval; sold/undo; sales channel and shipping; photo upload, white background and downloads; import from the original catalogue.
