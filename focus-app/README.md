# Focus App (working title)

A Windows and Mac app that locks you into a work block with only the apps you chose. If you open anything else, a full-screen pause screen asks you to go back to work. Staying focused earns XP in a weekly league.

The name isn't decided yet. "Focus App" is a placeholder.

## What it does

- **Work blocks:** pick a length and the apps the work needs. Save repeat blocks as presets.
- **Pause screen:** opening an app or site that isn't allowed shows "Not now." with three choices:
  - **Back to work:** +5 XP.
  - **Just 2/3/5 minutes:** limited per block. When time's up, a pop-up asks you to come back.
  - **I need it, here's why:** allows that app for the rest of the block after you give a reason.
- **Websites:** if your browser is allowed, sites like Instagram and YouTube are still paused. The app reads the tab title, and you can edit the list in Settings.
- **XP:** +1 per focused minute, +5 per resist, +20 for finishing a block, +10 for moving a task forward, −10 for staying past a snooze, −15 for ending early.
- **Demo league:** Bronze → Silver → Gold → Sapphire → Emerald → Amethyst → Pearl → Obsidian → Diamond. You compete with 29 sample players each week: top 5 move up, bottom 5 move down. Your stats stay private until you join.
- **Tasks:** due dates and a progress bar. You get a daily reminder until the due date and hourly reminders in the last 24 hours. The countdown also shows in the menu bar on Mac and in the tray tooltip on Windows.
- **Mood check-in:** after each block you record how you feel (Charged, Good, Steady, Drained or Low). Insights shows the patterns.
- **Data:** everything stays on the computer, in `focus-data.json` inside the app's data folder.

## Getting the installers

Every push that changes `focus-app/` builds both installers on GitHub's own Windows and Mac machines.

1. On GitHub, open the repository → **Actions** → **Build Focus App (Windows + Mac)**.
2. Open the latest green run and scroll to **Artifacts**.
3. Download **Focus-App-Windows** (`.exe`) or **Focus-App-Mac** (`.dmg`).

The app isn't signed, so each system warns the first time:

- **Windows:** "Windows protected your PC" → **More info** → **Run anyway**.
- **Mac:** drag the app to Applications, then right-click it → **Open** → **Open**. If macOS says the app "is damaged", run this once in Terminal:

```bash
xattr -cr "/Applications/Focus App.app"
```

- **Mac, first block:** macOS asks whether Focus App may control Chrome or Safari. Click **OK** so it can read tab titles and pause sites.

## Running from source

```bash
cd focus-app
```

```bash
npm install
```

```bash
npm start
```

On Linux there's no window watching, so use **Settings → Test the pause screen**.

## How the window watching works

- **Windows** (`lib/watcher.js`): one background PowerShell process asks Windows for the front window's app and title every 0.8 s. No extra installs.
- **Mac:** `lsappinfo` gives the front app (no permission needed), and AppleScript gives the active tab title for Chrome, Safari, Edge, Brave, Arc, Vivaldi and Opera. Firefox tab titles aren't readable on Mac, so Firefox can only be allowed or paused as a whole app.

## Files

| Path | What it is |
| --- | --- |
| `main.js` | Work blocks, XP, pause screen, tray, reminders, saved data |
| `lib/watcher.js` | Detects the front window on Windows and Mac |
| `lib/league.js` | Demo league and sample players |
| `preload.js` | Safe bridge between the windows and `main.js` |
| `renderer/` | Main window (`index.html`, `app.js`, `app.css`) and pause screen (`overlay.*`) |
| `build/icon.png` | App icon used for both installers |
