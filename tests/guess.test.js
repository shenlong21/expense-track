"use strict";
// Tests for js/guess.js. Run: node --test tests/
// guess.js is a browser script (globals, no modules), so it is loaded into a sandbox with the few
// app globals it uses.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const SRC = fs.readFileSync(path.join(__dirname, "..", "js", "guess.js"), "utf8");

function load(tags = ["groceries", "travel", "shopping", "food", "recurring", "misc"]) {
  const ctx = { TAGS: tags.map((n) => [n, "#000000"]), MISC_TAG: "misc", setTimeout, clearTimeout };
  ctx.isKnownTag = (t) => ctx.TAGS.some(([n]) => n === t);
  vm.createContext(ctx);
  vm.runInContext(`${SRC}\nglobalThis.G = { labelWords, indexExpenses, guessTag };`, ctx);
  return ctx;
}
const today = new Date().toISOString().slice(0, 10);
const exp = (name, tag, extra = {}) => ({ name, tags: [tag], date: today, ...extra });
const guess = (ctx, list, label) => ctx.G.guessTag(label, ctx.G.indexExpenses(list));

test("labels clean up into comparable words", () => {
  const { G } = load();
  assert.deepEqual([...G.labelWords("Butter, chass")], ["buter", "chas"]);
  assert.deepEqual([...G.labelWords("Chaas")], [...G.labelWords("chas")]);
  assert.deepEqual([...G.labelWords("Rapido to office")], ["rapido", "ofice"]);
  assert.deepEqual([...G.labelWords("Snacks")], [...G.labelWords("snack")]);
  assert.deepEqual([...G.labelWords("Donation(mummy)")], ["donation", "mumy"]);
});

test("the same label before gives a confident guess", () => {
  const ctx = load();
  const r = guess(ctx, [exp("Zepto", "groceries"), exp("Zepto", "groceries")], "zepto");
  assert.equal(r.tag, "groceries");
  assert.equal(r.level, "sure");
});

test("a distinctive word beats a shared one (Swiggy vs Swiggy instamart)", () => {
  const ctx = load();
  const list = [exp("Swiggy", "food"), exp("Swiggy", "food"), exp("Swiggy instamart", "groceries")];
  assert.equal(guess(ctx, list, "Swiggy instamart").tag, "groceries");      // the same label
  assert.equal(guess(ctx, list, "Swiggy").tag, "food");
  assert.equal(guess(ctx, list, "Swiggy instamart eggs").tag, "groceries"); // new label: "instamart" outvotes "swiggy"
});

test("an even split gives no tag", () => {
  const ctx = load();
  const r = guess(ctx, [exp("Snacks", "food"), exp("Snacks", "groceries")], "snacks");
  assert.equal(r.tag, null);
  assert.equal(r.level, "low");
});

test("misc entries and unsure guesses teach nothing; a confident guess counts", () => {
  const ctx = load();
  assert.equal(guess(ctx, [exp("Movie", "misc")], "movie").level, "low");
  assert.equal(guess(ctx, [exp("Vet", "shopping", { auto: "maybe" })], "vet").level, "low");
  assert.equal(guess(ctx, [exp("Vet", "shopping", { auto: "low" })], "vet").level, "low");
  assert.equal(guess(ctx, [exp("Vet", "shopping", { auto: "sure" })], "vet").tag, "shopping");
});

test("a deleted tag is never guessed", () => {
  const ctx = load(["groceries", "recurring", "misc"]);   // no "rent", no "food"
  assert.notEqual(guess(ctx, [exp("Rent", "rent")], "rent").tag, "rent");
  assert.notEqual(guess(ctx, [], "rent").tag, "rent");      // nor from the starter list
  assert.equal(guess(ctx, [], "zomato").tag, null);         // food is gone too
});

test("history beats the starter list", () => {
  const ctx = load();
  assert.equal(guess(ctx, [], "Rapido").tag, "travel");                            // starter
  assert.equal(guess(ctx, [exp("Rapido", "shopping")], "Rapido").tag, "shopping");  // history
});

test("a label that names a tag guesses it, so new tags work at once", () => {
  const ctx = load(["groceries", "pets", "misc"]);
  assert.equal(guess(ctx, [], "pets vet visit").tag, "pets");
  assert.equal(guess(ctx, [], "vet").level, "low");
  assert.equal(guess(ctx, [exp("Vet", "pets")], "vet").tag, "pets");
});

test("recent entries outweigh old ones", () => {
  const ctx = load();
  const old = { date: "2024-01-01" };
  const list = [exp("Amazon", "shopping", old), exp("Amazon", "shopping", old), exp("Amazon", "groceries")];
  assert.equal(guess(ctx, list, "amazon").tag, "groceries");
});

test("a guess is made from the words alone, not amounts or punctuation", () => {
  const ctx = load();
  assert.equal(guess(ctx, [exp("Milk and curd", "groceries")], "curd, milk").tag, "groceries");
  assert.equal(guess(ctx, [], "").level, "low");
  assert.equal(guess(ctx, [], "25").level, "low");
});

test("a tag you add is learned at once (Electricity bill -> bills)", () => {
  const ctx = load(["groceries", "food", "bills", "misc"]);
  const list = [exp("Electricity bill", "bills"), exp("Postpaid", "bills")];
  assert.deepEqual({ ...guess(ctx, list, "electricity") }, { tag: "bills", level: "sure" });
  assert.equal(guess(ctx, list, "Electricity bill").tag, "bills");
  assert.equal(guess(ctx, list, "phone bill").tag, "bills");               // "bill" was seen with bills
});

test("small typos still find the word, as an unsure guess", () => {
  const ctx = load(["groceries", "food", "bills", "misc"]);
  const list = [exp("Electricity bill", "bills"), exp("Zepto", "groceries"), exp("Zepto", "groceries")];
  assert.deepEqual({ ...guess(ctx, list, "electricty") }, { tag: "bills", level: "maybe" });  // a dropped letter
  assert.deepEqual({ ...guess(ctx, list, "zetpo") }, { tag: "groceries", level: "maybe" });   // two letters swapped
  assert.equal(guess(ctx, [], "zomtao").tag, "food");                       // typo of a starter word
  assert.equal(guess(ctx, list, "zxqwpo").level, "low");                    // too far off
  assert.equal(guess(ctx, [exp("Bus", "food")], "bun").level, "low");       // short words must match exactly
});

test("a typo in a tag's name still points at the tag", () => {
  const ctx = load(["groceries", "pets", "misc"]);
  assert.equal(guess(ctx, [], "pest vet").tag, "pets");
});

test("a word used often outvotes one used once (Extra rent)", () => {
  const ctx = load();
  const list = [...Array(8)].map(() => exp("Rent", "recurring")).concat(exp("Extra cheese", "food"));
  const r = guess(ctx, list, "Extra rent");
  assert.equal(r.tag, "recurring");
});

test("an edited entry does not agree with its own earlier guess", () => {
  const ctx = load();
  const self = exp("Extra rent", "recurring", { auto: "sure" });
  const index = ctx.G.indexExpenses([self, exp("Extra cheese", "food"), exp("Pizza", "food")]);
  // Without leaving itself out, "Extra rent" finds its own saved guess as "the same label before".
  assert.equal(ctx.G.guessTag("Extra rent", index).tag, "recurring");
  assert.equal(ctx.G.guessTag("Extra rent", index, self).tag, "food");      // "extra" was food before
  assert.notEqual(ctx.G.guessTag("Extra", index, self).tag, "recurring");
});
