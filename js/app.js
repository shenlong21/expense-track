"use strict";

// ---------- helpers ----------
const $ = (id) => document.getElementById(id);

function el(tag, attrs, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k === "class") node.className = v;
    else if (k === "text") node.textContent = v;
    else node.setAttribute(k, v);
  }
  node.append(...kids);
  return node;
}

function inr(paise) {
  const whole = paise % 100 === 0;
  return new Intl.NumberFormat("en-IN", {
    style: "currency", currency: "INR",
    minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2,
  }).format(paise / 100);
}

const pad = (n) => String(n).padStart(2, "0");
const currentYm = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; };
const todayStr = () => `${currentYm()}-${pad(new Date().getDate())}`;

function monthName(ym, opts) {
  const [y, m] = ym.split("-").map(Number);
  return new Date(y, m - 1, 1).toLocaleString("en-IN", opts);
}
function shortDate(iso) {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}
const amountText = (paise) => (paise / 100).toFixed(paise % 100 ? 2 : 0);

// "1,250.5" / "₹ 40" -> paise, or null if not a valid positive amount
function parseAmount(text) {
  const t = text.replace(/[₹,\s]/g, "");
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(t)) return null;
  const paise = Math.round(parseFloat(t) * 100);
  return paise > 0 ? paise : null;
}

// The tags offered while typing an expense. Each has its own colour, used on badges and in the charts.
const BASE_TAGS = [
  ["rent", "#7c5cff"], ["groceries", "#2e9e5b"], ["travel", "#1f8ef1"], ["shopping", "#e0489b"], ["food", "#f08a24"],
  ["recurring", "#13b5b1"], ["misc", "#8a93a3"],
];
// Entries with no other tag are Miscellaneous. This tag can be recoloured but never renamed or deleted.
const MISC_TAG = "misc";
// The tag new recurring expenses get. The notebook shows its section only on days that have entries in it.
const RECURRING_TAG = "recurring";
// Tags you add yourself are kept on this phone, each with the next colour from this palette.
const TAG_PALETTE = ["#d93a3a", "#e2b100", "#8b5a2b", "#9ac43a", "#2c3e91", "#7a2e6e", "#3d4350"];   // red, mustard, brown, lime, navy, plum, charcoal: hues the base tags do not use
const validTags = (v) => (Array.isArray(v) ? v.filter((t) => Array.isArray(t) && typeof t[0] === "string" && /^#[0-9a-f]{6}$/i.test(t[1])) : []);
const readJson = (key) => { try { return JSON.parse(localStorage.getItem(key) || "null"); } catch { return null; } };
// The tag list lives on this phone; the Tags screen adds, recolours, renames and deletes.
const TAGS = (() => {
  const saved = readJson("tagList");
  if (Array.isArray(saved)) return validTags(saved);
  return [...BASE_TAGS, ...validTags(readJson("customTags"))];   // first run, or from an older version
})();
function saveTags() {
  try { localStorage.setItem("tagList", JSON.stringify(TAGS)); } catch { /* storage full */ }
}
// Phones that already had a tag list get the Recurring tag once; deleting it afterwards is respected.
try {
  if (!localStorage.getItem("recurringTagSeeded")) {
    if (!TAGS.some(([n]) => n === RECURRING_TAG)) { TAGS.push(BASE_TAGS.find(([n]) => n === RECURRING_TAG)); saveTags(); }
    localStorage.setItem("recurringTagSeeded", "1");
  }
  // The Recurring tag's earlier colours (grey-blue, too close to Miscellaneous; amber, too close to Food)
  // move to teal, unless it was recoloured on the Tags screen.
  const rec = TAGS.find(([n, c]) => n === RECURRING_TAG && ["#5f7d95", "#d4a21a"].includes(c.toLowerCase()));
  if (rec) { rec[1] = BASE_TAGS.find(([n]) => n === RECURRING_TAG)[1]; saveTags(); }
} catch { /* storage blocked */ }
// Miscellaneous is always in the list.
if (!TAGS.some(([n]) => n === MISC_TAG)) { TAGS.push(BASE_TAGS.find(([n]) => n === MISC_TAG)); saveTags(); }
const nextTagColor = () => TAG_PALETTE.find((c) => !TAGS.some((t) => t[1] === c)) || TAG_PALETTE[TAGS.length % TAG_PALETTE.length];

// "  Pets " -> "pets"; null if it is not a valid tag name.
function cleanTagName(raw) {
  const name = String(raw).trim().toLowerCase().split(/\s+/).join(" ");
  return /^[a-z0-9][a-z0-9 _&/+-]{0,29}$/.test(name) ? name : null;
}

// Adds the tag to the list (if new) and returns its name, or null if the name is not valid.
function addCustomTag(raw, color) {
  const name = cleanTagName(raw);
  if (!name) return null;
  if (!TAGS.some(([n]) => n === name)) { TAGS.push([name, color || nextTagColor()]); saveTags(); }
  return name;
}
// Tags are stored in lower case; they are shown like words: "eating out" -> "Eating Out".
const tagLabel = (tag) => tag === MISC_TAG ? "Miscellaneous" : tag.replace(/(^|\s)\S/g, (c) => c.toUpperCase());
const tagColor = (tag) => (TAGS.find(([n]) => n === tag) || [, "#8a93a3"])[1];

const isKnownTag = (tag) => TAGS.some(([n]) => n === tag);
// The tag an expense counts under: its first tag in the list, else its first tag, else Miscellaneous.
const tagOf = (it) => it.tags.find(isKnownTag) || it.tags[0] || MISC_TAG;

function tagBadge(tag) {
  const b = el("span", { class: "tagbadge", text: tagLabel(tag) });
  b.style.setProperty("--tc", tagColor(tag));
  return b;
}

// A row of tag badges to pick one from. Hidden until there is something typed (sync).
function tagPicker(initial = null, onChange) {
  let value = initial;
  const node = el("div", { class: "tagrow", hidden: "", role: "group", "aria-label": "Tag" });
  const makeButton = (name) => {
    const b = tagBadge(name);
    b.className = "tagbadge pick";
    b.setAttribute("role", "button");
    b.tabIndex = 0;
    b.addEventListener("mousedown", (e) => e.preventDefault());   // keep the keyboard and the text field focused
    b.addEventListener("click", () => {
      value = value === name ? null : name;
      paint();
      if (onChange) onChange(value ? [value] : []);
    });
    return [name, b];
  };
  const buttons = TAGS.map(([name]) => makeButton(name));
  function paint() { for (const [name, b] of buttons) b.classList.toggle("on", name === value); }
  let editing = false;
  const plus = el("span", { class: "tagbadge pick add", role: "button", text: "+ New" });
  plus.tabIndex = 0;
  plus.addEventListener("mousedown", (e) => e.preventDefault());
  plus.addEventListener("click", startNew);
  node.append(...buttons.map(([, b]) => b), plus);
  paint();

  // "+ New" turns into a small text box; Enter makes the tag and selects it.
  function startNew() {
    const anchor = document.activeElement;   // the text field you were typing in
    const input = el("input", { class: "tagnew", placeholder: "New tag", maxlength: "30", autocomplete: "off", enterkeyhint: "done", "aria-label": "New tag name" });
    editing = true;
    plus.replaceWith(input);
    let done = false;
    const finish = (commit, refocus) => {
      if (done) return;
      done = true;
      const name = commit ? addCustomTag(input.value) : null;
      if (commit && input.value.trim() && !name) toast("Tags use letters, numbers and spaces (up to 30)");
      input.replaceWith(plus);
      if (name) {
        let pair = buttons.find(([n]) => n === name);
        if (!pair) { pair = makeButton(name); buttons.push(pair); plus.before(pair[1]); }
        value = name;
        paint();
        if (onChange) onChange([name]);
      }
      editing = false;
      if (refocus && anchor && anchor.focus) anchor.focus();
    };
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); finish(true, true); }
      else if (e.key === "Escape") { e.preventDefault(); finish(false, true); }
    });
    input.addEventListener("blur", () => finish(true, false));
    input.focus();
  }
  return {
    node,
    get value() { return value ? [value] : []; },
    get editing() { return editing; },
    sync(text) { node.hidden = !text.trim(); },
    reset() { value = initial; paint(); node.hidden = true; },
  };
}

