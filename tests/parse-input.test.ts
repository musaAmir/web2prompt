import assert from "node:assert/strict";
import { test } from "node:test";
import { isValidGitHubRepoPath, parseInput, sharePath } from "../lib/parse-input.ts";

const repo = (owner: string, name: string) => ({
  ok: true,
  input: { kind: "repo", owner, repo: name },
});

test("reads every common way to write a repository", () => {
  for (const text of [
    "vercel/next.js",
    " vercel/next.js ",
    "github.com/vercel/next.js",
    "www.github.com/vercel/next.js/",
    "https://github.com/vercel/next.js",
    "http://github.com/vercel/next.js.git",
    "https://github.com/vercel/next.js/tree/canary/packages?tab=readme#top",
    "git@github.com:vercel/next.js.git",
    "ssh://git@github.com/vercel/next.js.git",
  ]) {
    assert.deepEqual(parseInput(text), repo("vercel", "next.js"), text);
  }
});

test("reads websites, with and without a scheme", () => {
  assert.deepEqual(parseInput("example.com"), {
    ok: true,
    input: { kind: "website", url: "https://example.com/", schemeGuessed: true },
  });
  assert.deepEqual(parseInput("example.com/pricing"), {
    ok: true,
    input: { kind: "website", url: "https://example.com/pricing", schemeGuessed: true },
  });
  assert.deepEqual(parseInput("http://example.com/a?b=1#c"), {
    ok: true,
    input: { kind: "website", url: "http://example.com/a?b=1", schemeGuessed: false },
  });
});

test("treats GitHub's own pages as websites", () => {
  const result = parseInput("https://github.com/features/actions");
  assert.equal(result.ok && result.input.kind, "website");
});

test("explains what is wrong with the rest", () => {
  for (const [text, message] of [
    ["", /Paste a website/],
    ["   ", /Paste a website/],
    ["two words", /without spaces/],
    ["ftp://example.com", /http and https/],
    ["javascript://example.com", /http and https/],
    ["https://github.com/vercel", /profile/],
    ["https://me:secret@example.com", /user name and password/],
    ["react", /doesn't look complete/],
    ["https://", /doesn't look right/],
    [`example.com/${"a".repeat(3000)}`, /too long/],
  ] as const) {
    const result = parseInput(text);
    assert.equal(result.ok, false, text);
    assert.match(result.ok ? "" : result.error, message);
  }
});

test("refuses names that would change the GitHub address we call", () => {
  for (const [owner, name] of [
    ["..", "user"],
    ["vercel", ".."],
    ["vercel", "."],
    ["vercel", ".git"],
    ["a?b", "c"],
    ["vercel", "a%2Fb"],
    ["vercel", "a b"],
    ["", "a"],
  ]) {
    assert.equal(isValidGitHubRepoPath(owner, name), false, `${owner}/${name}`);
  }
  assert.equal(parseInput("vercel/a?b").ok, false);
  assert.equal(parseInput("https://github.com/vercel/%2e%2e%2fuser").ok, false);
});

test("makes links that open the same result", () => {
  for (const text of ["vercel/next.js", "https://example.com/a?b=1&c=2"]) {
    const result = parseInput(text);
    assert.ok(result.ok);
    const url = new URL(sharePath(result.input), "https://web2prompt.test");
    const again = parseInput(url.searchParams.get("url") ?? url.pathname.slice(1));
    assert.ok(again.ok);
    assert.equal(sharePath(again.input), sharePath(result.input));
  }
});
