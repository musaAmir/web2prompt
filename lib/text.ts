/** Small helpers for turning untrusted page text into short, clean strings. */

const NAMED: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", copy: "©",
  reg: "®", trade: "™", hellip: "…", mdash: "—", ndash: "–", lsquo: "‘",
  rsquo: "’", ldquo: "“", rdquo: "”", bull: "•", middot: "·", laquo: "«",
  raquo: "»", rarr: "→", larr: "←", times: "×", deg: "°", euro: "€",
  pound: "£", aring: "å", auml: "ä", ouml: "ö", Aring: "Å", Auml: "Ä",
  Ouml: "Ö", eacute: "é", egrave: "è", uuml: "ü", Uuml: "Ü", szlig: "ß",
  ccedil: "ç", ntilde: "ñ", oslash: "ø", Oslash: "Ø", aelig: "æ", shy: "",
};

export function decodeEntities(text: string): string {
  return text.replace(
    /&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([a-zA-Z]{2,8}));?/g,
    (match, dec?: string, hex?: string, name?: string) => {
      if (name) return Object.hasOwn(NAMED, name) ? NAMED[name] : match;
      const code = dec ? parseInt(dec, 10) : parseInt(hex ?? "", 16);
      return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)
        ? String.fromCodePoint(code)
        : "";
    }
  );
}

/**
 * Characters a reader can't see: control, zero-width, text direction and tag
 * characters. They can hide words from the visitor that a coding agent reads.
 */
const INVISIBLE =
  /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b\u200e\u200f\u202a-\u202e\u2060-\u206f\u3164\ufeff\uffa0\ufff0-\ufffb\u{e0000}-\u{e0fff}]/gu;

export function removeInvisible(text: string): string {
  return text.replace(INVISIBLE, "");
}

/** One line of visible text, cut at a word when longer than `max`. */
export function clean(text: string, max = 200): string {
  const line = removeInvisible(text).replace(/\s+/g, " ").trim();
  if (line.length <= max) return line;
  const cut = line.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  const kept = space > max * 0.6 ? cut.slice(0, space) : cut;
  return `${kept.replace(/[\s,;:.–—-]+$/, "").replace(/[\ud800-\udbff]$/, "")}…`;
}

/** Keeps the first of each text, ignoring case, up to `max` entries. */
export function unique(texts: Iterable<string>, max: number): string[] {
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const text of texts) {
    const key = text.toLowerCase();
    if (!text || seen.has(key)) continue;
    seen.add(key);
    kept.push(text);
    if (kept.length === max) break;
  }
  return kept;
}

/** "a", "a and b", "a, b and c" */
export function joinWords(words: string[]): string {
  if (words.length < 2) return words[0] ?? "";
  return `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}

/** Ends a phrase with a full stop unless it already ends a sentence. */
export function sentence(text: string): string {
  return /[.!?…]["”’)]?$/.test(text) ? text : `${text}.`;
}

/** The first sentence, without its full stop, for use as a short label. */
export function firstSentence(text: string): string {
  const end = /[.!?](?=\s+\p{Lu})/u.exec(text);
  const start = end && end.index >= 5 ? text.slice(0, end.index + 1) : text;
  return start.replace(/(?<!\.)\.$/, "");
}