// A tag pill with a dropdown: shows "rent ▾" in the tag's colour; tapping opens the phone's own list
// (no tag, every tag, "New tag…"). onChange(tag or null) runs when the choice changes.
function tagSelect(initial, onChange) {
  let value = initial;
  const label = el("span");
  const select = el("select", { "aria-label": "Tag" });
  const node = el("label", { class: "tagselect" }, label, select);
  function fill() {
    select.replaceChildren(el("option", { value: "", text: "No tag" }),
      ...TAGS.map(([n]) => el("option", { value: n, text: tagLabel(n) })), el("option", { value: "\u0001new", text: "New tag…" }));
    select.value = value || "";
    label.textContent = `${value ? tagLabel(value) : "Tag"} ▾`;
    node.classList.toggle("none", !value);
    if (value) node.style.setProperty("--tc", tagColor(value)); else node.style.removeProperty("--tc");
  }
  select.addEventListener("change", () => {
    let next = select.value || null;
    if (next === "\u0001new") {
      const raw = window.prompt("New tag name");
      next = raw ? addCustomTag(raw) : value;
      if (raw && !next) { toast("Tags use letters, numbers and spaces (up to 30)"); next = value; }
    }
    const changed = next !== value;
    value = next;
    fill();
    if (changed && onChange) onChange(value);
  });
  fill();
  return {
    node,
    get value() { return value ? [value] : []; },
    set(tag) { value = tag; fill(); },
  };
}

let toastTimer;
function toast(msg, actionLabel, action) {
  $("toast-msg").textContent = msg;
  const btn = $("toast-action");
  btn.hidden = !actionLabel;
  btn.textContent = actionLabel || "";
  btn.onclick = actionLabel ? async () => { hideToast(); await action(); } : null;
  $("toast").hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, actionLabel ? 7000 : 4000);
}
function hideToast() { $("toast").hidden = true; }
// After adding an expense: "Saved to Food", or just "Saved" when it has no tag.
function savedToast(tags) {
  const tag = (tags || []).find(isKnownTag);
  toast(tag ? `Saved to ${tagLabel(tag)}` : "Saved");
}

// ---------- budgets ----------
// Kept on this phone: "budgets" is { "YYYY-MM": paise } for the month's total, "tagBudgets" is
// { "YYYY-MM": { tag: paise } } for the amounts set aside per tag. An entry holds for that month and
// every later one until it is changed; 0 or {} means "none from this month on".
const readMap = (key) => { const v = readJson(key); return v && typeof v === "object" ? v : {}; };
function latestUpTo(key, ym) {
  const all = readMap(key);
  const from = Object.keys(all).filter((k) => k <= ym).sort().pop();
  return from ? all[from] : null;
}
const budgetFor = (ym) => Math.max(0, latestUpTo("budgets", ym) || 0);
// In the order of the tag list.
function tagBudgetsFor(ym) {
  const saved = latestUpTo("tagBudgets", ym) || {};
  return new Map(TAGS.filter(([n]) => saved[n] > 0).map(([n]) => [n, saved[n]]));
}
function writeBudget(key, ym, value) {
  try { localStorage.setItem(key, JSON.stringify({ ...readMap(key), [ym]: value })); }
  catch { toast("Could not save the budget"); return false; }
  return true;
}
// A renamed tag keeps its budget; a deleted one (to = null) gives it up.
function moveTagBudgets(from, to) {
  const all = readMap("tagBudgets");
  for (const month of Object.values(all)) {
    if (!Object.hasOwn(month, from)) continue;
    if (to) month[to] = month[from];
    delete month[from];
  }
  try { localStorage.setItem("tagBudgets", JSON.stringify(all)); } catch { /* storage full */ }
}

// Expenses -> Map(tag -> paise spent). Each counts once, under the tag it is listed with.
function spentByTag(items) {
  const by = new Map();
  for (const it of items) by.set(tagOf(it), (by.get(tagOf(it)) || 0) + it.amount_paise);
  return by;
}

const leftText = (left) => (left < 0 ? `${inr(-left)} over` : `${inr(left)} left`);
function budgetBar(spent, limit, color) {
  const fill = el("i");
  fill.style.width = `${Math.min(100, (spent / limit) * 100)}%`;
  if (color && spent <= limit) fill.style.background = color;
  return el("span", { class: "budget-bar" }, fill);
}

// The block each view shows for a month. It is one line (what is left) until tapped; then the amounts per
// tag open under it, and the same spot closes them again. On the views with a summary card, tapping
// anywhere on the card does it too. node.update(spentByTag) repaints it when the month's spending changes.
const BUDGET_CARDS = ".m-hero, .i-card, .w-summary";
const expandedBudgets = new Set();      // months showing the details; kept while the views redraw

function budgetLine(ym, spent = new Map()) {
  const node = el("div", { class: "budget", "data-ym": ym });

  function paint() {
    const limit = budgetFor(ym);
    const tags = tagBudgetsFor(ym);
    const total = [...spent.values()].reduce((a, b) => a + b, 0);
    node.classList.toggle("over", limit > 0 && total > limit);
    const press = (cls, action, ...kids) => {
      const b = el("button", { type: "button", class: cls }, ...kids);
      b.addEventListener("click", action);
      return b;
    };
    if (!limit && !tags.size) {
      node.replaceChildren(press("budget-set", () => openBudget(ym), "+ Set monthly budget"));
      return;
    }

    const open = expandedBudgets.has(ym);
    const over = [...tags].filter(([tag, share]) => (spent.get(tag) || 0) > share).map(([tag]) => tag);
    const more = el("span", { class: "budget-more" });
    if (open) more.append(" ‹");
    else {
      if (over.length) more.append(el("em", { text: over.length === 1 ? `${tagLabel(over[0])} over` : `${over.length} tags over` }));
      more.append(" ›");
    }
    const head = press("budget-head", toggle,
      el("span", { class: "budget-text" },
        limit ? el("span", {}, el("strong", { text: leftText(limit - total) }), ` of ${inr(limit)}`) : el("span", { text: "Tag budgets" }),
        more),
      ...(limit ? [budgetBar(total, limit)] : []));
    head.setAttribute("aria-expanded", String(open));
    node.replaceChildren(head);
    if (!open) return;
    node.append(
      ...[...tags].map(([tag, share]) => {
        const used = spent.get(tag) || 0;
        return el("div", { class: "budget-tag" + (used > share ? " over" : "") },
          el("span", { class: "budget-text" },
            el("span", { text: tagLabel(tag) }),
            el("span", {}, el("b", { text: leftText(share - used) }), ` of ${inr(share)}`)),
          budgetBar(used, share, tagColor(tag)));
      }),
      press("budget-edit", () => openBudget(ym), "Edit budget"));
  }

  function toggle() {
    if (!budgetFor(ym) && !tagBudgetsFor(ym).size) { openBudget(ym); return; }
    const focused = node.contains(document.activeElement);
    if (expandedBudgets.has(ym)) expandedBudgets.delete(ym); else expandedBudgets.add(ym);
    paint();
    if (focused) node.querySelector(".budget-head")?.focus({ preventScroll: true });
  }

  node.update = (next) => { if (next) spent = next; paint(); };
  node.toggle = toggle;
  paint();
  return node;
}

