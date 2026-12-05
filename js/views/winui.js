"use strict";

// WinUI 3 view: a Fluent-style home. A summary card with a month picker and a tag breakdown bar,
// a compact table (date, name, tag, amount), and a command bar pinned at the bottom
// ("chai 25" + Add). It edits the same data as the other views.
// Filters: the month picker chooses one month or "All months"; the tag picker (a checkbox flyout) chooses
// any number of tags, shown as chips under the total. Tags filter within the chosen month, or across every
// month, where the table gets a header and subtotal per month. Tapping a tag in the breakdown shows just
// that tag. Leaving the view resets to this month and all tags.

const win = { ym: currentYm(), months: [], tags: new Set(), menuOpen: false };

async function renderWinui() {
  win.ym = currentYm();
  win.tags = new Set();
  win.menuOpen = false;
  const list = await api("GET", "/api/months");
  const months = new Set(list.map((m) => m.month));
  months.add(currentYm());
  win.months = [...months].sort().reverse();
  await drawWinui();
}

// After adding or moving an entry: show its month, unless you are looking at all months.
function winFollow(date) {
  if (win.ym === "all") { const ym = date.slice(0, 7); if (!win.months.includes(ym)) win.months = [...win.months, ym].sort().reverse(); }
  else showMonthOf(win, date);
}

const winTagsText = (tags) => (tags.length <= 2 ? tags.map(tagLabel).join(" & ") : `${tags.length} tags`);

// The tag picker: a button ("All tags", "Bills & Food", "3 tags") that opens a list of tags to tick.
// Each tick applies at once; the list stays open until you tap outside it.
function winTagPicker() {
  const picked = TAGS.map(([n]) => n).filter((n) => win.tags.has(n));
  for (const t of win.tags) if (!picked.includes(t)) picked.push(t);
  const btn = el("button", { type: "button", class: "w-combo w-tagbtn", "aria-haspopup": "true", "aria-expanded": String(win.menuOpen),
    text: picked.length ? winTagsText(picked) : "All tags" });
  const menu = el("div", { class: "w-flyout", role: "group", "aria-label": "Tags to show" });
  menu.hidden = !win.menuOpen;
  const names = TAGS.map(([n]) => n);
  for (const t of win.tags) if (!names.includes(t)) names.push(t);
  for (const n of names) {
    const box = el("input", { type: "checkbox" });
    box.checked = win.tags.has(n);
    box.addEventListener("change", () => { if (box.checked) win.tags.add(n); else win.tags.delete(n); drawWinui(); });
    const dot = el("i");
    dot.style.background = tagColor(n);
    menu.append(el("label", { class: "w-opt" }, box, dot, tagLabel(n)));
  }
  if (win.tags.size) {
    const clear = el("button", { type: "button", class: "w-optclear", text: "Show all tags" });
    clear.addEventListener("click", () => { win.tags.clear(); drawWinui(); });
    menu.append(clear);
  }
  btn.addEventListener("click", () => {
    win.menuOpen = !win.menuOpen;
    menu.hidden = !win.menuOpen;
    btn.setAttribute("aria-expanded", String(win.menuOpen));
  });
  return el("div", { class: "w-tagpick" }, btn, menu);
}
// Pressing anywhere outside the tag list closes it (on press, so a button that keeps its click to itself,
// like the menu, still closes it).
document.addEventListener("pointerdown", (e) => {
  if (!win.menuOpen || e.target.closest(".w-tagpick")) return;
  win.menuOpen = false;
  const pick = document.querySelector("#view-winui .w-tagpick");
  if (pick) { pick.querySelector(".w-flyout").hidden = true; pick.querySelector(".w-tagbtn").setAttribute("aria-expanded", "false"); }
}, true);

// The chips for the chosen tags; each one's ✕ drops it.
function winChips() {
  const row = el("div", { class: "w-chips" });
  for (const n of TAGS.map(([t]) => t).filter((t) => win.tags.has(t)).concat([...win.tags].filter((t) => !isKnownTag(t)))) {
    const chip = el("button", { type: "button", class: "w-chip", "aria-label": `Stop showing ${tagLabel(n)}` }, el("i"), tagLabel(n), el("b", { text: "✕" }));
    chip.firstChild.style.background = tagColor(n);
    chip.addEventListener("click", () => { win.tags.delete(n); drawWinui(); });
    row.append(chip);
  }
  return row;
}
function showOnlyTag(tag) {
  win.tags = new Set([tag]);
  win.menuOpen = false;
  drawWinui();
}

