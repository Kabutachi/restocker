"use strict";
// Resale Stock — catalog + editor. Plain JS, no build step.

// ---- vocabularies (from the original artifact) ---------------------------------
const STATUS = [["new", "New"], ["review", "Review"], ["listed", "Listed"], ["sold", "Sold"], ["kept", "Kept"]];
const MANUAL = new Set(["new", "review", "kept"]); // picked by hand; Listed follows "Listed on", Sold uses the Sold dialog
const INTEREST = [["none", "None"], ["low", "Low"], ["mid", "Medium"], ["high", "High"]];
const WHEN = [["now", "List now"], ["spring", "Spring (Mar–May)"]];
const MAT = [["leather", "Leather"], ["faux", "Leather look"]];
const THEMES = [["trachten", "Trachten"], ["outdoor", "Ski & outdoor"], ["maybe-keep", "Maybe keep"]];
const TYPES = [["jacket", "Jackets & coats"], ["trousers", "Jeans & trousers"], ["dress", "Dresses & skirts"], ["top", "Tops & blouses"], ["knit", "Knit & hoodies"], ["shoes", "Shoes"], ["bag", "Bags & belts"], ["swim", "Swimwear"], ["other", "Ties & other"]];
const COLS = [["black", "Black", "#111"], ["white", "White / cream", "#f4f1e8"], ["grey", "Grey", "#8f9592"], ["brown", "Brown / beige", "#8a6040"], ["red", "Red", "#c8262c"], ["pink", "Pink", "#ef8fb4"], ["blue", "Blue / navy", "#2b4f8f"], ["green", "Green / olive", "#5f7a3a"], ["purple", "Purple", "#6f3fa8"], ["yellow", "Yellow / gold", "#e3b52a"], ["print", "Pattern", "linear-gradient(135deg,#c8262c 0 33%,#2b4f8f 33% 66%,#e3b52a 66%)"]];
const TAGS = [...MAT, ...THEMES];
const NAME = (list) => Object.fromEntries(list.map(([v, l]) => [v, l]));
const ST_NAME = NAME(STATUS), INT_NAME = NAME(INTEREST), TYPE_NAME = NAME(TYPES), WHEN_NAME = NAME(WHEN),
  COL_NAME = NAME(COLS), TAG_NAME = NAME(TAGS);
const INT_RANK = { none: 0, low: 1, mid: 2, high: 3 };
// Sales channels come from the server (/api/channels) so new ones can be added without a code change.
let CHANNELS = [];
let ON_NAME = {};
const NO_CHANNEL = "_none"; // filter value for sales with no channel recorded
const onLabel = (id) => (id ? ON_NAME[id] || id : "Unknown");
const shipOf = (x) => x.ship_cost ?? 0;

// Editable fields, in form order. kind: text | long | num | int | date | select | picks | tags
const FIELDS = [
  { k: "name", label: "Name", kind: "text", wide: true, group: "Item" },
  { k: "brand", label: "Brand", kind: "text", group: "Item" },
  { k: "size", label: "Size", kind: "text", group: "Item" },
  { k: "type", label: "Type", kind: "select", opts: [["", "—"], ...TYPES], group: "Item" },
  { k: "pieces", label: "Pieces", kind: "int", group: "Item" },
  { k: "status", label: "Status", kind: "select", opts: STATUS, group: "Item" },
  { k: "season", label: "Season", kind: "select", opts: WHEN, group: "Item" },
  { k: "listed_on", label: "Listed on", kind: "picks", opts: [], wide: true, group: "Item" },
  { k: "listed_at", label: "Listed since", kind: "date", group: "Item" },
  { k: "where_sell", label: "Plan to sell on", kind: "text", wide: true, group: "Item" },
  { k: "list_price", label: "List price €", kind: "num", group: "Prices" },
  { k: "min_price", label: "Min price €", kind: "num", group: "Prices" },
  { k: "buy_price", label: "Bought for €", kind: "num", group: "Prices" },
  // soldOnly: shown in the form only once the item is sold (the Sold… dialog fills them first)
  { k: "sell_price", label: "Sold for €", kind: "num", group: "Prices", soldOnly: true },
  { k: "sold_at", label: "Sold date", kind: "date", group: "Prices", soldOnly: true },
  { k: "sold_on", label: "Sold on", kind: "select", opts: [["", "Unknown"]], group: "Prices", soldOnly: true },
  { k: "ship_cost", label: "Shipping paid €", kind: "num", group: "Prices", soldOnly: true },
  { k: "interest", label: "Interest", kind: "select", opts: INTEREST, group: "Buyer interest" },
  { k: "views", label: "Views", kind: "int", group: "Buyer interest" },
  { k: "likes", label: "Likes", kind: "int", group: "Buyer interest" },
  { k: "colors", label: "Colours", kind: "picks", opts: COLS, wide: true, group: "Tags" },
  { k: "tags", label: "Tags", kind: "tags", opts: TAGS, wide: true, group: "Tags" },
  { k: "vinted_text", label: "Vinted listing text", kind: "long", wide: true, group: "Texts", copy: true },
  { k: "note", label: "Note", kind: "long", wide: true, group: "Texts" },
  { k: "owner_note", label: "Owner's price note", kind: "long", wide: true, group: "Texts" },
];
const FIELD = Object.fromEntries(FIELDS.map((f) => [f.k, f]));

// ---- helpers -------------------------------------------------------------------
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const eur = (n) => (n == null ? "—" : "€" + n.toLocaleString("de-AT", { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 }));
const today = () => new Date().toLocaleDateString("sv-SE"); // YYYY-MM-DD in local time

async function api(path, opts = {}) {
  const json = typeof opts.body === "string";
  const r = await fetch(path, { ...opts, headers: json ? { "content-type": "application/json" } : undefined });
  if (r.status === 401) {
    location.href = "/login";
    throw new Error("Not logged in");
  }
  const data = await r.json().catch(() => null);
  if (!r.ok) throw Object.assign(new Error((data && data.error) || "Error " + r.status), { status: r.status, data });
  return data;
}

let toastTimer;
function toast(msg) {
  let t = document.querySelector(".toast");
  if (!t) document.body.append((t = Object.assign(document.createElement("div"), { className: "toast" })));
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 2600);
}

// ---- state ---------------------------------------------------------------------
let ITEMS = [];
let view = [];
let curId = null; // item open in the dialog
let ph = 0; // photo index
const sel = { lon: new Set(), age: new Set(), int: new Set(), when: new Set(), on: new Set(), mat: new Set(), type: new Set(), col: new Set(), theme: new Set(), tag: new Set() };
const byId = (id) => ITEMS.find((x) => x.id === id);
function replaceItem(item) {
  const i = ITEMS.findIndex((x) => x.id === item.id);
  if (i >= 0) ITEMS[i] = item;
  else ITEMS.push(item);
}

// ---- filters & grid ------------------------------------------------------------
function makeChips(gid, list, key) {
  const g = $(gid);
  for (const [v, label, col] of list) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "chip";
    b.setAttribute("aria-pressed", "false");
    if (col) {
      const s = document.createElement("span");
      s.className = "sw";
      s.style.background = col;
      b.append(s);
    }
    b.append(label);
    b.onclick = () => {
      sel[key].has(v) ? sel[key].delete(v) : sel[key].add(v);
      b.setAttribute("aria-pressed", sel[key].has(v));
      pillLabels();
      render();
    };
    g.append(b);
  }
}
makeChips("g-int", INTEREST, "int");
makeChips("g-when", WHEN, "when");
makeChips("g-mat", MAT, "mat");
makeChips("g-type", TYPES, "type");
makeChips("g-col", COLS, "col");
makeChips("g-theme", THEMES, "theme");

// Status tabs: one status at a time, or All. Counts follow the search and the other filters.
let tab = "all";
const TABS = [["all", "All"], ...STATUS];
function makeTabs() {
  $("tabs").innerHTML = TABS.map(([v, label]) =>
    `<button type="button" class="tab" data-tab="${v}" aria-pressed="${v === tab}">` +
    (v === "all" ? "" : `<span class="dot ${v}"></span>`) + `${esc(label)} <b data-count="${v}">0</b></button>`).join("");
  $("tabs").onclick = (e) => {
    const b = e.target.closest("[data-tab]");
    if (!b) return;
    tab = b.dataset.tab;
    $("tabs").querySelectorAll("[data-tab]").forEach((x) => x.setAttribute("aria-pressed", String(x.dataset.tab === tab)));
    b.scrollIntoView({ block: "nearest", inline: "nearest" });
    render();
  };
}
makeTabs();

// Filter dropdowns: the pill shows how many options are picked; one open at a time.
const dds = [...document.querySelectorAll("#filters details.dd")];
function pillLabels() {
  for (const d of dds) {
    const n = d.dataset.key.split(",").reduce((t, k) => t + sel[k].size, 0);
    const s = d.querySelector("summary");
    s.dataset.base ??= s.textContent;
    s.textContent = n ? `${s.dataset.base} · ${n}` : s.dataset.base;
    d.classList.toggle("on", n > 0);
  }
}
dds.forEach((d) => d.addEventListener("toggle", () => { if (d.open) dds.forEach((o) => o !== d && (o.open = false)); }));
document.addEventListener("click", (e) => { if (!e.target.closest("#filters details.dd")) dds.forEach((d) => (d.open = false)); });
document.addEventListener("keydown", (e) => {
  const d = dds.find((x) => x.open);
  if (e.key === "Escape" && d) { d.open = false; d.querySelector("summary").focus(); }
});

