// LearnStack storage layer — single key in chrome.storage.local.
// Shape:
// {
//   topics: [ { id, name, createdAt } ],
//   links:  [ { id, url, title, favicon, topicId, done, addedAt, doneAt } ]
// }

const STORE_KEY = "learnstack_v1";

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
    data.topics = data.topics.filter((t) => t.id !== topicId);
    data.links = data.links.filter((l) => l.topicId !== topicId);
    await this.save(data);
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
