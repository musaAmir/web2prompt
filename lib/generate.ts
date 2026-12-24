/** From a pasted address to the finished prompts. */
import { repoPrompts, websiteName, websitePrompts, type Prompts } from "./build-prompt.ts";
import { UserFacingError } from "./errors.ts";
import { readRepository } from "./github-client.ts";
import { writeWithModel } from "./openrouter.ts";
import type { ParsedInput } from "./parse-input.ts";
import { isHomePage } from "./pick-pages.ts";
import { readWebsite } from "./read-website.ts";

export interface PromptResult extends Prompts {
  kind: ParsedInput["kind"];
  /** What was read, as shown above the result. */
  name: string;
  /** Who wrote `quick`: a model, or the template that fills in the facts. */
  writtenBy: "ai" | "template";
  /** The pages of a website that were read, the pasted one first. */
  pages: Array<{ url: string; label: string }>;
  /** Things the visitor should know about this result. */
  notes: string[];
}

const README_CHARS_FOR_MODEL = 8_000;
const CACHE_MS = 60 * 60 * 1000;
const CACHE_ENTRIES = 200;

const cache = new Map<string, { result: PromptResult; expires: number }>();
const inFlight = new Map<string, Promise<PromptResult>>();

function cacheKey(input: ParsedInput): string {
  return input.kind === "repo"
    ? `repo:${input.owner}/${input.repo}`.toLowerCase()
    : `website:${input.url}`;
}

async function fromRepository(owner: string, repo: string): Promise<PromptResult> {
  const facts = await readRepository(owner, repo);
  if (!facts.description && !facts.readme && facts.files.length === 0) {
    throw new UserFacingError(
      "That repository is empty, so there's nothing to turn into a prompt yet.",
      422
    );
  }
  const prompts = repoPrompts(facts);
  const written = await writeWithModel(
    `${prompts.brief}\n\n## README\n\n${facts.readme.slice(0, README_CHARS_FOR_MODEL)}`
  );
  const notes: string[] = [];
  if (facts.filesOnly) {
    notes.push("GitHub is limiting lookups right now, so this is based on the project's main files only.");
  } else if (!facts.readme) {
    notes.push("This repository has no README, so the prompt is less detailed than usual.");
  }
  return {
    kind: "repo",
    name: `${facts.owner}/${facts.repo}`,
    pages: [],
    quick: written ?? prompts.quick,
    brief: prompts.brief,
    writtenBy: written ? "ai" : "template",
    notes,
  };
}

async function fromWebsite(url: string, schemeGuessed: boolean): Promise<PromptResult> {
  const site = await readWebsite(url, schemeGuessed);
  const facts = site.start;
  if (!facts.title && !facts.description && !facts.headline && facts.sections.length === 0) {
    throw new UserFacingError(
      "We opened that page but found no title, description or headings to work from. It may only show its content inside a browser.",
      422
    );
  }
  const prompts = websitePrompts(site);
  const written = await writeWithModel(prompts.brief);
  const notes: string[] = [];
  if (facts.needsScripts) {
    notes.push("This page draws most of its content in the browser, so we could only read part of it. Add what's missing yourself.");
  }
  if (site.keptOut) {
    notes.push("This site asks automatic readers to stay off its other pages, so we read only this one.");
  }
  if (!isHomePage(facts.url)) {
    notes.push("We read just this page. Paste the site's first page to cover more of it.");
  }
  if (facts.truncated) {
    notes.push("This page is very long, so we read only the first part.");
  }
  return {
    kind: "website",
    name: websiteName(facts),
    pages: [
      { url: facts.url, label: isHomePage(facts.url) ? "First page" : "This page" },
      ...site.pages.map((page) => ({ url: page.url, label: page.label })),
    ],
    quick: written ?? prompts.quick,
    brief: prompts.brief,
    writtenBy: written ? "ai" : "template",
    notes,
  };
}

export async function generatePrompt(input: ParsedInput): Promise<PromptResult> {
  const key = cacheKey(input);
  const cached = cache.get(key);
  if (cached && cached.expires > Date.now()) return cached.result;

  const running = inFlight.get(key);
  if (running) return running;

  const work = (
    input.kind === "repo"
      ? fromRepository(input.owner, input.repo)
      : fromWebsite(input.url, input.schemeGuessed)
  )
    .then((result) => {
      cache.delete(key);
      if (cache.size >= CACHE_ENTRIES) cache.delete(cache.keys().next().value!);
      cache.set(key, { result, expires: Date.now() + CACHE_MS });
      return result;
    })
    .finally(() => inFlight.delete(key));
  inFlight.set(key, work);
  return work;
}