const anyOf = (set, vals) => set.size === 0 || vals.some((v) => set.has(v));
// Days an item has been listed, from listed_at (YYYY-MM-DD); null when the date is unknown.
const listedDays = (it) => (it.listed_at ? Math.max(0, Math.round((Date.parse(today()) - Date.parse(it.listed_at)) / 864e5)) : null);
const AGES = [["lt7", "Under 7 days"], ["7to30", "7 to 30 days"], ["gt30", "Over 30 days"], ["unknown", "Date not set"]];
function ageOf(it) {
  if (it.status !== "listed") return [];
  const d = listedDays(it);
  return [d == null ? "unknown" : d < 7 ? "lt7" : d <= 30 ? "7to30" : "gt30"];
}
makeChips("g-age", AGES, "age");
// Everything but the status tab, so each tab can show its own count.
function matching() {
  const q = $("q").value.trim().toLowerCase();
  return ITEMS.filter((it) =>
    anyOf(sel.int, [it.interest]) && anyOf(sel.when, [it.season]) &&
    anyOf(sel.lon, it.listed_on || []) && anyOf(sel.age, ageOf(it)) &&
    anyOf(sel.on, it.status === "sold" ? [it.sold_on || NO_CHANNEL] : []) &&
    anyOf(sel.mat, it.tags) && anyOf(sel.type, [it.type]) && anyOf(sel.col, it.colors) && anyOf(sel.theme, it.tags) &&
    anyOf(sel.tag, it.tags) &&
    (!q || String(it.id) === q || [it.name, it.brand, it.size, it.vinted_text, it.note, it.owner_note, it.where_sell,
      it.colors.join(" "), it.tags.map(tagLabel).join(" "), TYPE_NAME[it.type], it.sold_on && onLabel(it.sold_on)].join(" ").toLowerCase().includes(q)));
}
function filtered(base = matching()) {
  const r = tab === "all" ? base.slice() : base.filter((x) => x.status === tab);
  const s = $("sort").value;
  const price = (x) => (x.status === "sold" ? x.sell_price : x.list_price) ?? 0;
  if (s === "hi") r.sort((a, b) => price(b) - price(a) || a.id - b.id);
  if (s === "lo") r.sort((a, b) => price(a) - price(b) || a.id - b.id);
  if (s === "int") r.sort((a, b) => INT_RANK[b.interest] - INT_RANK[a.interest] || (b.likes ?? 0) - (a.likes ?? 0) || a.id - b.id);
  if (s === "upd") r.sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)));
  if (s === "sold") r.sort((a, b) => String(b.sold_at ?? "").localeCompare(String(a.sold_at ?? "")) || a.id - b.id);
  return r;
}

// Header numbers for the tab in view. stat(value, label, cls) is one figure with its caption.
const stat = (v, label, cls) => `<div class="stat"><b${cls ? ` class="${cls}"` : ""}>${v}</b><span>${esc(label)}</span></div>`;
// A thin stacked bar with a legend, e.g. where listed items are or where sold ones went.
function splitBar(label, rows) {
  rows = rows.filter((r) => r[1] > 0).sort((x, y) => y[1] - x[1]);
  const total = rows.reduce((t, r) => t + r[1], 0);
  if (!total) return "";
  return `<div class="split" data-testid="split"><div class="bar">` +
    rows.map(([, n], i) => `<span class="s${Math.min(i, 3)}" style="width:${(n / total) * 100}%"></span>`).join("") +
    `</div><span>${esc(label)}: ` + rows.map(([name, n], i) => (i ? " · " : "") + (i ? "" : "<b>") + `${esc(name)} ${n}` + (i ? "" : "</b>")).join("") + `</span></div>`;
}
function countBy(list, key) {
  const m = new Map();
  for (const x of list) { const k = key(x); m.set(k, (m.get(k) || 0) + 1); }
  return [...m];
}
function headerStats(list) {
  const sum = (l, f) => l.reduce((t, x) => t + (f(x) ?? 0), 0);
  const n = list.length, pieces = sum(list, (x) => x.pieces);
  const count = (lbl) => stat(`${n} <small>· ${pieces} ${pieces === 1 ? "piece" : "pieces"}</small>`, lbl);
  const hot = list.filter((x) => x.interest === "high" || x.interest === "mid").length;
  const sold = list.filter((x) => x.status === "sold");
  const withBuy = sold.filter((x) => x.buy_price != null && x.sell_price != null);
  const profit = withBuy.length ? sum(withBuy, (x) => x.sell_price - x.buy_price - shipOf(x)) : null;
  // An item listed on two channels counts once on each.
  const where = (l) => splitBar("Where", countBy(l.flatMap((x) => (x.listed_on && x.listed_on.length ? x.listed_on : [null])), (c) => (c ? onLabel(c) : "Not set")));
  if (tab === "sold") {
    const priced = sold.filter((x) => x.sell_price != null);
    return stat(n, "Sold") + stat(eur(sum(priced, (x) => x.sell_price)), "Revenue") +
      stat(eur(profit), profit == null ? "Profit" : `Profit (${withBuy.length} with cost)`, profit == null ? "" : profit >= 0 ? "pos" : "neg") +
      stat(priced.length ? eur(Math.round((sum(priced, (x) => x.sell_price) / priced.length) * 100) / 100) : "—", "Average price") +
      splitBar("Sold on", countBy(sold, (x) => onLabel(x.sold_on)));
  }
  if (tab === "all") {
    const sale = list.filter((x) => x.status === "new" || x.status === "review" || x.status === "listed");
    return stat(n, "Items") + stat(sale.length, "To sell") + stat(eur(sum(sale, (x) => x.list_price)), "List value") +
      stat(`${sold.length} <small>· ${eur(sum(sold, (x) => x.sell_price))}</small>`, "Sold") +
      (profit == null ? "" : stat(eur(profit), "Profit", profit >= 0 ? "pos" : "neg")) +
      splitBar("Status", STATUS.map(([v, l]) => [l, list.filter((x) => x.status === v).length]));
  }
  const label = { listed: "Listed now" }[tab] || ST_NAME[tab];
  const old = list.filter((x) => (listedDays(x) ?? 0) > 30).length;
  return count(label) + stat(eur(sum(list, (x) => x.list_price)), "List value") + stat(eur(sum(list, (x) => x.min_price)), "Min total") +
    (tab === "listed" ? stat(old, "Listed 30+ days", old ? "neg" : "") + stat(hot, "With interest") + where(list) :
      tab === "kept" ? "" : stat(hot, "With interest"));
}

function render() {
  refreshTagFilter();
  const base = matching();
  view = filtered(base);
  for (const [v] of TABS) {
    const el = $("tabs").querySelector(`[data-count="${v}"]`);
    if (el) el.textContent = v === "all" ? base.length : base.filter((x) => x.status === v).length;
  }
  $("stats").innerHTML = headerStats(view);
  $("shown").textContent = view.length === ITEMS.length ? "" : `${view.length} of ${ITEMS.length} shown`;

  const g = $("grid");
  g.innerHTML = "";
  $("empty").hidden = view.length > 0;
  for (const it of view) {
    const c = document.createElement("button");
    c.type = "button";
    c.className = "card " + it.status;
    const thumb = it.photos[0] && it.photos[0].thumb;
    const badge = it.status === "review" ? "" : `<span class="st ${it.status}">${ST_NAME[it.status]}</span>`;
    const price = it.status === "sold"
      ? `<span class="tag">${eur(it.sell_price)}</span><span class="min">${esc(it.sold_at || "")}</span>` +
        (it.sold_on ? `<span class="min">${esc(onLabel(it.sold_on))}</span>` : "")
      : `<span class="tag">${eur(it.list_price)}</span><span class="min">min ${eur(it.min_price)}</span>` +
        `<span class="when ${it.season}">${it.season === "now" ? "Now" : "Spring"}</span>`;
    const interest = it.interest !== "none"
      ? `<span class="int ${it.interest}">${INT_NAME[it.interest]} interest${it.likes ? " · ♥ " + it.likes : ""}</span>` : "";
    c.innerHTML = (thumb ? `<img class="ph" loading="lazy" src="${esc(thumb)}" alt="">` : `<div class="ph noph">No photo yet</div>`) +
      badge + `<div class="body"><span class="idn">#${it.id}</span><span class="nm">${esc(it.name)}</span>` +
      `<span class="br">${esc(it.brand || "")}${it.size ? " · " + esc(it.size) : ""}</span>` +
      `<div class="pr">${price}${interest}</div>` +
      (it.owner_note ? `<span class="own">Owner: ${esc(it.owner_note)}</span>` : "") + `</div>`;
    c.onclick = () => openItem(it.id);
    g.append(c);
  }
}
["q", "sort"].forEach((id) => $(id).addEventListener("input", render));
$("reset").onclick = () => {
  Object.values(sel).forEach((s) => s.clear());
  document.querySelectorAll(".chip[aria-pressed]").forEach((b) => b.setAttribute("aria-pressed", "false"));
  dds.forEach((d) => (d.open = false));
  pillLabels();
  $("q").value = "";
  $("sort").value = "id";
  render();
};
$("logout").onclick = async () => {
  await fetch("/api/logout", { method: "POST" });
  location.href = "/login";
};
$("new").onclick = async () => {
  try {
    const item = await api("/api/items", { method: "POST", body: JSON.stringify({ name: "New item" }) });
    replaceItem(item);
    render();
    openItem(item.id);
  } catch (e) {
    toast(e.message);
  }
};

// ---- item dialog ---------------------------------------------------------------
const dlg = $("dlg");

function openItem(id) {
  curId = id;
  ph = 0;
  fill();
  if (!dlg.open) dlg.showModal();
}

function showPhotos() {
  const it = byId(curId);
  const n = it.photos.length;
  ph = Math.max(0, Math.min(ph, n - 1));
  $("big").hidden = !n;
  $("nophoto").hidden = !!n;
  $("cnt").hidden = !n;
  $("pl").hidden = $("pr").hidden = n < 2;
  $("strip").hidden = n < 2;
  $("phl").disabled = !n || ph === 0;
  $("phr").disabled = !n || ph === n - 1;
  $("phdel").disabled = !n;
  $("phdl").disabled = $("phdlall").disabled = !n;
  $("phdlo").hidden = !(n && it.photos[ph].orig);
  const strip = $("strip");
  strip.innerHTML = "";
  it.photos.forEach((p, k) => {
    const im = document.createElement("img");
    im.src = p.thumb;
    im.alt = "";
    im.className = k === ph ? "on" : "";
    im.onclick = () => { ph = k; showPhotos(); };
    strip.append(im);
  });
  if (!n) return;
  $("big").src = it.photos[ph].url;
  $("big").alt = it.name + " photo " + (ph + 1);
  $("cnt").textContent = ph + 1 + " / " + n;
}

