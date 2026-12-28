"use strict";
const { startApp } = require("./harness.js");
const { test, describe } = require("node:test");
const assert = require("node:assert/strict");

const TODAY = "2026-12-28", EARLIER = "2026-12-03", LAST_MONTH = "2026-11-30";
const offline = () => new TypeError("Failed to fetch");
const edit = (app, e, change) => app.api("PUT", `/api/expenses/${e.id}`, { name: e.name, amount: "10", date: e.date, tags: e.tags, ...change });

describe("when it is written", () => {
  test("adding: only for a date in the current month", async () => {
    const app = startApp();
    await app.add(LAST_MONTH, "10");
    assert.equal(await app.wrote(), 0);
    await app.add("2025-12-28", "10");                       // same month, another year
    assert.equal(await app.wrote(), 0);
    await app.add(EARLIER, "10");
    assert.equal(await app.wrote(), 1);
  });

  test("editing: checks both the old and the new date", async () => {
    const app = startApp();
    const e = await app.add(LAST_MONTH, "10");
    await edit(app, e, { amount: "20" });
    assert.equal(await app.wrote(), 0);
    await edit(app, e, { date: TODAY });                      // moved in
    assert.equal(await app.wrote(), 1);
    assert.equal(app.json().monthTotal, 10);
    await edit(app, e, { date: TODAY, amount: "30" });        // stays in
    assert.equal(await app.wrote(), 1);
    await edit(app, e, { date: LAST_MONTH });                 // moved out
    assert.equal(await app.wrote(), 1);
    assert.equal(app.json().monthTotal, 0);
  });

  test("deleting: only for a date in the current month", async () => {
    const app = startApp();
    const old = await app.add(LAST_MONTH, "10"), cur = await app.add(TODAY, "10");
    await app.wrote();
    await app.api("DELETE", `/api/expenses/${old.id}`);
    assert.equal(await app.wrote(), 0);
    await app.api("DELETE", `/api/expenses/${cur.id}`);
    assert.equal(await app.wrote(), 1);
    assert.equal(app.json().monthTotal, 0);
  });

  test("recurring entries and restored backups count as added", async () => {
    const app = startApp();
    await app.api("POST", "/api/recurring", { name: "Rent", amount: "500", day: 5, tags: [] });
    assert.equal(await app.wrote(), 1);
    assert.equal(app.json().monthTotal, 500);
    const csv = (date) => `date,name,amount_inr,tags,note\r\n${date},Bus,12.50,travel,\r\n`;
    await app.run("importCsv")(csv(LAST_MONTH));
    assert.equal(await app.wrote(), 0);
    await app.run("importCsv")(csv(TODAY));
    assert.equal(await app.wrote(), 1);
    assert.equal(app.json().todayTotal, 12.5);
  });

  test("budgets: the current month's, or an earlier one that carries forward into it", async () => {
    const app = startApp();
    app.budget("2026-10", 1000000);
    assert.equal(await app.wrote(), 1);
    assert.equal(app.json().budget, 10000);
    app.budget("2026-12", 3000050);
    assert.equal(await app.wrote(), 1);
    assert.equal(app.json().budget, 30000.5);
    app.budget("2026-10", 2000000);                           // December now has its own
    app.budget("2027-01", 2000000);
    assert.equal(await app.wrote(), 0);
  });

  test("saves that fail do not trigger it", async () => {
    const app = startApp();
    await assert.rejects(app.add(TODAY, "nope"));
    await assert.rejects(app.api("DELETE", "/api/expenses/99"));
    app.store.blocked = true;
    assert.equal(app.budget("2026-12", 100), false);
    assert.equal(await app.wrote(), 0);
    assert.equal(app.due(), false);
  });
});

describe("what it holds", () => {
  test("the exact JSON, name, type and folder", async () => {
    const app = startApp();
    app.budget("2026-12", 3000000);
    await app.add(EARLIER, "17830.50");
    await app.add(TODAY, "620");
    await app.add(LAST_MONTH, "999");
    await app.settle();
    const [file, ...others] = app.files();
    assert.equal(others.length, 0);
    assert.equal(file.mimeType, "application/json");
    assert.equal(file.parent, [...app.drive.files].find(([, f]) => f.name === "Expenses")[0]);
    assert.deepEqual(JSON.parse(file.text), {
      month: "2026-12", currency: "INR", budget: 30000, monthTotal: 18450.5, today: TODAY, todayTotal: 620,
    });
    assert.deepEqual(Object.keys(JSON.parse(file.text)), ["month", "currency", "budget", "monthTotal", "today", "todayTotal"]);
    assert.match(file.text, /"monthTotal": 18450\.5,/);        // a bare number
  });

  test("no budget is null and no expenses is 0", async () => {
    const app = startApp();
    const e = await app.add(TODAY, "5");
    await app.api("DELETE", `/api/expenses/${e.id}`);
    await app.settle();
    assert.deepEqual(app.json(), { month: "2026-12", currency: "INR", budget: null, monthTotal: 0, today: TODAY, todayTotal: 0 });
    app.budget("2026-12", 5000);
    app.budget("2026-12", 0);                                 // 0 is how the app saves "no limit"
    await app.settle();
    assert.equal(app.json().budget, null);
  });

  test("adds up without floating point drift", async () => {
    const app = startApp();
    for (const a of ["0.10", "0.20"]) await app.add(TODAY, a);
    await app.settle();
    assert.notEqual(0.1 + 0.2, 0.3);
    assert.match(app.files()[0].text, /"monthTotal": 0\.3,/);
  });

  test("today and month follow the device's timezone, not UTC", async () => {
    const app = startApp({ now: "2026-12-01T01:00:00" });      // still 30 Nov in UTC
    await app.add("2026-12-01", "7");
    await app.add("2026-11-30", "9");
    await app.settle();
    const { month, today, monthTotal, todayTotal } = app.json();
    assert.deepEqual([month, today, monthTotal, todayTotal], ["2026-12", "2026-12-01", 7, 7]);
  });
});

