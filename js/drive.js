"use strict";

// Google Drive backup: one CSV per month ("Nov 2026.csv", the same columns as Back up (CSV), so
// Restore from CSV takes it back) in a Drive folder called "Expenses".
//
// Sign-in goes through your Cloudflare Worker (worker/), which keeps Google's long-lived token so
// you sign in once. The Worker hands this phone a "device key"; with it the app asks the Worker for
// a 1-hour Drive token whenever it backs up. Your expenses go straight from the phone to Drive;
// they never pass through the Worker. The app can only see the files it made (drive.file).
//
// When: on opening the app and on leaving it (only if a month changed, or the last backup is over a
// day old), and from the menu. Only months whose CSV changed since their last upload are sent.

const drive = (() => {
  const FOLDER = "Expenses";
  const K = { key: "driveKey", folder: "driveFolder", files: "driveFiles", synced: "driveSynced", last: "driveLast", error: "driveError" };
  const get = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
  const set = (k, v) => { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* storage full */ } };
  const writeJson = (k, v) => set(k, JSON.stringify(v));
  const worker = () => String((typeof CONFIG !== "undefined" && CONFIG.workerUrl) || "").replace(/\/+$/, "");
  let token = null, tokenUntil = 0, running = null;

  const configured = () => !!worker();
  const connected = () => configured() && !!get(K.key);

  // A short fingerprint of a month's CSV: a month is uploaded again only when it changes.
  function hash(text) {
    let h = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
    return `${text.length}:${(h >>> 0).toString(36)}`;
  }
  // Months to upload: changed ones, and ones that are now empty but have a file in Drive
  // (they get a file with just the header, so Drive never keeps deleted entries).
  async function pending() {
    const csv = await monthlyCsv(), synced = readJson(K.synced) || {};
    for (const ym of Object.keys(synced)) if (!(ym in csv)) csv[ym] = toCsv([]);
    return Object.entries(csv).filter(([ym, text]) => synced[ym] !== hash(text));
  }

  function connect() {
    location.href = `${worker()}/auth/start`;
  }
  // After signing in the Worker sends you back with "#drive=<device key>" (or "#drive-error=...").
  function takeKeyFromUrl() {
    const h = new URLSearchParams(location.hash.slice(1));
    const key = h.get("drive"), err = h.get("drive-error");
    if (!key && !err) return null;
    history.replaceState(null, "", location.pathname + location.search);
    if (err) return `Google Drive was not connected (${err.slice(0, 60)})`;
    if (!/^[0-9a-f]{64}$/.test(key)) return "Google Drive was not connected";
    set(K.key, key);
    set(K.error, null);
    setTimeout(() => backup({ manual: true }), 500);
    return "Google Drive connected";
  }
  async function disconnect() {
    const key = get(K.key);
    for (const k of Object.values(K)) set(k, null);
    token = null;
    if (key) await fetch(`${worker()}/disconnect`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key }) }).catch(() => {});
  }

  async function accessToken() {
    if (token && Date.now() < tokenUntil) return token;
    const res = await fetch(`${worker()}/token`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key: get(K.key) }) });
    if (res.status === 401) { set(K.key, null); throw new Error("Google Drive needs you to connect again (menu)"); }
    if (!res.ok) throw new Error("Could not reach the sign-in server");
    const j = await res.json();
    token = j.access_token;
    tokenUntil = Date.now() + (Math.max(60, j.expires_in || 3600) - 60) * 1000;
    return token;
  }
  async function gapi(method, url, body, headers) {
    const res = await fetch(url, { method, body, headers: { Authorization: `Bearer ${await accessToken()}`, ...headers } });
    if (res.status === 401) { token = null; }
    if (!res.ok) { const e = new Error(`Drive said ${res.status}`); e.status = res.status; throw e; }
    return res.status === 204 ? null : res.json();
  }

  // The saved folder is checked on every backup: if you deleted (or binned) it in Drive, the app
  // forgets it and its files, makes a fresh "Expenses" folder and uploads every month again.
  async function folderId() {
    const saved = get(K.folder);
    if (saved) {
      let gone = false;
      try { gone = (await gapi("GET", `https://www.googleapis.com/drive/v3/files/${saved}?fields=trashed`)).trashed; }
      catch (e) { if (e.status !== 404) throw e; gone = true; }
      if (!gone) return saved;
      for (const k of [K.folder, K.files, K.synced]) set(k, null);
    }
    const q = encodeURIComponent(`name='${FOLDER}' and mimeType='application/vnd.google-apps.folder' and trashed=false`);
    const found = await gapi("GET", `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id)&spaces=drive`);
    const id = found.files && found.files[0] ? found.files[0].id
      : (await gapi("POST", "https://www.googleapis.com/drive/v3/files?fields=id", JSON.stringify({ name: FOLDER, mimeType: "application/vnd.google-apps.folder" }), { "Content-Type": "application/json" })).id;
    set(K.folder, id);
    return id;
  }
  // The month's file already in the folder (made from another browser or phone, or before a
  // reconnect), so it is updated instead of a second copy being made.
  async function findFile(name, parent) {
    const q = encodeURIComponent(`name='${name.replace(/['\\]/g, "\\$&")}' and '${parent}' in parents and trashed=false`);
    const found = await gapi("GET", `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id)&orderBy=createdTime&spaces=drive`);
    return found.files && found.files[0] ? found.files[0].id : null;
  }
  async function upload(name, text, fileId, parent) {
    if (!fileId) fileId = await findFile(name, parent);
    if (fileId) {
      try {
        await gapi("PATCH", `https://www.googleapis.com/upload/drive/v3/files/${fileId}?uploadType=media&fields=id`, text, { "Content-Type": "text/csv; charset=utf-8" });
        return fileId;
      } catch (e) { if (e.status !== 404) throw e; }   // deleted in Drive: make it again
    }
    const boundary = "ex" + Math.random().toString(36).slice(2);
    const body = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name, parents: [parent], mimeType: "text/csv" })}\r\n`
      + `--${boundary}\r\nContent-Type: text/csv; charset=UTF-8\r\n\r\n${text}\r\n--${boundary}--`;
    return (await gapi("POST", "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id", body, { "Content-Type": `multipart/related; boundary=${boundary}` })).id;
  }

  // manual: from the menu, always says how it went. auto: on opening or leaving the app; runs only
  // when a month changed or the last backup is over a day old, and stays quiet unless it uploaded.
  function backup(opts = {}) {
    if (!connected()) return Promise.resolve();
    if (running) return running;
    running = (async () => {
      let todo = await pending();
      const stale = Date.now() - Number(get(K.last) || 0) > 864e5;
      if (!opts.manual && !todo.length && !stale) return;   // nothing to do: no network at all
      const parent = await folderId();
      todo = await pending();                               // again: a re-made folder resets what was synced
      const files = readJson(K.files) || {}, synced = readJson(K.synced) || {};
      for (const [ym, text] of todo) {
        files[ym] = await upload(`${monthName(ym, { month: "short", year: "numeric" })}.csv`, text, files[ym], parent);
        synced[ym] = hash(text);
        writeJson(K.files, files);                 // saved after each month, so a cut-off run resumes
        writeJson(K.synced, synced);
      }
      set(K.last, String(Date.now()));
      set(K.error, null);
      if (opts.manual || (todo.length && !document.hidden)) toast(todo.length ? `Backed up ${todo.length} month${todo.length === 1 ? "" : "s"} to Drive` : "Drive is up to date");
    })().catch((err) => {
      if (err.status === 404) set(K.folder, null);    // folder gone: make it again next time
      // "Failed to fetch" is the browser's word for "no connection": offline, or the phone cut the
      // request off because the app went to the background. Not worth a lasting error; it retries.
      const offline = err instanceof TypeError;
      const msg = offline ? "couldn't reach Drive (offline?)" : err.message;
      if (!offline || opts.manual) set(K.error, msg);
      if (opts.manual || !offline) toast(`Drive backup failed: ${msg}`);
    }).finally(() => { running = null; });
    return running;
  }

  function note() {
    if (!connected()) return get(K.error) || null;
    const last = Number(get(K.last) || 0);
    const err = get(K.error);
    if (err) return `Drive: ${err}`;
    if (!last) return "Drive: not backed up yet";
    // "just now" / "12 min ago" for fresh ones, then the date and time: "today, 14:32", "21 Nov, 09:10".
    const mins = Math.floor((Date.now() - last) / 60000), d = new Date(last);
    if (mins < 2) return "Drive backup: just now";
    if (mins < 60) return `Drive backup: ${mins} min ago`;
    const time = d.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" });
    const dayDiff = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(last).setHours(0, 0, 0, 0)) / 864e5);
    const day = dayDiff === 0 ? "today" : dayDiff === 1 ? "yesterday"
      : d.toLocaleDateString("en-IN", { day: "numeric", month: "short", ...(d.getFullYear() !== new Date().getFullYear() && { year: "numeric" }) });
    return `Drive backup: ${day}, ${time}`;
  }

  return { configured, connected, connect, disconnect, takeKeyFromUrl, backup, note };
})();