// form values ⇄ item values
function norm(f, v) {
  if (f.kind === "picks") return Array.isArray(v) ? f.opts.map(([o]) => o).filter((o) => v.includes(o)) : [];
  // Tags: built-in ones in their fixed order, then the item's own in the order they were added.
  if (f.kind === "tags") return Array.isArray(v) ? [...f.opts.map(([o]) => o).filter((o) => v.includes(o)), ...v.filter((x) => !TAG_NAME[x])] : [];
  if (v === undefined || v === null || v === "") return f.k === "name" ? "" : null;
  if (f.kind === "num" || f.kind === "int") return typeof v === "number" ? v : Number(String(v).replace(",", "."));
  return typeof v === "string" ? v.trim() || (f.k === "name" ? "" : null) : v;
}
function readForm() {
  const out = {};
  for (const f of FIELDS) {
    const el = document.querySelector(`#info [data-k="${f.k}"]`);
    if (!el) continue;
    if (f.kind === "picks" || f.kind === "tags") out[f.k] = norm(f, [...el.querySelectorAll('[aria-pressed="true"]')].map((b) => b.dataset.v));
    else out[f.k] = norm(f, el.value);
  }
  return out;
}
function changes() {
  const it = byId(curId), now = readForm(), diff = {};
  for (const [k, v] of Object.entries(now)) if (JSON.stringify(v) !== JSON.stringify(norm(FIELD[k], it[k]))) diff[k] = v;
  return diff;
}
function invalid(diff) {
  for (const [k, v] of Object.entries(diff)) {
    const f = FIELD[k];
    if ((f.kind === "num" || f.kind === "int") && v !== null && (!Number.isFinite(v) || v < 0)) return `${f.label}: enter a number`;
    if (f.kind === "int" && v !== null && !Number.isInteger(v)) return `${f.label}: enter a whole number`;
    if (k === "name" && !v) return "Name cannot be empty";
  }
  return null;
}
function fmt(k, v) {
  const f = FIELD[k];
  if (v === null || v === "" || (Array.isArray(v) && !v.length)) return "—";
  if (f.kind === "picks" || f.kind === "tags") return v.map((x) => COL_NAME[x] || TAG_NAME[x] || ON_NAME[x] || x).join(", ");
  if (f.kind === "select") return (f.opts.find(([o]) => o === v) || [v, v])[1];
  if (f.kind === "num") return Number.isFinite(v) ? eur(v) : String(v);
  return String(v);
}

function fieldHtml(f, it) {
  const v = it[f.k];
  let input;
  if (f.kind === "select") {
    // Status: New, Review and Kept are picked here. Listed and Sold are shown, not picked.
    const locked = f.k === "status" && it.status === "sold";
    const opts = f.k === "status" && !locked ? f.opts.filter(([o]) => MANUAL.has(o) || o === it.status) : f.opts;
    const tip = locked ? "Use “Undo sale” to change" : "";
    input = `<select data-k="${f.k}"${locked ? ` disabled title="${tip}"` : ""}>` +
      opts.map(([o, l]) => `<option value="${esc(o)}"${(v ?? "") === o ? " selected" : ""}>${esc(l)}</option>`).join("") + `</select>`;
  } else if (f.kind === "picks") {
    input = `<div class="picks" data-k="${f.k}">` + f.opts.map(([o, l, col]) =>
      `<button type="button" class="chip" data-v="${esc(o)}" aria-pressed="${(v || []).includes(o)}">` +
      (col ? `<span class="sw" style="background:${col}"></span>` : "") + `${esc(l)}</button>`).join("") + `</div>`;
  } else if (f.kind === "tags") {
    // Built-in tags toggle like other chips; the item's own tags follow, then "+" to add one.
    const own = (v || []).filter((x) => !TAG_NAME[x]);
    input = `<div class="picks tags" data-k="${f.k}">` +
      [...f.opts.map(([o, l]) => [o, l, (v || []).includes(o)]), ...own.map((x) => [x, x, true])].map(([o, l, on]) =>
        `<button type="button" class="chip" data-v="${esc(o)}" aria-pressed="${on}">${esc(l)}</button>`).join("") +
      `<button type="button" class="chip addtag" aria-label="Add tag" title="Add tag">+</button></div>`;
  } else if (f.kind === "date") {
    input = `<input type="date" data-k="${f.k}" value="${esc(v)}">`;
  } else if (f.kind === "long") {
    input = `<textarea data-k="${f.k}" rows="${f.copy ? 5 : 3}">${esc(v)}</textarea>`;
  } else {
    const numeric = f.kind === "num" || f.kind === "int";
    input = `<input data-k="${f.k}" value="${esc(v)}"${numeric ? ` inputmode="${f.kind === "num" ? "decimal" : "numeric"}"` : ""} autocomplete="off">`;
  }
  const copy = f.copy ? `<div class="btns"><button class="btn" type="button" id="copy">Copy text</button></div>` : "";
  // Chip groups sit in a <div>: inside a <label>, a tap on the caption would toggle the first chip.
  const tag = f.kind === "picks" || f.kind === "tags" ? "div" : "label";
  return `<${tag} class="f${f.wide ? " wide" : ""}${f.copy ? " vinted" : ""}" data-field="${f.k}"><span>${esc(f.label)}</span>${input}</${tag}>${copy}`;
}

function fill() {
  const it = byId(curId);
  const idx = view.findIndex((x) => x.id === it.id);
  const groups = [...new Set(FIELDS.map((f) => f.group))];
  const banner = it.status === "sold"
    ? `<div class="banner"><span>Sold <b>${eur(it.sell_price)}</b> on ${esc(it.sold_at || "?")}` +
      `${it.sold_on ? ` via <b>${esc(onLabel(it.sold_on))}</b>` : ""}</span>` +
      `<button class="btn" type="button" id="unsell">Undo sale</button></div>` : "";
  $("info").innerHTML =
    `<div class="sub">#${it.id}${idx >= 0 ? ` · ${idx + 1} of ${view.length} shown` : ""} · ${ST_NAME[it.status]}` +
    `${it.merged_from && it.merged_from.length ? ` · merged from ${it.merged_from.map((d) => "#" + d).join(", ")}` : ""}</div>` +
    `<h2>${esc(it.name)}</h2>` + banner +
    groups.map((g) => `<fieldset><legend>${esc(g)}</legend><div class="fgrid">` +
      FIELDS.filter((f) => f.group === g && (!f.soldOnly || it.status === "sold")).map((f) => fieldHtml(f, it)).join("") +
      (g === "Prices" ? `<div class="money wide" id="money" style="grid-column:1/-1"></div>` : "") +
      `</div></fieldset>`).join("") +
    `<div class="savebar"><div class="btns">` +
    `<button class="btn" type="button" id="pv">‹ Prev</button><button class="btn" type="button" id="nx">Next ›</button>` +
    (it.status !== "sold" ? `<button class="btn" type="button" id="sell">Sold…</button>` : "") +
    `<button class="btn" type="button" id="dup">Duplicate…</button>` +
    `<button class="btn danger" type="button" id="del">Delete…</button>` +
    `</div><div class="btns"><span class="dirty" id="dirty" hidden>Unsaved changes</span>` +
    `<button class="btn" type="button" id="revert" hidden>Discard</button>` +
    `<button class="btn pri" type="button" id="save" disabled>Save…</button></div></div>`;

  const info = $("info");
  info.querySelectorAll(".picks .chip:not(.addtag)").forEach((b) => (b.onclick = () => {
    b.setAttribute("aria-pressed", b.getAttribute("aria-pressed") !== "true");
    onEdit();
  }));
  info.querySelector(".addtag").onclick = openTagAdd;
  $("copy").onclick = async (e) => {
    const ta = info.querySelector('[data-k="vinted_text"]');
    try {
      await navigator.clipboard.writeText(ta.value);
      e.currentTarget.textContent = "Copied";
    } catch {
      ta.select();
      e.currentTarget.textContent = "Selected — press copy";
    }
  };
  $("pv").onclick = () => step(-1);
  $("nx").onclick = () => step(1);
  $("save").onclick = openApprove;
  $("revert").onclick = () => fill();
  if ($("sell")) $("sell").onclick = openSell;
  if ($("unsell")) $("unsell").onclick = unsell;
  $("del").onclick = deleteItem;
  $("dup").onclick = openMerge;
  onEdit();
  showPhotos();
}

$("info").addEventListener("input", () => onEdit());
$("info").addEventListener("change", () => onEdit());

function onEdit() {
  if (!$("save")) return;
  const diff = changes();
  const n = Object.keys(diff).length;
  document.querySelectorAll("#info .f").forEach((l) => l.classList.toggle("changed", l.dataset.field in diff));
  $("dirty").hidden = $("revert").hidden = !n;
  $("save").disabled = !n;
  // live money line
  const v = readForm();
  const parts = [];
  if (v.buy_price != null && v.sell_price != null) {
    const p = v.sell_price - v.buy_price - (v.ship_cost ?? 0);
    parts.push(`Profit <b class="${p >= 0 ? "pos" : "neg"}">${eur(p)}</b>${v.ship_cost ? " after shipping" : ""}`);
  } else if (v.buy_price != null && v.list_price != null) {
    parts.push(`At list price: <b>${eur(v.list_price - v.buy_price)}</b> profit`);
  } else {
    parts.push(`Enter “Bought for” to see profit`);
  }
  $("money").innerHTML = parts.join(" · ");
}

const isDirty = () => dlg.open && curId != null && Object.keys(changes()).length > 0;
const okToLeave = () => !isDirty() || confirm("Discard unsaved changes?");

