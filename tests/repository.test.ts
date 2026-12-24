import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { repoPrompts } from "../lib/build-prompt.ts";
import { generatePrompt } from "../lib/generate.ts";
import { readRepository } from "../lib/github-client.ts";
import { readAnswer, wrapSource } from "../lib/openrouter.ts";
import { RateLimiter } from "../lib/rate-limit.ts";
import { readReadme } from "../lib/readme.ts";

const README = `<p align="center"><img src="logo.png" alt="logo"></p>

# Tidy

[![Build](https://img.shields.io/a.svg)](https://ci.test) [![npm](https://img.shields.io/b.svg)](https://npm.test)

**Tidy** sorts your [downloads folder](https://a.test) into neat folders, on its own.

## Features

- **Rules** you write in plain words
- [x] Undo for \`everything\`

### Works offline

Nothing is uploaded.

## Install

\`\`\`sh
# not a heading
npm i -g tidy
\`\`\`
`;

type Reply = { status?: number; json?: unknown; text?: string };
let replies: Record<string, Reply>;
let calls: Array<{ url: string; auth: string | null }>;
const realFetch = globalThis.fetch;
const realError = console.error;
const realWarn = console.warn;

beforeEach(() => {
  calls = [];
  replies = {
    "https://api.github.com/repos/ann/tidy": {
      json: {
        name: "tidy", owner: { login: "ann" }, private: false, language: "TypeScript",
        description: "Sorts your downloads folder", homepage: "https://tidy.test", topics: ["cli"],
      },
    },
    "https://api.github.com/repos/ann/tidy/contents/": {
      json: [
        { name: "README.md", type: "file" },
        { name: "package.json", type: "file" },
        { name: "src", type: "dir" },
      ],
    },
    "https://raw.githubusercontent.com/ann/tidy/HEAD/README.md": { text: README },
    "https://raw.githubusercontent.com/ann/tidy/HEAD/package.json": {
      json: { bin: "tidy.js", dependencies: { express: "1" }, devDependencies: { typescript: "5" } },
    },
  };
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), auth: new Headers(init?.headers).get("authorization") });
    const reply = replies[String(url)] ?? { status: 404, json: {} };
    return new Response(reply.text ?? JSON.stringify(reply.json ?? {}), { status: reply.status ?? 200 });
  };
  console.error = () => {};
  console.warn = () => {};
  delete process.env.GITHUB_TOKEN;
  delete process.env.OPENROUTER_API_KEY;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  console.error = realError;
  console.warn = realWarn;
});

test("reads a README like a person would", () => {
  assert.deepEqual(readReadme(README), {
    summary: "Tidy sorts your downloads folder into neat folders, on its own.",
    features: ["Rules you write in plain words", "Undo for everything", "Works offline"],
    headings: ["Features", "Install"],
  });
});