// Tapping a summary card (not its month picker or a button) opens or closes its budget.
document.addEventListener("click", (e) => {
  if (e.target.closest("button, select, input")) return;
  e.target.closest(BUDGET_CARDS)?.querySelector(".budget")?.toggle();
});

// The popup to set a month's total and share it out among the tags.
function openBudget(ym) {
  document.querySelector(".budget-wrap")?.remove();
  const oldTotal = budgetFor(ym);
  const oldTags = tagBudgetsFor(ym);
  const field = (paise, label, placeholder) => {
    const input = el("input", { class: "budget-input", inputmode: "decimal", enterkeyhint: "done", autocomplete: "off", placeholder, "aria-label": label });
    input.value = paise ? amountText(paise) : "";
    return input;
  };
  const total = field(oldTotal, "Total budget", "e.g. 20000");
  const rows = TAGS.map(([name, color]) => {
    const dot = el("i");
    dot.style.background = color;
    const input = field(oldTags.get(name), `${tagLabel(name)} budget`, "–");
    return { name, input, node: el("label", { class: "budget-row" }, dot, el("span", { text: tagLabel(name) }), input) };
  });
  const note = el("div", { class: "budget-note", "aria-live": "polite" });
  const cancel = el("button", { type: "button", class: "budget-cancel", text: "Cancel" });
  const save = el("button", { type: "button", class: "budget-save", text: "Save" });
  const month = monthName(ym, { month: "long", year: "numeric" });
  const card = el("div", { class: "budget-card", role: "dialog", "aria-modal": "true", "aria-label": `Budget for ${month}` },
    el("div", { class: "budget-title", text: `Budget · ${month}` }),
    el("div", { class: "budget-hint", text: "Applies to this month and later ones. Leave a box empty for no limit." }),
    el("label", { class: "budget-row total" }, el("span", { text: "Total" }), total),
    el("div", { class: "budget-hint", text: "Share it out by tag" }),
    ...rows.map((r) => r.node),
    note,
    el("div", { class: "budget-actions" }, cancel, save));
  const wrap = el("div", { class: "budget-wrap" }, card);

  // Empty or 0 -> 0; anything that is not an amount -> null.
  const read = (input) => { const t = input.value.trim(); return !t || t === "0" ? 0 : parseAmount(t); };
  function check() {
    const limit = read(total);
    const shares = rows.map((r) => read(r.input));
    const bad = limit === null || shares.includes(null);
    const sum = shares.reduce((a, b) => a + (b || 0), 0);
    note.classList.toggle("bad", bad || (limit > 0 && sum > limit));
    if (bad) note.textContent = "Enter amounts as numbers, like 2500";
    else if (limit) note.textContent = sum > limit ? `Tags add up to ${inr(sum - limit)} more than the total` : `${inr(limit - sum)} not allocated`;
    else note.textContent = sum ? `Tags add up to ${inr(sum)}` : "";
    return !bad;
  }
  function close() { wrap.remove(); document.removeEventListener("keydown", onKey); }
  function onKey(e) { if (e.key === "Escape") close(); }
  function commit() {
    if (!check()) return;
    const limit = read(total);
    const tags = Object.fromEntries(rows.map((r) => [r.name, read(r.input)]).filter(([, v]) => v));
    const totalChanged = limit !== oldTotal;
    const tagsChanged = rows.some((r) => (read(r.input) || 0) !== (oldTags.get(r.name) || 0));
    if (totalChanged && !writeBudget("budgets", ym, limit)) return;
    if (tagsChanged && !writeBudget("tagBudgets", ym, tags)) return;
    close();
    if (totalChanged || tagsChanged) toast("Budget saved");
    // Every month on screen may carry this budget forward.
    for (const n of document.querySelectorAll(".budget")) n.update();
    if (Object.keys(tags).length) askToNotify().then(scheduleBudgetCheck);
  }
  card.addEventListener("input", check);
  card.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.tagName === "INPUT") { e.preventDefault(); commit(); } });
  cancel.addEventListener("click", close);
  save.addEventListener("click", commit);
  wrap.addEventListener("click", (e) => { if (e.target === wrap) close(); });
  document.addEventListener("keydown", onKey);
  check();
  document.body.append(wrap);
  total.focus();
}

// ---------- budget alerts ----------
// A notification when under 10% of a tag's budget is left this month. There is no server, so this is
// checked while the app is open: after any change, and at start-up (for recurring entries).
const LOW_SHARE = 0.1;
// One of these, picked at random, heads each notification; {tag} is the tag's name.
const ALERT_HEADINGS = [
  "Bhai, {tag} budget ICU mein hai 🚑",
  "{tag} pe aur kitna udaoge? 👀",
  "Your wallet called. It's crying 😭",
  "Paise ped pe nahi ugte, boss 🌳",
  "{tag} budget is on a strict diet now 🥗",
  "Abhi toh month baaki hai, mere dost 🗓️",
  "We need to talk... about {tag} 💔",
  "Slow down, seth ji 💸",
  "{tag} budget is packing its bags 🧳",
  "UPI karne se pehle ek baar socho 🤔",
  "Mayday! {tag} funds going down 🛬",
  "Control karo, warna poora week Maggi 🍜",
];
const alertHeading = (tag) => ALERT_HEADINGS[Math.floor(Math.random() * ALERT_HEADINGS.length)].replace("{tag}", tagLabel(tag));
let alertTimer;
let alertChain = Promise.resolve();

// Waits for a burst of changes (and the "Saved" message) to pass first.
function scheduleBudgetCheck() {
  clearTimeout(alertTimer);
  alertTimer = setTimeout(() => { alertChain = alertChain.then(checkBudgets).catch((err) => console.error(err)); }, 800);
}

// Each tag is announced once a month (again if its budget changes, or it recovers and runs low anew).
async function checkBudgets() {
  const ym = currentYm();
  const tags = tagBudgetsFor(ym);
  if (!tags.size) return;
  const spent = spentByTag(await api("GET", `/api/expenses?month=${ym}`));
  const sent = readMap("budgetAlerts");
  const low = [];
  for (const [tag, share] of tags) {
    const key = `${ym}|${tag}`;
    const left = share - (spent.get(tag) || 0);
    if (left >= share * LOW_SHARE) { delete sent[key]; continue; }
    if (sent[key] === share) continue;
    sent[key] = share;
    const summary = left === 0 ? `${tagLabel(tag)} budget used up` : `${tagLabel(tag)}: ${leftText(left)}`;
    low.push({ key, summary, title: alertHeading(tag), body: `${summary} (budget ${inr(share)} for ${monthName(ym, { month: "long" })}).` });
  }
  try { localStorage.setItem("budgetAlerts", JSON.stringify(sent)); } catch { /* storage full */ }
  const unsent = [];
  for (const alert of low) if (!(await notify(alert))) unsent.push(alert.summary);
  if (unsent.length) toast(unsent.join(" · "));
}

// A phone notification, if they are allowed here; false otherwise.
async function notify({ key, title, body }) {
  if (!("Notification" in window) || Notification.permission !== "granted") return false;
  const options = { body, tag: `budget-${key}`, icon: "icons/icon-192.png" };
  try {
    const worker = await navigator.serviceWorker?.getRegistration();
    if (worker?.active) await worker.showNotification(title, options);   // Android only allows this way
    else new Notification(title, options);
    return true;
  } catch { return false; }
}

// Asked when a tag budget is saved: browsers only allow asking right after a tap.
function askToNotify() {
  if (!("Notification" in window) || Notification.permission !== "default") return Promise.resolve();
  return Promise.resolve(Notification.requestPermission()).catch(() => {});
}

// ---------- data ----------
// Everything is stored on this phone (see local.js); there is no server and no login.
async function api(method, path, body) {
  const result = await localApi(method, path, body);
  if (method !== "GET") scheduleBudgetCheck();
  return result;
}

