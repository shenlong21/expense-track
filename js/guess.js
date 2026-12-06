"use strict";

// Tag guesser: suggests a tag for a new entry from what you have tagged before. Nothing leaves the phone.
// How it works:
//  - Each label becomes a set of words: lowercase, split on punctuation and digits, small filler words
//    dropped, repeated letters squeezed (chaas/chass -> chas) and a plural "s" dropped (snacks -> snack).
//  - Two tables are built from your expenses: whole label -> tag weights, and word -> tag weights.
//    Recent entries weigh more (half weight after about 6 months). Misc entries are never learned from
//    ("misc" means "not tagged"), nor are hollow guesses; a confident guess counts half.
//  - A guess tries, in order: the same label before; then every word votes (a word seen under one tag
//    only counts more than one spread across tags, and a word used often more than one used once); a
//    label that names a tag votes for it; a short starter list fills in for words you have never used.
//    Tags you have deleted are never guessed.
//  - Typos: a word never seen borrows the votes of the closest known word when it is only slightly off
//    (1 letter for 4-6 letter words, 2 for longer; two swapped letters count as 1). Borrowed votes count
//    less, so a guess resting on a typo alone shows as unsure. Only words starting with the same letter
//    (or the second one, for a swap) are compared, and each lookup is remembered until the next rebuild.
//  - The result has a level: "sure" (solid dot), "maybe" (hollow dot in the tag's colour) or "low"
//    (no tag, grey hollow dot).
// The tables are rebuilt in the background after every save (see api() in app.js); a guess is a few
// lookups, so it is safe on every keystroke.

const GUESS = {
  SAME_SURE: 0.7,       // share of a label's past entries that must agree for a solid guess
  VOTE_SURE: 0.75,      // share of the word votes the top tag needs for a solid guess...
  VOTE_MIN: 0.75,       // ...and how much vote it needs behind it
  STARTER_VOTE: 0.8,    // weight of a starter word (only for words with no history)
  HALF_LIFE_DAYS: 180,  // an entry this old counts half
  SURE_WEIGHT: 0.5,     // how much a confident guess teaches, against 1 for a tag you chose
  TYPO_WEIGHT: 0.6,     // how much a near-miss word counts, against 1 for the word itself
  EVIDENCE: 0.25,       // a word used once votes 0.8, three times 0.92, ten times 0.98
};

const GUESS_SKIP = new Set(["to", "and", "for", "of", "the", "a", "an", "at", "in", "on", "with", "from", "back",
  "my", "ka", "ki", "ke", "ko", "aur", "se"]);

// "Butter, chass" -> ["buter", "chas"]. The same cleaning runs when learning and when guessing.
function labelWords(label) {
  const out = new Set();
  for (let w of String(label || "").toLowerCase().match(/\p{L}+/gu) || []) {
    w = w.replace(/(.)\1+/gu, "$1");
    if (w.length > 4 && w.endsWith("s")) w = w.slice(0, -1);
    if (w.length < 2 || GUESS_SKIP.has(w)) continue;
    out.add(w);
  }
  return [...out];
}
const labelKey = (words) => [...words].sort().join(" ");

// ---------- typos ----------
// How many letters a word may be off by: none for short words, where a typo is just another word.
const typoLimit = (len) => (len >= 7 ? 2 : len >= 4 ? 1 : 0);

// Letters to change, add, drop or swap (side by side) to turn a into b; limit + 1 once it is over limit.
function editDistance(a, b, limit) {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  let before = null, prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let low = i;
    for (let j = 1; j <= b.length; j++) {
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, before[j - 2] + 1);
      cur[j] = v;
      if (v < low) low = v;
    }
    if (low > limit) return limit + 1;
    before = prev;
    prev = cur;
  }
  return prev[b.length];
}

