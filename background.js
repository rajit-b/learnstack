// LearnStack service worker.
// 1. Shows a small badge on the toolbar icon when the tab you're looking at is
//    already saved — "✓" if learned, "●" if saved.
// 2. Runs the note agent, so closing the popup doesn't stop it.

importScripts("store.js", "env.js", "schema.js", "tools.js", "agent.js");

// ---------------------------------------------------------------------------
// Note agent
// ---------------------------------------------------------------------------
// The popup asks for a run, then this worker does it and writes every step to
// storage. The popup and dashboard only read storage, so they can come and go.

const activeRuns = new Map(); // linkId -> AbortController

// Chrome can stop this worker at any time, which wipes activeRuns but not storage.
// This line runs each time the worker starts. A new worker has no runs yet, so any
// run still marked "working" belonged to a worker that was stopped.
const startupCheck = Store.interruptRuns().catch(() => {});

async function runAgent(linkId, tabId) {
  await startupCheck;
  if (activeRuns.has(linkId)) return; // already being written
  const controller = new AbortController();
  const { signal } = controller;
  activeRuns.set(linkId, controller);

  // Chrome stops a worker after 30 quiet seconds. Calling any extension API resets that.
  const keepAlive = setInterval(() => chrome.runtime.getPlatformInfo(), 20 * 1000);

  const run = { state: "working", steps: [], error: "" };
  let saving = Promise.resolve();
  // Saves one at a time, so an older state can never overwrite a newer one.
  const saveRun = (changes = {}) => {
    Object.assign(run, changes);
    const copy = { ...run, steps: [...run.steps] };
    saving = saving.catch(() => {}).then(() => !signal.aborted && Store.saveRun(linkId, copy));
    return saving;
  };

  try {
    if (!(await saveRun())) return; // the link is already gone
    const link = (await Store.load()).links.find((l) => l.id === linkId);
    if (!link) return;

    const page = await Tools.capturePage(tabId);
    if (Store.normalizeUrl(page.url) !== Store.normalizeUrl(link.url)) {
      throw new Error("The tab moved to another page before it could be read. Open the saved page and try again.");
    }
    const draft = await Agent.writeNote({ page, link }, {
      signal,
      onStep: (text) => {
        run.steps.push(text);
        saveRun().catch(() => {}); // a lost progress line shouldn't stop the run
      },
    });
    if (signal.aborted) return;
    await Store.saveNote(linkId, { ...draft, status: "draft" });
    await saveRun({ state: "done" });
  } catch (e) {
    // After Remove there is nothing left to report on. Earlier notes are untouched.
    if (!signal.aborted) await saveRun({ state: "failed", error: e.message }).catch(() => {});
  } finally {
    clearInterval(keepAlive);
    activeRuns.delete(linkId);
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type === "writeNote") {
    runAgent(msg.linkId, msg.tabId);
    sendResponse(true); // "started", not "finished"
  }
  // Just receiving this wakes a stopped worker, which runs the startup check.
  if (msg?.type === "checkRuns") {
    startupCheck.then(() => sendResponse(true));
    return true; // the answer comes later
  }
});

// Deleting a link deletes its run, from the popup or the dashboard. Stop the agent too.
chrome.storage.onChanged.addListener((changes) => {
  for (const [linkId, controller] of activeRuns) {
    const change = changes[RUN_PREFIX + linkId];
    if (change && !change.newValue) controller.abort();
  }
});

// ---------------------------------------------------------------------------
// Badge
// ---------------------------------------------------------------------------

async function refreshBadge(tabId, url) {
  try {
    if (!url || !/^https?:/.test(url)) {
      await chrome.action.setBadgeText({ tabId, text: "" });
      return;
    }
    const link = await Store.findLinkByUrl(url);
    if (!link) {
      await chrome.action.setBadgeText({ tabId, text: "" });
      return;
    }
    await chrome.action.setBadgeBackgroundColor({
      tabId,
      color: link.done ? "#2f8f5b" : "#1c2733",
    });
    await chrome.action.setBadgeText({ tabId, text: link.done ? "✓" : "●" });
  } catch {
    /* tab may have closed mid-flight — ignore */
  }
}

chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (tab) refreshBadge(tabId, tab.url);
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status === "complete" || changeInfo.url) {
    refreshBadge(tabId, tab.url);
  }
});

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg?.type === "refreshBadge") {
    chrome.tabs.get(msg.tabId).then((tab) => refreshBadge(tab.id, tab.url)).catch(() => {});
  }
});

// Re-check badges when data changes from the dashboard.
chrome.storage.onChanged.addListener(async () => {
  const tabs = await chrome.tabs.query({ active: true });
  for (const tab of tabs) refreshBadge(tab.id, tab.url);
});