// Opening the app shows the home view; a refresh keeps the screen you were on (it is in the URL hash).
async function showApp() {
  $("app").hidden = false;
  const h = location.hash.slice(1);
  await show(Object.hasOwn(TITLES, h) && !HOMES.includes(h) ? h : homeView());
}

// ---------- backup ----------
function download(filename, text) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const a = el("a", { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

function backupNote() {
  const last = Number(localStorage.getItem("lastBackup") || 0);
  if (!last) return "Never backed up";
  const days = Math.floor((Date.now() - last) / 864e5);
  return days < 1 ? "Last backup: today" : `Last backup: ${days} day${days === 1 ? "" : "s"} ago`;
}

$("export").addEventListener("click", async () => {
  try {
    download(`expenses-${todayStr()}.csv`, await exportCsv());
    localStorage.setItem("lastBackup", String(Date.now()));
    toast("Backup saved to your downloads");
  } catch (err) { toast(err.message); }
});

$("import").addEventListener("click", () => $("import-file").click());
$("import-file").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  e.target.value = "";
  if (!file) return;
  try {
    const { added, skipped } = await importCsv(await file.text());
    toast(`Restored ${added} entr${added === 1 ? "y" : "ies"}${skipped ? `, skipped ${skipped} already here or invalid` : ""}`);
    await show(homeView());
    scheduleBudgetCheck();
  } catch (err) { toast(err.message); }
});

// Google Drive backup (js/drive.js): connect once, then it backs up by itself; the same button
// then reads "Back up to Drive now".
function drawDriveMenu() {
  const on = drive.connected();
  $("drive-btn").textContent = !drive.configured() ? "Google Drive (not set up)" : on ? "Back up to Drive now" : "Connect Google Drive";
  $("drive-off").hidden = !on;
  $("backup-note").textContent = drive.note() || backupNote();
}
$("drive-btn").addEventListener("click", async () => {
  if (!drive.configured()) { toast("Add your Worker address to js/config.js first (see the README)"); return; }
  if (!drive.connected()) { drive.connect(); return; }
  await drive.backup({ manual: true });
});
$("drive-off").addEventListener("click", async () => {
  if (!confirm("Stop backing up to Google Drive? The files already in Drive stay there.")) return;
  await drive.disconnect();
  toast("Google Drive disconnected");
});
// Leaving the app backs up whatever changed (after the notebook has saved its open lines).
document.addEventListener("visibilitychange", () => { if (document.hidden) setTimeout(() => drive.backup(), 300); });

$("menu-btn").addEventListener("click", (e) => { e.stopPropagation(); drawDriveMenu(); $("menu").hidden = !$("menu").hidden; });
document.addEventListener("click", () => { $("menu").hidden = true; });

// ---------- editable lines ----------
// Every row is plain inputs that save themselves when you leave the field.

function textInput(cls, value, placeholder, extra) {
  const i = el("input", { class: cls, placeholder: placeholder || "", autocomplete: "off", ...extra });
  i.value = value;
  i.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); i.blur(); } });
  return i;
}
const nameInput = (v) => textInput("nm", v, "What for?", { maxlength: "100", enterkeyhint: "next", autocapitalize: "sentences" });
// Shown as "₹1,240.50" at rest and as the plain number while you type.
function setAmount(input, paise) {
  input.value = paise == null ? "" : document.activeElement === input ? amountText(paise) : inr(paise);
}
function amountInput(paise) {
  const i = textInput("amt", "", "₹", { inputmode: "decimal", enterkeyhint: "done" });
  setAmount(i, paise);
  i.addEventListener("focus", () => { const p = parseAmount(i.value); if (p !== null) { i.value = amountText(p); i.select(); } });
  i.addEventListener("blur", () => { const p = parseAmount(i.value); if (p !== null) i.value = inr(p); });
  return i;
}

// Shows "31 Oct"; tapping it opens the calendar below. The picked date is kept in a hidden input,
// which fires "change" like a date field would.
function dateLead(value) {
  const label = el("span", { text: shortDate(value) });
  const input = el("input", { type: "hidden" });
  input.value = value;
  const wrap = el("button", { type: "button", class: "datechip", "aria-label": "Date", "aria-haspopup": "dialog" }, label);
  wrap.addEventListener("mousedown", (e) => e.preventDefault());   // keep the keyboard where it is
  wrap.addEventListener("click", () => openCalendar(wrap, input.value, (v) => {
    if (v === input.value) return;
    input.value = v;
    input.dispatchEvent(new Event("change"));
  }));
  return {
    node: wrap, input,
    get value() { return input.value; },
    set value(v) { input.value = v; label.textContent = shortDate(v); },
  };
}

// ---------- calendar ----------
// A small month calendar that floats by the date it was opened from. It takes the colours of the
// screen it opens on (--card, --text, --muted, --accent), and each view rounds it its own way (css).
// Days after today can't be picked: an expense is something already spent.
function openCalendar(anchor, value, onPick) {
  document.querySelector(".cal-wrap")?.remove();
  const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const today = todayStr();
  const [vy, vm] = (value || today).split("-").map(Number);
  let shown = new Date(vy, vm - 1, 1);

  const title = el("div", { class: "cal-title", "aria-live": "polite" });
  const prev = el("button", { type: "button", class: "cal-nav", "aria-label": "Previous month", text: "\u2039" });
  const next = el("button", { type: "button", class: "cal-nav", "aria-label": "Next month", text: "\u203a" });
  const grid = el("div", { class: "cal-grid", role: "grid" });
  const yest = new Date(); yest.setDate(yest.getDate() - 1);
  const quick = (text, date) => {
    const b = el("button", { type: "button", class: "cal-quick" + (date === value ? " on" : ""), text });
    b.addEventListener("click", () => pick(date));
    return b;
  };
  const card = el("div", { class: "cal", role: "dialog", "aria-label": "Pick a date" },
    el("div", { class: "cal-head" }, title, el("div", { class: "cal-navs" }, prev, next)),
    grid,
    el("div", { class: "cal-foot" }, quick("Yesterday", iso(yest)), quick("Today", today)));
  const wrap = el("div", { class: "cal-wrap" }, card);

  function draw() {
    const y = shown.getFullYear(), m = shown.getMonth();
    title.textContent = shown.toLocaleDateString("en-IN", { month: "long", year: "numeric" });
    next.disabled = `${y}-${pad(m + 1)}` >= today.slice(0, 7);
    prev.disabled = y <= 2000 && m === 0;
    const heads = ["S", "M", "T", "W", "T", "F", "S"].map((d) => el("span", { class: "cal-wd", text: d }));
    const blanks = Array.from({ length: new Date(y, m, 1).getDay() }, () => el("span"));
    const days = Array.from({ length: new Date(y, m + 1, 0).getDate() }, (_, i) => {
      const date = iso(new Date(y, m, i + 1));
      const b = el("button", { type: "button", class: "cal-day", text: String(i + 1), "aria-label": shortDate(date) });
      if (date === today) b.classList.add("today");
      if (date === value) { b.classList.add("on"); b.setAttribute("aria-pressed", "true"); }
      if (date > today) b.disabled = true;
      else b.addEventListener("click", () => pick(date));
      return b;
    });
    grid.replaceChildren(...heads, ...blanks, ...days);
  }
  function pick(date) { close(); onPick(date); }
  function close() { wrap.remove(); document.removeEventListener("keydown", onKey); }
  function onKey(e) { if (e.key === "Escape") close(); }
  prev.addEventListener("click", () => { shown = new Date(shown.getFullYear(), shown.getMonth() - 1, 1); draw(); });
  next.addEventListener("click", () => { shown = new Date(shown.getFullYear(), shown.getMonth() + 1, 1); draw(); });
  wrap.addEventListener("click", (e) => { if (e.target === wrap) close(); });
  document.addEventListener("keydown", onKey);
  draw();
  document.body.append(wrap);

  // Above the date if it fits (the entry bars sit at the bottom), otherwise below; always on screen.
  const r = anchor.getBoundingClientRect();
  const w = card.offsetWidth, h = card.offsetHeight, vw = document.documentElement.clientWidth;
  card.style.left = `${Math.min(Math.max(16, r.left), vw - 16 - w)}px`;
  card.style.top = `${r.top - h - 8 >= 8 ? r.top - h - 8 : Math.min(r.bottom + 8, window.innerHeight - h - 8)}px`;
}