async function drawWinui() {
  const allMonths = win.ym === "all";
  let items = (await api("GET", allMonths ? "/api/expenses?all=1" : `/api/expenses?month=${win.ym}`))
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.id - a.id));
  const filtered = win.tags.size > 0;
  if (filtered) items = items.filter((it) => win.tags.has(tagOf(it)));
  const total = items.reduce((s, it) => s + it.amount_paise, 0);
  const monthsShown = [...new Set(items.map((it) => it.date.slice(0, 7)))];

  const combo = el("select", { class: "w-combo", "aria-label": "Month" },
    el("option", { value: "all", text: "All months" }),
    ...win.months.map((ym) => el("option", { value: ym, text: monthName(ym, { month: "long", year: "numeric" }) })));
  combo.value = win.ym;
  combo.addEventListener("change", () => { win.ym = combo.value; drawWinui(); });

  const tagList = TAGS.map(([n]) => n).filter((n) => win.tags.has(n)).concat([...win.tags].filter((t) => !isKnownTag(t)));
  const heading = filtered ? `Spent on ${winTagsText(tagList)}` : allMonths ? "Spent in all months" : "Spent this month";
  const count = `${items.length} expense${items.length === 1 ? "" : "s"}`;
  const where = allMonths ? ` · ${monthsShown.length} month${monthsShown.length === 1 ? "" : "s"}` : filtered ? ` · ${monthName(win.ym, { month: "long", year: "numeric" })}` : "";

  const summary = el("div", { class: "w-card w-summary" },
    el("div", { class: "w-sumtop" },
      el("div", {},
        el("div", { class: "w-caption", text: heading }),
        el("div", { class: "w-title", text: inr(total) }),
        el("div", { class: "w-caption", text: count + where })),
      el("div", { class: "w-pickers" }, combo, winTagPicker())));
  if (filtered) summary.append(winChips());
  if (!filtered && !allMonths) summary.append(budgetLine(win.ym, spentByTag(items)));
  if (!filtered || win.tags.size > 1) summary.append(winBreakdown(items, total));

  const table = el("div", { class: "w-card w-table", role: "table" },
    el("div", { class: "w-row w-headrow", role: "row" },
      el("span", { text: "Date" }), el("span", { text: "Name" }), el("span", { text: "Tag" }), el("span", { class: "r", text: "Amount" }), el("span")));
  if (!items.length) {
    table.append(el("div", { class: "w-empty", text: filtered ? `No ${winTagsText(tagList)} expenses ${allMonths ? "yet" : "this month"}.` : "No expenses yet. Type something like chai 25 below." }));
  }
  let ym = null;
  for (const it of items) {
    if (allMonths && it.date.slice(0, 7) !== ym) {
      ym = it.date.slice(0, 7);
      const sub = items.filter((x) => x.date.startsWith(ym)).reduce((s, x) => s + x.amount_paise, 0);
      table.append(el("div", { class: "w-monthrow", role: "row" },
        el("span", { text: monthName(ym, { month: "long", year: "numeric" }) }), el("span", { text: inr(sub) })));
    }
    table.append(winRow(it));
  }

  $("view-winui").replaceChildren(summary, table, winBar());
  // The month headers stick just under the page header.
  document.body.style.setProperty("--w-head", `${document.querySelector("header").offsetHeight}px`);
}

// A thin stacked bar: one coloured segment per tag, plus a legend.
function winBreakdown(items, total) {
  const wrap = el("div", { class: "w-break" });
  if (!total) return wrap;
  const by = new Map();
  for (const it of items) {
    const t = tagOf(it);   // its tag in the list, else its own tag, else Miscellaneous (as in the other views)
    by.set(t, (by.get(t) || 0) + it.amount_paise);
  }
  const bar = el("div", { class: "w-stack" });
  const legend = el("div", { class: "w-legend" });
  for (const [tag, paise] of [...by].sort((a, b) => b[1] - a[1])) {
    const seg = el("span", { title: `${tagLabel(tag)} ${inr(paise)}` });
    seg.style.flex = String(paise);
    seg.style.background = tagColor(tag);
    bar.append(seg);
    const item = el("button", { type: "button", class: "w-key", title: `Show every ${tagLabel(tag)} expense` },
      el("i"), `${tagLabel(tag)} ${Math.round((paise / total) * 100)}%`);
    item.firstChild.style.background = tagColor(tag);
    item.addEventListener("click", (e) => { e.stopPropagation(); showOnlyTag(tag); });
    legend.append(item);
  }
  wrap.append(bar, legend);
  return wrap;
}