// The closest of `words` to w within its typo limit, or null. weightOf(word) > 0 says a word may be
// used; between equally close words the one with more weight wins.
function nearestWord(w, words, weightOf) {
  const limit = typoLimit(w.length);
  if (!limit) return null;
  let best = null, bestD = limit + 1, bestW = 0;
  for (const k of words) {
    if (k.length < 4 || k === w) continue;
    const d = editDistance(w, k, limit);
    if (d > limit || d > bestD) continue;
    const kw = weightOf(k);
    if (kw > 0 && (d < bestD || kw > bestW)) { best = k; bestD = d; bestW = kw; }
  }
  return best;
}
// nearestWord over your own words that start like w (same first letter, or w's second, for a swap).
function nearKnownWord(w, index, live) {
  const memo = index.near || new Map();
  if (memo.has(w)) return memo.get(w);
  const pool = [...(index.byFirst?.get(w[0]) || []), ...(w[1] !== w[0] && index.byFirst?.get(w[1]) || [])];
  const found = nearestWord(w, pool, (k) => sumOf(live(index.words.get(k))));
  memo.set(w, found);
  return found;
}
const nearlySame = (a, b) => a === b || editDistance(a, b, typoLimit(a.length)) <= typoLimit(a.length);

// Common Indian apps and buys, for the starter tags. Only used while a word has no history, and only
// when that tag is still in your list.
const GUESS_STARTER = new Map();
for (const [tag, list] of Object.entries({
  food: "zomato swiggy eatsure dominos pizza burger biryani lunch dinner breakfast chai coffee cafe restaurant sandwich nasta",
  groceries: "zepto blinkit instamart bigbasket dmart jiomart milk curd paneer eggs bread atta rice dal vegetables veggies fruits",
  travel: "uber ola rapido petrol diesel fuel metro bus cab train flight irctc toll parking",
  shopping: "flipkart myntra ajio meesho nykaa clothes shoes",
  rent: "rent",
})) for (const w of list.split(" ")) for (const x of labelWords(w)) GUESS_STARTER.set(x, tag);

const guessIndex = { labels: new Map(), words: new Map(), byFirst: new Map(), near: new Map(), timer: 0, building: null };

const sumOf = (pairs) => pairs.reduce((s, [, v]) => s + v, 0);
function bump(map, key, tag, v) {
  let m = map.get(key);
  if (!m) map.set(key, (m = new Map()));
  m.set(tag, (m.get(tag) || 0) + v);
}

// What one expense teaches: { tag, weight, words }, or null when it teaches nothing.
function teaches(e, now = Date.now()) {
  const tag = e && e.tags && e.tags[0];
  if (!tag || tag === MISC_TAG) return null;
  const base = !e.auto ? 1 : e.auto === "sure" ? GUESS.SURE_WEIGHT : 0;
  if (!base) return null;
  const words = labelWords(e.name);
  if (!words.length) return null;
  const days = Math.max(0, (now - Date.parse(e.date)) / 864e5) || 0;
  return { tag, weight: base * 0.5 ** (days / GUESS.HALF_LIFE_DAYS), words };
}

// Expenses -> the two tables. Kept separate from IndexedDB so it can be tested on its own.
function indexExpenses(list, now = Date.now()) {
  const labels = new Map(), words = new Map();
  for (const e of list) {
    const t = teaches(e, now);
    if (!t) continue;
    bump(labels, labelKey(t.words), t.tag, t.weight);
    for (const w of t.words) bump(words, w, t.tag, t.weight);
  }
  // Words by first letter, for typo lookups; near remembers what each unknown word turned out to be.
  const byFirst = new Map();
  for (const w of words.keys()) {
    if (!byFirst.has(w[0])) byFirst.set(w[0], []);
    byFirst.get(w[0]).push(w);
  }
  return { labels, words, byFirst, near: new Map() };
}

async function buildGuessIndex() {
  const t = await transaction(["expenses"]);
  const all = await wrap(t.objectStore("expenses").getAll());
  Object.assign(guessIndex, indexExpenses(all));
}