// The date chip on the Material, WinUI and iOS bars: "Today" until you pick another day, so a missed
// day can be filled in later. It stands out (class "past") while it is not today.
function barDate() {
  const lead = dateLead(todayStr());
  lead.node.classList.add("bardate");
  const label = lead.node.firstChild;
  const mark = () => {
    if (!lead.input.value) lead.value = todayStr();
    const today = lead.value === todayStr();
    if (today) label.textContent = "Today";
    lead.node.classList.toggle("past", !today);
  };
  lead.input.addEventListener("change", () => { lead.value = lead.input.value || todayStr(); mark(); });
  mark();
  return lead;
}
// After adding to a month that may not be listed yet: list it (newest first) and show it.
function showMonthOf(state, date) {
  state.ym = date.slice(0, 7);
  if (!state.months.includes(state.ym)) state.months = [...state.months, state.ym].sort().reverse();
}

function dayLead(value) {
  const input = textInput("daynum", value ? String(value) : "", "Day", { inputmode: "numeric", maxlength: "2", "aria-label": "Day of month" });
  return {
    node: input, input,
    get value() { const n = Number(input.value); return Number.isInteger(n) && n >= 1 && n <= 31 ? n : null; },
    set value(v) { input.value = v ? String(v) : ""; },
  };
}

// Chrome keeps a dropdown's focus ring after it is picked with a mouse or finger; mark those so the
// ring only shows for keyboard focus (see select[data-pointer] in app.css).
document.addEventListener("pointerdown", (e) => { const s = e.target.closest?.("select"); if (s) s.dataset.pointer = ""; });
document.addEventListener("focusout", (e) => { if (e.target.matches?.("select")) delete e.target.dataset.pointer; });

// ---------- views ----------
const TITLES = { main: "Expenses", notebook: "Expenses", material: "Expenses", winui: "Expenses", ios: "Expenses", charts: "Analytics", tags: "Tags", recurring: "Recurring" };

// The home screen is the list UI ("main"), the notebook, the Material, WinUI or iOS view; the choice is remembered.
const HOMES = ["main", "notebook", "material", "winui", "ios"];
const homeView = () => { const h = localStorage.getItem("home"); return HOMES.includes(h) ? h : "main"; };
// Android takes an installed app's navigation bar colour from its manifest, and Chrome only updates an
// installed app from the manifest URL it was installed with. So there is one manifest URL, and sw.js answers
// it with the chosen view's manifest (colour = that view's footer, or the bottom of the view). This saves the
// choice where the service worker can read it.
function saveManifestView() {
  if (!("caches" in window)) return;
  caches.open("prefs").then((c) => c.put("home", new Response(homeView()))).catch(() => {});
}
saveManifestView();

// The phone's status and navigation bars take the colour of the header on screen (meta theme-color).
// A see-through header (notebook, iOS) is blended with the page colour behind it.
function syncThemeColor() {
  const rgb = (c) => (c.match(/[\d.]+/g) || []).map(Number);
  const [pr, pg, pb] = rgb(getComputedStyle(document.body).backgroundColor);
  const [r, g, b, a = 1] = rgb(getComputedStyle(document.querySelector("header")).backgroundColor);
  const mix = (top, under) => Math.round(top * a + under * (1 - a));
  document.querySelector('meta[name="theme-color"]').content = `rgb(${mix(r, pr)}, ${mix(g, pg)}, ${mix(b, pb)})`;
}
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", syncThemeColor);

// ---------- light / dark ----------
// The app follows the phone's setting ("Auto") unless Light or Dark is picked in the menu. The dark
// colours are written in "@media (prefers-color-scheme: dark)" blocks; a pick turns those blocks
// always on (Dark) or always off (Light) by rewriting their media query.
const THEMES = ["system", "light", "dark"];
const themePick = () => { const t = localStorage.getItem("theme"); return THEMES.includes(t) ? t : "system"; };
const themeMedia = new WeakMap();          // media rule -> its query as written
function applyTheme() {
  const pick = themePick();
  for (const sheet of document.styleSheets) {
    let rules;
    try { rules = sheet.cssRules; } catch { continue; }
    for (const rule of rules) {
      if (!(rule instanceof CSSMediaRule)) continue;
      if (!themeMedia.has(rule)) {
        if (!/prefers-color-scheme/.test(rule.media.mediaText)) continue;
        themeMedia.set(rule, rule.media.mediaText);
      }
      const written = themeMedia.get(rule);
      const on = "(min-width: 0px)", off = "(max-width: 0px)";   // always true / never true
      rule.media.mediaText = pick === "system" ? written : written
        .replace(/\(\s*prefers-color-scheme\s*:\s*dark\s*\)/g, pick === "dark" ? on : off)
        .replace(/\(\s*prefers-color-scheme\s*:\s*light\s*\)/g, pick === "light" ? on : off);
    }
  }
  document.querySelector('meta[name="color-scheme"]').content = pick === "system" ? "light dark" : pick;
  document.documentElement.dataset.theme = pick;
  for (const b of document.querySelectorAll("[data-theme-pick]")) b.setAttribute("aria-pressed", String(b.dataset.themePick === pick));
  syncThemeColor();
}
for (const b of document.querySelectorAll("[data-theme-pick]")) {
  b.addEventListener("click", () => {
    try { localStorage.setItem("theme", b.dataset.themePick); } catch { /* storage blocked */ }
    applyTheme();
  });
}
applyTheme();

async function show(name) {
  history.replaceState(null, "", HOMES.includes(name) ? location.pathname + location.search : `#${name}`);
  for (const v of Object.keys(TITLES)) $(`view-${v}`).hidden = v !== name;
  $("title").textContent = TITLES[name];
  $("back").hidden = HOMES.includes(name);
  $("entry").hidden = name !== "main";
  document.body.classList.toggle("nb", name === "notebook");
  document.body.classList.toggle("mat", name === "material");
  document.body.classList.toggle("win", name === "winui");
  document.body.classList.toggle("ios", name === "ios");
  document.body.classList.toggle("on-charts", name === "charts");
  syncThemeColor();
  // Every view stays in the menu; the one in use is ticked.
  for (const b of document.querySelectorAll(".switch-view")) {
    const on = b.dataset.home === homeView();
    b.classList.toggle("on", on);
    if (on) b.setAttribute("aria-current", "true"); else b.removeAttribute("aria-current");
  }
  try {
    if (name === "main") { buildEntry(); await renderMain(); }
    else if (name === "notebook") await renderNotebook();
    else if (name === "material") await renderMaterial();
    else if (name === "winui") await renderWinui();
    else if (name === "ios") await renderIos();
    else if (name === "charts") await renderCharts();
    else if (name === "tags") await renderTags();
    else { buildRecurringEntry(); await renderRecurring(); }
  } catch (err) {
    if (err.message === "Signed out") return;
    console.error(err);
    if (HOMES.includes(name) && name !== "main") {     // this view will not open (for example old cached files): fall back to the list
      localStorage.setItem("home", "main");
      saveManifestView();
      toast("Could not open that view, switched to List view");
      await show("main");
    }
  }
}

