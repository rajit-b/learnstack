const NEW_TOPIC_VALUE = "__new__";
let currentTab = null;
let savedLink = null;

const $ = (id) => document.getElementById(id);

async function init() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  currentTab = tab;

  $("tabTitle").textContent = tab.title || "(untitled tab)";
  $("tabUrl").textContent = tab.url || "";
  if (tab.favIconUrl) $("favicon").src = tab.favIconUrl;
  else $("favicon").style.display = "none";

  if (!tab.url || !/^https?:/.test(tab.url)) {
    $("saveForm").hidden = true;
    $("toast").textContent = "This kind of page can't be saved.";
    return;
  }

  savedLink = await Store.findLinkByUrl(tab.url);
  savedLink ? showSavedState() : showSaveForm();
}

async function showSaveForm() {
  const data = await Store.load();
  const select = $("topicSelect");
  select.innerHTML = "";

  const sorted = [...data.topics].sort((a, b) => a.name.localeCompare(b.name));
  for (const t of sorted) {
    const opt = document.createElement("option");
    opt.value = t.id;
    opt.textContent = t.name;
    select.appendChild(opt);
  }
  const newOpt = document.createElement("option");
  newOpt.value = NEW_TOPIC_VALUE;
  newOpt.textContent = "+ Create a new topic…";
  select.appendChild(newOpt);

  // No topics yet? Jump straight into creating one.
  if (sorted.length === 0) select.value = NEW_TOPIC_VALUE;
  toggleNewTopicRow();

  select.addEventListener("change", toggleNewTopicRow);
  $("saveForm").hidden = false;
  $("savedState").hidden = true;
}

function toggleNewTopicRow() {
  const isNew = $("topicSelect").value === NEW_TOPIC_VALUE;
  $("newTopicRow").classList.toggle("visible", isNew);
  if (isNew) $("newTopicName").focus();
}

async function showSavedState() {
  const data = await Store.load();
  const topic = data.topics.find((t) => t.id === savedLink.topicId);
  $("savedTopicName").textContent = topic ? topic.name : "Unfiled";
  $("markDoneBtn").textContent = savedLink.done ? "Mark as not learned" : "Mark as learned";
  $("saveForm").hidden = true;
  $("savedState").hidden = false;
}

$("saveBtn").addEventListener("click", async () => {
  let topicId = $("topicSelect").value;
  if (topicId === NEW_TOPIC_VALUE) {
    const name = $("newTopicName").value.trim();
    if (!name) {
      $("newTopicName").focus();
      return;
    }
    const topic = await Store.addTopic(name);
    topicId = topic.id;
  }
  savedLink = await Store.addLink({
    url: currentTab.url,
    title: currentTab.title,
    favicon: currentTab.favIconUrl,
    topicId,
  });
  chrome.runtime.sendMessage({ type: "refreshBadge", tabId: currentTab.id });
  $("toast").textContent = "Saved ✓ — it will survive any crash or restart.";
  showSavedState();
});

$("markDoneBtn").addEventListener("click", async () => {
  savedLink = await Store.toggleDone(savedLink.id);
  $("toast").textContent = savedLink.done ? "Nice — marked as learned." : "Marked as not learned.";
  showSavedState();
});

$("removeBtn").addEventListener("click", async () => {
  await Store.deleteLink(savedLink.id);
  savedLink = null;
  chrome.runtime.sendMessage({ type: "refreshBadge", tabId: currentTab.id });
  $("toast").textContent = "Removed from LearnStack.";
  showSaveForm();
});

$("openDashboard").addEventListener("click", () => {
  chrome.tabs.create({ url: chrome.runtime.getURL("dashboard.html") });
});

init();
