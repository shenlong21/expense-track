"use strict";

// Notebook view: one ruled page per month, newest month first, each month written from day 1 down.
// Every line is its own row: the day in the left margin (on the first line of each day; today in
// colour), a dot in the line's tag colour, then the words. A line with an amount ("chai 25") is an
// expense and saves itself; a line without one is a note kept on this phone, with no tag and no dot.
//  - Enter starts a new line on the same day; Backspace at the start of a line joins it to the one above.
//  - Tap the margin by a line to move it to another day. On the empty last line this is how you write
//    for a day you missed. Writing a date ("4 Nov") on a line + Enter does the same.
//  - Tags are written with "#": "chai 25 #food" (any case). While you type "#fo" the rest of the name
//    shows faintly; tap the line (or Enter / Tab) to take it, or keep typing. A "#word" that is not a
//    tag stays in the line as written. Lines without a tag are Miscellaneous. Tap the dot to see a line's tag.
//  - A new expense line without a "#tag" gets a guessed tag (guess.js): a solid dot when the guess is
//    confident, a ringed dot when it is unsure (grey when nothing fits). Double-tap a ringed dot to keep
//    the guess; writing a "#tag" also settles it. A tag you set is never guessed over.

const nb = {
  months: [], loaded: 0, groups: new Map(), loadingP: null, observer: null, dirty: new Set(),
  bubble: null, bubbleTimer: 0, suggest: null,
};
const LINE = 38;                 // px between the rules; matches .d-line in app.css
const LAYOUT = "nbLayout";       // { "YYYY-MM-DD": [{ id } | { text, tag }] }: a day's line order, and its notes

// ---------- dates written on a line ----------
const MONTH_NAMES = ["january", "february", "march", "april", "may", "june", "july", "august",
  "september", "october", "november", "december"];

function monthIndex(word) {
  if (word.length < 3) return -1;
  return MONTH_NAMES.findIndex((n) => n.startsWith(word));
}

// "29 Oct", "Oct 29", "29/10", "29-10-2026", "today", "yesterday" -> "YYYY-MM-DD" or null
function parseDateLine(text) {
  const t = text.trim().toLowerCase().replace(/[,.]/g, " ").replace(/\s+/g, " ").trim();
  const now = new Date();
  const iso = (y, m, d) => `${y}-${pad(m + 1)}-${pad(d)}`;
  if (t === "today") return todayStr();
  if (t === "yesterday") { const d = new Date(now); d.setDate(d.getDate() - 1); return iso(d.getFullYear(), d.getMonth(), d.getDate()); }
  let m, d, mo, y;
  if ((m = t.match(/^(\d{1,2})(?:st|nd|rd|th)? ([a-z]{3,9})(?: (\d{4}))?$/))) { d = +m[1]; mo = monthIndex(m[2]); y = m[3]; }
  else if ((m = t.match(/^([a-z]{3,9}) (\d{1,2})(?:st|nd|rd|th)?(?: (\d{4}))?$/))) { mo = monthIndex(m[1]); d = +m[2]; y = m[3]; }
  else if ((m = t.match(/^(\d{1,2})[\/-](\d{1,2})(?:[\/-](\d{4}))?$/))) { d = +m[1]; mo = +m[2] - 1; y = m[3]; }
  else return null;
  if (mo < 0 || mo > 11 || d < 1 || d > 31) return null;
  let year = y ? +y : now.getFullYear();
  let date = new Date(year, mo, d);
  // A date without a year that lands well in the future means last year.
  if (!y && date - now > 31 * 864e5) { year -= 1; date = new Date(year, mo, d); }
  if (date.getMonth() !== mo || date.getDate() !== d || year < 2000 || year > 2100) return null;
  if (iso(year, mo, d) > todayStr()) return null;
  return iso(year, mo, d);
}