function step(d) {
  if (!view.length || !okToLeave()) return;
  const i = view.findIndex((x) => x.id === curId);
  const next = view[(i + d + view.length) % view.length];
  openItem(next.id);
}
$("pl").onclick = () => { ph--; showPhotos(); };
$("pr").onclick = () => { ph++; showPhotos(); };
$("x").onclick = () => okToLeave() && dlg.close();
dlg.addEventListener("cancel", (e) => { if (!okToLeave()) e.preventDefault(); });
dlg.addEventListener("click", (e) => { if (e.target === dlg && okToLeave()) dlg.close(); });
document.addEventListener("keydown", (e) => {
  if (!dlg.open || $("approve").open || $("selldlg").open || $("mergedlg").open) return;
  if (e.target.closest("input,textarea,select")) return;
  const n = byId(curId).photos.length;
  if (e.key === "ArrowRight" && n > 1) { ph = (ph + 1) % n; showPhotos(); }
  if (e.key === "ArrowLeft" && n > 1) { ph = (ph - 1 + n) % n; showPhotos(); }
});
let sx = null;
$("viewer").addEventListener("touchstart", (e) => { sx = e.touches[0].clientX; }, { passive: true });
$("viewer").addEventListener("touchend", (e) => {
  if (sx === null) return;
  const dx = e.changedTouches[0].clientX - sx, n = byId(curId).photos.length;
  if (Math.abs(dx) > 40 && n > 1) { ph = (ph + (dx < 0 ? 1 : -1) + n) % n; showPhotos(); }
  sx = null;
});

// ---- approve (was → now) -------------------------------------------------------
let pending = null;
function openApprove() {
  const diff = changes();
  const bad = invalid(diff);
  if (bad) return toast(bad);
  const it = byId(curId);
  pending = diff;
  $("diffrows").innerHTML = Object.entries(diff).map(([k, v]) =>
    `<tr><th>${esc(FIELD[k].label)}</th><td class="old">${esc(fmt(k, norm(FIELD[k], it[k])))}</td><td class="new">${esc(fmt(k, v))}</td></tr>`).join("");
  $("saveerr").hidden = true;
  $("ok").disabled = false;
  $("approve").showModal();
}
$("back").onclick = () => $("approve").close();
$("ok").onclick = async () => {
  const it = byId(curId);
  $("ok").disabled = true;
  try {
    const saved = await api(`/api/items/${it.id}`, {
      method: "PATCH",
      body: JSON.stringify({ ...pending, base_updated_at: it.updated_at }),
    });
    replaceItem(saved);
    $("approve").close();
    render();
    fill();
    toast("Saved");
  } catch (e) {
    if (e.status === 409 && e.data && e.data.current) {
      replaceItem(e.data.current);
      render();
      $("approve").close();
      fill();
      alert(e.message + "\n\nThe latest version is now shown. Make your change again.");
      return;
    }
    $("saveerr").textContent = e.message;
    $("saveerr").hidden = false;
    $("ok").disabled = false;
  }
};

// ---- tags ----------------------------------------------------------------------
// Two tags are the same tag when they differ only in case, spaces or punctuation (the server uses the same rule).
const tagKey = (s) => String(s).normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
const tagLabel = (t) => TAG_NAME[t] || t;

// Every built-in tag and every tag in use, with how many items in the catalogue carry it.
function allTags() {
  const n = new Map(TAGS.map(([v]) => [v, 0]));
  for (const it of ITEMS) for (const t of it.tags) n.set(t, (n.get(t) || 0) + 1);
  return [...n].map(([v, count]) => ({ v, label: tagLabel(v), count, keys: [...new Set([tagKey(v), tagKey(tagLabel(v))])] }));
}

function editDistance(a, b) {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++)
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}

// Near misses: a plural (s / es) or a typo (1 letter off, 2 for words of 8+ letters).
function closeKeys(a, b) {
  if (a === b) return false;
  const [s, l] = a.length <= b.length ? [a, b] : [b, a];
  if (l === s + "s" || l === s + "es") return true;
  if (s.length < 3) return false;
  return editDistance(a, b) <= (l.length >= 8 ? 2 : 1);
}

/** What the typed text matches: `exact` (same tag), `close` (near misses), `list` (tags to suggest). */
function tagMatch(text, skip) {
  const k = tagKey(text);
  const tags = allTags().filter((t) => !skip.has(t.v));
  const byUse = (a, b) => b.count - a.count || a.label.localeCompare(b.label);
  if (!k) return { k, exact: null, close: [], list: tags.sort(byUse).slice(0, 12) };
  const exact = allTags().find((t) => t.keys.includes(k)) || null;
  const close = exact ? [] : tags.filter((t) => t.keys.some((tk) => closeKeys(k, tk))).sort(byUse);
  const list = tags.filter((t) => t !== exact && !close.includes(t) && t.keys.some((tk) => tk.includes(k)))
    .sort((a, b) => Number(b.keys.some((x) => x.startsWith(k))) - Number(a.keys.some((x) => x.startsWith(k))) || byUse(a, b))
    .slice(0, 8);
  return { k, exact, close, list };
}

// "+" in the Tags field: type to see matching tags; a new name is created unless it is close to one that exists.
function openTagAdd() {
  const field = $("info").querySelector('[data-field="tags"]');
  let box = field.querySelector(".tagbox");
  if (box) return closeTagAdd();
  box = document.createElement("div");
  box.className = "tagbox";
  box.innerHTML = `<input type="text" maxlength="40" placeholder="Tag name" autocomplete="off" aria-label="New tag">` +
    `<div class="tagsug"></div>`;
  field.append(box);
  const input = box.querySelector("input");
  const picks = field.querySelector(".picks");
  const onItem = () => new Set([...picks.querySelectorAll('.chip[aria-pressed="true"]')].map((b) => b.dataset.v));
  const opt = (t) => `<button type="button" class="chip tagopt" data-v="${esc(t.v)}">${esc(t.label)}` +
    (t.count ? ` <small>${t.count}</small>` : "") + `</button>`;
  let m;
  const show = () => {
    const text = input.value.replace(/\s+/g, " ").trim();
    m = tagMatch(text, onItem());
    let html = "";
    if (m.exact && onItem().has(m.exact.v)) html += `<p class="tagnote">“${esc(m.exact.label)}” is already on this item.</p>`;
    else if (m.exact) html += `<div class="tagrow">${opt(m.exact)}</div>`;
    else if (m.close.length)
      html += `<div class="tagwarn" role="alert"><p>“${esc(text)}” is close to ${m.close.length === 1 ? "an existing tag" : "existing tags"}. Use ${m.close.length === 1 ? "it" : "one of them"} instead?</p>` +
        `<div class="tagrow">${m.close.map(opt).join("")}</div>` +
        `<button type="button" class="btn tagnew" data-new="${esc(text)}">Create “${esc(text)}” anyway</button></div>`;
    if (m.list.length) html += `<div class="tagrow">${m.list.map(opt).join("")}</div>`;
    if (!m.exact && !m.close.length && text)
      html += `<div class="tagrow"><button type="button" class="chip tagnew" data-new="${esc(text)}">+ Create “${esc(text)}”</button></div>`;
    box.querySelector(".tagsug").innerHTML = html;
  };
  box.querySelector(".tagsug").onclick = (e) => {
    const b = e.target.closest("button");
    if (b) addTag(b.dataset.v ?? b.dataset.new);
  };
  input.oninput = show;
  input.onkeydown = (e) => {
    if (e.key === "Escape") {
      e.preventDefault(); // keep the item dialog open
      closeTagAdd();
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (m.exact && !onItem().has(m.exact.v)) addTag(m.exact.v);
      else if (!m.exact && !m.close.length && m.k) addTag(input.value);
      // Close to an existing tag: Enter does nothing, the warning asks for a choice.
    }
  };
  show();
  input.focus();
  box.scrollIntoView({ block: "center" }); // on phones the Save bar would cover it
}
function closeTagAdd() {
  const box = $("info").querySelector('[data-field="tags"] .tagbox');
  if (box) box.remove();
}
function addTag(raw) {
  const v = raw.replace(/\s+/g, " ").trim().slice(0, 40);
  if (!tagKey(v)) return;
  const picks = $("info").querySelector('[data-field="tags"] .picks');
  let b = [...picks.querySelectorAll(".chip[data-v]")].find((x) => x.dataset.v === v);
  if (!b) {
    b = document.createElement("button");
    b.type = "button";
    b.className = "chip";
    b.dataset.v = v;
    b.textContent = v;
    b.onclick = () => {
      b.setAttribute("aria-pressed", b.getAttribute("aria-pressed") !== "true");
      onEdit();
    };
    picks.querySelector(".addtag").before(b);
  }
  b.setAttribute("aria-pressed", "true");
  closeTagAdd();
  onEdit();
  picks.querySelector(".addtag").focus();
}

// The Tags filter lists the tags people added (built-in ones sit in the rows above).
let tagFilterSig = null;
function refreshTagFilter() {
  const own = [...new Set(ITEMS.flatMap((it) => it.tags).filter((t) => !TAG_NAME[t]))].sort((a, b) => a.localeCompare(b));
  const sig = own.join("\n");
  if (sig === tagFilterSig) return;
  tagFilterSig = sig;
  for (const t of [...sel.tag]) if (!own.includes(t)) sel.tag.delete(t);
  const g = $("g-tag");
  g.innerHTML = "";
  makeChips("g-tag", own.map((t) => [t, t]), "tag");
  [...g.children].forEach((b, i) => b.setAttribute("aria-pressed", String(sel.tag.has(own[i]))));
  g.hidden = !own.length;
  pillLabels();
}

