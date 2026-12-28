"use strict";
// Runs the app's own scripts in Node with stand-ins for what the browser gives them: IndexedDB,
// localStorage, the page, the clock, timers and Google Drive.
process.env.TZ = "Asia/Kolkata";
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

// ---------- IndexedDB: only what local.js uses ----------
function fakeIndexedDb() {
  const stores = new Map();
  const later = (value) => {
    const r = {};
    queueMicrotask(() => { r.result = value; r.onsuccess?.(); });
    return r;
  };
  const copy = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
  const keyOf = (s, row) => JSON.stringify(Array.isArray(s.keyPath) ? s.keyPath.map((k) => row[k]) : row[s.keyPath]);
  function createObjectStore(name, { keyPath }) {
    stores.set(name, { keyPath, rows: new Map(), next: 1 });
    return { createIndex() {} };
  }
  function transaction() {
    const t = { left: 0 };
    const request = (value) => { t.left += 1; const r = later(value); setImmediate(finish); return r; };
    const finish = () => { t.left -= 1; if (t.left <= 0 && !t.over) { t.over = true; setImmediate(() => t.oncomplete?.()); } };
    t.objectStore = (name) => {
      const s = stores.get(name);
      const all = () => [...s.rows.values()].map(copy);
      return {
        get: (k) => request(copy(s.rows.get(JSON.stringify(k)))),
        getAll: () => request(all()),
        getAllKeys: () => request([...s.rows.keys()].map((k) => JSON.parse(k))),
        put: (row) => { s.rows.set(keyOf(s, row), copy(row)); return request(); },
        add: (row) => { const v = { ...row, id: row.id ?? s.next++ }; s.rows.set(keyOf(s, v), copy(v)); return request(v.id); },
        delete: (k) => { s.rows.delete(JSON.stringify(k)); return request(); },
        index: (field) => ({ getAll: ({ lo, hi }) => request(all().filter((r) => r[field] >= lo && r[field] <= hi)) }),
      };
    };
    t.left += 1; setImmediate(() => setImmediate(finish));
    return t;
  }
  return {
    open() {
      const r = { result: { createObjectStore, transaction } };
      queueMicrotask(() => { r.onupgradeneeded(); r.onsuccess(); });
      return r;
    },
  };
}

// ---------- Google Drive ----------
function fakeDrive() {
  const files = new Map();       // id -> { name, mimeType, parent, text, trashed }
  const d = { files, calls: [], fail: null, gate: null, next: 1 };
  const reply = (status, body) => ({ ok: status < 300, status, json: async () => body });
  d.fetch = async (url, { method, body, headers = {} }) => {
    const u = new URL(url);
    d.calls.push(`${method} ${u.pathname}`);
    if (d.gate) await d.gate;
    await new Promise(setImmediate);
    const failure = d.fail?.(method, u);
    if (failure instanceof Error) throw failure;
    if (failure) return reply(failure, {});
    if (u.pathname === "/token") return reply(200, { access_token: "t", expires_in: 3600 });
    const id = /\/files\/([^/]+)$/.exec(u.pathname)?.[1];
    if (id) {
      const f = files.get(id);
      if (!f) return reply(404, {});
      if (method === "PATCH") Object.assign(f, { text: body, mimeType: headers["Content-Type"].split(";")[0] });
      return reply(200, { id, trashed: !!f.trashed });
    }
    if (method === "GET") {
      const q = u.searchParams.get("q");
      const name = /name='([^']+)'/.exec(q)[1], parent = /'([^']+)' in parents/.exec(q)?.[1];
      return reply(200, { files: [...files].filter(([, f]) => f.name === name && !f.trashed && (!parent || f.parent === parent)).map(([i]) => ({ id: i })) });
    }
    const newId = `f${d.next++}`;
    if (u.searchParams.get("uploadType") === "multipart") {
      const boundary = /boundary=(.+)/.exec(headers["Content-Type"])[1];
      const [meta, content] = body.split(`--${boundary}`).slice(1, 3).map((p) => p.slice(p.indexOf("\r\n\r\n") + 4, -2));
      const m = JSON.parse(meta);
      files.set(newId, { name: m.name, mimeType: m.mimeType, parent: m.parents[0], text: content });
    } else {
      const m = JSON.parse(body);
      files.set(newId, { name: m.name, mimeType: m.mimeType });
    }
    return reply(200, { id: newId });
  };
  d.named = (name) => [...files.values()].filter((f) => f.name === name && !f.trashed);
  return d;
}