$("back").addEventListener("click", () => show(homeView()));
for (const b of document.querySelectorAll(".switch-view")) {
  b.addEventListener("click", () => { localStorage.setItem("home", b.dataset.home); saveManifestView(); show(b.dataset.home); });
}
$("go-charts").addEventListener("click", () => show("charts"));
$("go-tags").addEventListener("click", () => show("tags"));
$("go-recurring").addEventListener("click", () => show("recurring"));

// ---------- main: blank entry + month accordion ----------
const openMonths = new Set([currentYm()]);
const itemsByMonth = new Map();
let monthList = [];
let sumNodes = new Map();

// "chai 25", "25 chai", "auto fare rs 1,250.50" -> { name: "chai", paise: 2500, at, len } (at/len: where the amount is).
// The amount is the number marked with ₹/rs/inr if there is one, otherwise the last number.
// Digits glued to letters ("4g", "3x") are not amounts.
function parseEntry(text) {
  const re = /(?<![\w.])((?:₹|rs\.?|inr)\s*)?(\d+(?:,\d{2,3})*(?:\.\d{1,2})?)(?!\w|\.\d)/gi;
  const found = [...text.matchAll(re)].filter((m) => parseAmount(m[2]) !== null);
  if (!found.length) return null;
  const pick = found.find((m) => m[1]) || found[found.length - 1];
  const rest = (text.slice(0, pick.index) + " " + text.slice(pick.index + pick[0].length))
    .replace(/\s+/g, " ").replace(/^[\s\-:,@]+|[\s\-:,@]+$/g, "")
    .replace(/^(?:for|on)\s+|\s+(?:for|on)$/i, "").trim();
  return { name: rest || "Expense", paise: parseAmount(pick[2]), at: pick.index, len: pick[0].length };
}

function buildEntry() {
  const lead = dateLead(todayStr());
  const input = textInput("nm one", "", "e.g. chai 25", { maxlength: "120", enterkeyhint: "done", autocapitalize: "sentences" });
  const picker = tagPicker();
  let saving = false;

  async function trySave() {
    if (picker.editing) return;
    const parsed = parseEntry(input.value);
    if (saving) return;
    if (!parsed) { if (input.value.trim()) toast("Add an amount, like: chai 25"); return; }
    saving = true;
    try {
      const rec = await api("POST", "/api/expenses", {
        name: parsed.name, amount: amountText(parsed.paise), date: lead.value, tags: picker.value,
      });
      savedToast(rec.tags);
    } catch (err) {
      saving = false;
      toast(err.message);
      return;
    }
    openMonths.add(lead.value.slice(0, 7));
    input.value = "";
    picker.reset();
    lead.value = todayStr();
    saving = false;
    await renderMain();
    input.focus();
  }

  input.addEventListener("change", trySave);
  input.addEventListener("input", () => picker.sync(input.value));
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); trySave(); } });
  lead.input.addEventListener("change", () => { lead.value = lead.input.value; });

  $("entry").replaceChildren(el("div", { class: "new" }, picker.node, el("div", { class: "line" }, lead.node, input)));
}

async function renderMain() {
  monthList = await api("GET", "/api/months");
  const cur = currentYm();
  if (!monthList.some((m) => m.month === cur)) monthList.unshift({ month: cur, total_paise: 0, count: 0 });
  const wanted = monthList.map((m) => m.month).filter((ym) => openMonths.has(ym));
  await Promise.all(wanted.map(async (ym) => {
    itemsByMonth.set(ym, await api("GET", `/api/expenses?month=${ym}`));
  }));
  drawMonths();
}

// After an in-place edit: refresh the totals without rebuilding rows (keeps focus).
async function refreshTotals() {
  const fresh = await api("GET", "/api/months");
  for (const m of fresh) {
    const node = sumNodes.get(m.month);
    if (!node) return renderMain();
    node.textContent = inr(m.total_paise);
  }
  await refreshBudgets();
}

async function refreshBudgets() {
  for (const node of $("months").querySelectorAll(".budget")) {
    node.update(spentByTag(await api("GET", `/api/expenses?month=${node.dataset.ym}`)));
  }
}

function drawMonths() {
  const box = $("months");
  box.replaceChildren();
  sumNodes = new Map();
  for (const m of monthList) {
    const open = openMonths.has(m.month);
    const sum = el("span", { class: "sum", text: inr(m.total_paise) });
    sumNodes.set(m.month, sum);
    const head = el("button", { class: "month-head", type: "button", "aria-expanded": String(open) },
      el("span", { class: "name", text: monthName(m.month, { month: "long", year: "numeric" }) }),
      sum, el("span", { class: "chev", text: "›" }));
    head.addEventListener("click", async () => {
      if (open) openMonths.delete(m.month);
      else openMonths.add(m.month);
      try { await renderMain(); } catch { /* signed out */ }
    });
    const section = el("section", { class: "month" + (open ? " open" : "") }, head);
    if (open) {
      const items = itemsByMonth.get(m.month) || [];
      section.append(el("div", { class: "month-body" }, budgetLine(m.month, spentByTag(items)),
        ...(items.length ? items.map(expenseLine) : [el("div", { class: "empty", text: "Nothing yet." })])));
    }
    box.append(section);
  }
}

// The dot shows an item's tag; tapping it opens the badges to change it. save(tags) stores the change.
function tagDot(it, save) {
  const dot = el("button", { class: "tagdot", type: "button", "aria-label": "Change tag" });
  const paint = () => {
    const t = it.tags.find(isKnownTag);
    if (t) dot.style.setProperty("--tc", tagColor(t)); else dot.style.removeProperty("--tc");
    dot.classList.toggle("none", !t);
    dot.title = t || "No tag";
  };
  paint();
  const picker = tagPicker(it.tags.find(isKnownTag) || null, (value) => save(it.tags.filter((t) => !isKnownTag(t)).concat(value)));
  picker.node.hidden = true;
  dot.addEventListener("click", () => { picker.node.hidden = !picker.node.hidden; });
  return { dot, picker, paint };
}

function expenseLine(it) {
  const lead = dateLead(it.date);
  const name = nameInput(it.name);
  const amount = amountInput(it.amount_paise);
  const del = el("button", { class: "del", type: "button", "aria-label": "Delete", text: "×" });
  const { dot, picker, paint: paintDot } = tagDot(it, (tags) => setTags(tags));
  const row = el("div", { class: "line" }, lead.node, el("div", { class: "namecell" }, dot, name), amount, del);
  const wrap = el("div", { class: "exp" }, row, picker.node);

  async function setTags(tags) {
    try {
      const saved = await api("PUT", `/api/expenses/${it.id}`, {
        name: it.name, amount: amountText(it.amount_paise), date: it.date, note: it.note, tags,
      });
      Object.assign(it, saved);
      paintDot();
      await refreshBudgets();
    } catch (err) { toast(err.message); }
  }

  function revert() {
    name.value = it.name; setAmount(amount, it.amount_paise); lead.value = it.date;
  }

  async function save() {
    const paise = parseAmount(amount.value);
    const n = name.value.trim();
    if (!n || paise === null) { row.classList.add("bad"); toast("Needs a name and an amount"); revert(); setTimeout(() => row.classList.remove("bad"), 1500); return; }
    if (n === it.name && paise === it.amount_paise && lead.value === it.date) { setAmount(amount, paise); return; }
    try {
      const saved = await api("PUT", `/api/expenses/${it.id}`, {
        name: n, amount: amountText(paise), date: lead.value, note: it.note, tags: it.tags,
      });
      const moved = saved.date !== it.date;
      Object.assign(it, saved);
      setAmount(amount, it.amount_paise);
      if (moved) { await renderMain(); } else { await refreshTotals(); }
    } catch (err) {
      toast(err.message);
      revert();
    }
  }
  name.addEventListener("change", save);
  amount.addEventListener("change", save);
  lead.input.addEventListener("change", () => { lead.value = lead.input.value; save(); });

  del.addEventListener("click", async () => {
    try {
      await api("DELETE", `/api/expenses/${it.id}`);
    } catch (err) { toast(err.message); return; }
    await renderMain();
    toast(`Deleted ${it.name}`, "Undo", async () => {
      await api("POST", "/api/expenses", {
        name: it.name, amount: amountText(it.amount_paise), date: it.date, note: it.note, tags: it.tags,
      });
      await renderMain();
    });
  });
  return wrap;
}