// ---- sold / undo ---------------------------------------------------------------
$("s-int").innerHTML = INTEREST.map(([v, l]) => `<option value="${v}">${l}</option>`).join("");
function openSell() {
  if (isDirty()) return toast("Save or discard your changes first");
  const it = byId(curId);
  $("s-price").value = it.list_price ?? "";
  $("s-date").value = today();
  $("s-int").value = it.interest;
  $("s-on").innerHTML = [["", "Not set"], ...CHANNELS.map((ch) => [ch.id, ch.label])]
    .map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join("");
  $("s-on").value = it.listed_on && it.listed_on.length === 1 ? it.listed_on[0] : guessChannel(it.where_sell);
  $("s-ship").value = "";
  $("sellerr").hidden = true;
  $("selldlg").showModal();
}
// If "Sell on" names exactly one channel, start the sale dialog on it.
function guessChannel(whereSell) {
  const text = String(whereSell || "").toLowerCase();
  const hits = CHANNELS.filter((ch) => text.includes(ch.label.toLowerCase()));
  return hits.length === 1 ? hits[0].id : "";
}
const money = (s) => {
  const raw = s.trim().replace(",", ".");
  return raw === "" ? null : Number(raw);
};
$("sellback").onclick = () => $("selldlg").close();
$("sellform").addEventListener("submit", async (e) => {
  e.preventDefault();
  const price = money($("s-price").value);
  const ship = money($("s-ship").value);
  const bad = (n) => n !== null && (!Number.isFinite(n) || n < 0);
  if (bad(price) || bad(ship)) {
    $("sellerr").textContent = bad(price) ? "Enter a price or leave it empty" : "Enter a shipping cost or leave it empty";
    $("sellerr").hidden = false;
    return;
  }
  try {
    const saved = await api(`/api/items/${curId}/sell`, {
      method: "POST",
      body: JSON.stringify({
        sell_price: price, sold_at: $("s-date").value, interest: $("s-int").value,
        sold_on: $("s-on").value || null, ship_cost: ship,
      }),
    });
    replaceItem(saved);
    $("selldlg").close();
    render();
    fill();
    toast("Marked as sold");
  } catch (err) {
    $("sellerr").textContent = err.message;
    $("sellerr").hidden = false;
  }
});
async function unsell() {
  if (isDirty()) return toast("Save or discard your changes first");
  if (!confirm("Undo this sale? The item goes back to its previous status, and the sale price, date, channel and shipping are cleared.")) return;
  try {
    replaceItem(await api(`/api/items/${curId}/unsell`, { method: "POST" }));
    render();
    fill();
    toast("Sale undone");
  } catch (e) {
    toast(e.message);
  }
}

async function deleteItem() {
  const it = byId(curId);
  const n = it.photos.length;
  const photos = n ? ` and its ${n} photo${n === 1 ? "" : "s"}` : "";
  if (!confirm(`Delete #${it.id} "${it.name}"${photos}? This cannot be undone.`)) return;
  try {
    await api(`/api/items/${it.id}`, { method: "DELETE" });
    ITEMS = ITEMS.filter((x) => x.id !== it.id);
    curId = null;
    dlg.close();
    render();
    toast("Item deleted");
  } catch (e) {
    toast(e.message);
  }
}

// ---- merge duplicates ----------------------------------------------------------
// The item open in the dialog is merged with another copy of the same thing. The user picks which one stays
// (main); the other's photos move to main and it is hidden as a duplicate. For each field filled on the
// duplicate but empty on main, a checkbox asks whether to copy it over.
const MERGE_FIELDS = ["name", "brand", "size", "type", "where_sell", "list_price", "min_price", "buy_price",
  "interest", "views", "likes", "colors", "tags", "listed_on", "vinted_text", "note", "owner_note"];
const blankField = (k, it) => {
  const v = norm(FIELD[k], it[k]);
  return v === null || v === "" || (Array.isArray(v) && !v.length) || (k === "interest" && v === "none") || (k === "name" && v === "New item");
};
let merge = null; // { a: current item id, b: other item id, main: id of the one kept }

function openMerge() {
  if (isDirty()) return toast("Save or discard your changes first");
  const it = byId(curId);
  merge = { a: it.id, b: null, main: it.id };
  $("m-pickhint").textContent = `Pick the other copy of #${it.id} ${it.name}. Closest names first.`;
  $("m-q").value = "";
  $("m-pick").hidden = false;
  $("m-compare").hidden = true;
  $("m-ok").hidden = true;
  $("m-back").textContent = "Cancel";
  $("mergeerr").hidden = true;
  mergeList();
  $("mergedlg").showModal();
  $("m-q").focus();
}
function mergeList() {
  const q = $("m-q").value.trim().toLowerCase().replace(/^#/, "");
  // With no search, items sharing the most words (name, brand, size, type) with this one come first.
  const words = (x) => new Set([x.name, x.brand, x.size, x.type].join(" ").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1));
  const mine = words(byId(merge.a));
  const score = (x) => [...words(x)].filter((w) => mine.has(w)).length;
  const hits = ITEMS.filter((x) => x.id !== merge.a && (!q || String(x.id) === q ||
    [x.name, x.brand, x.size, TYPE_NAME[x.type]].join(" ").toLowerCase().includes(q)))
    .map((x) => [x, String(x.id) === q ? 1e6 : score(x)])
    .sort((x, y) => y[1] - x[1] || x[0].id - y[0].id).slice(0, 30).map(([x]) => x);
  $("m-list").innerHTML = hits.length ? hits.map((x) =>
    `<button type="button" class="mrow" data-id="${x.id}">${mergeThumb(x)}<span><b>#${x.id} ${esc(x.name)}</b>` +
    `<small>${esc([x.brand, x.size, ST_NAME[x.status]].filter(Boolean).join(" · "))} · ${x.photos.length} photo${x.photos.length === 1 ? "" : "s"}</small></span></button>`).join("")
    : `<p class="sub">No other item matches.</p>`;
}
const mergeThumb = (x) => x.photos.length ? `<img src="${esc(x.photos[0].thumb)}" alt="">` : `<span class="nothumb"></span>`;
$("m-q").addEventListener("input", mergeList);
$("m-list").onclick = (e) => {
  const b = e.target.closest("[data-id]");
  if (!b) return;
  merge.b = Number(b.dataset.id);
  // A sold item has to stay: merging it away would drop the sale from the stats.
  merge.main = byId(merge.b).status === "sold" && byId(merge.a).status !== "sold" ? merge.b : merge.a;
  $("m-pick").hidden = true;
  $("m-compare").hidden = false;
  $("m-ok").hidden = false;
  $("m-back").textContent = "Back";
  mergeCompare();
};
function mergeCompare() {
  const main = byId(merge.main), dup = byId(merge.main === merge.a ? merge.b : merge.a);
  $("m-pair").innerHTML = [merge.a, merge.b].map((id) => {
    const x = byId(id);
    return `<label class="mcard${id === merge.main ? " on" : ""}"><input type="radio" name="m-main" value="${id}"${id === merge.main ? " checked" : ""}>` +
      `${mergeThumb(x)}<span><b>#${x.id} ${esc(x.name)}</b><small>${esc(ST_NAME[x.status])} · ${x.photos.length} photo${x.photos.length === 1 ? "" : "s"}</small>` +
      `<em>${id === merge.main ? "Main: kept" : "Duplicate: hidden"}</em></span></label>`;
  }).join("");
  const rows = MERGE_FIELDS.filter((k) => !blankField(k, dup) && blankField(k, main));
  $("m-fields").innerHTML = rows.length
    ? `<p class="sub">Filled on #${dup.id} but empty on #${main.id}. Tick the ones to copy:</p>` +
      `<table class="diff mfields"><tbody>` + rows.map((k) =>
        `<tr><td><input type="checkbox" data-k="${k}" id="m-f-${k}" checked></td>` +
        `<th><label for="m-f-${k}">${esc(FIELD[k].label)}</label></th><td class="new">${esc(fmt(k, norm(FIELD[k], dup[k])))}</td></tr>`).join("") +
      `</tbody></table>`
    : `<p class="sub">Nothing to copy: every field filled on #${dup.id} is empty there or already filled on #${main.id}.</p>`;
  const n = dup.photos.length;
  $("m-summary").textContent = `${n ? `${n} photo${n === 1 ? "" : "s"} move${n === 1 ? "s" : ""} from #${dup.id} to #${main.id}. ` : ""}` +
    `#${dup.id} is marked as a duplicate of #${main.id} and hidden from the catalogue.`;
  const blocked = dup.status === "sold";
  $("mergeerr").hidden = !blocked;
  if (blocked) $("mergeerr").textContent = `#${dup.id} is sold. Keep it as the main item, or undo its sale first.`;
  $("m-ok").disabled = blocked;
}
$("m-pair").addEventListener("change", (e) => {
  if (e.target.name !== "m-main") return;
  merge.main = Number(e.target.value);
  mergeCompare();
});
$("m-back").onclick = () => {
  if ($("m-compare").hidden) return $("mergedlg").close();
  $("m-pick").hidden = false;
  $("m-compare").hidden = true;
  $("m-ok").hidden = true;
  $("m-back").textContent = "Cancel";
  $("mergeerr").hidden = true;
};
$("m-ok").onclick = async () => {
  const main = byId(merge.main), dup = byId(merge.main === merge.a ? merge.b : merge.a);
  const fields = {};
  $("m-fields").querySelectorAll("input[data-k]:checked").forEach((c) => {
    const k = c.dataset.k;
    fields[k] = norm(FIELD[k], dup[k]);
    if (k === "listed_on" && dup.listed_at) fields.listed_at = dup.listed_at;
  });
  $("m-ok").disabled = true;
  try {
    const r = await api(`/api/items/${main.id}/merge`, {
      method: "POST",
      body: JSON.stringify({ from: dup.id, fields, base_updated_at: main.updated_at }),
    });
    ITEMS = ITEMS.filter((x) => x.id !== dup.id);
    replaceItem(r.item);
    $("mergedlg").close();
    curId = main.id;
    ph = 0;
    render();
    fill();
    toast(`Merged #${dup.id} into #${main.id}`);
  } catch (e) {
    $("mergeerr").textContent = e.message;
    $("mergeerr").hidden = false;
    $("m-ok").disabled = false;
  }
};

// ---- photos: resize in the browser, then upload --------------------------------
async function decode(file) {
  try {
    return await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      return img;
    } finally {
      URL.revokeObjectURL(url);
    }
  }
}
// Draws a photo onto a canvas no larger than maxSide on its long edge.
function toCanvas(src, maxSide) {
  const w0 = src.width || src.naturalWidth, h0 = src.height || src.naturalHeight;
  const s = Math.min(1, maxSide / Math.max(w0, h0));
  const cv = document.createElement("canvas");
  cv.width = Math.round(w0 * s);
  cv.height = Math.round(h0 * s);
  const ctx = cv.getContext("2d");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(src, 0, 0, cv.width, cv.height);
  return cv;
}
async function toBlob(cv, quality) {
  const blob = (type) => new Promise((r) => cv.toBlob(r, type, quality));
  let b = await blob("image/webp");
  if (!b || b.type !== "image/webp") b = await blob("image/jpeg");
  return b;
}
const resize = (src, maxSide, quality) => toBlob(toCanvas(src, maxSide), quality);