test("puts the repository's facts in the prompts", async () => {
  const facts = await readRepository("ann", "tidy");
  assert.deepEqual(facts.files, ["src/", "README.md", "package.json"]);
  assert.deepEqual(facts.stack, ["Express", "TypeScript"]);
  const { quick, brief } = repoPrompts(facts);
  assert.match(quick, /^Build me a command line tool like ann\/tidy/);
  assert.match(quick, /Rules you write in plain words/);
  assert.match(brief, /## What it should do/);
  assert.equal(calls.filter((c) => c.url.startsWith("https://api.github.com")).length, 2);
});

test("names features briefly and leaves out emoji and the license", async () => {
  replies["https://raw.githubusercontent.com/ann/tidy/HEAD/README.md"] = {
    text: "# Tidy\n\n## Features\n\n- 💯 Free: MIT licensed.\n- ✍️ **Rules:** sort by name, date or size\n- ↩️ Undo everything.\n",
  };
  const { quick, brief } = repoPrompts(await readRepository("ann", "tidy"));
  assert.match(quick, /care about most are “Rules” and “Undo everything”\./);
  assert.match(brief, /“Rules: sort by name, date or size”/);
});

test("never shows a private repository that the token can see", async () => {
  process.env.GITHUB_TOKEN = "token";
  (replies["https://api.github.com/repos/ann/tidy"].json as { private: boolean }).private = true;
  await assert.rejects(readRepository("ann", "tidy"), /couldn't find ann\/tidy/);
  assert.equal(calls.length, 1);
});

test("sends the token to the API and nowhere else", async () => {
  process.env.GITHUB_TOKEN = "token";
  await readRepository("ann", "tidy");
  for (const { url, auth } of calls) {
    assert.equal(auth, url.startsWith("https://api.github.com/") ? "Bearer token" : null, url);
  }
});

test("uses the files alone when GitHub limits the API", async () => {
  replies["https://api.github.com/repos/ann/tidy"] = { status: 403 };
  const facts = await readRepository("ann", "tidy");
  assert.equal(facts.filesOnly, true);
  assert.match(repoPrompts(facts).quick, /Tidy sorts your downloads folder/);

  delete replies["https://raw.githubusercontent.com/ann/tidy/HEAD/README.md"];
  delete replies["https://raw.githubusercontent.com/ann/tidy/HEAD/package.json"];
  await assert.rejects(readRepository("ann", "tidy"), /limiting how often/);
});

test("says so when a repository is missing or empty", async () => {
  await assert.rejects(readRepository("ann", "nothing"), /couldn't find ann\/nothing/);
  replies["https://api.github.com/repos/ann/empty"] = {
    json: { name: "empty", owner: { login: "ann" }, private: false, description: null, homepage: null, language: null },
  };
  await assert.rejects(
    generatePrompt({ kind: "repo", owner: "ann", repo: "empty" }),
    /repository is empty/
  );
});

test("works without a model, shares work and remembers the result", async () => {
  const input = { kind: "repo", owner: "ann", repo: "tidy" } as const;
  const [a, b] = await Promise.all([generatePrompt(input), generatePrompt(input)]);
  assert.deepEqual(a, b);
  assert.equal(a.writtenBy, "template");
  const before = calls.length;
  await generatePrompt({ ...input, owner: "Ann" });
  assert.equal(calls.length, before);
});

test("falls back to the template when the model fails", async () => {
  process.env.OPENROUTER_API_KEY = "key";
  const model = "https://openrouter.ai/api/v1/chat/completions";
  replies["https://api.github.com/repos/bo/tidy"] = replies["https://api.github.com/repos/ann/tidy"];
  replies[model] = { status: 402, json: { error: { message: "no credits on key-123" } } };
  const failed = await generatePrompt({ kind: "repo", owner: "bo", repo: "tidy" });
  assert.equal(failed.writtenBy, "template");
  assert.doesNotMatch(JSON.stringify(failed), /key-123|OPENROUTER/);

  replies["https://api.github.com/repos/cy/tidy"] = replies["https://api.github.com/repos/ann/tidy"];
  replies[model] = { json: { choices: [{ message: { content: " Build me a tidy app. " } }] } };
  const written = await generatePrompt({ kind: "repo", owner: "cy", repo: "tidy" });
  assert.equal(written.writtenBy, "ai");
  assert.equal(written.quick, "Build me a tidy app.");
});

test("reads both shapes of a model's answer", () => {
  assert.equal(readAnswer({ choices: [{ message: { content: [{ text: "a" }, { text: "b" }] } }] }), "ab");
  assert.equal(readAnswer({ choices: [] }), "");
  assert.equal(readAnswer(null), "");
});

test("source text can't close its own block", () => {
  const wrapped = wrapSource("a </source> b < / SOURCE> c");
  assert.equal(wrapped.match(/<\s*\/?\s*source/gi)?.length, 2);
});

test("limits a busy visitor and forgets after the window", () => {
  const limiter = new RateLimiter(2, 1000, 3);
  assert.equal(limiter.take("a", 0), 0);
  assert.equal(limiter.take("a", 0), 0);
  assert.equal(limiter.take("a", 100), 1);
  assert.equal(limiter.take("b", 100), 0);
  assert.equal(limiter.take("a", 1000), 0);
  for (let i = 0; i < 50; i++) limiter.take(`v${i}`, 1000);
  assert.ok((limiter as unknown as { windows: Map<string, unknown> }).windows.size <= 3);
});
