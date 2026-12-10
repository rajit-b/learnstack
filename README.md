# LearnStack — Tab Keeper for Learning

A minimal Chrome extension for people who learn through open tabs. Mark a tab as a learning resource, file it under a topic, and it's persisted locally — safe from crashes and restarts. A dashboard shows every topic with a progress bar that fills as you mark links "learned".

## Install (unpacked)

1. Unzip this folder anywhere permanent (Chrome loads it from disk).
2. Open `chrome://extensions` in Chrome.
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and select the `learnstack` folder.
5. (Optional) Pin the LearnStack icon via the puzzle-piece menu.

## Using it

- On any tab worth keeping, press **Alt+Shift+S** or click the toolbar icon.
- Pick an existing topic or create a new one, then **Save tab for learning**.
- The toolbar icon shows **●** on tabs you've already saved and **✓** on ones you've marked learned.
- Open the **dashboard** (link in the popup) to review everything:
  - Check a link's box to mark it learned — the topic's highlighter bar advances.
  - Topic progress = learned links ÷ total links in that topic.
  - Delete individual links, or rename/delete whole topics.
  - Search, hide learned links, and export/import a JSON backup.
- Topics with the least progress sort to the top, so active learning stays visible.

## Storage

Everything lives in `chrome.storage.local` under one key (`learnstack_v1`) — no servers, no accounts. Data survives crashes and browser restarts. Use **Export backup** on the dashboard occasionally; **Import backup** merges (it never overwrites existing data).

## Files

- `manifest.json` — Manifest V3 config (permissions: `storage`, `tabs`)
- `popup.html/js` — quick-save UI on the current tab
- `dashboard.html/js` — full topic/progress view
- `background.js` — service worker that keeps the toolbar badge in sync
- `store.js` — shared storage layer (the only place that touches data)
- `theme.css` — shared design tokens
