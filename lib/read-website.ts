/** Fetches a public web page and its main stylesheets, and reads the facts. */
import { UserFacingError } from "./errors.ts";
import { fetchPage, type AddressPolicy, type FetchedPage } from "./fetch-page.ts";
import { readCss, readHtml, type WebsiteFacts } from "./website-facts.ts";

const HTML_TYPES = ["text/html", "application/xhtml+xml"];
const MAX_HTML_BYTES = 1_500_000;
const MAX_CSS_BYTES = 400_000;
const PAGE_TIMEOUT_MS = 12_000;
const CSS_TIMEOUT_MS = 4_000;
const MAX_STYLESHEETS = 3;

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

export async function readWebsite(
  url: string,
  schemeGuessed = false,
  policy?: AddressPolicy
): Promise<WebsiteFacts> {
  const page = await getPage(url, schemeGuessed, policy);
  const { facts, stylesheets, inlineCss } = readHtml(
    decodeHtml(page),
    page.url,
    page.truncated
  );

  // The look is a bonus: a stylesheet that fails must not lose the page.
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
  return { ...facts, ...readCss([inlineCss, ...css].join("\n")) };
}
