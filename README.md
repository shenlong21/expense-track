# Expense tracker (phone-only PWA)

A tiny installable web app. **All data stays on your phone** (in the browser's IndexedDB). There is no
server and no login; the optional Drive backup goes from the phone to your own Drive. GitHub Pages only serves the app's files.

## Put it online (free, GitHub Pages)
1. Make this `web` folder the root of a new **public** GitHub repository (the app's code is public; your
   expenses never leave your phone).
2. `git init -b main && git add . && git commit -m "Expense tracker" && git remote add origin <repo url> && git push -u origin main`
3. In the repository: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
4. The *Deploy to GitHub Pages* action runs on every push. When it finishes your app is at
   `https://<your-username>.github.io/<repo-name>/`.

## Install on your phone
- **Android (Chrome):** open the link, then ⋮ → **Install app** (or "Add to Home screen").
- **iPhone (Safari):** open the link, then Share → **Add to Home Screen**. **Install first, then enter data**:
  on iPhone the home-screen app keeps its data separately from Safari.

## Your data
- Stored only on that phone, in that browser or installed app. It is not shared between devices.
- Clearing the site data, uninstalling the app, or losing the phone loses the data.
  **Menu → Back up (CSV)** saves a file; **Restore from CSV** loads it again (entries already on the phone
  are skipped, so restoring twice does not duplicate anything). Back up now and then.
- Anyone who unlocks your phone and opens the app can see the expenses, so rely on your phone's lock.

## Google Drive backup (optional, free)
The app saves one CSV per month (`Nov 2026.csv`, same columns as **Back up (CSV)**, so **Restore from CSV**
takes it back) in a Drive folder called **Expenses**. It backs up when you open or leave the app (only if
a month changed, or the last backup is over a day old) and from **menu → Back up to Drive now**. Only
changed months are sent. The app can only see the files it made itself (`drive.file`).

The same folder gets `current_month_summary.json`, rewritten in the background after each change to this
month's expenses or budget, for use by other tools:
```json
{ "month": "2026-12", "currency": "INR", "budget": 30000, "monthTotal": 18450.5, "today": "2026-12-28", "todayTotal": 620 }
```
`budget` is `null` when none is set. `today` is the day the file was written: it does not roll over at
midnight by itself, so check it before using `todayTotal`. A failed upload is tried again once, then on the
next change, on coming back online, or on opening the app.

A web page alone only gets 1-hour Google sign-ins, so a tiny Cloudflare Worker (`worker/`) keeps Google's
long-lived token and hands the phone a fresh 1-hour one. Your expenses never pass through the Worker.

Set up your own Worker once, in this order. You need Node.js, a free
[Cloudflare account](https://dash.cloudflare.com/sign-up) and a Google account.

### 1. Create the Worker
In `worker/wrangler.toml`, set `APP_URL` to your app's address, ending in `/`
(`https://<your-username>.github.io/<repo-name>/`). Then, from the repository folder:
```
cd worker
npx wrangler login                        # opens the browser; allow access
npx wrangler kv namespace create TOKENS   # prints an id
```
Paste that id into `worker/wrangler.toml` in place of the current `id` under `[[kv_namespaces]]`. If
Wrangler offers to add it to the file for you, answer **No**: the entry is already there. Then:
```
npx wrangler deploy
```
It prints your Worker's address, `https://expenses-drive.<your-subdomain>.workers.dev`. A new account is
asked to pick the subdomain first. Keep this address for the next two steps.

### 2. Google Cloud
1. <https://console.cloud.google.com> → create a project.
2. **APIs & Services → Library →** enable **Google Drive API**.
3. **Google Auth Platform** (also called the OAuth consent screen): audience **External**; under
   **Data access** add the scope `https://www.googleapis.com/auth/drive.file`; under **Audience**,
   **Publish app** (In production), otherwise sign-in ends every 7 days. If sign-in shows an
   "unverified app" notice: *Advanced → Go to …*.
   Under **Branding**, set the privacy policy link to your app's address followed by `privacy.html`
   (the page in this repository; change its contact link to your own repository). Set the terms of service
   link the same way, to `terms.html`.
4. **Clients → Create client → Web application.** Authorised redirect URI:
   `https://expenses-drive.<your-subdomain>.workers.dev/auth/callback`. Keep the client ID and secret.

### 3. Give the Worker the Google keys
In the `worker` folder; each command asks you to paste the value. They take effect at once.
```
npx wrangler secret put GOOGLE_CLIENT_ID
npx wrangler secret put GOOGLE_CLIENT_SECRET
```
Never put these two values in a file in the repository.

### 4. Point the app at the Worker
Set `workerUrl` in `js/config.js` to the Worker's address (no `/auth/...` on the end), then commit and push:
```
cd ..
git add js/config.js worker/wrangler.toml
git commit -m "Use my own Drive sign-in Worker"
git push
```
When the Pages deploy finishes, open the app on the phone: **menu → Connect Google Drive**. Sign-in only
works from the app's real address (`APP_URL`), not from localhost.

If connecting fails, run `npx wrangler tail` in the `worker` folder and try again to see the Worker's log.
If you use your own domain for the Worker, also add it to `connect-src` in `index.html`.

### 5. Optional: redeploy the Worker on push
Pushes that change `worker/` redeploy it via `.github/workflows/worker.yml` once the repository has two
secrets. `npx wrangler whoami` shows the account ID; make the API token at **Cloudflare dashboard → My
Profile → API Tokens** with the "Edit Cloudflare Workers" template. With the GitHub CLI:
```
gh secret set CLOUDFLARE_ACCOUNT_ID
gh secret set CLOUDFLARE_API_TOKEN
```

## Budgets
Tap **+ Set monthly budget** on the home screen to set the month's total and, if you like, share it out by tag.
The screen shows one line with what is left. Tap it (or the summary card) to open the amounts left per tag,
with **Edit budget** to change them; tap the same spot to close. Budgets carry on to later
months until you change them; save a box empty to remove that limit. They stay on this phone and are not part
of the CSV backup (this month's total also goes into the Drive summary file).

**Alerts:** when less than 10% of a tag's budget is left this month, you get a notification (allow it when
asked after saving a tag budget; otherwise the message shows inside the app). With no server, this is only
checked while the app is running. On iPhone, notifications need the app added to the Home Screen (iOS 16.4+).

## Views
Menu → **Notebook / Material / WinUI / iOS view** switches the home screen (Material is the default).
All edit the same data.
Type `chai 25` (or `25 chai`, `auto rs 1,250.50`) to add an expense. The notebook reads like a notes app:
each month is a heading with its total, each day a subheading with its total at the bottom, and under it a
section per tag. Write freely on any line, like `Petrol - 3000`; every line with an amount is an expense of
that tag and the totals follow as you type. Lines without an amount stay as notes (on this phone only).
Write `#food` in a line to move it to that tag, or a date such as `28 Oct` on a line + Enter to turn to that day.
Older months load as you scroll down.

<<<<<<< Updated upstream
## Tests
`node --test` from the repository folder (Node.js 22 or later, nothing to install).
=======
## Tag prediction
A new expense gets its tag predicted from the entry's words, using what you have tagged before. Your own
tags work too, and a tag you have just added is predicted when an entry names it (like `Electricity bills`).
Nothing leaves the phone, and a prediction only takes a few lookups, so it stays fast as your data grows.

- **Solid dot:** a confident prediction.
- **Hollow ring in the tag's colour:** a likely prediction. Double-tap the dot to keep it (it turns solid).
- **Grey hollow ring:** no good prediction, so the entry stays untagged.

Tap any dot to see its tag's name. Writing `#tag` (or picking a tag in the other views) always wins over a prediction.
Prediction learns as you go: entries you tagged yourself count fully, confident predictions count half, and
unconfirmed predictions and misc entries teach nothing. Recent entries count more than old ones, small typos
(`chia` for `chai`) are allowed, and a line whose words you edit is predicted again.
>>>>>>> Stashed changes

## Updating
Push a change to `main`; the action redeploys. The app picks the new version up the next time it opens online.

Made with <> by shenlong21
