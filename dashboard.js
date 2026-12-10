const $ = (id) => document.getElementById(id);
let state = { search: "", hideDone: false };

function fmtDate(ts) {
  return new Date(ts).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function host(url) {
  try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return ""; }
}

async function render() {
  const data = await Store.load();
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
        (l.title || "").toLowerCase().includes(q) || l.url.toLowerCase().includes(q));
      if (!topicMatches && links.length === 0) continue;
    }
    if (state.hideDone) links = links.filter((l) => !l.done);

    const prog = Store.progressFor(data, topic.id);
    const section = document.createElement("section");
    section.className = "topic";
    section.innerHTML = `
      <div class="topic-head">
        <h2 class="topic-name" style="--pct:${prog.pct}%">${escapeHtml(topic.name)}</h2>
        <span class="topic-meta"><strong>${prog.pct}%</strong> · ${prog.done}/${prog.total} learned</span>
        <span class="topic-actions">
          <button class="icon-btn" data-rename="${topic.id}" title="Rename topic">rename</button>
          <button class="icon-btn danger" data-deltopic="${topic.id}" title="Delete topic and its links">delete</button>
        </span>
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
        <span class="link-date">${fmtDate(link.addedAt)}</span>
        <button class="icon-btn danger" data-dellink="${link.id}" title="Delete link">✕</button>`;
      ul.appendChild(li);
    }
    container.appendChild(section);
  }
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
  const data = await Store.load();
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
      const data = await Store.load();
      const topicIds = new Set(data.topics.map((t) => t.id));
      const linkUrls = new Set(data.links.map((l) => Store.normalizeUrl(l.url)));
      for (const t of incoming.topics) if (!topicIds.has(t.id)) data.topics.push(t);
      for (const l of incoming.links) if (!linkUrls.has(Store.normalizeUrl(l.url))) data.links.push(l);
      await Store.save(data);
      render();
    }
  } catch {
    alert("That file doesn't look like a LearnStack backup.");
  }
  e.target.value = "";
});

// Live-refresh if the popup saves something while dashboard is open.
chrome.storage.onChanged.addListener(() => render());

render();
