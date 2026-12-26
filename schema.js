// LearnStack — JSON Schemas for topic suggestions and study notes, plus a small validator.
//
// Why a hand-written validator: libraries like Ajv compile schemas with
// `new Function`, which Manifest V3's content security policy blocks, and this
// project has no build step to precompile them. The validator below covers the
// JSON Schema (draft 2020-12) keywords these schemas use:
//   type (incl. arrays of types), const, enum, properties, required,
//   additionalProperties:false, items, minItems, maxItems,
//   minLength, maxLength, pattern, format:"uri", minimum, maximum.
// Unknown keywords are rejected at load time, so the schema cannot silently
// use something the validator ignores.

const SUGGESTION_SCHEMA = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: "learnstack/topic-suggestion.v1",
  title: "LearnStack topic suggestion",
  type: "object",
  additionalProperties: false,
  // Key order matters: Gemini emits keys in schema order, so `steps` streams first.
  required: ["steps", "title", "url", "pageSummary", "suggestions"],
  properties: {
    steps: {
      type: "array",
      description:
        "The reasoning steps you followed, in order, each one short sentence: what the page is about, which existing categories you compared, why they match or not, and the final decision.",
      minItems: 2,
      maxItems: 8,
      items: { type: "string", minLength: 1, maxLength: 300 },
    },
    title: {
      type: "string",
      description: "A clean, human-readable title for the page.",
      minLength: 1,
      maxLength: 300,
    },
    url: {
      type: "string",
      description: "The page URL exactly as given in the input.",
      format: "uri",
      minLength: 1,
      maxLength: 2048,
    },
    pageSummary: {
      type: "string",
      description: "One or two sentences on what the page teaches.",
      minLength: 1,
      maxLength: 500,
    },
    suggestions: {
      type: "array",
      description:
        "1 to 3 category options, best first. Prefer existing categories; add a new category only when no existing one fits well.",
      minItems: 1,
      maxItems: 3,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["categoryName", "categoryId", "matchType", "confidence", "reason"],
        properties: {
          categoryName: {
            type: "string",
            description: "The category name. For an existing category, copy its name exactly.",
            minLength: 1,
            maxLength: 60,
          },
          categoryId: {
            type: "string",
            description:
              "For matchType 'existing', the id of that category copied exactly from the input. For matchType 'new', an empty string.",
            maxLength: 64,
          },
          matchType: { type: "string", enum: ["existing", "new"] },
          confidence: {
            type: "number",
            description: "How well this category fits the page, 0 to 1.",
            minimum: 0,
            maximum: 1,
          },
          reason: {
            type: "string",
            description: "One short sentence on why this category fits.",
            minLength: 1,
            maxLength: 300,
          },
        },
      },
    },
  },
};

// The finished JSON the note agent hands to the storage layer.
// The agent must write at least this many drafts before one can be accepted.
const MIN_NOTE_DRAFTS = 3;

const NOTE_SCHEMA = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: "learnstack/note.v1",
  title: "LearnStack study note",
  type: "object",
  additionalProperties: false,
  required: ["version", "iterations", "summary", "concepts"],
  properties: {
    version: { type: "integer", const: 1 },
    iterations: { type: "integer", description: "How many drafts the agent wrote.", minimum: MIN_NOTE_DRAFTS },
    summary: { type: "string", minLength: 1 },
    concepts: {
      type: "array",
      minItems: 3,
      maxItems: 3,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["name", "explanation", "quote"],
        properties: {
          name: { type: "string", minLength: 1 },
          explanation: { type: "string", minLength: 1 },
          quote: { type: "string", description: "Copied word for word from the page.", minLength: 1 },
        },
      },
    },
  },
};