// ---------- tags written with "#" ----------
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// "#Food", "#eating out", "#miscellaneous" -> { key, text without it }, in any case. Only tags in the
// list count: any other "#word" is left in the line as written, part of the entry's name.
function takeTagMark(text) {
  const names = TAGS.map(([n]) => n).sort((a, b) => b.length - a.length);
  const lower = text.toLowerCase();
  let best = null;
  for (const n of names) {
    for (const word of n === MISC_TAG ? ["miscellaneous", n] : [n]) {
      const m = new RegExp(`(^|\\s)#${escapeRe(word)}(?=$|[\\s,.;:!?])`).exec(lower);
      if (m && (!best || m.index < best.index)) best = { index: m.index + m[1].length, len: word.length + 1, key: n };
    }
  }
  if (!best) return { key: null, text: text.trim() };
  const rest = (text.slice(0, best.index) + text.slice(best.index + best.len)).replace(/\s+/g, " ").trim();
  return { key: best.key, text: rest };
}

// What the "#..." just before the caret could become: { start, end, name, rest } or null.
function tagSuggestion(a) {
  if (document.activeElement !== a || a.selectionStart !== a.selectionEnd || a.selectionEnd !== a.value.length) return null;
  const m = /(^|\s)#([^\s#]*)$/.exec(a.value);
  if (!m || !m[2]) return null;
  const typed = m[2].toLowerCase();
  for (const [n] of TAGS) {
    for (const word of n === MISC_TAG ? [n, "miscellaneous"] : [n]) {
      if (word.startsWith(typed) && word !== typed) {
        return { start: m.index + m[1].length, end: a.value.length, name: n, rest: word === n ? n.slice(typed.length) : word.slice(typed.length) };
      }
    }
  }
  return null;
}

// A line of the page -> { name, paise } if it is an expense, or null if it is just a note.
// An expense needs words as well as an amount: a bare "10" (say, what is left after deleting a line's
// words) is a note, so the expense it was goes away instead of staying on as "Expense".
function readLine(line) {
  const t = line.trim();
  if (!t || parseDateLine(t)) return null;
  const parsed = parseEntry(t);
  if (!parsed || parsed.name.length > 100) return null;
  const words = t.slice(0, parsed.at) + t.slice(parsed.at + parsed.len);
  return /[\p{L}]/u.test(words) ? parsed : null;
}
// Where to tuck the amount away on a written line: the amount and the "-" before it, or null.
function amountSpot(line) {
  if (!readLine(line)) return null;
  const p = parseEntry(line);
  let start = p.at, end = p.at + p.len;
  while (start > 0 && /[\s\-:,@]/.test(line[start - 1])) start--;
  while (end < line.length && /[\s\-:,@]/.test(line[end])) end++;
  return { start, end, paise: p.paise };
}
const lineOf = (rec) => `${rec.name} - ${amountText(rec.amount_paise)}`;
const tagOfRec = tagOf;
const sameList = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

// ---------- line order and notes, kept on this phone ----------
const readLayout = () => { const v = readJson(LAYOUT); return v && typeof v === "object" && !Array.isArray(v) ? v : {}; };
function writeLayout(dates) {
  const all = readLayout();
  for (const date of new Set(dates)) {
    if (!date) continue;
    const g = nb.groups.get(date.slice(0, 7));
    const list = g ? rowsOf(g).filter((r) => r.date === date).map((r) => {
      if (r.rec) return { id: r.rec.id };
      const text = r.area.value.trim();
      return text ? { text } : null;
    }).filter(Boolean) : [];
    if (list.some((e) => e.text !== undefined) || (list.length > 1)) all[date] = list; else delete all[date];
  }
  try { localStorage.setItem(LAYOUT, JSON.stringify(all)); } catch { /* storage full */ }
}
// Notes from the earlier notebook ("date|section" -> lines) come over once, under their tag.
function migrateDrafts() {
  const old = readJson("nbDrafts");
  if (!old) return;
  if (typeof old === "object") {
    const all = readLayout();
    for (const [k, text] of Object.entries(old)) {
      const [date, key] = k.split("|");
      if (typeof text !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date || "")) continue;
      const tag = key && isKnownTag(key) ? key : MISC_TAG;
      const notes = text.split("\n").map((s) => s.trim()).filter(Boolean).map((t) => ({ text: t, tag }));
      if (notes.length) all[date] = [...(Array.isArray(all[date]) ? all[date] : []), ...notes];
    }
    try { localStorage.setItem(LAYOUT, JSON.stringify(all)); } catch { return; }
  }
  try { localStorage.removeItem("nbDrafts"); } catch { /* storage blocked */ }
}