// ---- white background (test version) -------------------------------------------
// @imgly/background-removal runs in the browser, in a Web Worker (public/vendor/bg-worker.js); the photo never
// leaves the device. The first use downloads the small model (~44 MB) from BG_DATA. Keep its version in step with
// the bundle in public/vendor.
const BG_DATA = "https://staticimgly.com/@imgly/background-removal-data/1.7.0/dist/";
let bgWorker = null, bgSeq = 0;
const bgJobs = new Map();
function bgRemove(blob, onProgress) {
  if (!bgWorker) {
    bgWorker = new Worker("/vendor/bg-worker.js", { type: "module" });
    bgWorker.onmessage = ({ data }) => {
      const job = bgJobs.get(data.id);
      if (!job) return;
      if (data.progress) return job.onProgress(data.progress);
      bgJobs.delete(data.id);
      if (data.error) job.reject(new Error(data.error));
      else job.resolve(data.blob);
    };
    bgWorker.onerror = (e) => {
      e.preventDefault();
      for (const job of bgJobs.values()) job.reject(new Error(e.message || "Background removal could not start"));
      bgJobs.clear();
      bgWorker.terminate();
      bgWorker = null;
    };
  }
  return new Promise((resolve, reject) => {
    const id = ++bgSeq;
    bgJobs.set(id, { resolve, reject, onProgress });
    const config = { publicPath: BG_DATA, model: "isnet_quint8", output: { format: "image/png" }, fetchArgs: { cache: "force-cache" } };
    bgWorker.postMessage({ id, blob, config });
  });
}
/** The cut-out item placed on a plain colour, as a new canvas. */
function onColor(cut, color) {
  const c = Object.assign(document.createElement("canvas"), { width: cut.width, height: cut.height });
  const x = c.getContext("2d");
  x.fillStyle = color;
  x.fillRect(0, 0, c.width, c.height);
  x.drawImage(cut, 0, 0);
  return c;
}
/** Removes the background: returns the item on a transparent canvas, leftovers already cleaned up. */
async function cutOut(cv, onProgress) {
  const png = await new Promise((r) => cv.toBlob(r, "image/png")); // lossless input for the model
  const cut = await bgRemove(png, ({ key, done, total }) => { if (key.startsWith("fetch:/models/")) onProgress(done / total); });
  const bmp = await createImageBitmap(cut);
  const out = document.createElement("canvas");
  out.width = cv.width;
  out.height = cv.height;
  const o = out.getContext("2d", { willReadFrequently: true });
  o.drawImage(bmp, 0, 0, out.width, out.height);
  if (bmp.close) bmp.close();
  const px = o.getImageData(0, 0, out.width, out.height);
  cleanCut(px);
  o.putImageData(px, 0, 0); // stays transparent; the chosen colour goes behind it in onColor()
  return out;
}

// The model marks background it is unsure about (shelves, a glass, a hanger) as half see-through.
// On a dark item in a busy room that leaves grey ghosts. This keeps only what the model is fairly sure
// of, and only the main object plus any other large parts of it, so loose islands disappear.
const CUT_LO = 190, CUT_HI = 245; // alpha below LO -> background, above HI -> item, ramp between
const CUT_SURE = 250; // the model is sure of the item at and above this
const CUT_BAND = 0.006; // unsure pixels count as item edge only this close to sure ones (share of the long side)
function cleanCut(px) {
  const { width: w, height: h, data: d } = px;
  const n = w * h;
  const alpha = new Uint8ClampedArray(n);
  for (let i = 0; i < n; i++) alpha[i] = ((d[i * 4 + 3] - CUT_LO) * 255) / (CUT_HI - CUT_LO);
  dropUnsureParts(d, w, h, alpha);
  // Label 4-connected parts of the solid mask; keep the largest and any at least a fifth of its size.
  const label = new Int32Array(n);
  const sizes = [0];
  const stack = new Int32Array(n);
  for (let start = 0; start < n; start++) {
    if (alpha[start] < 128 || label[start]) continue;
    const id = sizes.length;
    let top = 0, size = 0;
    stack[top++] = start;
    label[start] = id;
    while (top) {
      const p = stack[--top];
      size++;
      const x = p % w;
      if (x > 0 && !label[p - 1] && alpha[p - 1] >= 128) { label[p - 1] = id; stack[top++] = p - 1; }
      if (x < w - 1 && !label[p + 1] && alpha[p + 1] >= 128) { label[p + 1] = id; stack[top++] = p + 1; }
      if (p >= w && !label[p - w] && alpha[p - w] >= 128) { label[p - w] = id; stack[top++] = p - w; }
      if (p < n - w && !label[p + w] && alpha[p + w] >= 128) { label[p + w] = id; stack[top++] = p + w; }
    }
    sizes.push(size);
  }
  const biggest = Math.max(0, ...sizes);
  const keep = sizes.map((s) => s > 0 && s >= biggest / 5);
  // Soft edge pixels (alpha < 128) stay only next to a kept part, within 2 px.
  const near = new Uint8Array(n);
  for (let p = 0; p < n; p++) {
    if (!keep[label[p]]) continue;
    const x = p % w, y = (p / w) | 0;
    for (let dy = -2; dy <= 2; dy++) {
      const yy = y + dy;
      if (yy < 0 || yy >= h) continue;
      for (let dx = -2; dx <= 2; dx++) {
        const xx = x + dx;
        if (xx >= 0 && xx < w) near[yy * w + xx] = 1;
      }
    }
  }
  for (let i = 0; i < n; i++) d[i * 4 + 3] = near[i] ? alpha[i] : 0;
}

// The model can also be half sure about something that touches the item, like books on a shelf right
// under a sleeve. That joins the item, so cleanCut keeps it. A real edge is only a few pixels of unsure
// alpha next to sure ones; a thick unsure patch that borders the room more than the item is background.
// Unsure patches enclosed by the item (a pattern the model doubts) border the item and stay.
function dropUnsureParts(d, w, h, alpha) {
  const n = w * h;
  let sure = 0, solid = 0;
  for (let i = 0; i < n; i++) {
    if (d[i * 4 + 3] >= CUT_SURE) sure++;
    if (alpha[i] >= 128) solid++;
  }
  if (sure < solid / 2) return; // the model is unsure about most of the item: leave it as it is
  const band = Math.max(4, Math.round(CUT_BAND * Math.max(w, h)));
  // Distance from the nearest sure pixel, in 4-connected steps (two-pass chamfer).
  const dist = new Uint16Array(n).fill(65535);
  for (let i = 0; i < n; i++) if (d[i * 4 + 3] >= CUT_SURE) dist[i] = 0;
  for (let p = 0; p < n; p++) {
    const x = p % w;
    if (x > 0 && dist[p - 1] + 1 < dist[p]) dist[p] = dist[p - 1] + 1;
    if (p >= w && dist[p - w] + 1 < dist[p]) dist[p] = dist[p - w] + 1;
  }
  for (let p = n - 1; p >= 0; p--) {
    const x = p % w;
    if (x < w - 1 && dist[p + 1] + 1 < dist[p]) dist[p] = dist[p + 1] + 1;
    if (p < n - w && dist[p + w] + 1 < dist[p]) dist[p] = dist[p + w] + 1;
  }
  const near4 = (p, f) => {
    const x = p % w;
    if (x > 0) f(p - 1);
    if (x < w - 1) f(p + 1);
    if (p >= w) f(p - w);
    if (p < n - w) f(p + w);
  };
  // The room: background pixels connected to the photo's edge. Holes inside the item don't count.
  const room = new Uint8Array(n), stack = new Int32Array(n);
  let top = 0;
  for (let p = 0; p < n; p++) {
    const x = p % w;
    if ((x === 0 || x === w - 1 || p < w || p >= n - w) && d[p * 4 + 3] < CUT_LO) { room[p] = 1; stack[top++] = p; }
  }
  while (top) near4(stack[--top], (q) => { if (!room[q] && d[q * 4 + 3] < CUT_LO) { room[q] = 1; stack[top++] = q; } });
  // Walk each unsure patch beyond the edge band and count its border with the room and with the item.
  const seen = new Uint8Array(n);
  const unsure = (q) => dist[q] > band && d[q * 4 + 3] >= CUT_LO;
  for (let s = 0; s < n; s++) {
    if (seen[s] || !unsure(s)) continue;
    let len = 0, onRoom = 0, onItem = 0;
    seen[s] = 1;
    stack[len++] = s;
    for (let k = 0; k < len; k++) near4(stack[k], (q) => {
      if (seen[q]) return;
      if (unsure(q)) { seen[q] = 1; stack[len++] = q; }
      else if (room[q]) onRoom++;
      else onItem++;
    });
    if (onRoom > onItem) for (let k = 0; k < len; k++) alpha[stack[k]] = 0;
  }
}

