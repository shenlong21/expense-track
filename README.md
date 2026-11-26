# Expense tracker (phone-only PWA)

A tiny installable web app. **All data stays on your phone** (in the browser's IndexedDB). There is no
server, no account and no login. GitHub Pages only serves the app's files.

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

## Budgets
Tap **+ Set monthly budget** on the home screen to set the month's total and, if you like, share it out by tag.
The screen shows one line with what is left. Tap it (or the summary card) to open the amounts left per tag,
with **Edit budget** to change them; tap the same spot to close. Budgets carry on to later
months until you change them; save a box empty to remove that limit. They stay on this phone and are not part
of the CSV backup.

**Alerts:** when less than 10% of a tag's budget is left this month, you get a notification (allow it when
asked after saving a tag budget; otherwise the message shows inside the app). With no server, this is only
checked while the app is running. On iPhone, notifications need the app added to the Home Screen (iOS 16.4+).

## Two views
Menu → **Notebook view / List view** switches the home screen. Both edit the same data.
Type `chai 25` (or `25 chai`, `auto rs 1,250.50`) to add an expense. The notebook reads like a notes app:
each month is a heading with its total, each day a subheading with its total at the bottom, and under it a
section per tag. Write freely on any line, like `Petrol - 3000`; every line with an amount is an expense of
that tag and the totals follow as you type. Lines without an amount stay as notes (on this phone only).
Write `#food` in a line to move it to that tag, or a date such as `28 Oct` on a line + Enter to turn to that day.
Older months load as you scroll down.

## Updating
Push a change to `main`; the action redeploys. The app picks the new version up the next time it opens online.