// ---------- loading ----------
async function renderNotebook() {
  migrateDrafts();
  const list = await api("GET", "/api/months");
  const months = new Set(list.map((m) => m.month));
  months.add(currentYm());
  for (const [date, l] of Object.entries(readLayout())) if (Array.isArray(l) && l.some((e) => e && e.text)) months.add(date.slice(0, 7));
  nb.months = [...months].sort().reverse();
  nb.loaded = Math.min(Math.max(nb.loaded, 2), nb.months.length);
  await loadNotebook();
}

async function loadNotebook() {
  const yms = nb.months.slice(0, nb.loaded);
  const chunks = await Promise.all(yms.map((ym) => api("GET", `/api/expenses?month=${ym}`)));
  $("nb-page").replaceChildren();
  nb.groups = new Map();
  yms.forEach((ym, i) => fillMonth(ym, chunks[i]));
  updateTotals();
  drawMore();
}

function fillMonth(ym, items) {
  const g = ensureMonth(ym);
  const layout = readLayout();
  const byDate = new Map();
  for (const it of items) { if (!byDate.has(it.date)) byDate.set(it.date, []); byDate.get(it.date).push(it); }
  const dates = new Set([...byDate.keys(), ...Object.keys(layout).filter((d) => d.slice(0, 7) === ym)]);
  for (const date of [...dates].sort()) {
    const recs = (byDate.get(date) || []).sort((a, b) => a.id - b.id);
    const plan = Array.isArray(layout[date]) ? layout[date] : [];
    const used = new Set();
    const lines = [];
    for (const e of plan) {
      if (!e) continue;
      if (e.id != null) {
        const r = recs.find((x) => x.id === e.id);
        if (r && !used.has(r)) { used.add(r); lines.push({ rec: r }); }
      } else if (typeof e.text === "string" && e.text.trim()) {
        lines.push({ text: e.text, tag: isKnownTag(e.tag) ? e.tag : MISC_TAG });
      }
    }
    const rest = recs.filter((r) => !used.has(r)).map((rec) => ({ rec }));
    // Notes brought over from the old notebook sat under the expenses; new expenses go at the end.
    const all = plan.some((e) => e && e.id != null) ? [...lines, ...rest] : [...rest, ...lines];
    for (const l of all) {
      const row = l.rec ? makeRow({ date, rec: l.rec, text: lineOf(l.rec), tag: tagOfRec(l.rec), ...guessState(l.rec) })
        : makeRow({ date, text: l.text, tag: MISC_TAG });
      placeRow(g, row);
    }
  }
  ensureTrailing(g);
  drawMargins(g);
  for (const r of rowsOf(g)) { fit(r); drawShow(r); }
}

// Older months come in as you scroll down to them (the button is there too).
function drawMore() {
  const more = $("nb-more");
  more.replaceChildren();
  if (nb.loaded >= nb.months.length) return;
  const btn = el("button", { type: "button", text: `Turn back to ${monthName(nb.months[nb.loaded], { month: "long", year: "numeric" })}` });
  btn.addEventListener("click", loadOlder);
  more.append(btn);
  if (!("IntersectionObserver" in window)) return;
  if (!nb.observer) {
    nb.observer = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting) && !$("view-notebook").hidden) loadOlder();
    }, { rootMargin: "400px 0px" });
  }
  nb.observer.disconnect();
  nb.observer.observe(more);         // observing again re-checks, so a short month keeps loading
}

function loadOlder() {
  if (nb.loadingP) return nb.loadingP;
  if (nb.loaded >= nb.months.length) return Promise.resolve();
  nb.loadingP = (async () => {
    try {
      const ym = nb.months[nb.loaded];
      const items = await api("GET", `/api/expenses?month=${ym}`);
      nb.loaded += 1;
      fillMonth(ym, items);
      updateTotals();
    } catch { /* signed out */ }
  })().finally(() => { nb.loadingP = null; drawMore(); });
  return nb.loadingP;
}

