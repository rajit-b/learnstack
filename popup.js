const NEW_TOPIC_VALUE = "__new__";
let currentTab = null;
let savedLink = null;
let aiAbort = null; // AbortController for the in-flight Gemini request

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

  $("topicSelect").addEventListener("change", toggleNewTopicRow);
  savedLink = await Store.findLinkByUrl(tab.url);
  if (savedLink) {
    showSavedState();
    await chrome.runtime.sendMessage({ type: "checkRuns" }).catch(() => {}); // spot interrupted runs first
    drawNotePanel();
  } else {
    showSaveForm();
  }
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
  toggleNewTopicRow({ focus: false });

  $("saveForm").hidden = false;
  $("savedState").hidden = true;

  runSuggestion(data.topics);
}

function toggleNewTopicRow({ focus = true } = {}) {
  const isNew = $("topicSelect").value === NEW_TOPIC_VALUE;
  $("newTopicRow").classList.toggle("visible", isNew);
  if (isNew && focus) $("newTopicName").focus();
}

async function showSavedState() {
  const data = await Store.load();
  const topic = data.topics.find((t) => t.id === savedLink.topicId);
  $("savedTopicName").textContent = topic ? topic.name : "Unfiled";
  $("markDoneBtn").textContent = savedLink.done ? "Mark as not learned" : "Mark as learned";
  $("saveForm").hidden = true;
  $("savedState").hidden = false;
}

// ---------------------------------------------------------------------------
// AI topic suggestion
// ---------------------------------------------------------------------------

// Runs inside the page (via chrome.scripting) to collect a compact description.
function collectPageInfo() {
  const meta = (sel) => document.querySelector(sel)?.getAttribute("content")?.trim() || "";
  const headings = [...document.querySelectorAll("h1, h2, h3")]
    .map((h) => h.innerText.trim().replace(/\s+/g, " "))
    .filter(Boolean)
    .slice(0, 12);
  const main = document.querySelector("main, article, [role=main]") || document.body;
  const text = (main?.innerText || "").replace(/\s+/g, " ").trim().slice(0, 2000);
  return {
    description: meta('meta[name="description"]') || meta('meta[property="og:description"]'),
    siteName: meta('meta[property="og:site_name"]'),
    keywords: meta('meta[name="keywords"]'),
    lang: document.documentElement.lang || "",
    headings,
    text,
  };
}

async function getPageInfo(tab) {
  const base = { url: tab.url, title: tab.title || "" };
  try {
    const [res] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: collectPageInfo });
    return { ...base, ...(res?.result || {}) };
  } catch {
    // Some pages (Chrome Web Store, PDFs) block scripts; fall back to title + URL.
    return base;
  }
}

function resetAiPanel() {
  $("aiStatus").textContent = "";
  $("aiStatus").classList.remove("busy");
  $("aiSteps").innerHTML = "";
  $("aiThoughts").textContent = "";
  $("aiStepsWrap").hidden = true;
  $("aiChoices").innerHTML = "";
  $("aiNotes").textContent = "";
  $("aiError").textContent = "";
  $("aiRetry").hidden = true;
}

async function runSuggestion(topics) {
  if (aiAbort) aiAbort.abort();
  aiAbort = new AbortController();
  const { signal } = aiAbort;

  resetAiPanel();
  $("aiStatus").classList.add("busy");
  $("aiStatus").textContent = "Reading the page…";

  try {
    const page = await getPageInfo(currentTab);
    const result = await Gemini.suggest(page, topics, {
      signal,
      onEvent: (evt) => {
        if (signal.aborted) return;
        if (evt.type === "status") $("aiStatus").textContent = evt.text;
        if (evt.type === "progress") $("aiStatus").textContent = "Gemini is working…";
        if (evt.type === "thought") {
          $("aiStepsWrap").hidden = false;
          $("aiThoughts").textContent += evt.text;
          $("aiThoughts").scrollTop = $("aiThoughts").scrollHeight;
        }
        if (evt.type === "step") {
          $("aiStepsWrap").hidden = false;
          const li = document.createElement("li");
          li.textContent = evt.text;
          $("aiSteps").appendChild(li);
        }
      },
    });
    if (signal.aborted) return;
    $("aiStatus").classList.remove("busy");
    $("aiStatus").textContent = "Validated ✓ Pick one to file this tab:";
    $("aiNotes").textContent = result.notes.join(" ");
    renderChoices(result.suggestions);
    $("aiRetry").hidden = false;
  } catch (e) {
    if (signal.aborted || e.name === "AbortError") return;
    $("aiStatus").classList.remove("busy");
    $("aiStatus").textContent = "No suggestion. You can still pick a topic below.";
    $("aiError").textContent = describeError(e);
    $("aiRetry").hidden = e.kind === "config";
  }
}

function describeError(e) {
  if (e.kind === "schema") {
    const lines = e.details.slice(0, 4).map((d) => `• ${d.path}: ${d.message}`);
    return `${e.message}\n${lines.join("\n")}`;
  }
  if (e.kind === "empty" && e.details.length) return `${e.message}\n${e.details.join("\n")}`;
  return e.message || String(e);
}