// ---------- charts ----------
// Two circular charts over the last 12 months: spend per month as a polar chart (one teal wedge per month,
// January at the top, bigger months reach further and are deeper) and per tag as a radar (a coral shape that
// leans toward where the money goes, every tag plus Untagged). Tapping a month shows that month's tags;
// tapping a tag shows that tag's months. A drilldown goes one level only.
function compact(paise) {
  const r = paise / 100;
  if (r >= 100000) return `${(r / 100000).toFixed(1)}L`;
  if (r >= 1000) return `${(r / 1000).toFixed(1)}k`;
  return String(Math.round(r));
}

let chartFocus = null;                       // null for both charts, or { month } or { tag }
const heat = (paise, max) => (paise ? 0.35 + 0.65 * (paise / max) : 0);
const tagDotColor = (tag) => (tag === "untagged" ? "#8a93a3" : tagColor(tag));

const SVG_NS = "http://www.w3.org/2000/svg";
function svgEl(tag, attrs, ...kids) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs || {})) node.setAttribute(k, v);
  node.append(...kids);
  return node;
}
const CW = 360, CH = 300, CX = CW / 2, CY = CH / 2 + 2, CR = 100;     // chart canvas and radius
const polarAt = (angle, r) => [CX + Math.cos(angle) * r, CY + Math.sin(angle) * r];
const sliceAngle = (i, n) => -Math.PI / 2 + (i * 2 * Math.PI) / n;  // first slice points straight up
function slicePath(i, n, r, gap) {           // a pie slice centred on axis i
  const step = (2 * Math.PI) / n, a0 = sliceAngle(i, n) - step / 2 + gap, a1 = sliceAngle(i, n) + step / 2 - gap;
  const [x0, y0] = polarAt(a0, r), [x1, y1] = polarAt(a1, r);
  return `M${CX} ${CY} L${x0} ${y0} A${r} ${r} 0 0 1 ${x1} ${y1} Z`;
}

// Makes a chart part tappable (and reachable by keyboard) when it has something to show.
function tappable(node, r, onPick) {
  node.append(svgEl("title", {}, `${r.aria}, ${inr(r.paise)}`));
  if (!onPick || !r.paise) return node;
  node.classList.add("tap");
  node.setAttribute("role", "button");
  node.setAttribute("tabindex", "0");
  node.setAttribute("aria-label", `${r.aria}, ${inr(r.paise)}`);
  node.addEventListener("click", () => onPick(r.key));
  node.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onPick(r.key); } });
  return node;
}

function axisLabel(i, n, at, lines, cls) {
  const [x, y] = polarAt(sliceAngle(i, n), at);
  const anchor = Math.abs(x - CX) < 8 ? "middle" : x > CX ? "start" : "end";
  return svgEl("text", { x, y: y - (lines.length - 1) * 6 + 4, "text-anchor": anchor, class: cls },
    ...lines.map((l, j) => svgEl("tspan", { x, dy: j ? 13 : 0, class: l.cls || "" }, ...l.parts)));
}

function chartBox(kind, svg) {
  return el("div", { class: `circ ${kind}` }, svg);
}

// Polar: rows are months; drawn clockwise from January. A wedge's area matches its amount.
// Without onPick nothing is tappable (a drilldown goes one level only).
function polarChart(rows, onPick) {
  rows = [...rows].sort((a, b) => a.key.slice(5).localeCompare(b.key.slice(5)));
  const n = rows.length, max = Math.max(1, ...rows.map((r) => r.paise));
  const svg = svgEl("svg", { viewBox: `0 0 ${CW} ${CH}`, role: "img", "aria-label": "Spend per month" });
  for (const f of [0.25, 0.5, 0.75, 1]) svg.append(svgEl("circle", { cx: CX, cy: CY, r: CR * Math.sqrt(f), class: "grid" + (f === 1 ? " outer" : "") }));
  rows.forEach((r, i) => {
    if (!r.paise) return;
    const w = svgEl("path", { d: slicePath(i, n, CR * Math.sqrt(r.paise / max), 0.025), class: "w" });
    w.style.setProperty("--k", heat(r.paise, max).toFixed(3));
    svg.append(tappable(w, r, onPick));
  });
  rows.forEach((r, i) => svg.append(axisLabel(i, n, CR * 1.17,
    [{ parts: [r.label], cls: r.cur ? "cur" : "" }, { parts: [r.paise ? compact(r.paise) : ""], cls: "amt" }], "lbl")));
  return chartBox("polar", svg);
}

// Radar: rows are tags. Each tag also gets an invisible slice from the centre out past its label,
// so a tap anywhere in that direction picks it (the points themselves are too small to hit).
function radarChart(rows, onPick) {
  const n = rows.length, max = Math.max(1, ...rows.map((r) => r.paise)), R = 96;
  const svg = svgEl("svg", { viewBox: `0 0 ${CW} ${CH}`, role: "img", "aria-label": "Spend per tag" });
  const ring = (f) => rows.map((_, i) => polarAt(sliceAngle(i, n), R * f).join(",")).join(" ");
  for (const f of [0.25, 0.5, 0.75, 1]) svg.append(svgEl("polygon", { points: ring(f), class: "grid" + (f === 1 ? " outer" : "") }));
  rows.forEach((_, i) => { const [x, y] = polarAt(sliceAngle(i, n), R); svg.append(svgEl("line", { x1: CX, y1: CY, x2: x, y2: y, class: "grid" })); });
  if (onPick) rows.forEach((r, i) => svg.append(tappable(svgEl("path", { d: slicePath(i, n, R * 1.55, 0), class: "zone" }), r, onPick)));
  const pts = rows.map((r, i) => polarAt(sliceAngle(i, n), (R * r.paise) / max));
  svg.append(svgEl("polygon", { points: pts.map((p) => p.join(",")).join(" "), class: "shape" }));
  rows.forEach((r, i) => svg.append(svgEl("circle", { cx: pts[i][0], cy: pts[i][1], r: 5, fill: tagDotColor(r.key), class: "pt" })));
  rows.forEach((r, i) => svg.append(axisLabel(i, n, R * 1.22, [
    { parts: [svgEl("tspan", { fill: tagDotColor(r.key) }, "● "), r.label] },
    { parts: [inr(r.paise)], cls: "amt" }], "lbl tag")));
  return chartBox("radar", svg);
}

const monthRows = (pairs) => pairs.map(({ month, paise }) => ({ key: month, paise, cur: month === currentYm(),
  label: monthName(month, { month: "short" }).slice(0, 3), aria: monthName(month, { month: "long", year: "numeric" }) }));

// Every tag in the tag list, any old tag that still has spending, then Untagged.
function tagRows(amounts) {                  // amounts: Map tag -> paise
  const names = TAGS.map(([n]) => n).filter((n) => n !== "untagged");
  for (const n of amounts.keys()) if (n !== "untagged" && !names.includes(n)) names.push(n);
  names.push("untagged");
  return names.map((n) => ({ key: n, paise: amounts.get(n) || 0, label: tagLabel(n), aria: tagLabel(n) }));
}