// Moving a line to a month further back loads the months down to it first.
async function loadUpTo(ym) {
  if (!nb.months.includes(ym)) {
    nb.months.push(ym);
    nb.months.sort().reverse();
    if (nb.months.indexOf(ym) < nb.loaded) { nb.loaded += 1; ensureMonth(ym); return; }  // nothing stored there yet
  }
  while (nb.months.indexOf(ym) >= nb.loaded) {
    const before = nb.loaded;
    await loadOlder();
    if (nb.loaded === before) return;
  }
}

// ---------- the month pages ----------
function ensureMonth(ym) {
  let g = nb.groups.get(ym);
  if (g) return g;
  const page = $("nb-page");
  const total = el("span", { class: "d-monthtotal" });
  const sheet = el("div", { class: "d-sheet" });
  const node = el("section", { class: "d-monthgroup", "data-ym": ym },
    el("h2", { class: "d-month" }, el("span", { class: "d-monthname", text: monthName(ym, { month: "long", year: "numeric" }) }), total),
    budgetLine(ym), sheet);
  g = { ym, node, sheet, total };
  nb.groups.set(ym, g);
  const before = [...page.querySelectorAll(":scope > .d-monthgroup")].find((n) => n.dataset.ym < ym);
  if (before) before.before(node); else page.append(node);
  return g;
}
const rowsOf = (g) => [...g.sheet.children].map((n) => n.row).filter(Boolean);
const groupOf = (row) => nb.groups.get(row.date.slice(0, 7));
const isBlank = (row) => !row.rec && !row.area.value.trim();
// The empty line at the end of this month's page, dated today, where new lines are written.
function trailingRow() {
  const g = nb.groups.get(currentYm());
  const last = g && rowsOf(g).pop();
  return last && last.date === todayStr() && isBlank(last) ? last : null;
}

function ensureTrailing(g) {
  if (!g || g.ym !== currentYm()) return;
  let last = trailingRow();
  if (!last) {
    last = makeRow({ date: todayStr(), tag: MISC_TAG });
    g.sheet.append(last.node);
    drawMargins(g);
    fit(last);
  }
  for (const r of rowsOf(g)) r.area.placeholder = r === last ? "write here, like: chai 25 #food" : "";
}

function makeRow(o) {
  const area = el("textarea", {
    class: "d-line", rows: "1", autocomplete: "off", autocapitalize: "sentences", spellcheck: "false", enterkeyhint: "enter",
  });
  area.value = o.text || "";
  const margin = el("button", { type: "button", class: "d-margin" });
  const dot = el("button", { type: "button", class: "d-dot" });
  const show = el("div", { class: "d-show", "aria-hidden": "true" });
  const node = el("div", { class: "d-row" }, margin, dot, el("div", { class: "d-write" }, show, area));
  const row = {
    date: o.date, rec: o.rec || null, tag: o.tag || MISC_TAG, recTag: o.rec ? o.tag : null,
    node, area, margin, dot, show, chain: Promise.resolve(), timer: 0, unsaid: false,
    // chosen: the tag was set by you (never guessed over). auto: the guess level while it is a guess.
    // guessedFor: the name the guess was made for, so it is only guessed again when the name changes.
    chosen: !!o.chosen, auto: o.auto || null, guessedFor: o.guessedFor || null, lastTap: 0,
  };
  node.row = row;
  paintDot(row);
  wireRow(row);
  return row;
}

// Rows run by date; a row is put after `after` when given, otherwise last on its day
// (but above the empty line for today).
function placeRow(g, row, after) {
  row.node.dataset.date = row.date;
  if (after && after.node.parentNode === g.sheet) { after.node.after(row.node); return; }
  const rows = rowsOf(g).filter((r) => r !== row);
  const trail = trailingRow();
  const next = rows.find((r) => r.date > row.date || (r === trail && r.date === row.date));
  if (next) next.node.before(row.node); else g.sheet.append(row.node);
}

// The margin: the day on the first line of each day (today in its own colour).
function drawMargins(g) {
  if (!g) return;
  let prev = null;
  const today = todayStr();
  for (const r of rowsOf(g)) {
    const first = r.date !== prev;
    prev = r.date;
    r.node.dataset.date = r.date;
    r.node.classList.toggle("first", first);
    r.node.classList.toggle("today", r.date === today);
    const [y, m, d] = r.date.split("-").map(Number);
    const when = new Date(y, m - 1, d);
    if (first) r.margin.replaceChildren(el("b", { text: String(d) }));
    else r.margin.replaceChildren();
    r.margin.setAttribute("aria-label", `${when.toLocaleDateString("en-IN", { day: "numeric", month: "long" })}. Move this line to another day`);
  }
}

