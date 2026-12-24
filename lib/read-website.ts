/** Fetches a public web page, its look and the site's other main pages. */
import { UserFacingError } from "./errors.ts";
import { fetchPage, type AddressPolicy, type FetchedPage } from "./fetch-page.ts";
import { isHomePage, isSameSite, isTelling, pageKey, pickPages, type PageLink, type PickedPage } from "./pick-pages.ts";
import { readRobots } from "./robots.ts";
import { readCss, readHtml, type WebsiteFacts } from "./website-facts.ts";

const HTML_TYPES = ["text/html", "application/xhtml+xml"];
const MAX_HTML_BYTES = 1_500_000;
const MAX_CSS_BYTES = 400_000;
const PAGE_TIMEOUT_MS = 12_000;
const CSS_TIMEOUT_MS = 4_000;
const MAX_STYLESHEETS = 3;

/** On top of the first page. They are fetched at the same time. */
const MAX_MORE_PAGES = 4;
/** A few spare, for when robots.txt rules some out. */
const MAX_CANDIDATES = 8;
const MAX_MORE_BYTES = 800_000;
const MORE_TIMEOUT_MS = 5_000;
const MAX_ROBOTS_BYTES = 200_000;
const ROBOTS_TIMEOUT_MS = 2_000;

/** The page's own charset, from the header first and then from its meta tag. */
export function decodeHtml(page: Pick<FetchedPage, "body" | "contentType">): string {
  const { body, contentType } = page;
  const named = (text: string) => /charset\s?=\s?["']?([\w-]{2,40})/i.exec(text)?.[1];
  const charset =
    named(contentType) ?? named(body.subarray(0, 2048).toString("latin1")) ?? "utf-8";
  try {
    return new TextDecoder(charset).decode(body);
  } catch {
    return new TextDecoder().decode(body);
  }
}

async function getPage(
  url: string,
  schemeGuessed: boolean,
  policy?: AddressPolicy
): Promise<FetchedPage> {
  const options = {
    accept: "text/html,application/xhtml+xml",
    allowedTypes: HTML_TYPES,
    maxBytes: MAX_HTML_BYTES,
    timeoutMs: PAGE_TIMEOUT_MS,
    policy,
  };
  try {
    return await fetchPage(url, options);
  } catch (error) {
    // Nobody typed "https", so an older site without it still gets a try.
    const noConnection = error instanceof UserFacingError && error.status === 502;
    if (!schemeGuessed || !noConnection) throw error;
    try {
      return await fetchPage(url.replace(/^https:/, "http:"), options);
    } catch {
      throw error;
    }
  }
}

/** What another page of the site adds to the first one. */
export interface SitePage {
  url: string;
  label: string;
  facts: WebsiteFacts;
}

export interface Site {
  start: WebsiteFacts;
  pages: SitePage[];
  /** The site asks automatic readers to stay off the pages we wanted. */
  keptOut: boolean;
}

/** Whether the site's robots.txt lets us open an address on it. */
async function robotsFor(
  site: string,
  policy?: AddressPolicy
): Promise<(address: string) => boolean> {
  try {
    const { body } = await fetchPage(new URL("/robots.txt", site).href, {
      accept: "text/plain",
      allowedTypes: ["text/plain"],
      maxBytes: MAX_ROBOTS_BYTES,
      timeoutMs: ROBOTS_TIMEOUT_MS,
      policy,
    });
    const allowed = readRobots(body.toString("utf8"), "web2prompt");
    return (address) => allowed(new URL(address).pathname);
  } catch (error) {
    // No such file (404) or a page in its place (422) means no rules. When
    // the site can't answer, its rules are unknown, so we stay away.
    const noRules =
      error instanceof UserFacingError && (error.status === 404 || error.status === 422);
    return () => noRules;
  }
}

/** Reads one more page, or gives null when it adds nothing. */
async function readMore(
  { url, label, guessed }: PickedPage,
  start: WebsiteFacts,
  allowed: (address: string) => boolean,
  policy?: AddressPolicy
): Promise<SitePage | null> {
  try {
    const page = await fetchPage(url, {
      accept: "text/html,application/xhtml+xml",
      allowedTypes: HTML_TYPES,
      maxBytes: MAX_MORE_BYTES,
      timeoutMs: MORE_TIMEOUT_MS,
      policy,
    });
    // Another site, a sign-in page or the first page can answer instead.
    const moved = pageKey(page.url) !== pageKey(url);
    if (!isSameSite(page.url, start.url)) return null;
    if (moved && (isHomePage(page.url) || !isTelling(page.url) || !allowed(page.url))) return null;
    const { facts } = readHtml(decodeHtml(page), page.url, page.truncated);
    if (!facts.headline && facts.sections.length === 0) return null;
    const headline = facts.headline.replace(/\.$/, "");
    const better = guessed && headline.length > 1 && headline.length <= 30;
    return { url: page.url, label: better ? headline : label, facts };
  } catch {
    return null;
  }
}

async function readOthers(
  start: WebsiteFacts,
  links: PageLink[],
  policy?: AddressPolicy
): Promise<Pick<Site, "pages" | "keptOut">> {
  // Someone who pastes a page inside a site wants that page.
  const wanted = isHomePage(start.url) ? pickPages(links, start.url, MAX_CANDIDATES) : [];
  if (wanted.length === 0) return { pages: [], keptOut: false };

  const allowed = await robotsFor(start.url, policy);
  const open = wanted.filter(({ url }) => allowed(url)).slice(0, MAX_MORE_PAGES);
  const read = await Promise.all(open.map((page) => readMore(page, start, allowed, policy)));
  return {
    // Two addresses can lead to the same page.
    pages: read.filter(
      (page, i) =>
        page !== null &&
        read.findIndex((other) => other && pageKey(other.url) === pageKey(page.url)) === i
    ) as SitePage[],
    keptOut: open.length === 0,
  };
}

/** The colors and fonts, which are a bonus: a failed stylesheet is skipped. */
async function readLook(
  stylesheets: string[],
  inlineCss: string,
  policy?: AddressPolicy
): Promise<Pick<WebsiteFacts, "colors" | "fonts">> {
  const sheets = await Promise.allSettled(
    stylesheets.slice(0, MAX_STYLESHEETS).map((href) =>
      fetchPage(href, {
        accept: "text/css",
        allowedTypes: ["text/css"],
        maxBytes: MAX_CSS_BYTES,
        timeoutMs: CSS_TIMEOUT_MS,
        policy,
      })
    )
  );
  const css = sheets.map((sheet) =>
    sheet.status === "fulfilled" ? sheet.value.body.toString("utf8") : ""
  );
  return readCss([inlineCss, ...css].join("\n"));
}

export async function readWebsite(
  url: string,
  schemeGuessed = false,
  policy?: AddressPolicy
): Promise<Site> {
  const page = await getPage(url, schemeGuessed, policy);
  const { facts, stylesheets, inlineCss, links } = readHtml(
    decodeHtml(page),
    page.url,
    page.truncated
  );
  const [look, others] = await Promise.all([
    readLook(stylesheets, inlineCss, policy),
    readOthers(facts, links, policy),
  ]);
  return { start: { ...facts, ...look }, ...others };
}