function winRow(it) {
  const wrap = el("div", { class: "w-item" });
  const show = () => {
    const tag = (it.tags || []).find(isKnownTag);
    const del = el("button", { type: "button", class: "w-del", "aria-label": `Delete ${it.name}`, text: "✕" });
    del.addEventListener("click", (e) => { e.stopPropagation(); remove(); });
    const row = el("div", { class: "w-row", role: "row", tabindex: "0", "aria-label": `Edit ${it.name}` },
      el("span", { class: "w-date", text: shortDate(it.date) }),
      el("span", { class: "w-name", text: it.name }),
      el("span", {}, tag ? tagBadge(tag) : ""),
      el("span", { class: "r w-amt", text: inr(it.amount_paise) }),
      del);
    row.addEventListener("click", edit);
    row.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target === row) edit(); });
    wrap.replaceChildren(row);
  };
  const edit = () => {
    const input = el("input", { class: "w-edit", autocomplete: "off", maxlength: "120", enterkeyhint: "done", "aria-label": "Edit expense" });
    input.value = `${it.name} ${amountText(it.amount_paise)}`;
    const others = (it.tags || []).filter((t) => !isKnownTag(t));
    let tags = it.tags || [];
    const picker = tagPicker((it.tags || []).find(isKnownTag) || null, (v) => { tags = others.concat(v); });
    picker.node.hidden = false;
    const when = editDate(it.date, input);
    let done = false;
    const finish = async (save) => {
      if (done) return;
      done = true;
      const text = input.value.trim();
      const parsed = save && text ? parseEntry(text) : null;
      if (save && text && !parsed) toast("Add an amount, like: chai 25");
      if (parsed && (when.value !== it.date || parsed.name !== it.name || parsed.paise !== it.amount_paise || tags.join() !== (it.tags || []).join())) {
        try {
          await api("PUT", `/api/expenses/${it.id}`, { name: parsed.name, amount: amountText(parsed.paise), date: when.value, note: it.note || "", tags });
          if (when.value !== it.date) winFollow(when.value);   // follow it to its new month
        } catch (err) { toast(err.message); }
      }
      await drawWinui();
    };
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); finish(true); }
      else if (e.key === "Escape" && !calendarOpen()) finish(false);
    });
    // Going to the date button or its calendar is still editing.
    input.addEventListener("blur", (e) => { if (!picker.editing && !calendarOpen() && e.relatedTarget !== when.node) finish(true); });
    wrap.replaceChildren(el("div", { class: "w-editrow" }, when.node, input), picker.node);
    input.focus();
    input.select();
  };
  const remove = async () => {
    const snap = { name: it.name, amount: amountText(it.amount_paise), date: it.date, note: it.note || "", tags: it.tags || [] };
    try { await api("DELETE", `/api/expenses/${it.id}`); } catch (err) { toast(err.message); return; }
    toast(`Deleted ${it.name}`, "Undo", async () => { await api("POST", "/api/expenses", snap); await drawWinui(); });
    await drawWinui();
  };
  show();
  return wrap;
}

function winBar() {
  const input = el("input", {
    class: "w-field", placeholder: "Add expense, e.g. chai 25", autocomplete: "off", maxlength: "120",
    enterkeyhint: "done", autocapitalize: "sentences", "aria-label": "New expense",
  });
  const btn = el("button", { type: "button", class: "w-accent", text: "Add" });
  const picker = tagPicker();
  const when = barDate();
  let saving = false;
  const add = async () => {
    if (saving) return;
    const parsed = parseEntry(input.value);
    if (!parsed) { if (input.value.trim()) toast("Add an amount, like: chai 25"); return; }
    saving = true;
    try {
      const rec = await api("POST", "/api/expenses", { name: parsed.name, amount: amountText(parsed.paise), date: when.value, tags: picker.value, auto: picker.auto });
      savedToast(rec.tags);
    } catch (err) { saving = false; toast(err.message); return; }
    picker.reset();
    winFollow(when.value);
    saving = false;
    await drawWinui();
    $("view-winui").querySelector(".w-field").focus();
  };
  input.addEventListener("input", () => picker.sync(input.value));
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); add(); } });
  btn.addEventListener("mousedown", (e) => e.preventDefault());   // keep the keyboard up
  btn.addEventListener("click", add);
  return el("div", { class: "w-bar" }, picker.node, el("div", { class: "w-barrow" }, when.node, input, btn));
}
