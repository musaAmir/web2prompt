/**
 * Reads the public facts about a GitHub repository.
 *
 * Without GITHUB_TOKEN, GitHub allows 60 API calls an hour for each server
 * address, and hosted servers share addresses. So this makes two API calls,
 * takes files from raw.githubusercontent.com, and still gives a result from
 * the files alone when the API says no.
 */
import { UserFacingError } from "./errors.ts";
import { readReadme, type ReadmeFacts } from "./readme.ts";
import { detectStack, type PackageJson } from "./stack.ts";
import { clean, removeInvisible } from "./text.ts";

const GITHUB_API = "https://api.github.com";
const GITHUB_RAW = "https://raw.githubusercontent.com";
const TIMEOUT_MS = 10_000;
const MAX_FILE_BYTES = 300_000;
const CACHE_SECONDS = 3600;

export interface RepoFacts {
  owner: string;
  repo: string;
  description: string;
  homepage: string;
  language: string;
  topics: string[];
  stack: string[];
  isCommandLineTool: boolean;
  files: string[];
  readme: string;
  readmeFacts: ReadmeFacts;
  /** GitHub's API was out of reach, so only the files were read. */
  filesOnly: boolean;
}

interface RepoResponse {
  name: string;
  owner: { login: string };
  private: boolean;
  description: string | null;
  homepage: string | null;
  language: string | null;
  topics?: string[];
}

interface ContentEntry {
  name: string;
  type: string;
}

class ApiUnavailable extends Error {}

const notFound = (owner: string, repo: string) =>
  new UserFacingError(
    `We couldn't find ${owner}/${repo} on GitHub. Check the spelling, and that the repository is public.`,
    404
  );

async function get(url: string, headers: Record<string, string>): Promise<Response> {
  try {
    return await fetch(url, {
      headers: { "User-Agent": "web2prompt", ...headers },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      // Next.js keeps the answer, so a popular repository costs one call an hour.
      next: { revalidate: CACHE_SECONDS },
    } as RequestInit);
  } catch {
    throw new UserFacingError("We couldn't reach GitHub. Try again in a moment.", 502);
  }
}

/** Returns null when GitHub has nothing at that path. */
async function getApi<T>(path: string): Promise<T | null> {
  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
  };
  const token = process.env.GITHUB_TOKEN?.trim();
  let res = await get(
    `${GITHUB_API}${path}`,
    token ? { ...headers, Authorization: `Bearer ${token}` } : headers
  );
  if (res.status === 401 && token) {
    console.error("GitHub refused GITHUB_TOKEN. Reading without it.");
    res = await get(`${GITHUB_API}${path}`, headers);
  }
  if (res.status === 404) return null;
  if (res.status === 451) {
    throw new UserFacingError("GitHub has blocked that repository.", 451);
  }
  if (!res.ok) throw new ApiUnavailable(`GitHub API answered ${res.status}`);
  return (await res.json()) as T;
}

/** The token is never sent here, so only public files can come back. */
async function getRawFile(owner: string, repo: string, name: string): Promise<string> {
  const res = await get(
    `${GITHUB_RAW}/${owner}/${repo}/HEAD/${encodeURIComponent(name)}`,
    {}
  );
  if (!res.ok || !res.body) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    chunks.push(chunk);
    size += chunk.length;
    if (size >= MAX_FILE_BYTES) break;
  }
  return Buffer.concat(chunks).subarray(0, MAX_FILE_BYTES).toString("utf8");
}

function parsePackageJson(text: string): PackageJson | null {
  try {
    const value: unknown = JSON.parse(text);
    return value && typeof value === "object" ? (value as PackageJson) : null;
  } catch {
    return null;
  }
}

export async function readRepository(owner: string, repo: string): Promise<RepoFacts> {
  let meta: RepoResponse | null = null;
  let entries: ContentEntry[] = [];
  let filesOnly = false;
  try {
    meta = await getApi<RepoResponse>(`/repos/${owner}/${repo}`);
    // A token may see private repositories. Visitors must not.
    if (!meta || meta.private) throw notFound(owner, repo);
    // An empty repository answers 404 here.
    const listing = await getApi<ContentEntry[]>(`/repos/${owner}/${repo}/contents/`);
    entries = Array.isArray(listing) ? listing : [];
  } catch (error) {
    if (!(error instanceof ApiUnavailable)) throw error;
    console.warn(error.message);
    filesOnly = true;
  }

  const names = entries.filter((e) => e.type !== "dir").map((e) => e.name);
  const readmeNames =
    names.length > 0
      ? names.filter((n) => /^readme(?:\.(?:md|markdown|mdx|rst|txt|adoc))?$/i.test(n)).slice(0, 1)
      : filesOnly
        ? ["README.md", "readme.md", "README.rst"]
        : [];
  const read = async (candidates: string[]) => {
    for (const name of candidates) {
      const text = await getRawFile(owner, repo, name);
      if (text) return text;
    }
    return "";
  };
  const wants = (name: string) => (filesOnly || names.includes(name) ? [name] : []);
  const [readmeText, packageText, pythonText] = await Promise.all([
    read(readmeNames),
    read(wants("package.json")),
    read([...wants("pyproject.toml"), ...wants("requirements.txt")].slice(0, 1)),
  ]);

  if (filesOnly && !readmeText && !packageText) {
    throw new UserFacingError(
      "GitHub is limiting how often we can look things up right now. Try again in an hour.",
      503
    );
  }

  const packageJson = parsePackageJson(packageText);
  const readme = removeInvisible(readmeText);
  return {
    owner: meta?.owner.login ?? owner,
    repo: meta?.name ?? repo,
    description: clean(
      meta?.description ||
        (typeof packageJson?.description === "string" ? packageJson.description : ""),
      300
    ),
    homepage: clean(meta?.homepage ?? "", 200),
    language: meta?.language ?? "",
    topics: (meta?.topics ?? []).slice(0, 10),
    stack: detectStack(packageJson, pythonText, names),
    isCommandLineTool: Boolean(packageJson?.bin),
    files: entries
      .map((e) => clean(e.name, 80) + (e.type === "dir" ? "/" : ""))
      .sort((a, b) => Number(b.endsWith("/")) - Number(a.endsWith("/")))
      .slice(0, 60),
    readme,
    readmeFacts: readReadme(readme),
    filesOnly,
  };
}
