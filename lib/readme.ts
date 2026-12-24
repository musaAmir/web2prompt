/** Pulls the useful parts out of a README without a Markdown library. */
import { clean, decodeEntities, unique } from "./text.ts";

export interface ReadmeFacts {
  summary: string;
  features: string[];
  headings: string[];
}

const FEATURE_HEADING =
  /\b(?:features?|highlights?|what (?:it|you) (?:does|can|get)|why|capabilities|funktioner)\b/i;

/** Markdown and HTML to the words a reader sees. */
function plain(markdown: string): string {
  return decodeEntities(
    markdown
      .replace(/!\[[^\]\n]{0,300}\]\([^)\n]{0,1000}\)/g, " ")
      .replace(/!\[[^\]\n]{0,300}\]\[[^\]\n]{0,300}\]/g, " ")
      .replace(/\[([^\]\n]{0,300})\]\([^)\n]{0,1000}\)/g, "$1")
      .replace(/\[([^\]\n]{0,300})\]\[[^\]\n]{0,300}\]/g, "$1")
      .replace(/<[^<>\n]{0,1000}>/g, " ")
      .replace(/(\*\*|__|~~|`)/g, "")
      .replace(/(^|\s)[*_]([^*_\n]{1,300})[*_](?=\W|$)/g, "$1$2")
      .replace(/:[a-z0-9_+-]{2,30}:/g, " ")
      .replace(/[\p{Extended_Pictographic}\u{fe0f}\u{1f3fb}-\u{1f3ff}]/gu, (c) =>
        "©®™".includes(c) ? c : " "
      )
  );
}

export function readReadme(readme: string): ReadmeFacts {
  const lines = readme
    .slice(0, 60_000)
    .replace(/<!--[\s\S]*?(?:-->|$)/g, "")
    .split(/\r?\n/);
  const headings: string[] = [];
  const features: string[] = [];
  let summary = "";
  let paragraph: string[] = [];
  let inCode = false;
  let inFeatures = false;
  let featureLevel = 0;

  const endParagraph = () => {
    const text = clean(paragraph.join(" "), 320);
    paragraph = [];
    // Badge rows and language switchers leave only a few stray words.
    if (!summary && text.length >= 40 && text.split(" ").length >= 6) summary = text;
  };

  const heading = (level: number, text: string) => {
    endParagraph();
    if (!text) return;
    if (inFeatures && level > featureLevel) {
      features.push(text);
      return;
    }
    inFeatures = level > 1 && FEATURE_HEADING.test(text);
    featureLevel = level;
    if (level > 1) headings.push(text);
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s{0,3}(?:```|~~~)/.test(line)) {
      inCode = !inCode;
      endParagraph();
      continue;
    }
    if (inCode) continue;

    const atx = /^\s{0,3}(#{1,6})\s+(.*)$/.exec(line);
    if (atx) {
      heading(atx[1].length, clean(plain(atx[2]).replace(/#+\s*$/, ""), 100));
      continue;
    }
    const next = lines[i + 1] ?? "";
    if (line.trim() && /^\s{0,3}(?:={3,}|-{3,})\s*$/.test(next) && !/^\s*[-*+|]/.test(line)) {
      heading(next.includes("=") ? 1 : 2, clean(plain(line), 100));
      i++;
      continue;
    }
    const bullet = /^\s{0,6}(?:[-*+]|\d{1,3}[.)])\s+(?:\[[ xX]\]\s+)?(.*)$/.exec(line);
    if (bullet) {
      endParagraph();
      const text = clean(plain(bullet[1]), 160);
      if (inFeatures && text.length > 2) features.push(text);
      continue;
    }
    if (!line.trim()) {
      endParagraph();
      continue;
    }
    if (/^\s*(?:\||>\s*\[!)/.test(line)) continue;
    paragraph.push(plain(line.replace(/^\s*>\s?/, "")));
  }
  endParagraph();

  return {
    summary,
    features: unique(features, 12),
    headings: unique(headings, 14),
  };
}
