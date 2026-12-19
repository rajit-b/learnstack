// LearnStack env loader.
//
// There is no build step, so nothing can inject process.env at build time.
// Instead the extension reads its own packaged `.env` file at runtime via
// chrome.runtime.getURL(".env"). Extension pages can fetch their own files
// without listing them in web_accessible_resources, so web pages cannot read it.
//
// SECURITY: anything inside the extension folder (including .env) is readable
// by anyone who has a copy of the extension package. This is fine for a
// personal, unpacked install. Do NOT publish a build that contains a real key.

const Env = {
  _cache: null,

  parse(text) {
    const out = {};
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith("#")) continue;
      const m = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
      if (!m) continue;
      let value = m[2].trim();
      const quoted = value.match(/^(['"])(.*)\1$/);
      if (quoted) value = quoted[2];
      else value = value.replace(/\s+#.*$/, ""); // strip trailing comment on unquoted values
      out[m[1]] = value;
    }
    return out;
  },

  async load() {
    if (this._cache) return this._cache;
    let text = "";
    try {
      const res = await fetch(chrome.runtime.getURL(".env"), { cache: "no-store" });
      if (res.ok) text = await res.text();
    } catch {
      /* missing file → empty env */
    }
    this._cache = this.parse(text);
    return this._cache;
  },

  async get(key, fallback = "") {
    const env = await this.load();
    const v = env[key];
    return v === undefined || v === "" ? fallback : v;
  },
};

if (typeof self !== "undefined") self.Env = Env;
if (typeof module !== "undefined") module.exports = Env;
