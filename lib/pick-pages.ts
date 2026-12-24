/** Chooses which other pages of a site say the most about it. */
import { clean } from "./text.ts";

export interface PageLink {
  url: string;
  text: string;
  place: "menu" | "content" | "footer";
}

export interface PickedPage {
  url: string;
  label: string;
  /** No link named the page, so the label is only a guess from its address. */
  guessed: boolean;
}

/**
 * The kinds of page worth reading, most telling first. One page is read for
 * each kind, so that ten product pages don't push out the pricing.
 */
const KINDS: Array<{ kind: string; weight: number; words: RegExp }> = [
  { kind: "pricing", weight: 10, words: /^(?:pricing|prices?|plans?|priser|prislista|preise|tarifs?|precios)$/ },
  { kind: "features", weight: 9, words: /^(?:features?|functions?|platform|produkt|products?|produkter|funktioner|funktionen|produits?|productos?|tools?|verktyg|menu|meny|shop|store|butik)$/ },
  { kind: "services", weight: 8, words: /^(?:services?|solutions?|tjanster|losningar|leistungen|use-cases?|what-we-do|courses?|kurser|treatments?|behandlingar)$/ },
  { kind: "how", weight: 8, words: /^(?:how-it-works|how|sa-fungerar-det|sa-funkar-det|sa-gar-det-till|tour|demo)$/ },
  { kind: "work", weight: 7, words: /^(?:work|portfolio|projects?|projekt|cases?|case-studies|customers?|kunder|referenser|stories|gallery|galleri)$/ },
  { kind: "about", weight: 7, words: /^(?:about|about-us|om|om-oss|om-projektet|company|team|uber-uns|a-propos|nosotros|mission)$/ },
  { kind: "learn", weight: 5, words: /^(?:docs?|documentation|guides?|learn|resources|kunskapsbank|kunskapsbanken|analys|analyser|research|articles?|artiklar)$/ },
  { kind: "contact", weight: 5, words: /^(?:contact|contact-us|kontakt|kontakta-oss|book|booking|boka|locations?|hitta-hit)$/ },
  { kind: "faq", weight: 4, words: /^(?:faq|faqs|questions|help|support|hjalp|fragor-och-svar|vanliga-fragor)$/ },
  { kind: "news", weight: 3, words: /^(?:blog|blogg|news|nyheter|changelog|events?|evenemang|press|now)$/ },
];

/** Pages about an account or the law, and addresses that do something. */
const NOT_TELLING =
  /^(?:log-?in|log-?out|sign-?in|sign-?out|sign-?up|register|registrera|logga-(?:in|ut)|account|konto|mina-sidor|my-account|dashboard|auth|oauth|sso|cart|basket|varukorg|checkout|kassa|wishlist|unsubscribe|avregistrera|delete|remove|add|download|downloads|print|share|search|sok|privacy|privacy-policy|integritet|integritetspolicy|personuppgifter|gdpr|terms|terms-of-service|tos|villkor|anvandarvillkor|legal|imprint|impressum|cookies?|cookie-policy|kakor|security|status|sitemap|accessibility|tillganglighet|tillganglighetsredogorelse|careers?|jobs?|jobb|karriar|affiliates?|api|admin|wp-admin|wp-login|cdn-cgi|rss|feed|redirect|out|go)$/;

const LOCALES = new Set(
  "ar bg cs da de el en es et fi fr he hr hu id it ja ko lt lv ms nb nl no pl pt ro ru sk sl sr sv th tr uk vi zh".split(" ")
);
const VAGUE_LABEL =
  /^(?:read|learn|see|find out|discover|view|explore|more|here|läs|se|visa|mer|här|get started|kom igång|start)(?:\s|$)/i;

const segmentsOf = (url: URL) => url.pathname.split("/").filter(Boolean);

/** "sv", "en-us" and the like, when they come first in the address. */
function localeOf(segments: string[]): string {
  const first = segments[0]?.toLowerCase() ?? "";
  const match = /^([a-z]{2})(?:[-_][a-z]{2,4})?$/.exec(first);
  return match && LOCALES.has(match[1]) ? first : "";
}

/** A site's first page, also when it is under a language, like "/sv". */
export function isHomePage(address: string): boolean {
  const segments = segmentsOf(new URL(address));
  if (/^(?:index|default|home)\.\w{3,5}$/i.test(segments.at(-1) ?? "")) segments.pop();
  return segments.length === 0 || (segments.length === 1 && localeOf(segments) !== "");
}