// The text box grows a ruled line at a time with what is written.
function fit(row) {
  const a = row.area;
  if (!a.isConnected) return;
  const y = window.scrollY;
  a.style.height = "0";
  a.style.height = `${Math.max(LINE, Math.ceil((a.scrollHeight - 1) / LINE) * LINE)}px`;
  if (window.scrollY !== y) window.scrollTo(0, y);
}

// Under the (see-through) text box: a line you are not on shows its amount on the right;
// the line you are on shows the rest of a tag you are typing, faintly.
function drawShow(row) {
  const a = row.area;
  const focused = document.activeElement === a;
  const sug = focused ? tagSuggestion(a) : null;
  if (nb.suggest && nb.suggest.row === row && !sug) nb.suggest = null;
  if (sug) nb.suggest = { row, ...sug };
  const spot = focused ? null : amountSpot(a.value);
  row.node.classList.toggle("fmt", !!spot);
  if (sug) {
    row.show.replaceChildren(el("span", { class: "d-ghostlead", text: a.value }), el("span", { class: "d-ghost", text: sug.rest }));
  } else if (spot) {
    const v = a.value;
    const words = (v.slice(0, spot.start) + " " + v.slice(spot.end)).replace(/\s+/g, " ").trim();
    row.show.replaceChildren(el("span", { class: "d-amt", text: inr(spot.paise) }), words);
  } else row.show.replaceChildren();
}

function takeSuggestion(row) {
  const s = nb.suggest;
  if (!s || s.row !== row) return false;
  const a = row.area;
  a.value = `${a.value.slice(0, s.start)}#${s.name} `;
  a.setSelectionRange(a.value.length, a.value.length);
  nb.suggest = null;
  paintPending(row);
  fit(row);
  drawShow(row);
  updateTotals();
  schedule(row);
  return true;
}

// ---------- the tag dot ----------
// A saved expense's guess state: a stored guess level means the tag is still the guesser's.
const guessState = (rec) => (rec.auto ? { chosen: false, auto: rec.auto, guessedFor: rec.name } : { chosen: true });

// A line you have not tagged yourself takes the guesser's tag once it is an expense, and again only
// when its name changes.
function guessRow(row) {
  if (row.chosen) return;
  const v = row.area.value;
  if (takeTagMark(v).key) return;
  const p = readLine(v);
  if (!p) {
    if (!row.rec) { row.tag = MISC_TAG; row.auto = null; row.guessedFor = null; }
    return;
  }
  if (p.name === row.guessedFor) return;
  const g = guessTag(p.name, guessIndex, row.rec);   // leave out what this line's own save taught
  row.tag = g.tag || MISC_TAG;
  row.auto = g.level;
  row.guessedFor = p.name;
}

// The dot follows a "#tag" written on the line straight away; the line is saved with it when you leave it.
function pendingTag(row) {
  const mark = takeTagMark(row.area.value);
  return mark.key || row.tag;
}
const isHollow = (row) => !row.chosen && isHollowGuess(row.auto) && !takeTagMark(row.area.value).key;
// Only expense lines have a dot: a note (or an empty line) has no tag to show.
const isExpenseLine = (row) => !!readLine(takeTagMark(row.area.value).text);
function paintDot(row, tag = row.tag) {
  row.node.classList.toggle("note", !isExpenseLine(row));
  const hollow = isHollow(row);
  row.dot.style.setProperty("--tc", tagColor(tag));
  row.dot.classList.toggle("guess", hollow);
  row.dot.setAttribute("aria-label", hollow ? `Guessed tag: ${guessName(row, tag)}. Double-tap to keep it` : `Tag: ${tagLabel(tag)}`);
}
const guessName = (row, tag) => (row.auto === "low" ? "No tag" : tagLabel(tag));
function paintPending(row) {
  guessRow(row);
  paintDot(row, pendingTag(row));
}

