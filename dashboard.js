const $ = (id) => document.getElementById(id);
// openNotes holds the ids of topics whose notes are showing, so a redraw keeps them open.
let state = { search: "", hideDone: false, openNotes: new Set() };

let anyWorking = false; // is the agent writing a note right now?

function fmtDate(ts) {
  return new Date(ts).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function host(url) {
  try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return ""; }
}

async function render() {
  const data = await Store.load();
  const notes = await Store.getNotes(data.links.map((l) => l.id));
  const runs = await Store.getRuns(data.links.map((l) => l.id));
  anyWorking = Object.values(runs).some((r) => r.state === "working");
  renderStats(data);

  const container = $("topics");
  container.innerHTML = "";

  if (data.topics.length === 0 && data.links.length === 0) {
    container.innerHTML = `
      <div class="empty">
        <h2>Nothing saved yet</h2>
        <p>On any tab worth keeping, press <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>S</kbd>
        (or click the LearnStack icon), pick a topic, and it lands here —
        safe from crashes and restarts.</p>
      </div>`;
    return;
  }

  const q = state.search.toLowerCase();
  const noteMatches = (link) => q !== "" && noteText(notes[link.id]).toLowerCase().includes(q);

  // Sort topics: least-complete first (things you're actively learning float up).
  const topics = [...data.topics].sort((a, b) => {
    const pa = Store.progressFor(data, a.id).pct;
    const pb = Store.progressFor(data, b.id).pct;
    return pa - pb || a.name.localeCompare(b.name);
  });

  for (const topic of topics) {
    let links = data.links
      .filter((l) => l.topicId === topic.id)
      .sort((a, b) => a.done - b.done || b.addedAt - a.addedAt);

    if (q) {
      const topicMatches = topic.name.toLowerCase().includes(q);
      if (!topicMatches) links = links.filter((l) =>
        (l.title || "").toLowerCase().includes(q) || l.url.toLowerCase().includes(q) || noteMatches(l));
      if (!topicMatches && links.length === 0) continue;
    }
    if (state.hideDone) links = links.filter((l) => !l.done);

    const prog = Store.progressFor(data, topic.id);
    const linksWithNotes = links.filter((l) => notes[l.id]);
    // A search that matches a note's text opens the notes, so you can see why it matched.
    const notesOpen =
      linksWithNotes.length > 0 && (state.openNotes.has(topic.id) || linksWithNotes.some(noteMatches));
    const section = document.createElement("section");
    section.className = "topic";
    section.innerHTML = `
      <div class="topic-head">
        <h2 class="topic-name" style="--pct:${prog.pct}%">${escapeHtml(topic.name)}</h2>
        <span class="topic-meta"><strong>${prog.pct}%</strong> · ${prog.done}/${prog.total} learned</span>
        <span class="topic-actions">
          <button class="icon-btn notes-btn" data-notes="${topic.id}"
                  aria-expanded="${notesOpen}" aria-controls="notes-${escapeAttr(topic.id)}"
                  title="${linksWithNotes.length ? "Show or hide this topic's notes" : "No notes to show"}"
                  ${linksWithNotes.length ? "" : "disabled"}>notes (${linksWithNotes.length})</button>
          <button class="icon-btn" data-rename="${topic.id}" title="Rename topic">rename</button>
          <button class="icon-btn danger" data-deltopic="${topic.id}" title="Delete topic and its links">delete</button>
        </span>
      </div>
      <div class="topic-notes" id="notes-${escapeAttr(topic.id)}" ${notesOpen ? "" : "hidden"}>
        ${linksWithNotes.map((l) => noteHtml(l, notes[l.id])).join("")}
      </div>
      <ul class="links"></ul>`;

    const ul = section.querySelector(".links");
    for (const link of links) {
      const li = document.createElement("li");
      li.className = "link-row" + (link.done ? " done" : "");
      li.innerHTML = `
        <input type="checkbox" ${link.done ? "checked" : ""}
               data-toggle="${link.id}" title="Mark as learned"
               aria-label="Mark ${escapeHtml(link.title)} as learned" />
        ${link.favicon ? `<img class="fav" src="${escapeAttr(link.favicon)}" alt="" />` : `<span style="width:16px"></span>`}
        <span class="link-main">
          <a class="link-title" href="${escapeAttr(link.url)}" target="_blank" rel="noopener">${escapeHtml(link.title)}</a>
          <span class="link-host">${escapeHtml(host(link.url))}</span>
        </span>
        ${runHtml(link, runs[link.id], notes[link.id])}
        <span class="link-date">${fmtDate(link.addedAt)}</span>
        <button class="icon-btn danger" data-dellink="${link.id}" title="Delete link">✕</button>`;
      ul.appendChild(li);
    }
    container.appendChild(section);
  }
}

// What the agent is doing for this link, if there is anything to say.
function runHtml(link, run, note) {
  if (run?.state === "working") return `<span class="run">writing note…</span>`;
  if (run?.state !== "failed" && run?.state !== "interrupted") {
    // Links saved before version 3 (or whose note was discarded) have no note yet.
    return note ? "" : `<button class="icon-btn" data-regennote="${escapeAttr(link.id)}" title="Open the page to write a study note">write note</button>`;
  }
  return `
    <span class="run problem" title="${escapeAttr(run.error)}">note ${run.state}</span>
    <button class="icon-btn" data-regennote="${escapeAttr(link.id)}" title="Open the page to try again">retry</button>`;
}

// Everything in a note that search looks through.
function noteText(note) {
  if (!note) return "";
  return [note.summary, ...note.concepts.flatMap((c) => [c.name, c.explanation, c.quote])].join("\n");
}

