// LearnStack storage layer (chrome.storage.local).
//
// Topics and links live together under one key, "learnstack_v1":
// {
//   topics: [ { id, name, createdAt } ],
//   links:  [ { id, url, title, favicon, topicId, done, addedAt, doneAt } ]
// }
//
// Each AI note has its own key, "note_<linkId>":
// { version: 1, iterations, status: "draft" | "kept", summary,
//   concepts: [ { name, explanation, quote } ], updatedAt }
// The agent's part of this is defined by NOTE_SCHEMA in schema.js. Storage adds status
// and updatedAt. Notes written before version 1 have no version or iterations.
//
// Each agent run has its own key too, "run_<linkId>", so progress survives the popup
// closing or Chrome stopping the background worker. Runs are not part of backups.
// { state: "working" | "done" | "failed" | "interrupted", steps: [text], error }
//
// Why separate keys: saving the record above rewrites all of it. If a note were
// inside it, an agent finishing while you tick a link could undo your change.

const STORE_KEY = "learnstack_v1";
const NOTE_PREFIX = "note_";
const RUN_PREFIX = "run_";

const Store = {
  async load() {
    const res = await chrome.storage.local.get(STORE_KEY);
    return res[STORE_KEY] || { topics: [], links: [] };
  },

  async save(data) {
    await chrome.storage.local.set({ [STORE_KEY]: data });
  },

  uid() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  },

  normalizeUrl(url) {
    try {
      const u = new URL(url);
      u.hash = "";
      return u.toString();
    } catch {
      return url;
    }
  },

  // ---- Topics ----
  async addTopic(name) {
    const data = await this.load();
    const clean = name.trim();
    if (!clean) return null;
    const existing = data.topics.find(
      (t) => t.name.toLowerCase() === clean.toLowerCase()
    );
    if (existing) return existing;
    const topic = { id: this.uid(), name: clean, createdAt: Date.now() };
    data.topics.push(topic);
    await this.save(data);
    return topic;
  },

  async renameTopic(topicId, newName) {
    const data = await this.load();
    const t = data.topics.find((t) => t.id === topicId);
    if (t && newName.trim()) {
      t.name = newName.trim();
      await this.save(data);
    }
  },

  async deleteTopic(topicId) {
    const data = await this.load();
    const linkIds = data.links.filter((l) => l.topicId === topicId).map((l) => l.id);
    data.topics = data.topics.filter((t) => t.id !== topicId);
    data.links = data.links.filter((l) => l.topicId !== topicId);
    await this.save(data);
    await this.deleteNotes(linkIds);
    await this.deleteRuns(linkIds);
  },

  // ---- Links ----
  async addLink({ url, title, favicon, topicId }) {
    const data = await this.load();
    const norm = this.normalizeUrl(url);
    const existing = data.links.find((l) => this.normalizeUrl(l.url) === norm);
    if (existing) {
      existing.topicId = topicId; // allow re-filing under a new topic
      await this.save(data);
      return existing;
    }
    const link = {
      id: this.uid(),
      url,
      title: title || url,
      favicon: favicon || "",
      topicId,
      done: false,
      addedAt: Date.now(),
      doneAt: null,
    };
    data.links.push(link);
    await this.save(data);
    return link;
  },

  async findLinkByUrl(url) {
    const data = await this.load();
    const norm = this.normalizeUrl(url);
    return data.links.find((l) => this.normalizeUrl(l.url) === norm) || null;
  },

  async toggleDone(linkId) {
    const data = await this.load();
    const l = data.links.find((l) => l.id === linkId);
    if (l) {
      l.done = !l.done;
      l.doneAt = l.done ? Date.now() : null;
      await this.save(data);
    }
    return l;
  },

  async deleteLink(linkId) {
    const data = await this.load();
    data.links = data.links.filter((l) => l.id !== linkId);
    await this.save(data);
    await this.deleteNotes([linkId]);
    await this.deleteRuns([linkId]);
  },

  // ---- Notes (one per link) ----
  async getNote(linkId) {
    return (await this.getNotes([linkId]))[linkId] || null;
  },

  // Returns { linkId: note } for the given links, skipping links without a note.
  getNotes(linkIds) {
    return this.getPerLink(NOTE_PREFIX, linkIds);
  },

  async getPerLink(prefix, linkIds) {
    const res = await chrome.storage.local.get(linkIds.map((id) => prefix + id));
    const found = {};
    for (const id of linkIds) {
      if (res[prefix + id]) found[id] = res[prefix + id];
    }
    return found;
  },

  // Returns the saved note, or null if the link was deleted in the meantime.
  // Refuses anything that isn't shaped like a note.
  async saveNote(linkId, note) {
    if (!this.isNote(note)) throw new Error("This note has the wrong shape, so it was not saved.");
    const data = await this.load();
    if (!data.links.some((l) => l.id === linkId)) return null;
    const saved = { ...note, updatedAt: Date.now() };
    await chrome.storage.local.set({ [NOTE_PREFIX + linkId]: saved });
    return saved;
  },

  // Marks a draft as reviewed. The agent only learns from kept notes.
  async keepNote(linkId) {
    const note = await this.getNote(linkId);
    return note ? this.saveNote(linkId, { ...note, status: "kept" }) : null;
  },

  async deleteNotes(linkIds) {
    await chrome.storage.local.remove(linkIds.map((id) => NOTE_PREFIX + id));
  },

  // ---- Agent runs (one per link) ----
  async getRun(linkId) {
    return (await this.getRuns([linkId]))[linkId] || null;
  },

  getRuns(linkIds) {
    return this.getPerLink(RUN_PREFIX, linkIds);
  },

  // Returns false, saving nothing, if the link was deleted in the meantime.
  async saveRun(linkId, run) {
    const data = await this.load();
    if (!data.links.some((l) => l.id === linkId)) return false;
    await chrome.storage.local.set({ [RUN_PREFIX + linkId]: run });
    return true;
  },

  async deleteRuns(linkIds) {
    await chrome.storage.local.remove(linkIds.map((id) => RUN_PREFIX + id));
  },

  // Marks every "working" run as interrupted. Only call this when nothing can be running.
  async interruptRuns() {
    const data = await this.load();
    const runs = await this.getRuns(data.links.map((l) => l.id));
    for (const [linkId, run] of Object.entries(runs)) {
      if (run.state === "working") {
        await this.saveRun(linkId, {
          ...run,
          state: "interrupted",
          error: "The agent was stopped before it finished. Chrome sometimes stops background work.",
        });
      }
    }
  },

  // ---- Backup ----
  async exportData() {
    const data = await this.load();
    return { ...data, notes: await this.getNotes(data.links.map((l) => l.id)) };
  },

  // Merges a backup into the current data. Never overwrites what is already here.
  // Backups from version 2 have no "notes" and import as before.
  async importData(incoming) {
    const data = await this.load();
    const topicIds = new Set(data.topics.map((t) => t.id));
    const linkByUrl = new Map(data.links.map((l) => [this.normalizeUrl(l.url), l]));
    const noteTargets = []; // [id of the link here, note from the backup]

    for (const t of incoming.topics) if (!topicIds.has(t.id)) data.topics.push(t);
    for (const l of incoming.links) {
      const url = this.normalizeUrl(l.url);
      if (!linkByUrl.has(url)) {
        data.links.push(l);
        linkByUrl.set(url, l);
      }
      // The same page may have a different id here, so follow the URL.
      const note = incoming.notes?.[l.id];
      if (this.isNote(note)) noteTargets.push([linkByUrl.get(url).id, note]);
    }
    await this.save(data);

    const existing = await this.getNotes(noteTargets.map(([id]) => id));
    const newNotes = {};
    for (const [id, note] of noteTargets) {
      if (!existing[id]) newNotes[NOTE_PREFIX + id] = note;
    }
    await chrome.storage.local.set(newNotes);
  },

  isNote(note) {
    return (
      ["draft", "kept"].includes(note?.status) &&
      typeof note.summary === "string" &&
      Array.isArray(note.concepts) &&
      note.concepts.every((c) => c && [c.name, c.explanation, c.quote].every((v) => typeof v === "string"))
    );
  },

  // ---- Derived ----
  progressFor(data, topicId) {
    const links = data.links.filter((l) => l.topicId === topicId);
    if (links.length === 0) return { done: 0, total: 0, pct: 0 };
    const done = links.filter((l) => l.done).length;
    return { done, total: links.length, pct: Math.round((done / links.length) * 100) };
  },
};

// Works both as a module-less script (popup/dashboard) and in the service worker.
if (typeof self !== "undefined") self.Store = Store;