// Double-tap on a ringed dot keeps the guess: the dot turns solid and the guesser learns from it.
function keepGuess(row) {
  if (!isHollow(row)) return;
  row.chosen = true;
  row.auto = null;
  paintPending(row);
  showBubble(row);
  flush(row);
}

function showBubble(row) {
  if (!nb.bubble) {
    nb.bubble = el("div", { class: "d-bubble", role: "status" });
    $("view-notebook").append(nb.bubble);
  }
  const b = nb.bubble;
  const tag = pendingTag(row);
  const hollow = isHollow(row);
  b.style.setProperty("--tc", tagColor(tag));
  b.classList.toggle("guess", hollow);
  b.replaceChildren(el("i"), hollow ? `${guessName(row, tag)} · guessed` : tagLabel(tag));
  const r = row.dot.getBoundingClientRect();
  b.style.left = `${Math.max(8, r.left - 10)}px`;
  b.style.top = `${r.top - 6}px`;
  b.hidden = false;
  clearTimeout(nb.bubbleTimer);
  nb.bubbleTimer = setTimeout(hideBubble, 2200);
}
function hideBubble() { if (nb.bubble) nb.bubble.hidden = true; }
window.addEventListener("scroll", hideBubble, { passive: true });

// ---------- totals ----------
function updateTotals() {
  for (const g of nb.groups.values()) {
    let sum = 0;
    const byTag = new Map();       // for the budgets
    for (const r of rowsOf(g)) {
      const mark = takeTagMark(r.area.value);
      const p = readLine(mark.text);
      if (!p) continue;
      const tag = mark.key || r.tag;
      sum += p.paise;
      byTag.set(tag, (byTag.get(tag) || 0) + p.paise);
    }
    g.total.textContent = inr(sum);
    const budget = g.node.querySelector(":scope > .budget");
    if (budget && budget.update) budget.update(byTag);
  }
}

// ---------- writing ----------
function wireRow(row) {
  const a = row.area;
  a.addEventListener("input", () => {
    if (/[\r\n]/.test(a.value)) { splitPasted(row); return; }
    fit(row);
    paintPending(row);
    drawShow(row);
    updateTotals();
    schedule(row);
  });
  a.addEventListener("focus", () => drawShow(row));
  a.addEventListener("blur", () => {
    if (nb.suggest && nb.suggest.row === row) nb.suggest = null;
    drawShow(row);
    flush(row, true, true);
  });
  // Tapping the line while a tag shows faintly fills it in.
  a.addEventListener("click", () => { if (nb.suggest && nb.suggest.row === row) takeSuggestion(row); else drawShow(row); });
  a.addEventListener("keydown", (e) => onKey(row, e));
  a.addEventListener("keyup", (e) => { if (e.key.startsWith("Arrow") || e.key === "Home" || e.key === "End") drawShow(row); });
  row.margin.addEventListener("click", () => openCalendar(row.margin, row.date, (d) => moveRow(row, d)));
  // Keep the keyboard up when the dot is tapped while writing.
  row.dot.addEventListener("mousedown", (e) => { if (document.activeElement === a) e.preventDefault(); });
  // One tap shows the tag; a second tap soon after, on a ringed dot, keeps the guess.
  row.dot.addEventListener("click", () => {
    const now = Date.now();
    const second = now - row.lastTap < 400;
    row.lastTap = second ? 0 : now;
    if (second && isHollow(row)) keepGuess(row); else showBubble(row);
  });
}

function neighbour(row, step) {
  const all = [...$("nb-page").querySelectorAll(".d-row")];
  const n = all[all.indexOf(row.node) + step];
  return n ? n.row : null;
}
function focusRow(row, at) {
  row.area.focus();
  const pos = at === "end" ? row.area.value.length : 0;
  row.area.setSelectionRange(pos, pos);
  drawShow(row);
}