// Page and AI text is escaped, so it can only ever appear as text.
function noteHtml(link, note) {
  const concepts = note.concepts.map((c) => `
    <h4>${escapeHtml(c.name)}</h4>
    <p>${escapeHtml(c.explanation)}</p>
    <blockquote>${escapeHtml(c.quote)}</blockquote>`).join("");
  const id = escapeAttr(link.id);
  const kept = note.status === "kept";
  return `
    <article class="note">
      <div class="note-bar">
        <span class="note-status${kept ? " kept" : ""}">${kept ? "Kept ✓" : "Draft"}</span>
        ${kept ? "" : `<button class="icon-btn" data-keepnote="${id}" title="Keep this note, so the agent can build on it">keep</button>`}
        <button class="icon-btn" data-regennote="${id}" title="Open the page to write this note again">regenerate</button>
        <button class="icon-btn danger" data-discardnote="${id}" title="Delete this note but keep the link">discard</button>
      </div>
      <h3><a class="link-title" href="${escapeAttr(link.url)}" target="_blank" rel="noopener">${escapeHtml(link.title)}</a></h3>
      <p>${escapeHtml(note.summary)}</p>
      ${concepts}
    </article>`;
}

function renderStats(data) {
  const total = data.links.length;
  const done = data.links.filter((l) => l.done).length;
  const pct = total ? Math.round((done / total) * 100) : 0;
  $("stats").innerHTML = `
    <div class="stat"><div class="num">${data.topics.length}</div><div class="lbl">Topics</div></div>
    <div class="stat"><div class="num">${total}</div><div class="lbl">Saved links</div></div>
    <div class="stat"><div class="num">${done}</div><div class="lbl">Learned</div></div>
    <div class="stat"><div class="num">${pct}%</div><div class="lbl">Overall progress</div></div>`;
}

function escapeHtml(s = "") {
  return s.replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function escapeAttr(s = "") { return escapeHtml(s); }

// ---- Event delegation ----
document.addEventListener("click", async (e) => {
  const t = e.target;
  if (t.dataset.toggle) { await Store.toggleDone(t.dataset.toggle); render(); }
  if (t.dataset.notes) {
    const id = t.dataset.notes;
    const open = $("notes-" + id).hidden;
    if (open) state.openNotes.add(id); else state.openNotes.delete(id);
    t.setAttribute("aria-expanded", open);
    $("notes-" + id).hidden = !open;
  }
  if (t.dataset.keepnote) { await Store.keepNote(t.dataset.keepnote); render(); }
  if (t.dataset.discardnote) {
    if (confirm("Discard this note? The link stays saved. This can't be undone.")) {
      await Store.deleteNotes([t.dataset.discardnote]); render();
    }
  }
  if (t.dataset.regennote) {
    // The page's text isn't stored, so the agent has to read the page again.
    const data = await Store.load();
    const link = data.links.find((l) => l.id === t.dataset.regennote);
    if (!link) return;
    const note = await Store.getNote(link.id);
    const run = await Store.getRun(link.id);
    if (run?.state === "working") { alert("The agent is already writing this note."); return; }
    const stopped = run?.state === "failed" || run?.state === "interrupted";
    const button = stopped ? "Try again" : note ? "Write again" : "Write note"; // the button's name in the popup
    if (confirm(
      `This opens the page in a new tab. Once it has loaded, click the LearnStack icon and choose "${button}".` +
      (note ? "\n\nThis note stays until the new one is ready, then the new one replaces it as a draft." : "")
    )) chrome.tabs.create({ url: link.url });
  }
  if (t.dataset.dellink) {
    if (confirm("Delete this link from LearnStack?")) {
      await Store.deleteLink(t.dataset.dellink); render();
    }
  }
  if (t.dataset.deltopic) {
    const data = await Store.load();
    const topic = data.topics.find((x) => x.id === t.dataset.deltopic);
    const count = data.links.filter((l) => l.topicId === topic.id).length;
    if (confirm(`Delete topic "${topic.name}" and its ${count} link(s)? This can't be undone.`)) {
      await Store.deleteTopic(topic.id); render();
    }
  }
  if (t.dataset.rename) {
    const data = await Store.load();
    const topic = data.topics.find((x) => x.id === t.dataset.rename);
    const name = prompt("Rename topic:", topic.name);
    if (name) { await Store.renameTopic(topic.id, name); render(); }
  }
});

$("search").addEventListener("input", (e) => { state.search = e.target.value; render(); });
$("hideDoneCheck").addEventListener("change", (e) => { state.hideDone = e.target.checked; render(); });

// ---- Backup ----
$("exportBtn").addEventListener("click", async () => {
  const data = await Store.exportData();
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `learnstack-backup-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
});

$("importBtn").addEventListener("click", () => $("importFile").click());
$("importFile").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    const incoming = JSON.parse(await file.text());
    if (!Array.isArray(incoming.topics) || !Array.isArray(incoming.links)) throw new Error();
    if (confirm("Merge this backup into your current data?")) {
      await Store.importData(incoming);
      render();
    }
  } catch {
    alert("That file doesn't look like a LearnStack backup.");
  }
  e.target.value = "";
});

// Live-refresh if the popup saves something while dashboard is open.
chrome.storage.onChanged.addListener(() => render());

// Wakes the background worker, so a run that Chrome stopped is shown as interrupted.
const checkRuns = () => chrome.runtime.sendMessage({ type: "checkRuns" }).catch(() => {});
checkRuns();
setInterval(() => { if (anyWorking) checkRuns(); }, 5000);

render();