// After a save: rebuild a moment later (several quick saves make one rebuild).
function refreshGuesses(delay = 300) {
  clearTimeout(guessIndex.timer);
  guessIndex.timer = setTimeout(() => {
    if (guessIndex.building) { refreshGuesses(delay); return; }
    guessIndex.building = buildGuessIndex().catch(() => {}).finally(() => { guessIndex.building = null; });
  }, delay);
}

// A label -> { tag, level }. tag is null when level is "low".
// self: the saved expense being guessed again (its label was edited). What it taught is left out, so
// an entry never agrees with its own earlier guess.
function guessTag(label, index = guessIndex, self = null) {
  const ws = labelWords(label);
  const none = { tag: null, level: "low" };
  if (!ws.length) return none;
  const own = teaches(self);
  const live = (m, mine = false) => [...(m || [])]
    .map(([t, v]) => [t, mine && own && t === own.tag ? v - own.weight : v])
    .filter(([t, v]) => v > 1e-6 && t !== MISC_TAG && isKnownTag(t));
  const liveWord = (w) => live(index.words.get(w), own && own.words.includes(w));
  const byWeight = (a, b) => b[1] - a[1];

  // The same label before.
  const key = labelKey(ws);
  const same = live(index.labels.get(key), own && labelKey(own.words) === key).sort(byWeight);
  if (same.length) {
    const [top, second = [null, 0]] = same;
    if (top[1] / sumOf(same) >= GUESS.SAME_SURE) return { tag: top[0], level: "sure" };
    if (top[1] > second[1]) return { tag: top[0], level: "maybe" };
  }

  // Every word votes.
  const score = new Map();
  const vote = (t, v) => score.set(t, (score.get(t) || 0) + v);
  // A word's vote grows with how often you have used it, and shrinks when it is spread across tags:
  // "rent" used 12 times for one tag outvotes "extra" used once.
  const voteWord = (tags, factor) => {
    const total = sumOf(tags);
    const strength = (total / (total + GUESS.EVIDENCE)) * (Math.max(...tags.map(([, v]) => v)) / total);
    for (const [t, v] of tags) vote(t, (v / total) * strength * factor);
  };
  const starterTag = (w) => { const t = GUESS_STARTER.get(w); return t && isKnownTag(t) ? t : null; };
  for (const w of ws) {
    const tags = liveWord(w);
    if (tags.length) { voteWord(tags, 1); continue; }
    if (starterTag(w)) { vote(starterTag(w), GUESS.STARTER_VOTE); continue; }
    // A typo: the closest word you have used, else the closest starter word.
    const near = nearKnownWord(w, index, live);
    const nearTags = near ? liveWord(near) : [];
    if (nearTags.length) { voteWord(nearTags, GUESS.TYPO_WEIGHT); continue; }
    const nearStarter = nearestWord(w, GUESS_STARTER.keys(), (k) => (starterTag(k) ? 1 : 0));
    if (nearStarter) vote(starterTag(nearStarter), GUESS.STARTER_VOTE * GUESS.TYPO_WEIGHT);
  }
  // A label that names a tag ("Travel to G", "pets vet"), allowing for typos.
  for (const [name] of TAGS) {
    if (name === MISC_TAG) continue;
    const tw = labelWords(name);
    if (!tw.length) continue;
    if (tw.every((x) => ws.includes(x))) vote(name, 1);
    else if (tw.every((x) => ws.some((y) => nearlySame(x, y)))) vote(name, GUESS.TYPO_WEIGHT);
  }

  const ranked = [...score].sort(byWeight);
  if (!ranked.length) return none;
  const [top, second = [null, 0]] = ranked;
  if (top[1] / sumOf(ranked) >= GUESS.VOTE_SURE && top[1] >= GUESS.VOTE_MIN) return { tag: top[0], level: "sure" };
  if (top[1] > second[1]) return { tag: top[0], level: "maybe" };
  return none;
}

// Hollow = a guess you have not confirmed.
const isHollowGuess = (auto) => auto === "maybe" || auto === "low";

if (typeof indexedDB !== "undefined") refreshGuesses(0);