// ---- new photos: preview each one, then upload ----------------------------------
// One photo at a time: the preview shows the photo; picking Colour swaps in the cut-out on the colour from
// the picker. Approve uploads what is shown, Skip drops this photo, Cancel drops the rest.
let pvBg = "original"; // remembered from the previous photo
// The picked colour is remembered on this device, so the next session starts with it.
const BG_KEY = "photo-bg-color";
const pvColor = () => $("pvcolor").value;
try { const c = localStorage.getItem(BG_KEY); if (/^#[0-9a-f]{6}$/i.test(c || "")) $("pvcolor").value = c; } catch {}
let pv = null; // { base, cut, auto, cutJob, erasing, erased, resolve }
const bgRadios = () => document.querySelectorAll('#pvbg input[name="pvbg"]');
const bgChoice = () => document.querySelector('#pvbg input[name="pvbg"]:checked').value;
const setBgChoice = (v) => { document.querySelector(`#pvbg input[value="${v}"]`).checked = true; };
const setBgDisabled = (on) => { bgRadios().forEach((r) => { r.disabled = on; }); $("pvcolor").disabled = on; };
/** True when a plain background is chosen and the cut-out is ready. */
const pvPlain = () => bgChoice() !== "original" && !!(pv && pv.cut);
function pvRender() {
  const out = $("pvcv"), base = pv.base;
  if (out.width !== base.width || out.height !== base.height) Object.assign(out, { width: base.width, height: base.height });
  const ctx = out.getContext("2d");
  if (pvPlain()) {
    ctx.fillStyle = pvColor();
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.drawImage(pv.cut, 0, 0);
  } else ctx.drawImage(base, 0, 0);
}
function pvUpdate() {
  const plain = bgChoice() !== "original";
  $("pvok").disabled = plain && !pv.cut;
  $("pvtools").hidden = !pvPlain();
  if (!pvPlain()) pvErase(false);
  $("pvreset").disabled = !pv.erased;
  pvRender();
}

// Eraser: drag over leftovers in the cut-out to remove them, so the chosen background shows there.
function pvErase(on) {
  if (pv) pv.erasing = on;
  $("pverase").setAttribute("aria-pressed", on);
  $("pverase").textContent = on ? "Done erasing" : "Erase leftovers";
  $("pvcv").classList.toggle("erasing", on);
  const hint = "Drag over anything that should be background.";
  if (on) $("pvstatus").textContent = hint;
  else if ($("pvstatus").textContent === hint) $("pvstatus").textContent = "";
}
$("pverase").onclick = () => pvErase(!pv.erasing);
$("pvreset").onclick = () => {
  const ctx = pv.cut.getContext("2d");
  ctx.clearRect(0, 0, pv.cut.width, pv.cut.height);
  ctx.drawImage(pv.auto, 0, 0);
  pv.erased = false;
  pvUpdate();
};
let pvLast = null;
function pvPoint(e) {
  // The canvas is shown with object-fit: contain, so map through the letterboxed image area.
  const c = $("pvcv"), r = c.getBoundingClientRect();
  const s = Math.min(r.width / c.width, r.height / c.height);
  const ox = (r.width - c.width * s) / 2, oy = (r.height - c.height * s) / 2;
  return { x: (e.clientX - r.left - ox) / s, y: (e.clientY - r.top - oy) / s, scale: s };
}
function pvPaint(a, b) {
  const ctx = pv.cut.getContext("2d");
  ctx.globalCompositeOperation = "destination-out"; // makes the stroke transparent in the cut-out
  ctx.strokeStyle = "#000";
  ctx.lineCap = "round";
  ctx.lineWidth = 28 / a.scale; // about a fingertip on screen
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x, b.y);
  ctx.stroke();
  ctx.globalCompositeOperation = "source-over";
  pv.erased = true;
  pvRender();
}
$("pvcv").addEventListener("pointerdown", (e) => {
  if (!pv || !pv.erasing) return;
  e.preventDefault();
  $("pvcv").setPointerCapture(e.pointerId);
  pvLast = pvPoint(e);
  pvPaint(pvLast, pvLast);
});
$("pvcv").addEventListener("pointermove", (e) => {
  if (!pvLast) return;
  const p = pvPoint(e);
  pvPaint(pvLast, p);
  pvLast = p;
});
for (const ev of ["pointerup", "pointercancel"]) $("pvcv").addEventListener(ev, () => {
  if (pvLast) $("pvreset").disabled = false;
  pvLast = null;
});
// The cut-out is made once per photo; changing the colour only changes what is behind it.
function pvStartCut() {
  if (pv.cut || pv.cutJob) return;
  const job = pv;
  $("pvstatus").textContent = "Removing background…";
  job.cutJob = cutOut(job.base, (f) => {
    if (pv === job && f < 1) $("pvstatus").textContent = `Downloading the background model (first time only): ${Math.round(f * 100)}%`;
  }).then((cut) => {
    job.cut = cut;
    job.auto = document.createElement("canvas"); // untouched copy for "Undo erasing"
    Object.assign(job.auto, { width: cut.width, height: cut.height }).getContext("2d").drawImage(cut, 0, 0);
    if (pv !== job) return;
    $("pvstatus").textContent = "";
    pvUpdate();
  }).catch((err) => {
    job.cutJob = null;
    if (pv !== job) return;
    $("pvstatus").textContent = "Could not remove the background: " + err.message;
    setBgChoice("original");
    pvUpdate();
  });
}
bgRadios().forEach((r) => r.addEventListener("change", () => {
  pvBg = bgChoice();
  if (pvBg !== "original") pvStartCut();
  else if (!pv.cut) $("pvstatus").textContent = "";
  pvUpdate();
}));
// Touching the swatch opens the system colour picker; any colour picked there selects Colour.
$("pvcolor").addEventListener("input", () => {
  if (!pv) return;
  if (bgChoice() !== "color") { setBgChoice("color"); pvBg = "color"; pvStartCut(); }
  pvUpdate();
});
$("pvcolor").addEventListener("change", () => { try { localStorage.setItem(BG_KEY, pvColor()); } catch {} });
const pvDone = (answer) => { if (pv) pv.resolve(answer); };
$("pvok").onclick = () => pvDone("ok");
$("pvskip").onclick = () => pvDone("skip");
$("pvcancel").onclick = () => pvDone("cancel");
$("phprev").addEventListener("cancel", (e) => { e.preventDefault(); pvDone("cancel"); });

// Resolves to "ok" | "skip" | "cancel"; pv.base and pv.cut stay readable until the next photo.
function preview(cv, i, n) {
  return new Promise((resolve) => {
    pv = { base: cv, cut: null, auto: null, cutJob: null, erasing: false, erased: false, resolve };
    $("pvtitle").textContent = n > 1 ? `New photo ${i + 1} of ${n}` : "New photo";
    $("pvstatus").textContent = "";
    setBgChoice(pvBg);
    if (pvBg !== "original") pvStartCut();
    pvUpdate();
    if (!$("phprev").open) $("phprev").showModal();
  });
}

$("addph").addEventListener("change", async (e) => {
  const files = [...e.target.files];
  e.target.value = "";
  const id = curId;
  for (let i = 0; i < files.length; i++) {
    let cv;
    try {
      const img = await decode(files[i]);
      cv = toCanvas(img, 1600);
      if (img.close) img.close();
    } catch (err) {
      toast(`Photo ${i + 1}: ${err.message}`);
      continue;
    }
    const answer = await preview(cv, i, files.length);
    if (answer === "cancel") break;
    if (answer === "skip") continue;
    // With a plain background, upload the cut-out on that colour and keep the untouched photo as the original.
    const plain = pvPlain() ? onColor(pv.cut, pvColor()) : null;
    pvErase(false);
    $("pvok").disabled = $("pvskip").disabled = $("pverase").disabled = $("pvreset").disabled = true;
    setBgDisabled(true);
    $("pvstatus").textContent = "Uploading…";
    try {
      const shown = plain || cv;
      const full = await toBlob(shown, 0.82);
      const thumb = await resize(shown, 480, 0.75);
      const fd = new FormData();
      const ext = (b) => (b.type === "image/webp" ? "webp" : "jpg");
      fd.append("full", full, "full." + ext(full));
      fd.append("thumb", thumb, "thumb." + ext(thumb));
      if (plain) {
        const orig = await toBlob(cv, 0.82);
        fd.append("orig", orig, "orig." + ext(orig));
      }
      const saved = await api(`/api/items/${id}/photos`, { method: "POST", body: fd });
      byId(id).photos = saved.photos; // keep any unsaved form edits
      if (curId === id) { ph = saved.photos.length - 1; showPhotos(); }
    } catch (err) {
      toast(`Photo ${i + 1}: ${err.message}`);
    } finally {
      $("pvskip").disabled = $("pverase").disabled = false;
      setBgDisabled(false);
    }
  }
  pv = null;
  pvErase(false);
  Object.assign($("pvcv"), { width: 0, height: 0 });
  if ($("phprev").open) $("phprev").close();
  render();
});

// ---- downloads -----------------------------------------------------------------
// Files are named after the item, e.g. "barbour-jacket-2.webp" and "barbour-jacket-2-original.webp".
function fileBase(it) {
  const slug = String(it.name || "").normalize("NFKD").replace(/[̀-ͯ]/g, "")
    .toLowerCase().replace(/ß/g, "ss").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);
  return slug || "item-" + it.id;
}
const extOf = (url) => (url.match(/\.(\w+)$/) || [, "webp"])[1];
function saveFile(href, name) {
  const a = Object.assign(document.createElement("a"), { href, download: name });
  document.body.append(a);
  a.click();
  a.remove();
}
function downloadPhoto(original) {
  const it = byId(curId), p = it.photos[ph];
  if (!p) return;
  const url = original ? p.orig : p.url;
  if (url) saveFile(url, `${fileBase(it)}-${ph + 1}${original ? "-original" : ""}.${extOf(url)}`);
}
$("phdl").onclick = () => downloadPhoto(false);
$("phdlo").onclick = () => downloadPhoto(true);
$("phdlall").onclick = async () => {
  const it = byId(curId), base = fileBase(it);
  const list = [];
  it.photos.forEach((p, k) => {
    list.push([p.url, `${base}-${k + 1}.${extOf(p.url)}`]);
    if (p.orig) list.push([p.orig, `${base}-${k + 1}-original.${extOf(p.orig)}`]);
  });
  if (!list.length) return;
  $("phdlall").disabled = true;
  try {
    const files = [];
    for (let i = 0; i < list.length; i++) {
      $("phstatus").textContent = `Preparing ${i + 1} of ${list.length}…`;
      const r = await fetch(list[i][0]);
      if (!r.ok) throw new Error(`Could not load ${list[i][1]} (${r.status})`);
      files.push({ name: list[i][1], data: new Uint8Array(await r.arrayBuffer()) });
    }
    const url = URL.createObjectURL(zip(files));
    saveFile(url, base + "-photos.zip");
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  } catch (e) {
    toast(e.message);
  } finally {
    $("phstatus").textContent = "";
    $("phdlall").disabled = false;
  }
};