const siteOf = (url: URL) => url.hostname.toLowerCase().replace(/^www\./, "");

/** The same page is often linked with and without a slash at the end. */
export function pageKey(address: string): string {
  const url = new URL(address);
  return `${siteOf(url)}${url.pathname.replace(/\/(?:index\.\w{3,5})?$/i, "").toLowerCase()}`;
}

export function isSameSite(a: string, b: string): boolean {
  const [first, second] = [new URL(a), new URL(b)];
  return siteOf(first) === siteOf(second) && first.port === second.port;
}

/** "/Så-fungerar det/" to "sa-fungerar-det", to compare with the word lists. */
function slug(text: string): string {
  let plain = text;
  try {
    plain = decodeURIComponent(text);
  } catch {
    // A stray % is just a character then.
  }
  return plain
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/\.(?:html?|php|aspx?)$/, "")
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-|-$/g, "");
}

/** False for sign-in pages and the like, also after a redirect. */
export function isTelling(address: string): boolean {
  return !segmentsOf(new URL(address)).some((part) => NOT_TELLING.test(slug(part)));
}

/** Short enough to be a page's name, and not a sentence or a "read more". */
function isName(text: string): boolean {
  return (
    text.length > 1 && text.length <= 30 && text.split(/\s+/).length <= 4 &&
    !/[?!…→:]/.test(text) && !VAGUE_LABEL.test(text)
  );
}

/** "how-it-works" to "How it works". */
function nameFromAddress(lastSegment: string): string {
  const words = slug(lastSegment).replace(/-/g, " ");
  return clean(words.charAt(0).toUpperCase() + words.slice(1), 40);
}

export function pickPages(links: PageLink[], start: string, max: number): PickedPage[] {
  const startLocale = localeOf(segmentsOf(new URL(start)));
  const startKey = pageKey(start);
  const candidates = new Map<string, PickedPage & { kind: string; score: number }>();

  // Menu links come first, so a page keeps the name that the menu gives it.
  const order = { menu: 0, content: 1, footer: 2 };
  for (const link of [...links].sort((a, b) => order[a.place] - order[b.place])) {
    if (!URL.canParse(link.url)) continue;
    const url = new URL(link.url);
    if (!/^https?:$/.test(url.protocol) || !isSameSite(link.url, start)) continue;
    // What comes after "?" can sort, track or do something; the page is the path.
    if (url.search || url.username || url.password) continue;

    const segments = segmentsOf(url);
    const locale = localeOf(segments);
    const rest = locale ? segments.slice(1) : segments;
    if (rest.length === 0 || rest.length > 3 || (locale && locale !== startLocale)) continue;
    const last = rest[rest.length - 1];
    if (/\.\w{2,5}$/.test(last) && !/\.(?:html?|php|aspx?)$/i.test(last)) continue;
    const slugs = rest.map(slug);
    if (slugs.some((part) => NOT_TELLING.test(part)) || NOT_TELLING.test(slug(link.text))) continue;

    const key = pageKey(link.url);
    if (key === startKey) continue;
    const earlier = candidates.get(key);
    if (earlier) {
      if (earlier.guessed && isName(link.text)) {
        earlier.label = link.text;
        earlier.guessed = false;
      }
      continue;
    }

    const names = [slugs[slugs.length - 1], slug(link.text)];
    const known = KINDS.find(({ words }) => names.some((name) => words.test(name)));
    // Under "/blog/some-post" the first part names what kind of page it is.
    const inside = KINDS.find(({ words }) => words.test(slugs[0]));
    const score =
      (known?.weight ?? (link.place === "menu" ? 4 : 1)) +
      (link.place === "menu" ? 3 : link.place === "content" ? 1 : 0) -
      (rest.length - 1) * 2;
    url.hash = "";
    const named = isName(link.text);
    candidates.set(key, {
      url: url.href,
      label: named ? link.text : nameFromAddress(last),
      guessed: !named,
      kind: known?.kind ?? inside?.kind ?? slugs[0],
      score,
    });
  }

  const kinds = new Set<string>();
  return [...candidates.values()]
    .sort((a, b) => b.score - a.score)
    .filter(({ kind }) => !kinds.has(kind) && kinds.add(kind))
    .slice(0, max)
    .map(({ url, label, guessed }) => ({
      url,
      label: label.charAt(0).toUpperCase() + label.slice(1),
      guessed,
    }));
}
