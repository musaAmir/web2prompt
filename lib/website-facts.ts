/** Reads what a web page is made of from its HTML and CSS. */
import { tokenizeHtml } from "./html-tokens.ts";
import type { PageLink } from "./pick-pages.ts";
import { clean, decodeEntities, unique } from "./text.ts";

export interface PageSection {
  heading: string;
  text: string;
  items: string[];
  actions: string[];
}

export interface PageForm {
  fields: string[];
  submit: string;
}

export interface WebsiteFacts {
  url: string;
  title: string;
  siteName: string;
  description: string;
  language: string;
  headline: string;
  intro: string;
  sections: PageSection[];
  navigation: string[];
  footer: string[];
  actions: string[];
  /** The button that visitors are most meant to press. */
  mainAction: string;
  forms: PageForm[];
  images: number;
  videos: number;
  technology: string[];
  colors: string[];
  fonts: string[];
  /** The page holds almost no text until its scripts run in a browser. */
  needsScripts: boolean;
  truncated: boolean;
}

interface Block {
  level: number;
  heading: string;
  text: string;
  items: string[];
  actions: string[];
}

interface OpenElement {
  name: string;
  /** Text here is not for readers, or was hidden from them. */
  skip: boolean;
  nav: boolean;
  footer: boolean;
  form: FormDraft | null;
  collect: ((text: string) => void) | null;
  buffer: string;
  label: string;
}

interface FieldDraft {
  id: string;
  fallback: string;
  wrapper: OpenElement | null;
  wrapperText: string;
}

interface FormDraft {
  fields: FieldDraft[];
  submit: string;
}

const VOID = new Set([
  "area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta",
  "param", "source", "track", "wbr",
]);
const NOT_SHOWN = new Set([
  "script", "style", "template", "noscript", "svg", "math", "iframe", "object",
  "canvas", "textarea", "select", "datalist",
  // Footnote numbers would read as part of the word before them.
  "sup",
]);
const BLOCKS = new Set([
  "address", "article", "aside", "blockquote", "div", "dl", "fieldset",
  "figure", "footer", "form", "h1", "h2", "h3", "h4", "h5", "h6", "header",
  "hr", "main", "nav", "ol", "p", "pre", "section", "table", "ul",
]);
/** Elements whose end tag is often left out, and what they can't cross. */
const AUTO_CLOSE: Record<string, { closes: string[]; within: string[] }> = {
  li: { closes: ["li"], within: ["ul", "ol", "menu"] },
  dt: { closes: ["dt", "dd"], within: ["dl"] },
  dd: { closes: ["dt", "dd"], within: ["dl"] },
  tr: { closes: ["tr"], within: ["table"] },
  td: { closes: ["td", "th"], within: ["tr", "table"] },
  th: { closes: ["td", "th"], within: ["tr", "table"] },
};
const MAX_DEPTH = 256;
const MAX_BLOCKS = 80;
const MAX_LINKS = 60;
const MAX_PAGE_LINKS = 300;
const TEXT_LIMIT = 600;

const HIDDEN_STYLE =
  /display\s*:\s*none|visibility\s*:\s*hidden|opacity\s*:\s*0(?:\.0*)?\s*(?:;|!|$)|font-size\s*:\s*0(?:px|em|rem|%)?\s*(?:;|!|$)/i;
const HIDDEN_CLASS =
  /(?:^|\s)(?:sr-only|visually-hidden|visuallyhidden|screen-reader-text|skip-link|skip-to-content)(?:\s|$)/i;
const COOKIE_BANNER = /cookie|consent|onetrust|gdpr/i;
const BUTTON_CLASS = /(?:^|[\s_-])(?:btn|button|cta)(?:$|[\s_-])/i;

/** Buttons that steer the page itself, such as slides and menus. */
const PAGE_CONTROL =
  /^(?:previous|prev|next|close|open|menu|play|pause|mute|unmute|toggle|show|hide|scroll|skip|slide|go to slide|föregående|nästa|stäng|öppna|meny|visa|dölj)(?:\s|$)/i;
const CALL_TO_ACTION =
  /^(?:get|start|try|sign up|create|book|buy|order|shop|download|join|subscribe|request|donate|kom igång|starta|prova|testa|skapa|boka|köp|beställ|ladda|gå med|bli)(?:\s|$)/i;