// Minimal ZIP writer, "stored" (no compression): WebP and JPEG are already compressed.
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(d) {
  let c = 0xffffffff;
  for (let i = 0; i < d.length; i++) c = CRC_TABLE[(c ^ d[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function zip(files) {
  const enc = new TextEncoder(), parts = [], central = [];
  const now = new Date();
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.name), crc = crc32(f.data), size = f.data.length;
    const head = (sig, extra) => {
      const h = new DataView(new ArrayBuffer(extra ? 46 : 30));
      let o = 0;
      const u32 = (v) => { h.setUint32(o, v, true); o += 4; }, u16 = (v) => { h.setUint16(o, v, true); o += 2; };
      u32(sig);
      if (extra) u16(20); // version made by
      u16(20); u16(0x0800); u16(0); u16(time); u16(date); // version, flags (UTF-8 names), stored, time, date
      u32(crc); u32(size); u32(size); u16(name.length); u16(0);
      if (extra) { u16(0); u16(0); u16(0); u32(0); u32(offset); }
      return new Uint8Array(h.buffer);
    };
    const local = head(0x04034b50, false);
    parts.push(local, name, f.data);
    central.push(head(0x02014b50, true), name);
    offset += local.length + name.length + size;
  }
  const cdSize = central.reduce((n, b) => n + b.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, cdSize, true);
  end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, new Uint8Array(end.buffer)], { type: "application/zip" });
}
async function movePhoto(d) {
  const it = byId(curId);
  const ids = it.photos.map((p) => p.id);
  const j = ph + d;
  if (j < 0 || j >= ids.length) return;
  [ids[ph], ids[j]] = [ids[j], ids[ph]];
  try {
    it.photos = (await api(`/api/items/${it.id}/photo-order`, { method: "PUT", body: JSON.stringify({ ids }) })).photos;
    ph = j;
    showPhotos();
    render();
  } catch (e) {
    toast(e.message);
  }
}
$("phl").onclick = () => movePhoto(-1);
$("phr").onclick = () => movePhoto(1);
$("phdel").onclick = async () => {
  const it = byId(curId);
  const p = it.photos[ph];
  if (!p || !confirm("Delete this photo? This cannot be undone.")) return;
  try {
    it.photos = (await api(`/api/photos/${p.id}`, { method: "DELETE" })).photos;
    showPhotos();
    render();
  } catch (e) {
    toast(e.message);
  }
};

// ---- navigation + sold stats ---------------------------------------------------
let loaded = false;
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pct = (n) => (n == null ? "—" : Math.round(n * 100) + "%");

function metric(key, label, value, sub, cls) {
  return `<div class="mcard" data-testid="metric-${key}"><span class="lbl">${esc(label)}</span>` +
    `<b${cls ? ` class="${cls}"` : ""}>${esc(value)}</b>${sub ? `<span class="sub">${esc(sub)}</span>` : ""}</div>`;
}

function monthChart(sold) {
  const now = new Date(), months = [];
  for (let i = 11; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    months.push({ key: d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0"), m: d.getMonth(), y: d.getFullYear(), v: 0, n: 0 });
  }
  for (const x of sold) {
    const b = months.find((o) => x.sold_at && x.sold_at.slice(0, 7) === o.key);
    if (b) { b.v += x.sell_price ?? 0; b.n++; }
  }
  const max = Math.max(1, ...months.map((o) => o.v)), H = 140, W = 40;
  const bars = months.map((o, i) => {
    const h = o.v > 0 ? Math.max(2, Math.round((o.v / max) * H)) : 1, x = i * W;
    // The year goes on a second line: "Dec 2025" next to "Jan 2026" on one line collides on phones.
    const year = o.m === 0 || i === 0 ? `<text class="yr" x="${x + W / 2}" y="${H + 53}" text-anchor="middle">${o.y}</text>` : "";
    return `<g class="bar" data-month="${o.key}" data-value="${o.v}" data-items="${o.n}">` +
      `<title>${esc(MON[o.m] + " " + o.y + ": " + eur(o.v) + ", " + o.n + (o.n === 1 ? " item" : " items"))}</title>` +
      `<rect class="${o.v > 0 ? "" : "zero"}" x="${x + 6}" y="${20 + H - h}" width="${W - 12}" height="${h}" rx="2"/>` +
      (o.v > 0 ? `<text class="val" x="${x + W / 2}" y="${16 + H - h}" text-anchor="middle">${esc(eur(o.v))}</text>` : "") +
      `<text x="${x + W / 2}" y="${H + 36}" text-anchor="middle">${MON[o.m]}</text>${year}</g>`;
  }).join("");
  return `<div class="chartcard" data-testid="chart-month"><h3>Revenue per month</h3><div class="scroll">` +
    `<svg viewBox="0 0 ${12 * W} ${H + 61}" role="img" aria-label="Revenue per month, last 12 months">${bars}</svg></div></div>`;
}

function typeChart(sold) {
  const by = new Map();
  for (const x of sold) {
    if (!x.sell_price) continue;
    const label = TYPE_NAME[x.type] || "Untyped";
    by.set(label, (by.get(label) || 0) + x.sell_price);
  }
  const rows = [...by].sort((a, b) => b[1] - a[1]);
  if (!rows.length) return "";
  const max = rows[0][1], RH = 28, LW = 120, BW = 270;
  const bars = rows.map(([label, v], i) => {
    const w = Math.max(2, Math.round((v / max) * BW)), y = i * RH;
    return `<g class="bar" data-label="${esc(label)}" data-value="${v}"><title>${esc(label + ": " + eur(v))}</title>` +
      `<text x="0" y="${y + 17}">${esc(label)}</text><rect x="${LW}" y="${y + 4}" width="${w}" height="${RH - 10}" rx="2"/>` +
      `<text class="val" x="${LW + w + 6}" y="${y + 17}">${esc(eur(v))}</text></g>`;
  }).join("");
  return `<div class="chartcard" data-testid="chart-type"><h3>Revenue by type</h3><div class="scroll">` +
    `<svg viewBox="0 0 480 ${rows.length * RH}" role="img" aria-label="Revenue by item type">${bars}</svg></div></div>`;
}

function renderSold() {
  const out = $("soldbody");
  if (!loaded) { out.innerHTML = ""; return; }
  const sold = ITEMS.filter((x) => x.status === "sold");
  if (!sold.length) { out.innerHTML = `<p class="empty" data-testid="sold-empty">No sales yet</p>`; return; }
  const sum = (list, f) => list.reduce((t, x) => t + f(x), 0);
  const priced = sold.filter((x) => x.sell_price != null);
  const revenue = sum(priced, (x) => x.sell_price);
  const withCost = sold.filter((x) => x.sell_price != null && x.buy_price != null);
  // Same formula as the header: shipping paid comes off the profit.
  const profit = withCost.length ? sum(withCost, (x) => x.sell_price - x.buy_price - shipOf(x)) : null;
  const forSale = ITEMS.filter((x) => x.status === "new" || x.status === "review" || x.status === "listed").length;
  const both = sold.filter((x) => x.sell_price != null && x.list_price);
  const listSum = sum(both, (x) => x.list_price);
  out.innerHTML = `<div class="mgrid">` +
    metric("sold", "Items sold", String(sold.length)) +
    metric("revenue", "Revenue", eur(revenue)) +
    metric("profit", "Profit", eur(profit), profit == null ? "" : withCost.length + " with cost", profit == null ? "" : profit >= 0 ? "pos" : "neg") +
    metric("avg", "Average sale price", priced.length ? eur(Math.round((revenue / priced.length) * 100) / 100) : "—") +
    metric("sellthrough", "Sell-through", pct(sold.length / (sold.length + forSale)), `${sold.length} sold of ${sold.length + forSale}`) +
    metric("salevslist", "Sale vs list price", listSum ? pct(sum(both, (x) => x.sell_price) / listSum) : "—") +
    metric("no-price", "Sold without price", String(sold.length - priced.length)) +
    metric("no-date", "Sold without date", String(sold.filter((x) => !x.sold_at).length)) +
    `</div>` + monthChart(sold) + typeChart(sold);
}

function route() {
  const isSold = location.hash === "#/sold";
  $("soldview").hidden = !isSold;
  document.querySelector("header").hidden = isSold;
  document.querySelector("main").hidden = isSold;
  const cur = isSold ? $("nav-sold") : $("nav-cat"), other = isSold ? $("nav-cat") : $("nav-sold");
  cur.setAttribute("aria-current", "page");
  other.removeAttribute("aria-current");
  document.title = isSold ? "Sold stats – Resale Stock" : "Resale Stock";
  if (isSold) renderSold();
}
function setMenu(open) {
  $("mainnav").classList.toggle("open", open);
  $("menubtn").setAttribute("aria-expanded", String(open));
}
$("menubtn").onclick = () => setMenu(!$("mainnav").classList.contains("open"));
$("mainnav").addEventListener("click", (e) => { if (e.target.closest("a,button")) setMenu(false); });
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && $("mainnav").classList.contains("open") && !dlg.open) { setMenu(false); $("menubtn").focus(); }
});

// Desktop: collapse the sidebar to an icon rail. Remembered per browser.
function setCollapsed(on) {
  document.querySelector(".shell").classList.toggle("collapsed", on);
  const b = $("collapse");
  b.setAttribute("aria-pressed", String(on));
  b.querySelector(".txt").textContent = on ? "Expand sidebar" : "Collapse";
  b.dataset.tip = on ? "Expand sidebar" : "Collapse sidebar";
  try { localStorage.setItem("side-collapsed", on ? "1" : "0"); } catch {}
}
$("collapse").onclick = () => setCollapsed(!document.querySelector(".shell").classList.contains("collapsed"));
try { setCollapsed(localStorage.getItem("side-collapsed") === "1"); } catch { setCollapsed(false); }
window.addEventListener("hashchange", route);
route();

// ---- start ---------------------------------------------------------------------
(async () => {
  try {
    [CHANNELS, ITEMS] = await Promise.all([api("/api/channels"), api("/api/items")]);
    ON_NAME = NAME(CHANNELS.map((ch) => [ch.id, ch.label]));
    FIELD.sold_on.opts = [["", "Unknown"], ...CHANNELS.map((ch) => [ch.id, ch.label])];
    FIELD.listed_on.opts = CHANNELS.map((ch) => [ch.id, ch.label]);
    makeChips("g-lon", CHANNELS.map((ch) => [ch.id, ch.label]), "lon");
    makeChips("g-on", [...CHANNELS.map((ch) => [ch.id, ch.label]), [NO_CHANNEL, "Unknown"]], "on");
    loaded = true;
    render();
    route();
  } catch (e) {
    $("empty").hidden = false;
    $("empty").textContent = "Could not load items: " + e.message;
  }
})();
