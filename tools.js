// LearnStack — the note agent's tools, and the checks a note must pass.
//
// Gemini never runs these itself. It asks for a tool by name, and Tools.run
// decides what actually happens. There is no "save" tool on purpose.
//
// Depends on: store.js (Store), schema.js (MIN_NOTE_DRAFTS).

const Tools = {
  MAX_PAGE_CHARS: 20000,
  MAX_SUMMARY_WORDS: 60,

  // What Gemini should improve after each early draft. Code can check a quote, but
  // only the model can judge these, so each draft gets one thing to focus on.
  REVIEWS: [
    "Accuracy: reread the page text. Does it support every claim in the summary and explanations? Does each quote directly support its concept? Fix anything that doesn't hold up.",
    "Clarity and choice: are these the 3 most important ideas, without overlapping each other or the kept notes? Would a beginner understand each explanation? Rewrite the weakest parts.",
  ],

  // The menu Gemini sees: names and descriptions, never our code.
  declarations: [
    { name: "read_page", description: "Read the title and text of the page the user saved." },
    {
      name: "get_topic_notes",
      description:
        "List concepts the user already keeps from other pages in the same topic, so the new note can build on them instead of repeating them.",
    },
    {
      name: "submit_note",
      description:
        "Submit one draft of the note. Returns accepted, or problems to fix and a review question to improve the next draft.",
      parameters: {
        type: "object",
        properties: {
          summary: { type: "string", description: "Plain-language summary of the page" },
          concepts: {
            type: "array",
            description: "The 3 most important ideas",
            items: {
              type: "object",
              properties: {
                name: { type: "string" },
                explanation: { type: "string", description: "One or two simple sentences" },
                quote: { type: "string", description: "A supporting sentence copied word for word from the page" },
              },
              required: ["name", "explanation", "quote"],
            },
          },
        },
        required: ["summary", "concepts"],
      },
    },
  ],

  // "context" describes this run: { page, link }. "state" is what the run has done so far.
  async run(name, args, context, state) {
    if (name === "read_page") {
      state.hasReadPage = true;
      const { title, text, wasCut } = context.page;
      return { title, text, wasCut };
    }
    if (name === "get_topic_notes") {
      return { notes: await this.topicNotes(context.link) };
    }
    if (name === "submit_note") {
      return this.reviewDraft(args, context, state);
    }
    return { error: `There is no tool called ${name}.` };
  },

  // Counts a draft, checks it, and says what to improve. Our code does the counting,
  // so Gemini can't finish early by claiming it is done.
  reviewDraft(args, context, state) {
    if (!state.hasReadPage) return { error: "Draft not counted: call read_page first." };
    if (state.draftedThisTurn) {
      return { error: "Draft not counted: submit one draft at a time and wait for its feedback." };
    }
    const problems = this.checkNote(args, context.page.text);

    const text = this.clean(JSON.stringify(args));
    if (text === state.lastDraft) {
      return { error: "Draft not counted: it is the same as the last one. Improve it, then submit again.", problems };
    }
    state.lastDraft = text;
    state.draftedThisTurn = true;
    state.drafts += 1;

    if (state.drafts >= MIN_NOTE_DRAFTS) {
      return { accepted: problems.length === 0, draft: state.drafts, problems };
    }
    return { accepted: false, draft: state.drafts, problems, review: this.REVIEWS[state.drafts - 1] };
  },

  // Only notes the user has kept count as knowledge; drafts are not reviewed yet.
  async topicNotes(link) {
    const data = await Store.load();
    const others = data.links.filter((l) => l.topicId === link.topicId && l.id !== link.id);
    const notes = await Store.getNotes(others.map((l) => l.id));
    return others
      .filter((l) => notes[l.id]?.status === "kept")
      .map((l) => ({
        page: l.title,
        concepts: notes[l.id].concepts.map(({ name, explanation }) => ({ name, explanation })),
      }));
  },

  // Text with differences in spacing removed.
  clean(value) {
    return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  },

  // Plain code, no AI. Returns a list of problems; an empty list means the note passes.
  checkNote(note, pageText) {
    const problems = [];
    const page = this.clean(pageText);

    const summary = this.clean(note.summary);
    const words = summary ? summary.split(" ").length : 0;
    if (words === 0) problems.push("The summary is empty.");
    if (words > this.MAX_SUMMARY_WORDS) {
      problems.push(`The summary has ${words} words. The limit is ${this.MAX_SUMMARY_WORDS}.`);
    }

    const concepts = Array.isArray(note.concepts) ? note.concepts : [];
    if (concepts.length !== 3) problems.push(`There are ${concepts.length} concepts. There must be exactly 3.`);

    concepts.forEach((concept, i) => {
      const label = `Concept ${i + 1}`;
      if (!this.clean(concept?.name) || !this.clean(concept?.explanation)) {
        problems.push(`${label} needs a name and an explanation.`);
      }
      const quote = this.clean(concept?.quote);
      if (!quote) problems.push(`${label} has no quote.`);
      else if (!page.includes(quote)) {
        problems.push(`${label}: this quote is not in the page. Copy one word for word: "${quote}"`);
      }
    });
    return problems;
  },

  // Reads the text of a tab. The agent works from this copy, not the live tab.
  async capturePage(tabId) {
    let result;
    try {
      [{ result }] = await chrome.scripting.executeScript({ target: { tabId }, func: readPageText });
    } catch {
      throw new Error("This page couldn't be read, so no note was written. It may have been closed, or Chrome may not allow it.");
    }
    if (!result?.text) throw new Error("This page has no readable text, so no note can be written.");
    return {
      url: result.url,
      title: result.title,
      text: result.text.slice(0, this.MAX_PAGE_CHARS),
      wasCut: result.text.length > this.MAX_PAGE_CHARS,
    };
  },
};

// Runs INSIDE the web page, so it can't use anything defined outside itself.
function readPageText() {
  const main = document.querySelector("main, article, [role=main]");
  return {
    url: location.href,
    title: document.title,
    text: main?.innerText.trim() || document.body?.innerText.trim() || "",
  };
}

if (typeof self !== "undefined") self.Tools = Tools;