// Stands for any page element: every property, call and loop on it is harmless.
function anything() {
  const node = new Proxy(function () {}, {
    get: (_, k) => (k === Symbol.iterator ? function* () {} : k === Symbol.toPrimitive ? () => "" : k === "then" ? undefined : node),
    set: () => true,
    apply: () => node,
    construct: () => node,
  });
  return node;
}

function startApp({ now = "2026-12-28T14:00:00", connected = true, locks = true } = {}) {
  const store = new Map(connected ? [["driveKey", "a".repeat(64)]] : []);
  const drive = fakeDrive();
  const clock = { now: new Date(now).getTime() };
  const timers = [];
  const navigator = { onLine: true };
  if (locks) {
    let last = Promise.resolve();
    navigator.locks = { request: (_, job) => { const run = last.then(job); last = run.catch(() => {}); return run; } };
  }
  class FakeDate extends Date {
    constructor(...a) { if (a.length) super(...a); else super(clock.now); }
    static now() { return clock.now; }
  }
  const page = anything();
  const listeners = {};
  const context = vm.createContext({
    console: { ...console, warn() {} }, URL, URLSearchParams, queueMicrotask,
    navigator, Date: FakeDate, fetch: drive.fetch, indexedDB: fakeIndexedDb(),
    IDBKeyRange: { bound: (lo, hi) => ({ lo, hi }) },
    localStorage: {
      getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => { if (store.blocked) throw new Error("full"); store.set(k, String(v)); },
      removeItem: (k) => store.delete(k),
    },
    document: new Proxy({ readyState: "loading", hidden: false }, { get: (t, k) => (k in t ? t[k] : page[k]) }),
    window: { addEventListener: (type, f) => { listeners[type] = f; } },
    location: { hash: "", pathname: "/", search: "" }, history: page, matchMedia: page, getComputedStyle: page, CSSMediaRule: page,
    setTimeout: (f, ms) => { const t = { f, ms }; timers.push(t); return t; },
    clearTimeout: (t) => { const i = timers.indexOf(t); if (i >= 0) timers.splice(i, 1); },
  });
  for (const file of ["config", "local", "guess", "app", "drive"]) {
    const full = path.join(__dirname, "..", "js", `${file}.js`);
    vm.runInContext(fs.readFileSync(full, "utf8"), context, { filename: full });
  }
  const run = (code) => vm.runInContext(code, context);
  const app = {
    drive, clock, store, navigator, listeners, run,
    api: run("api"),
    add: (date, amount, name = "Chai") => app.api("POST", "/api/expenses", { name, amount, date, tags: ["food"] }),
    budget: (ym, paise, key = "budgets") => run("writeBudget")(key, ym, paise),
    settle: async () => { for (let i = 0; i < 200; i++) await new Promise(setImmediate); },
    retries: () => timers.filter((t) => t.ms === 30000),
    async retry() { const [t] = app.retries(); timers.splice(timers.indexOf(t), 1); t.f(); await app.settle(); },
    due: () => store.has("driveSummaryDue"),
    files: () => drive.named("current_month_summary.json"),
    json: () => JSON.parse(app.files()[0].text),
    // Uploads of the summary since the last call.
    async wrote() { await app.settle(); const n = drive.calls.filter((c) => /^(PATCH|POST) \/upload\//.test(c)).length; drive.calls.length = 0; return n; },
  };
  return app;
}

module.exports = { startApp };