function onKey(row, e) {
  const a = row.area, v = a.value, pos = a.selectionStart, end = a.selectionEnd;
  if (e.isComposing) return;
  if ((e.key === "Tab" && !e.shiftKey) && nb.suggest && nb.suggest.row === row) { e.preventDefault(); takeSuggestion(row); return; }
  if (e.key === "Enter") {
    e.preventDefault();
    if (nb.suggest && nb.suggest.row === row) { takeSuggestion(row); return; }
    const date = parseDateLine(v);
    if (date) {
      a.value = "";
      fit(row);
      moveRow(row, date);
      return;
    }
    if (!v.trim()) return;
    const after = v.slice(end);
    a.value = v.slice(0, pos);
    fit(row);
    const g = groupOf(row);
    const next = after.trim()
      ? makeRow({ date: row.date, text: after, tag: row.tag, chosen: row.chosen, auto: row.auto })
      : makeRow({ date: row.date, text: "", tag: MISC_TAG });
    placeRow(g, next, row);
    drawMargins(g);
    ensureTrailing(g);
    fit(next);
    focusRow(next, "start");
    next.node.scrollIntoView({ block: "nearest" });
    paintPending(row);
    drawShow(row);
    flush(row, true);
    if (after.trim()) schedule(next);
    updateTotals();
  } else if (e.key === "Backspace" && pos === 0 && end === 0) {
    const prev = neighbour(row, -1);
    if (!prev || groupOf(prev) !== groupOf(row)) return;
    e.preventDefault();
    if (row === trailingRow()) { focusRow(prev, "end"); return; }
    const join = prev.area.value.length;
    prev.area.value += v;
    removeRow(row);
    fit(prev);
    prev.area.focus();
    prev.area.setSelectionRange(join, join);
    paintPending(prev);
    drawShow(prev);
    updateTotals();
    schedule(prev);
  } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
    const oneRow = a.offsetHeight <= LINE;
    const up = e.key === "ArrowUp";
    if (!oneRow && !(up ? pos === 0 : pos === v.length)) return;
    const other = neighbour(row, up ? -1 : 1);
    if (!other) return;
    e.preventDefault();
    focusRow(other, up ? "end" : "start");
    other.node.scrollIntoView({ block: "nearest" });
  }
}

// Text pasted with line breaks becomes one row per line.
function splitPasted(row) {
  const parts = row.area.value.split(/\r?\n|\r/);
  row.area.value = parts[0];
  const g = groupOf(row);
  let at = row;
  for (const text of parts.slice(1)) {
    if (!text.trim()) continue;
    const r = makeRow({ date: row.date, text, tag: MISC_TAG });
    placeRow(g, r, at);
    fit(r);
    paintPending(r);
    drawShow(r);
    schedule(r);
    at = r;
  }
  drawMargins(g);
  fit(row);
  paintPending(row);
  focusRow(at, "end");
  updateTotals();
  schedule(row);
}

// Move a line to another day. The empty line for today stays where it is: a new line opens on
// that day instead, ready to write in (this is how a missed day gets its entries).
async function moveRow(row, date) {
  if (!date || date === row.date) { focusRow(row, "end"); return; }
  const ym = date.slice(0, 7);
  await loadUpTo(ym);
  const g = ensureMonth(ym);
  const oldDate = row.date, oldG = groupOf(row);
  let target = row;
  if (isBlank(row) && row === trailingRow()) target = makeRow({ date, tag: MISC_TAG });
  target.date = date;
  placeRow(g, target);
  drawMargins(g);
  if (oldG && oldG !== g) drawMargins(oldG);
  ensureTrailing(nb.groups.get(currentYm()));
  fit(target);
  updateTotals();
  focusRow(target, "end");
  target.node.scrollIntoView({ behavior: "smooth", block: "center" });
  if (target === row && !isBlank(row)) flush(row, true);
  writeLayout([oldDate, date]);
}

// Take a line off the page; an expense on it is struck out (with Undo).
function removeRow(row) {
  clearTimeout(row.timer);
  nb.dirty.delete(row);
  const g = groupOf(row);
  row.node.remove();
  drawMargins(g);
  writeLayout([row.date]);
  const rec = row.rec;
  row.rec = null;
  if (rec) row.chain = row.chain.then(() => strikeOut(row, rec)).catch((err) => toast(err.message));
  ensureTrailing(g);
}

