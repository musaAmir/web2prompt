/**
 * A small HTML tokenizer. It reads each character once, so a hostile page
 * can't make it slow, and it never runs or loads anything from the page.
 */

export type HtmlToken =
  | { type: "open"; name: string; attrs: Map<string, string>; closed: boolean }
  | { type: "close"; name: string }
  | { type: "text"; text: string };

const RAW_TEXT = new Set(["script", "style", "textarea", "title", "xmp"]);
const MAX_ATTRS = 64;

const isSpace = (c: string) =>
  c === " " || c === "\n" || c === "\t" || c === "\r" || c === "\f";
const isLetter = (c: string | undefined) => c !== undefined && /[a-zA-Z]/.test(c);

export function* tokenizeHtml(html: string): Generator<HtmlToken> {
  const end = html.length;
  let i = 0;

  while (i < end) {
    const lt = html.indexOf("<", i);
    if (lt === -1) {
      yield { type: "text", text: html.slice(i) };
      return;
    }
    if (lt > i) yield { type: "text", text: html.slice(i, lt) };

    if (html.startsWith("<!--", lt)) {
      const close = html.indexOf("-->", lt + 4);
      if (close === -1) return;
      i = close + 3;
      continue;
    }
    const next = html[lt + 1];
    if (next === "!" || next === "?" || (next === "/" && !isLetter(html[lt + 2]))) {
      const close = html.indexOf(">", lt);
      if (close === -1) return;
      i = close + 1;
      continue;
    }
    if (next === "/") {
      const close = html.indexOf(">", lt);
      if (close === -1) return;
      const name = html.slice(lt + 2, close).split(/[\s/]/, 1)[0].toLowerCase();
      yield { type: "close", name };
      i = close + 1;
      continue;
    }
    if (!isLetter(next)) {
      yield { type: "text", text: "<" };
      i = lt + 1;
      continue;
    }

    let p = lt + 1;
    while (p < end && !isSpace(html[p]) && html[p] !== ">" && html[p] !== "/") p++;
    const name = html.slice(lt + 1, p).toLowerCase();
    const attrs = new Map<string, string>();
    let closed = false;

    while (p < end && html[p] !== ">") {
      if (isSpace(html[p]) || html[p] === "/") {
        closed = html[p] === "/";
        p++;
        continue;
      }
      closed = false;
      const nameStart = p++;
      while (
        p < end && !isSpace(html[p]) &&
        html[p] !== "=" && html[p] !== ">" && html[p] !== "/"
      ) p++;
      const attr = html.slice(nameStart, p).toLowerCase();
      let q = p;
      while (q < end && isSpace(html[q])) q++;
      let value = "";
      if (html[q] === "=") {
        q++;
        while (q < end && isSpace(html[q])) q++;
        const quote = html[q];
        if (quote === '"' || quote === "'") {
          const close = html.indexOf(quote, q + 1);
          if (close === -1) return;
          value = html.slice(q + 1, close);
          p = close + 1;
        } else {
          p = q;
          while (p < end && !isSpace(html[p]) && html[p] !== ">") p++;
          value = html.slice(q, p);
        }
      } else {
        p = q;
      }
      if (attrs.size < MAX_ATTRS && !attrs.has(attr)) attrs.set(attr, value);
    }
    if (p >= end) return;
    i = p + 1;
    yield { type: "open", name, attrs, closed };

    if (RAW_TEXT.has(name)) {
      const closer = new RegExp(`</${name}[\\s/>]`, "gi");
      closer.lastIndex = i;
      const found = closer.exec(html);
      const stop = found ? found.index : end;
      if (stop > i) yield { type: "text", text: html.slice(i, stop) };
      i = stop;
    }
  }
}
