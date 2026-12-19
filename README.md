# LearnStack — Tab Keeper for Learning

A minimal Chrome extension for people who learn through open tabs. Mark a tab as a learning resource, file it under a topic, and it's persisted locally — safe from crashes and restarts. A dashboard shows every topic with a progress bar that fills as you mark links "learned".

## Install (unpacked)

1. Unzip this folder anywhere permanent (Chrome loads it from disk).
2. Open `chrome://extensions` in Chrome.
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and select the `learnstack` folder.
5. (Optional) Pin the LearnStack icon via the puzzle-piece menu.

## AI topic suggestions (Gemini)

When you open the popup on an unsaved tab, LearnStack sends the page's URL, title, description, headings and the first ~2,000 characters of text, plus your existing topic names and ids, to Google's `gemini-flash-lite-latest` model. Gemini streams back its reasoning (shown under **How Gemini decided**) and then 1–3 topic options: existing topics, or a new one when nothing fits. Click an option to fill the form, then **Save tab for learning**. You can still pick any topic by hand.

Setup:

1. Copy `.env.example` to `.env` in the extension folder.
2. Set `GEMINI_API_KEY=` to your key from [Google AI Studio](https://aistudio.google.com/apikey).
3. Reload the extension on `chrome://extensions`.

Gemini's answer must be JSON that passes the schema in `schema.js` (`SUGGESTION_SCHEMA`) before anything is shown. A response that fails validation is rejected and the errors are shown in the popup.

**Security note:** `.env` lives inside the extension folder, so anyone with a copy of the extension can read the key. It is fine for your own unpacked install. Don't publish or share a copy that contains `.env`. `.env` is listed in `.gitignore`.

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

- `manifest.json` — Manifest V3 config (permissions: `storage`, `tabs`, `activeTab`, `scripting`; host: `generativelanguage.googleapis.com`)
- `popup.html/js` — quick-save UI on the current tab
- `dashboard.html/js` — full topic/progress view
- `background.js` — service worker that keeps the toolbar badge in sync
- `env.js` — reads `.env` from the extension folder at runtime (no build step)
- `schema.js` — JSON Schema for Gemini's response + a small CSP-safe validator
- `gemini.js` — streaming Gemini client, schema validation, matching to real topics
- `store.js` — shared storage layer (the only place that touches data)
- `theme.css` — shared design tokens
