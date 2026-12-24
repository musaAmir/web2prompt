/** Works out what the visitor pasted: a GitHub repository or a website. */

const OWNER = /^[a-z0-9][a-z0-9_-]{0,38}$/i;
const REPO = /^[a-z0-9._-]{1,100}$/i;
const MAX_INPUT_LENGTH = 2048;

/** First path segments on github.com that are pages, not accounts. */
const GITHUB_PAGES = new Set([
  "about", "apps", "collections", "contact", "customer-stories", "enterprise",
  "events", "explore", "features", "issues", "login", "marketplace",
  "notifications", "orgs", "pricing", "pulls", "readme", "resources", "search",
  "security", "settings", "site", "solutions", "sponsors", "topics", "trending",
  "users",
]);

export type ParsedInput =
  | { kind: "repo"; owner: string; repo: string }
  | { kind: "website"; url: string; schemeGuessed: boolean };

export type ParseResult =
  | { ok: true; input: ParsedInput }
  | { ok: false; error: string };

const fail = (error: string): ParseResult => ({ ok: false, error });

/** Strip a trailing `.git`, which clone addresses include. */
export function normalizeRepoSegment(repo: string): string {
  return repo.trim().replace(/\.git$/i, "");
}

export function isValidGitHubRepoPath(owner: string, repo: string): boolean {
  const name = normalizeRepoSegment(repo);
  return OWNER.test(owner) && REPO.test(name) && name !== "." && name !== "..";
}

function repoResult(owner: string, repo: string): ParseResult {
  if (!isValidGitHubRepoPath(owner, repo)) {
    return fail(
      "That doesn't look like a GitHub repository. Use a link like https://github.com/owner/repo, or just owner/repo."
    );
  }
  return {
    ok: true,
    input: { kind: "repo", owner, repo: normalizeRepoSegment(repo) },
  };
}

export function parseInput(raw: string): ParseResult {
  const text = raw.trim();
  if (!text) return fail("Paste a website address or a GitHub repository first.");
  if (text.length > MAX_INPUT_LENGTH) return fail("That address is too long.");
  if (/\s/.test(text)) {
    return fail("Paste one address at a time, without spaces.");
  }

  const ssh = /^(?:ssh:\/\/)?git@github\.com[:/]([^/]+)\/([^/]+?)\/?$/i.exec(text);
  if (ssh) return repoResult(ssh[1], ssh[2]);

  const scheme = /^([a-z][a-z0-9+.-]*):\/\//i.exec(text)?.[1].toLowerCase();
  if (scheme && scheme !== "http" && scheme !== "https") {
    return fail("Only http and https addresses work here.");
  }

  // GitHub account names can't contain a dot, so "a/b" is a repository
  // and "a.com/b" is a website.
  if (!scheme && !text.startsWith("/")) {
    const parts = text.split("/").filter(Boolean);
    if (parts.length === 2 && !/[.:@?#]/.test(parts[0])) {
      return repoResult(parts[0], parts[1]);
    }
  }

  let url: URL;
  try {
    url = new URL(scheme ? text : `https://${text}`);
  } catch {
    return fail(
      "That address doesn't look right. Try something like example.com or owner/repo."
    );
  }
  if (url.username || url.password) {
    return fail("Remove the user name and password from the address first.");
  }

  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  if (host === "github.com") {
    const [owner, repo] = url.pathname.split("/").filter(Boolean);
    if (owner && !GITHUB_PAGES.has(owner.toLowerCase())) {
      if (!repo) {
        return fail(
          "That's a GitHub profile. Add a repository name, like owner/repo."
        );
      }
      return repoResult(owner, repo);
    }
  }

  if (!url.hostname.includes(".") && !url.hostname.startsWith("[")) {
    return fail(
      "That address doesn't look complete. Try something like example.com or owner/repo."
    );
  }

  url.hash = "";
  return {
    ok: true,
    input: { kind: "website", url: url.href, schemeGuessed: !scheme },
  };
}

/** The address in our own site that opens this result again. */
export function sharePath(input: ParsedInput): string {
  return input.kind === "repo"
    ? `/${encodeURIComponent(input.owner)}/${encodeURIComponent(input.repo)}`
    : `/?url=${encodeURIComponent(input.url)}`;
}