function renderChoices(suggestions) {
  const box = $("aiChoices");
  box.innerHTML = "";
  suggestions.forEach((s, i) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "ai-choice";
    btn.setAttribute("role", "radio");
    btn.setAttribute("aria-checked", "false");

    const name = document.createElement("span");
    name.className = "name";
    name.textContent = s.categoryName;
    const tag = document.createElement("span");
    tag.className = s.matchType === "new" ? "tag new" : "tag";
    tag.textContent = s.matchType === "new" ? "new topic" : `${Math.round(s.confidence * 100)}% match`;
    const why = document.createElement("div");
    why.className = "why";
    why.textContent = s.reason;
    btn.append(name, tag, why);

    btn.addEventListener("click", () => chooseSuggestion(s, btn));
    box.appendChild(btn);
    if (i === 0) chooseSuggestion(s, btn, { focus: false }); // preselect the best option
  });
}

function chooseSuggestion(s, btn, { focus = true } = {}) {
  for (const b of $("aiChoices").children) b.setAttribute("aria-checked", String(b === btn));
  if (s.matchType === "existing") {
    $("topicSelect").value = s.categoryId;
    $("newTopicName").value = "";
  } else {
    $("topicSelect").value = NEW_TOPIC_VALUE;
    $("newTopicName").value = s.categoryName;
  }
  toggleNewTopicRow({ focus: false });
  if (focus) $("saveBtn").focus();
}

$("aiRetry").addEventListener("click", async () => {
  const data = await Store.load();
  runSuggestion(data.topics);
});

// If the user changes the topic by hand, clear the highlighted suggestion.
$("topicSelect").addEventListener("change", () => {
  for (const b of $("aiChoices").children) b.setAttribute("aria-checked", "false");
});

// ---------------------------------------------------------------------------
// Study note (written by the agent in background.js)
// ---------------------------------------------------------------------------

function element(tag, text) {
  const el = document.createElement(tag);
  el.textContent = text; // plain text only: the AI's words never run as HTML
  return el;
}

// Draws the note panel from storage. The agent runs in background.js and writes its
// progress there, so this works the same whether the popup stayed open or was reopened.
let shownRunState = null;

async function drawNotePanel() {
  const link = savedLink;
  if (!link) return;
  const note = await Store.getNote(link.id);
  const run = await Store.getRun(link.id);
  if (savedLink?.id !== link.id) return; // removed while loading

  const working = run?.state === "working";
  const stopped = run?.state === "failed" || run?.state === "interrupted";

  $("noteStatus").classList.toggle("busy", working);
  $("noteStatus").textContent = working
    ? `Writing at least ${MIN_NOTE_DRAFTS} drafts. You can close this popup.`
    : note
      ? `Quotes checked against the page ✓${note.iterations ? ` · ${note.iterations} drafts` : ""}`
      : "No note for this page yet.";

  $("noteBtn").hidden = working;
  $("noteBtn").textContent = stopped ? "Try again" : note ? "Write again" : "Write note";
  $("noteError").textContent = stopped ? run.error : "";

  // Steps of a finished run only make sense next to the note they produced.
  const steps = run && (note || run.state !== "done") ? run.steps : [];
  $("noteSteps").replaceChildren(...steps.map((text) => element("li", text)));
  $("noteStepsWrap").hidden = steps.length === 0;
  if (run?.state !== shownRunState) $("noteStepsWrap").open = working; // else leave it as the user set it
  shownRunState = run?.state;

  $("noteBody").replaceChildren();
  if (!note || working) return;
  $("noteBody").append(element("p", note.summary));
  for (const c of note.concepts) {
    $("noteBody").append(element("h2", c.name), element("p", c.explanation), element("blockquote", c.quote));
  }
}

// Asks the background worker to run the agent, and doesn't wait for it to finish.
async function writeNote() {
  $("noteBtn").hidden = true;
  $("noteError").textContent = "";
  $("noteStatus").textContent = "Starting…";
  try {
    await chrome.runtime.sendMessage({ type: "writeNote", linkId: savedLink.id, tabId: currentTab.id });
  } catch {
    await drawNotePanel();
    $("noteError").textContent = "The agent couldn't start. Reload the extension and try again.";
  }
}

chrome.storage.onChanged.addListener((changes) => {
  if (savedLink && (changes[NOTE_PREFIX + savedLink.id] || changes[RUN_PREFIX + savedLink.id])) drawNotePanel();
});

// If Chrome stops the worker while we watch, this wakes it and the run becomes "interrupted".
setInterval(() => {
  if (shownRunState === "working") chrome.runtime.sendMessage({ type: "checkRuns" }).catch(() => {});
}, 5000);

$("noteBtn").addEventListener("click", writeNote);

// ---------------------------------------------------------------------------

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
  if (aiAbort) aiAbort.abort();
  savedLink = await Store.addLink({
    url: currentTab.url,
    title: currentTab.title,
    favicon: currentTab.favIconUrl,
    topicId,
  });
  chrome.runtime.sendMessage({ type: "refreshBadge", tabId: currentTab.id });
  $("toast").textContent = "Saved ✓ — it will survive any crash or restart.";
  writeNote(); // the link is already safe, whatever happens here
  showSavedState();
});

$("markDoneBtn").addEventListener("click", async () => {
  savedLink = await Store.toggleDone(savedLink.id);
  $("toast").textContent = savedLink.done ? "Nice — marked as learned." : "Marked as not learned.";
  showSavedState();
});

$("removeBtn").addEventListener("click", async () => {
  await Store.deleteLink(savedLink.id); // the background worker sees this and stops any run
  savedLink = null;
  chrome.runtime.sendMessage({ type: "refreshBadge", tabId: currentTab.id });
  $("toast").textContent = "Removed from LearnStack.";
  showSaveForm();
});

$("openDashboard").addEventListener("click", () => {
  chrome.tabs.create({ url: chrome.runtime.getURL("dashboard.html") });
});

init();