function chartPane(title, total, chart, back, dotTag) {
  const head = el("div", { class: "pane-head" });
  if (back) {
    const b = el("button", { type: "button", class: "pane-back", "aria-label": "Back to both charts", text: "‹ All" });
    b.addEventListener("click", back);
    head.append(b);
  }
  if (dotTag) { const d = el("i", { class: "dot" }); d.style.background = tagDotColor(dotTag); head.append(d); }
  head.append(el("h2", { text: title }));
  if (total !== null) head.append(el("span", { class: "pane-total", text: inr(total) }));
  const pane = el("section", { class: "pane" }, head, chart);
  // The month wedges deepen with their size; the legend says so. The radar has no such scale.
  if (chart.classList.contains("polar")) pane.append(el("div", { class: "heat-legend", "aria-hidden": "true" }, "Less", el("i"), el("i"), el("i"), el("i"), el("i"), "More"));
  return pane;
}

async function renderCharts() {
  const cur = currentYm();
  const months = Array.from({ length: 12 }, (_, i) => shiftYm(cur, i - 11));
  const sums = await Promise.all(months.map((m) => api("GET", `/api/summary?month=${m}`)));
  drawCharts(months, sums);
}

function drawCharts(months, sums) {
  const box = $("view-charts");
  const redraw = (focus) => { chartFocus = focus; drawCharts(months, sums); };
  const pickMonth = (month) => redraw({ month });
  const pickTag = (tag) => redraw({ tag });
  const back = () => redraw(null);
  const tagMap = (list) => new Map(list.map((t) => [t.tag, t.amount_paise]));
  const range = `${monthName(months[0], { month: "short", year: "numeric" })} \u2013 ${monthName(months[11], { month: "short", year: "numeric" })}`;

  if (chartFocus?.month && !months.includes(chartFocus.month)) chartFocus = null;
  if (chartFocus?.month) {
    const s = sums[months.indexOf(chartFocus.month)];
    box.replaceChildren(chartPane(monthName(s.month, { month: "long", year: "numeric" }), s.total_paise,
      radarChart(tagRows(tagMap(s.by_tag))), back));
    return;
  }
  if (chartFocus?.tag) {
    const pairs = sums.map((s) => ({ month: s.month, paise: tagMap(s.by_tag).get(chartFocus.tag) || 0 }));
    box.replaceChildren(chartPane(tagLabel(chartFocus.tag), pairs.reduce((n, r) => n + r.paise, 0),
      polarChart(monthRows(pairs)), back, chartFocus.tag));
    return;
  }

  const total = sums.reduce((n, s) => n + s.total_paise, 0);
  const tags = new Map();
  for (const s of sums) for (const t of s.by_tag) tags.set(t.tag, (tags.get(t.tag) || 0) + t.amount_paise);
  box.replaceChildren(
    chartPane(`By month \u00b7 ${range}`, total, polarChart(monthRows(sums.map((s) => ({ month: s.month, paise: s.total_paise }))), pickMonth)),
    chartPane(`By tag \u00b7 ${range}`, null, radarChart(tagRows(tags), pickTag)));
}

// ---------- recurring (same plain lines) ----------
function buildRecurringEntry() {
  const lead = dayLead(null);
  const name = nameInput("");
  const amount = amountInput(null);
  const picker = tagPicker(isKnownTag(RECURRING_TAG) ? RECURRING_TAG : null);
  let saving = false;

  async function trySave() {
    const paise = parseAmount(amount.value);
    if (saving || picker.editing || !name.value.trim() || paise === null || lead.value === null) return;
    saving = true;
    try {
      const rec = await api("POST", "/api/recurring", {
        name: name.value.trim(), amount: amountText(paise), day: lead.value, note: "", tags: picker.value, active: true,
      });
      savedToast(rec.tags);
    } catch (err) {
      saving = false;
      toast(err.message);
      return;
    }
    name.value = ""; amount.value = ""; lead.value = null;
    picker.reset();
    picker.node.hidden = false;
    saving = false;
    await renderRecurring();
    lead.input.focus();
  }
  lead.input.addEventListener("keydown", (e) => { if (e.key === "Enter") name.focus(); });
  name.addEventListener("keydown", (e) => { if (e.key === "Enter") amount.focus(); });
  for (const c of [lead.input, name, amount]) c.addEventListener("change", trySave);

  $("recurring-entry").replaceChildren(el("div", { class: "new" },
    el("div", { class: "line" }, lead.node, name, amount, el("span")), picker.node));
  picker.node.hidden = false;           // always shown here, so the tag can be picked first
}

async function renderRecurring() {
  const items = await api("GET", "/api/recurring");
  const list = $("recurring-list");
  list.replaceChildren();
  if (!items.length) { list.append(el("div", { class: "empty", text: "No recurring expenses." })); return; }
  list.append(el("div", { class: "card-list" }, ...items.map(recurringLine)));
}

function recurringLine(it) {
  const lead = dayLead(it.day);
  const name = nameInput(it.name);
  const amount = amountInput(it.amount_paise);
  const del = el("button", { class: "del", type: "button", "aria-label": "Delete", text: "×" });
  const tag = tagSelect(it.tags.find(isKnownTag) || null, async (value) => {
    const tags = it.tags.filter((t) => !isKnownTag(t)).concat(value ? [value] : []);
    try {
      Object.assign(it, await api("PUT", `/api/recurring/${it.id}`, {
        name: it.name, amount: amountText(it.amount_paise), day: it.day, note: it.note, tags, active: it.active,
      }));
    } catch (err) { toast(err.message); tag.set(it.tags.find(isKnownTag) || null); }
  });
  const row = el("div", { class: "line" + (it.active ? "" : " off") }, lead.node, el("div", { class: "namecell" }, name, tag.node), amount, del);

  function revert() { name.value = it.name; setAmount(amount, it.amount_paise); lead.value = it.day; }

  async function save() {
    const paise = parseAmount(amount.value);
    const n = name.value.trim();
    const day = lead.value;
    if (!n || paise === null || day === null) { toast("Needs a day, a name and an amount"); revert(); return; }
    if (n === it.name && paise === it.amount_paise && day === it.day) return;
    try {
      Object.assign(it, await api("PUT", `/api/recurring/${it.id}`, {
        name: n, amount: amountText(paise), day, note: it.note, tags: it.tags, active: it.active,
      }));
    } catch (err) { toast(err.message); revert(); }
  }
  for (const c of [lead.input, name, amount]) c.addEventListener("change", save);

  del.addEventListener("click", async () => {
    try { await api("DELETE", `/api/recurring/${it.id}`); } catch (err) { toast(err.message); return; }
    await renderRecurring();
    toast(`Removed ${it.name} (past entries stay)`, "Undo", async () => {
      await api("POST", "/api/recurring", {
        name: it.name, amount: amountText(it.amount_paise), day: it.day, note: it.note, tags: it.tags, active: it.active,
      });
      await renderRecurring();
    });
  });
  return row;
}

// Keep the bottom entry above the on-screen keyboard (iOS does not resize the layout for it).
if (window.visualViewport) {
  const vv = window.visualViewport;
  const lift = () => {
    const kb = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
    document.documentElement.style.setProperty("--kb", `${kb}px`);
  };
  vv.addEventListener("resize", lift);
  vv.addEventListener("scroll", lift);
}

// ---------- boot ----------
async function init() {
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }).catch(() => {});
  try {
    await localReady();
    const driveMsg = drive.takeKeyFromUrl();   // back from Google sign-in: "#drive=<key>"
    await showApp();
    scheduleBudgetCheck();
    if (driveMsg) toast(driveMsg);
    drive.backup();
  } catch (err) {
    document.body.textContent = `Could not open the storage on this phone: ${err.message}`;
  }
}
// Start once every script (local.js, app.js, notebook.js) has loaded.
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
else init();