describe("rapid changes and failures", () => {
  for (const locks of [true, false]) {
    test(`a burst during a backup leaves one folder, one file and the last totals (${locks ? "with" : "without"} Web Locks)`, async () => {
      const app = startApp({ locks });
      const saves = Array.from({ length: 20 }, () => app.add(TODAY, "1.10"));
      app.run("drive").backup();
      await Promise.all(saves);
      app.budget("2026-12", 10000);
      await app.settle();
      assert.equal(app.drive.named("Expenses").length, 1);
      assert.equal(app.files().length, 1);
      assert.equal(app.json().monthTotal, 22);
      assert.equal(app.json().budget, 100);
      assert.equal(app.due(), false);
    });
  }

  test("changes made during an upload become one more upload", async () => {
    const app = startApp();
    let open;
    app.drive.gate = new Promise((r) => { open = r; });
    await app.add(TODAY, "1");
    await app.settle();
    for (let i = 0; i < 5; i++) await app.add(TODAY, "1");     // saved while Drive hangs
    app.drive.gate = null;
    open();
    assert.ok(await app.wrote() <= 2);
    assert.equal(app.json().monthTotal, 6);
  });

  test("a Drive failure keeps the save; the single retry works everything out again", async () => {
    const app = startApp();
    app.drive.fail = () => 500;
    await app.add(TODAY, "10");
    await app.settle();
    await app.add(TODAY, "5");
    await app.settle();
    assert.equal((await app.api("GET", "/api/expenses?month=2026-12")).length, 2);
    assert.equal(app.retries().length, 1);
    app.drive.fail = null;
    app.clock.now = new Date("2026-12-29T09:00:00").getTime();
    await app.retry();
    assert.deepEqual([app.json().monthTotal, app.json().today, app.json().todayTotal], [15, "2026-12-29", 0]);
    assert.equal(app.due(), false);
    assert.equal(app.retries().length, 0);
  });

  test("a failed retry is not repeated on a timer, but stays due", async () => {
    const app = startApp();
    app.drive.fail = offline;
    await app.add(TODAY, "10");
    await app.settle();
    await app.retry();
    assert.equal(app.retries().length, 0);
    assert.equal(app.due(), true);
    app.drive.fail = null;
    app.run("drive").sendSummary();                            // what opening the app does
    await app.settle();
    assert.equal(app.json().monthTotal, 10);
  });

  test("offline: nothing is sent until the connection is back", async () => {
    const app = startApp();
    app.navigator.onLine = false;
    await app.add(TODAY, "10");
    await app.add(TODAY, "2");
    await app.settle();
    assert.deepEqual(app.drive.calls, []);
    app.navigator.onLine = true;
    app.listeners.online();
    assert.equal(await app.wrote(), 1);
    assert.equal(app.json().monthTotal, 12);
  });

  test("a create whose reply was lost does not lead to a second file", async () => {
    const app = startApp();
    const real = app.drive.fetch;
    let lose = true;
    app.run("globalThis").fetch = async (url, o) => {
      const res = await real(url, o);
      if (lose && url.includes("multipart")) { lose = false; throw offline(); }
      return res;
    };
    await app.add(TODAY, "10");
    await app.settle();
    await app.add(TODAY, "5");
    await app.settle();
    assert.equal(app.files().length, 1);
    assert.equal(app.json().monthTotal, 15);
  });

  test("a file or folder removed in Drive is made again", async () => {
    const app = startApp();
    await app.add(TODAY, "1");
    await app.settle();
    app.files()[0].trashed = true;
    await app.add(TODAY, "1");
    await app.settle();
    assert.equal(app.files().length, 1);
    app.drive.files.clear();
    await app.add(TODAY, "1");
    await app.settle();
    assert.equal(app.files().length, 1);
    assert.equal(app.json().monthTotal, 3);
  });

  test("not connected: nothing is sent, and the summary goes out once Drive is connected", async () => {
    const app = startApp({ connected: false });
    await app.add(TODAY, "10");
    await app.settle();
    assert.deepEqual(app.drive.calls, []);
    app.store.set("driveKey", "a".repeat(64));
    app.run("drive").sendSummary();
    await app.settle();
    assert.equal(app.json().monthTotal, 10);
  });
});

test("the monthly CSV backup still works, and restores", async () => {
  const app = startApp();
  await app.add(LAST_MONTH, "12.50");
  await app.run("drive").backup();
  const [csv] = app.drive.named("Nov 2026.csv");
  assert.equal(csv.mimeType, "text/csv");
  const { added, skipped } = await app.run("importCsv")(csv.text);
  assert.deepEqual([added, skipped], [0, 1]);
});