const TECHNOLOGY: Array<[RegExp, string]> = [
  [/\/_next\/static\//, "Next.js"],
  [/\/_nuxt\//, "Nuxt"],
  [/\/_astro\//, "Astro"],
  [/\/_app\/immutable\//, "SvelteKit"],
  [/\/wp-(?:content|includes)\//, "WordPress"],
  [/cdn\.shopify\.com|\/cdn\/shop\//, "Shopify"],
  [/static\.squarespace\.com|squarespace-cdn/, "Squarespace"],
  [/static\.wixstatic\.com|parastorage\.com/, "Wix"],
  [/website-files\.com|webflow\.com/, "Webflow"],
  [/framerusercontent\.com/, "Framer"],
  [/bootstrap(?:\.min|\.bundle)?[.\w-]*\.(?:css|js)/, "Bootstrap"],
  [/cdn\.tailwindcss\.com|tailwind(?:\.min)?\.css/, "Tailwind CSS"],
  [/jquery[.\w-]*\.js/, "jQuery"],
  [/js\.stripe\.com/, "Stripe payments"],
  [/maps\.google(?:apis)?\.com/, "Google Maps"],
];

function isHidden(name: string, attrs: Map<string, string>): boolean {
  if (NOT_SHOWN.has(name)) return true;
  if (name === "html" || name === "body" || name === "main") return false;
  return (
    attrs.has("hidden") ||
    attrs.get("aria-hidden")?.toLowerCase() === "true" ||
    (name === "dialog" && !attrs.has("open")) ||
    HIDDEN_STYLE.test(attrs.get("style") ?? "") ||
    HIDDEN_CLASS.test(attrs.get("class") ?? "") ||
    COOKIE_BANNER.test(`${attrs.get("id") ?? ""} ${attrs.get("class") ?? ""}`)
  );
}

export interface HtmlReading {
  facts: WebsiteFacts;
  stylesheets: string[];
  /** CSS that was written into the page itself. */
  inlineCss: string;
  /** Links that a visitor can see, with the address they lead to. */
  links: PageLink[];
}

export function readHtml(
  html: string,
  url: string,
  truncated = false
): HtmlReading {
  const meta = new Map<string, string>();
  const labels = new Map<string, string>();
  const navigation: string[] = [];
  const footer: string[] = [];
  const linkActions: string[] = [];
  const buttonActions: string[] = [];
  const technology = new Set<string>();
  const stylesheets: string[] = [];
  const links: PageLink[] = [];
  const forms: FormDraft[] = [];
  const looseFields: FormDraft = { fields: [], submit: "" };
  const blocks: Block[] = [{ level: 0, heading: "", text: "", items: [], actions: [] }];
  const stack: OpenElement[] = [];
  let inlineCss = "";
  let pageTitle = "";
  let language = "";
  let images = 0;
  let videos = 0;
  let scripts = 0;
  let textLength = 0;
  let base = url;

  const block = () => blocks[blocks.length - 1];
  const top = (): OpenElement | undefined => stack[stack.length - 1];

  const noteTechnology = (address: string) => {
    for (const [pattern, label] of TECHNOLOGY) {
      if (pattern.test(address)) technology.add(label);
    }
  };

  const closeTop = () => {
    const element = stack.pop();
    if (!element?.collect) return;
    const text = clean(decodeEntities(element.buffer), TEXT_LIMIT);
    element.collect(text || element.label);
  };

  const closeUntil = (index: number) => {
    while (stack.length > index) closeTop();
  };

  const addAction = (text: string, inChrome: boolean, isLink = false) => {
    if (text.length > 60 || !/\p{L}{2}/u.test(text) || PAGE_CONTROL.test(text)) return;
    const actions = isLink ? linkActions : buttonActions;
    if (actions.length < MAX_LINKS) actions.push(text);
    if (!inChrome && block().actions.length < 6) block().actions.push(text);
  };

  const leadsHome = (href: string) => {
    if (href.startsWith("#") || !URL.canParse(href, url)) return false;
    const target = new URL(href, url);
    return target.origin === new URL(url).origin && target.pathname === "/" && !target.hash;
  };

  /** What to do with the text of an element once it ends. */
  const collectorFor = (
    name: string,
    attrs: Map<string, string>,
    place: Pick<OpenElement, "nav" | "footer" | "form">
  ): OpenElement["collect"] => {
    const inChrome = place.nav || place.footer;
    if (/^h[1-6]$/.test(name) && !inChrome) {
      return (text) => {
        if (text && blocks.length < MAX_BLOCKS) {
          blocks.push({
            level: Number(name[1]),
            heading: clean(text, 120),
            text: "",
            items: [],
            actions: [],
          });
        }
      };
    }
    if (name === "button" || (name === "a" && attrs.get("role") === "button")) {
      return (text) => {
        const type = attrs.get("type")?.toLowerCase();
        if (place.form && type !== "button" && !place.form.submit) {
          place.form.submit = clean(text, 60);
        } else {
          addAction(text, inChrome);
        }
      };
    }
    if (name === "a" && attrs.has("href")) {
      const href = decodeEntities(attrs.get("href")!).trim();
      return (text) => {
        if (links.length < MAX_PAGE_LINKS && href && URL.canParse(href, base)) {
          links.push({
            url: new URL(href, base).href,
            text: clean(text, 60),
            place: place.nav ? "menu" : place.footer ? "footer" : "content",
          });
        }
        if (!text || text.length > 60) return;
        // The logo links home, and its text is the site's name.
        if (place.nav && leadsHome(attrs.get("href")!) && !/^(?:home|hem|start)$/i.test(text)) return;
        if (/^(?:navigate|go|back) to\b/i.test(text)) return;
        if (place.nav && text.length <= 40 && navigation.length < MAX_LINKS) navigation.push(text);
        else if (place.footer && footer.length < MAX_LINKS) footer.push(text);
        else if (BUTTON_CLASS.test(attrs.get("class") ?? "")) addAction(text, false, true);
      };
    }
    if ((name === "p" || name === "blockquote") && !inChrome) {
      return (text) => {
        if (text.length > 20 && !block().text) block().text = text;
      };
    }
    if ((name === "li" || name === "dt" || name === "summary") && !inChrome) {
      return (text) => {
        if (text && block().items.length < 8) block().items.push(clean(text, 100));
      };
    }
    if (name === "label") {
      const target = attrs.get("for");
      return (text) => {
        if (target && text && labels.size < 100) labels.set(target, text);
      };
    }
    return null;
  };

  const addField = (name: string, attrs: Map<string, string>) => {
    const type = (attrs.get("type") ?? "text").toLowerCase();
    const parent = top();
    const inForm = parent?.form ?? null;
    if (name === "input") {
      if (type === "hidden" || type === "reset") return;
      if (type === "submit" || type === "image" || type === "button") {
        const text = clean(decodeEntities(attrs.get("value") ?? attrs.get("alt") ?? ""), 60);
        if (type !== "button" && inForm && !inForm.submit) inForm.submit = text || "Submit";
        else addAction(text, Boolean(parent?.nav || parent?.footer));
        return;
      }
    }
    // A lone switch, like "Billed yearly", changes the page and asks nothing.
    if (!inForm && /^(?:checkbox|radio|range)$/.test(type)) return;
    const form = inForm ?? looseFields;
    if (form.fields.length >= 20) return;
    const wrapper = stack.findLast((element) => element.name === "label") ?? null;
    const words =
      attrs.get("aria-label") || attrs.get("placeholder") ||
      (type === "search" ? "Search" : "") ||
      (attrs.get("name") ?? "").replace(/[_-]+/g, " ") ||
      (type === "text" ? "" : type);
    form.fields.push({
      id: attrs.get("id") ?? "",
      fallback: clean(decodeEntities(words), 60),
      wrapper,
      wrapperText: "",
    });
    if (wrapper && !wrapper.collect) wrapper.collect = () => {};
    if (wrapper?.collect) {
      const field = form.fields[form.fields.length - 1];
      const earlier = wrapper.collect;
      wrapper.collect = (text) => {
        field.wrapperText = clean(text, 60);
        earlier(text);
      };
    }
  };

  let afterClose = false;
  let betweenSiblings = false;
  for (const token of tokenizeHtml(html)) {
    if (token.type === "text") {
      const joined = betweenSiblings;
      afterClose = betweenSiblings = false;
      const parent = top();
      if (parent?.name === "style") {
        if (inlineCss.length < 400_000) inlineCss += `${token.text}\n`;
        continue;
      }
      if (parent?.name === "title") {
        if (!pageTitle && !parent.skip) pageTitle = clean(decodeEntities(token.text), 160);
        continue;
      }
      if (!parent || parent.skip) continue;
      textLength += token.text.trim().length;
      for (const element of stack) {
        if (element.collect && element.buffer.length < TEXT_LIMIT * 4) {
          // "<b>Pricing</b><i>See plans</i>" is styled apart but has no space.
          const edge = joined ? /[\p{Ll}\d.!?]$/u : /\p{Ll}[.!?]$/u;
          if (/^\p{Lu}/u.test(token.text) && edge.test(element.buffer.slice(-2))) {
            element.buffer += " ";
          }
          element.buffer += token.text.slice(0, TEXT_LIMIT * 4);
        }
      }
      continue;
    }

    if (token.type === "close") {
      afterClose = true;
      const index = stack.findLastIndex((element) => element.name === token.name);
      if (index !== -1) closeUntil(index);
      continue;
    }

    betweenSiblings ||= afterClose;
    const { name, attrs, closed } = token;
    if (BLOCKS.has(name)) {
      const open = stack.findLastIndex((element) => element.name === "p");
      if (open !== -1) closeUntil(open);
    }
    const rule = Object.hasOwn(AUTO_CLOSE, name) ? AUTO_CLOSE[name] : undefined;
    if (rule) {
      const open = stack.findLastIndex(
        (element) => rule.closes.includes(element.name) || rule.within.includes(element.name)
      );
      if (open !== -1 && rule.closes.includes(stack[open].name)) closeUntil(open);
    }

    const parent = top();
    const skip = Boolean(parent?.skip) || isHidden(name, attrs);

    // Words next to each other in different elements stay apart.
    if (BLOCKS.has(name) || name === "br" || name === "li" || name === "td") {
      for (const element of stack) if (element.collect) element.buffer += " ";
    }

    if (name === "html") language = clean(attrs.get("lang") ?? "", 20);
    if (name === "base" && attrs.get("href") && URL.canParse(attrs.get("href")!, url)) {
      base = new URL(attrs.get("href")!, url).href;
    }
    if (name === "meta") {
      const key = (attrs.get("name") ?? attrs.get("property") ?? "").toLowerCase();
      const value = clean(decodeEntities(attrs.get("content") ?? ""), 300);
      if (key && value && !meta.has(key) && meta.size < 100) meta.set(key, value);
    }
    if (name === "link") {
      const rel = (attrs.get("rel") ?? "").toLowerCase().split(/\s+/);
      const href = decodeEntities(attrs.get("href") ?? "");
      noteTechnology(href);
      if (rel.includes("stylesheet") && href && URL.canParse(href, base) && stylesheets.length < 20) {
        stylesheets.push(new URL(href, base).href);
      }
    }
    if (name === "script") {
      scripts++;
      noteTechnology(attrs.get("src") ?? "");
    }
    if (!skip && name === "img") {
      images++;
      const alt = attrs.get("alt");
      // A picture can be the only thing that names a link, button or heading.
      if (alt && parent?.collect && !parent.label) {
        parent.label = clean(decodeEntities(alt), 60);
      }
    }
    if (!skip && name === "video") videos++;
    if (name === "iframe" && /youtube|vimeo/.test(attrs.get("src") ?? "")) videos++;
    if (!parent?.skip && (name === "input" || name === "textarea" || name === "select")) {
      addField(name, attrs);
    }

    if (VOID.has(name) || closed || stack.length >= MAX_DEPTH) {
      // Raw text elements always have an end tag, even when written as <x/>.
      if (!closed || VOID.has(name) || !(name === "script" || name === "style" || name === "title")) {
        continue;
      }
    }

    const role = attrs.get("role")?.toLowerCase();
    let form = parent?.form ?? null;
    if (name === "form" && !skip) {
      form = { fields: [], submit: "" };
      if (forms.length < 12) forms.push(form);
    }
    const place = {
      nav: Boolean(parent?.nav) || name === "nav" || role === "navigation" || role === "menubar",
      footer:
        Boolean(parent?.footer) || role === "contentinfo" ||
        (name === "footer" && !stack.some((e) => e.name === "article" || e.name === "section")),
      form,
    };
    stack.push({
      name,
      skip,
      ...place,
      collect: skip ? null : collectorFor(name, attrs, place),
      buffer: "",
      label: clean(decodeEntities(attrs.get("aria-label") ?? ""), 60),
    });
  }
  closeUntil(0);

  const first = (...keys: string[]) => {
    for (const key of keys) if (meta.get(key)) return meta.get(key)!;
    return "";
  };
  const generator = first("generator").replace(/\s+v?\d[\w.-]*.*$/, "");
  if (generator && generator.length < 30 && !/^https?:/.test(generator)) {
    technology.add(generator);
  }

  const headlineIndex = blocks.findIndex((b) => b.level === 1);
  const opening = headlineIndex === -1 ? blocks[0] : blocks[headlineIndex];
  const host = new URL(url).hostname.replace(/^www\./, "");
  const actions = unique([...linkActions, ...buttonActions], 8);
  const title = pageTitle || first("og:title", "twitter:title");

  return {
    stylesheets,
    inlineCss,
    links,
    facts: {
      url,
      title,
      siteName: first("og:site_name", "application-name") || host,
      description: first("description", "og:description", "twitter:description"),
      language,
      headline: opening.heading,
      intro: opening.text || blocks[0].text,
      sections: groupSections(blocks, headlineIndex),
      navigation: unique(navigation, 14),
      footer: unique(footer, 14),
      actions,
      mainAction:
        [...linkActions, ...buttonActions].find((text) => CALL_TO_ACTION.test(text)) ??
        linkActions[0] ?? "",
      forms: [...forms, looseFields]
        .map((form) => finishForm(form, labels))
        .filter((form) => form.fields.length > 0)
        .slice(0, 5),
      images,
      videos,
      technology: unique(technology, 6),
      colors: [],
      fonts: [],
      needsScripts: textLength < 250 && scripts > 0,
      truncated,
    },
  };
}

function finishForm(form: FormDraft, labels: Map<string, string>): PageForm {
  const fields = form.fields.map((field) =>
    clean(labels.get(field.id) || field.wrapperText || field.fallback, 60)
      .replace(/\s*\*+$|:$/g, "")
  );
  return { fields: unique(fields, 12), submit: form.submit };
}

/** Smaller headings become points under the larger heading before them. */
function groupSections(blocks: Block[], headlineIndex: number): PageSection[] {
  const rest = blocks.filter((b, i) => i !== headlineIndex && b.level > 0);
  if (rest.length === 0) return [];
  const topLevel = Math.min(...rest.map((b) => b.level));
  const sections: PageSection[] = [];
  for (const b of rest) {
    const current = sections[sections.length - 1];
    if (b.level > topLevel && current) {
      current.items.push(b.heading);
      current.actions.push(...b.actions);
    } else {
      sections.push({
        heading: b.heading,
        text: clean(b.text, 220),
        items: [...b.items],
        actions: [...b.actions],
      });
    }
  }
  return sections.slice(0, 14).map((section) => {
    const items = unique(section.items, 8);
    return {
      ...section,
      items,
      actions: unique(section.actions.filter((action) => !items.includes(action)), 4),
    };
  });
}

const GENERIC_FONTS =
  /^(?:inherit|initial|unset|revert|serif|sans-serif|monospace|cursive|fantasy|system-ui|ui-[\w-]+|-apple-system|blinkmacsystemfont|segoe ui|emoji|math|none|normal|var\(.*)$/i;
const ICON_FONTS = /icon|awesome|symbol|emoji|glyph|swiper|dashicons|fallback|katex|mathjax/i;

function toHex(color: string): string {
  const hex = color.slice(1).toLowerCase();
  if (hex.length === 3 || hex.length === 4) {
    if (hex.length === 4 && hex[3] === "0") return "";
    return `#${hex[0]}${hex[0]}${hex[1]}${hex[1]}${hex[2]}${hex[2]}`;
  }
  if (hex.length === 8 && hex.endsWith("00")) return "";
  return hex.length === 6 || hex.length === 8 ? `#${hex.slice(0, 6)}` : "";
}

function mostUsed(counts: Map<string, number>, max: number): string[] {
  return [...counts].sort((a, b) => b[1] - a[1]).slice(0, max).map(([key]) => key);
}

/** The colors and fonts a page's CSS uses most. */
export function readCss(css: string): { colors: string[]; fonts: string[] } {
  const colors = new Map<string, number>();
  const add = (counts: Map<string, number>, key: string) => {
    if (key) counts.set(key, (counts.get(key) ?? 0) + 1);
  };
  for (const [match] of css.matchAll(/#[0-9a-f]{3,8}\b/gi)) add(colors, toHex(match));
  for (const [, r, g, b] of css.matchAll(
    /rgba?\(\s?(\d{1,3})(?:\s?,\s?|\s)(\d{1,3})(?:\s?,\s?|\s)(\d{1,3})/gi
  )) {
    const parts = [r, g, b].map(Number);
    if (parts.every((n) => n <= 255)) {
      add(colors, `#${parts.map((n) => n.toString(16).padStart(2, "0")).join("")}`);
    }
  }

  const fonts = new Map<string, number>();
  for (const [, value] of css.matchAll(/font-family\s?:\s?([^;{}]{1,300})/gi)) {
    const family = value
      .split(",")[0]
      .replace(/!important|["'\\]/gi, "")
      .trim()
      .replace(/^__(.+?)_[0-9a-f]{6}$/i, "$1")
      .replace(/_/g, " ")
      .replace(/[ -](?:var|variable|vf)$/i, "");
    if (!family || GENERIC_FONTS.test(family) || ICON_FONTS.test(family)) continue;
    if (/^[\w .+-]{2,40}$/.test(family)) add(fonts, family);
  }
  return { colors: mostUsed(colors, 6), fonts: mostUsed(fonts, 3) };
}