async function strikeOut(row, rec) {
  await api("DELETE", `/api/expenses/${rec.id}`);
  const tag = row.recTag || tagOfRec(rec);
  toast(`Struck out ${rec.name}`, "Undo", async () => {
    let r = row;
    if (row.node.isConnected && !row.rec) r.area.value = lineOf(rec);
    else {
      const g = nb.groups.get(rec.date.slice(0, 7));
      if (!g) return;
      r = makeRow({ date: rec.date, text: lineOf(rec), tag });
      placeRow(g, r);
      drawMargins(g);
    }
    r.tag = tag;
    Object.assign(r, { chosen: false, auto: null, guessedFor: null }, guessState(rec));
    paintDot(r);
    fit(r);
    drawShow(r);
    updateTotals();
    flush(r);
    await r.chain;
  });
}

function schedule(row) {
  nb.dirty.add(row);
  clearTimeout(row.timer);
  row.timer = setTimeout(() => flush(row), 1200);
}

// The pause timer saves quietly; "Saved" is shown once you are done with the line (Enter, leaving
// the line, or leaving the app), not on every pause while typing.
function flush(row, announce = false, leaving = false) {
  clearTimeout(row.timer);
  nb.dirty.delete(row);
  row.chain = row.chain.then(() => save(row, announce))
    .then(() => { if (leaving) tidy(row); })
    .catch((err) => { if (err.message !== "Signed out") toast(err.message); });
}
// Leaving the app saves what is still waiting.
document.addEventListener("visibilitychange", () => { if (document.hidden) for (const r of [...nb.dirty]) flush(r, true); });
window.addEventListener("resize", () => { for (const g of nb.groups.values()) for (const r of rowsOf(g)) fit(r); });

// An empty line you have left goes away (the one for today stays, to write on).
function tidy(row) {
  if (!row.node.isConnected || document.activeElement === row.area) return;
  const g = groupOf(row);
  if (isBlank(row) && row !== trailingRow()) {
    row.node.remove();
    drawMargins(g);
    writeLayout([row.date]);
  }
  ensureTrailing(nb.groups.get(currentYm()));
}

// The tags to save for the line: its tag first, keeping any others the expense already had.
function tagsFor(row) {
  const rec = row.rec;
  if (!rec) return [row.tag];
  if (row.tag === row.recTag) return rec.tags;
  return [row.tag, ...rec.tags.filter((t) => t !== row.recTag && t !== row.tag && t !== MISC_TAG)];
}

// Brings the stored expense in line with what is written on the row.
async function save(row, announce = false) {
  const a = row.area;
  const mark = takeTagMark(a.value);
  // A "#tag" is taken off the line (and a new one added to the list) once you are done with the line.
  if (mark.key && announce) {
    row.tag = mark.key;
    row.chosen = true;
    row.auto = null;
    const focused = document.activeElement === a;
    a.value = mark.text;
    if (focused) a.setSelectionRange(a.value.length, a.value.length);
    fit(row);
    paintDot(row);
    drawShow(row);
  }
  guessRow(row);
  paintPending(row);
  const parsed = readLine(mark.key ? mark.text : a.value);
  const rec = row.rec;
  const oldDate = rec ? rec.date : null;
  if (parsed) {
    const tags = tagsFor(row);
    const auto = row.chosen ? null : row.auto;
    const body = { name: parsed.name, amount: amountText(parsed.paise), date: row.date, note: rec ? rec.note : "", tags, auto };
    try {
      if (!rec) {
        row.rec = await api("POST", "/api/expenses", body);
        row.unsaid = true;
      } else if (rec.name !== parsed.name || rec.amount_paise !== parsed.paise || rec.date !== row.date || !sameList(rec.tags, tags) || (rec.auto || null) !== auto) {
        row.rec = await api("PUT", `/api/expenses/${rec.id}`, body);
        row.unsaid = true;
      }
      row.recTag = tags[0];
    } catch (err) {
      if (err.message !== "Signed out") toast(err.message);
    }
  } else if (rec) {
    row.rec = null;
    row.recTag = null;
    try { await strikeOut(row, rec); } catch (err) { row.rec = rec; toast(err.message); }
  }
  writeLayout([row.date, oldDate]);
  updateTotals();
  if (announce && row.unsaid) {
    savedToast(row.rec ? row.rec.tags : [row.tag]);
    row.unsaid = false;
  }
}
