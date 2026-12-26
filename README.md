# LearnStack — Tab Keeper for Learning

A minimal Chrome extension for people who learn through open tabs. Mark a tab as a learning resource, file it under a topic, and it's persisted locally — safe from crashes and restarts. A dashboard shows every topic with a progress bar that fills as you mark links "learned".

**New in version 3:** when you save a page, a small AI agent reads it and writes a study note: a short summary and three key concepts, each backed by a quote from the page.

## Install (unpacked)

1. Unzip this folder anywhere permanent (Chrome loads it from disk).
2. Open `chrome://extensions` in Chrome.
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and select the `learnstack` folder.
5. (Optional) Pin the LearnStack icon via the puzzle-piece menu.

### Upgrading from version 2

Chrome treats an unpacked extension in a different folder as a new extension, so it starts empty. To bring your links across:

1. In version 2, open the dashboard and click **Export backup**.
2. Turn version 2 off on `chrome://extensions`, but don't remove it yet.
3. Load version 3, open its dashboard and click **Import backup**.
4. Once everything is there, you can remove version 2.

Links saved in version 2 have no notes. To add one, click **write note** next to the link on the dashboard, or open the page and click **Write note** in the popup.

## Gemini setup

Topic suggestions and study notes both need a Gemini API key. Saving and tracking links works without one.

1. Copy `.env.example` to `.env` in the extension folder.
2. Set `GEMINI_API_KEY=` to your key from [Google AI Studio](https://aistudio.google.com/apikey).
3. Reload the extension on `chrome://extensions`.

**Security note:** `.env` lives inside the extension folder, so anyone with a copy of the extension can read the key. It is fine for your own unpacked install. Don't publish or share a copy that contains `.env`. `.env` is listed in `.gitignore`.

**What is sent to Google:** the page's URL, title, description, headings and first ~2,000 characters when you open the popup on an unsaved tab, plus your topic names and ids. When a note is written, also the first 20,000 characters of the page and the concepts from notes you've kept in that topic. On Gemini's free tier, Google may use this content to improve its products, so avoid private pages.

## AI topic suggestions

When you open the popup on an unsaved tab, LearnStack asks `gemini-flash-lite-latest` (change it with `GEMINI_MODEL` in `.env`) where the page belongs. Gemini streams back its reasoning (shown under **How Gemini decided**) and then 1–3 topic options: existing topics, or a new one when nothing fits. Click an option to fill the form, then **Save tab for learning**. You can still pick any topic by hand.

Gemini's answer must be JSON that passes the schema in `schema.js` (`SUGGESTION_SCHEMA`) before anything is shown. A response that fails validation is rejected and the errors are shown in the popup.

## Study notes: how the agent works

A topic suggestion is one question and one answer. A note is written by an **agent**: Gemini chooses a tool, our code runs it, Gemini sees the result and chooses again, until the goal is met.

```
goal ──> Gemini picks a tool ──> our code runs it ──> result added to memory ──┐
              ^                                                               │
              └───────────────────────────────────────────────────────────────┘
         stops when a draft is accepted, or after 6 turns
```

| Tool | What it does |
|---|---|
| `read_page` | Returns the page's title and text |
| `get_topic_notes` | Returns concepts from notes you've **kept** in the same topic |
| `submit_note` | Checks a draft and returns feedback, or accepts it |

- **At least three drafts.** Draft 1 gets feedback on accuracy, draft 2 on clarity and choice of ideas. From draft 3 on, a draft is accepted once it passes every check. Our code does the counting, not Gemini.
- **Checks are plain code.** The summary must be 60 words or fewer, with exactly 3 concepts, and every quote must appear in the page. This proves a quote is real. It can't prove an explanation is right, so read the note before you keep it.
- **The result is JSON** that matches `NOTE_SCHEMA` in `schema.js`.
- **It runs in the background**, so you can close the popup. If a run fails or Chrome stops it, the link and any earlier note are safe, and you can try again.
- **You decide what it remembers.** The agent only learns from notes you keep, never from drafts.

A note usually takes 4 or 5 Gemini calls, and never more than 8. The model is `gemini-3.8-flash`; change it with `GEMINI_AGENT_MODEL` in `.env`. Pages without readable text, such as PDFs, are saved without a note.

## Using it

- On any tab worth keeping, press **Alt+Shift+S** or click the toolbar icon.
- Pick an existing topic or create a new one, then **Save tab for learning**.
- The toolbar icon shows **●** on tabs you've already saved and **✓** on ones you've marked learned.
- Open the **dashboard** (link in the popup) to review everything:
  - Check a link's box to mark it learned — the topic's highlighter bar advances.
  - Topic progress = learned links ÷ total links in that topic.
  - Delete individual links, or rename/delete whole topics.
  - Click a topic's **notes** button to read its study notes, then **keep**, **regenerate** or **discard** each one. Regenerate opens the page, because its text isn't stored.
  - Search links, topics and the text of your notes; hide learned links; export/import a JSON backup.
- Topics with the least progress sort to the top, so active learning stays visible.

## Storage

Everything is stored in `chrome.storage.local`. LearnStack has no server and no accounts.

| Key | Holds |
|---|---|
| `learnstack_v1` | Topics and links, in the same format as version 2 |
| `note_<linkId>` | One study note per link |
| `run_<linkId>` | The agent's latest progress for a link (not included in backups) |

Data survives crashes and browser restarts. Use **Export backup** on the dashboard occasionally; **Import backup** merges (it never overwrites existing data).

## Files

- `manifest.json` — Manifest V3 config (permissions: `storage`, `tabs`, `activeTab`, `scripting`; host: `generativelanguage.googleapis.com`)
- `popup.html/js` — quick-save UI on the current tab
- `dashboard.html/js` — topics, progress and study notes
- `background.js` — service worker that runs the note agent and keeps the toolbar badge in sync
- `agent.js` — the agent loop: goal, memory, turns and stop rule
- `tools.js` — the agent's three tools and the checks a note must pass
- `env.js` — reads `.env` from the extension folder at runtime (no build step)
- `schema.js` — JSON Schemas for topic suggestions and notes + a small CSP-safe validator
- `gemini.js` — topic suggestions: streaming Gemini client, schema validation, matching to real topics
- `store.js` — shared storage layer (the only place that touches data)
- `theme.css` — shared design tokens
