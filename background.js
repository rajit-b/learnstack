// LearnStack service worker.
// Its only job: show a small badge on the toolbar icon when the tab
// you're looking at is already saved — "✓" if learned, "●" if saved.

importScripts("store.js");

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