const SchemaValidator = {
  SUPPORTED: new Set([
    "$schema", "$id", "title", "description",
    "type", "const", "enum", "properties", "required", "additionalProperties",
    "items", "minItems", "maxItems", "minLength", "maxLength", "pattern",
    "format", "minimum", "maximum",
  ]),

  // Keywords Gemini's response schema accepts. Everything else is stripped from
  // the copy we send (we still enforce it locally).
  GEMINI_KEYWORDS: new Set([
    "title", "description", "type", "enum", "properties", "required",
    "additionalProperties", "items", "minItems", "maxItems", "minimum", "maximum",
  ]),

  assertSupported(schema, path = "#") {
    for (const k of Object.keys(schema)) {
      if (!this.SUPPORTED.has(k)) throw new Error(`Schema keyword "${k}" at ${path} is not supported by the validator`);
    }
    if (schema.properties) {
      for (const [k, s] of Object.entries(schema.properties)) this.assertSupported(s, `${path}/properties/${k}`);
    }
    if (schema.items) this.assertSupported(schema.items, `${path}/items`);
  },

  typeOf(v) {
    if (v === null) return "null";
    if (Array.isArray(v)) return "array";
    if (typeof v === "number") return Number.isInteger(v) ? "integer" : "number";
    return typeof v;
  },

  matchesType(value, type) {
    const actual = this.typeOf(value);
    const types = Array.isArray(type) ? type : [type];
    return types.some((t) => t === actual || (t === "number" && actual === "integer"));
  },

  // Returns an array of { path, message }. Empty array = valid.
  validate(value, schema, path = "$") {
    const errors = [];
    const err = (message, p = path) => errors.push({ path: p, message });

    if (schema.type !== undefined && !this.matchesType(value, schema.type)) {
      err(`expected ${[].concat(schema.type).join(" or ")}, got ${this.typeOf(value)}`);
      return errors; // further checks would be noise
    }
    if ("const" in schema && value !== schema.const) err(`must equal ${JSON.stringify(schema.const)}`);
    if (schema.enum && !schema.enum.includes(value)) err(`must be one of ${schema.enum.map((e) => JSON.stringify(e)).join(", ")}`);

    if (typeof value === "string") {
      const len = [...value].length; // count code points, as JSON Schema does
      if (schema.minLength !== undefined && len < schema.minLength) err(`must be at least ${schema.minLength} characters`);
      if (schema.maxLength !== undefined && len > schema.maxLength) err(`must be at most ${schema.maxLength} characters`);
      if (schema.pattern && !new RegExp(schema.pattern, "u").test(value)) err(`must match /${schema.pattern}/`);
      if (schema.format === "uri") {
        try {
          const u = new URL(value);
          if (!u.protocol) err("must be an absolute URI");
        } catch {
          err("must be an absolute URI");
        }
      }
    }

    if (typeof value === "number") {
      if (schema.minimum !== undefined && value < schema.minimum) err(`must be ≥ ${schema.minimum}`);
      if (schema.maximum !== undefined && value > schema.maximum) err(`must be ≤ ${schema.maximum}`);
    }

    if (Array.isArray(value)) {
      if (schema.minItems !== undefined && value.length < schema.minItems) err(`must have at least ${schema.minItems} items`);
      if (schema.maxItems !== undefined && value.length > schema.maxItems) err(`must have at most ${schema.maxItems} items`);
      if (schema.items) value.forEach((item, i) => errors.push(...this.validate(item, schema.items, `${path}[${i}]`)));
    }

    if (this.typeOf(value) === "object") {
      for (const key of schema.required || []) {
        if (!(key in value)) err(`missing required property "${key}"`);
      }
      const props = schema.properties || {};
      for (const [key, v] of Object.entries(value)) {
        if (props[key]) errors.push(...this.validate(v, props[key], `${path}.${key}`));
        else if (schema.additionalProperties === false) err(`unexpected property "${key}"`, `${path}.${key}`);
      }
    }
    return errors;
  },

  // Deep copy with only the keywords Gemini understands.
  toGeminiSchema(schema) {
    const out = {};
    for (const [k, v] of Object.entries(schema)) {
      if (!this.GEMINI_KEYWORDS.has(k)) continue;
      if (k === "properties") {
        out.properties = {};
        for (const [pk, ps] of Object.entries(v)) out.properties[pk] = this.toGeminiSchema(ps);
      } else if (k === "items") {
        out.items = this.toGeminiSchema(v);
      } else {
        out[k] = v;
      }
    }
    return out;
  },
};

SchemaValidator.assertSupported(SUGGESTION_SCHEMA);
SchemaValidator.assertSupported(NOTE_SCHEMA);

if (typeof self !== "undefined") {
  self.SUGGESTION_SCHEMA = SUGGESTION_SCHEMA;
  self.NOTE_SCHEMA = NOTE_SCHEMA;
  self.MIN_NOTE_DRAFTS = MIN_NOTE_DRAFTS;
  self.SchemaValidator = SchemaValidator;
}
if (typeof module !== "undefined") module.exports = { SUGGESTION_SCHEMA, NOTE_SCHEMA, MIN_NOTE_DRAFTS, SchemaValidator };
