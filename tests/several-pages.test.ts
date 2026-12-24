import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, test } from "node:test";
import { websitePrompts } from "../lib/build-prompt.ts";
import type { AddressPolicy } from "../lib/fetch-page.ts";
import { isHomePage, pickPages, type PageLink } from "../lib/pick-pages.ts";
import { readWebsite } from "../lib/read-website.ts";
import { readRobots } from "../lib/robots.ts";

const links = (place: PageLink["place"], ...items: Array<[string, string]>): PageLink[] =>
  items.map(([path, text]) => ({ url: new URL(path, "https://acme.test/").href, text, place }));

const picked = (list: PageLink[], start = "https://acme.test/", max = 4) =>
  pickPages(list, start, max).map(({ url, label }) => [new URL(url).pathname, label]);

test("picks one page of each telling kind, best first", () => {
  assert.deepEqual(
    picked([
      ...links("footer", ["/about", "About Acme"], ["/pricing/", "Plans and pricing for all"]),
      ...links("menu", ["/product", "Product"], ["/pricing", "Pricing"], ["/blog", "Blog"], ["/features", "Features"]),
      ...links("content", ["/customers/hertz", "Read the story"], ["/blog/our-news", "Our news"]),
    ]),
    [["/pricing", "Pricing"], ["/product", "Product"], ["/about", "About Acme"], ["/blog", "Blog"]]
  );
});

test("names a page by its shortest clear link, not by a sentence", () => {
  assert.deepEqual(
    picked([
      ...links("menu", ["/pricing", "Want an account? Sign up free"], ["/pricing", "Pricing & trial"]),
      ...links("content", ["/how-it-works", "Read more"]),
    ]),
    [["/pricing", "Pricing & trial"], ["/how-it-works", "How it works"]]
  );
});

test("understands Swedish names and menu pages it doesn't know", () => {
  assert.deepEqual(
    picked(
      links("menu", ["/s%C3%A5-fungerar-det", "Så fungerar det"], ["/rantor", "Räntor"], ["/kontakt", "Kontakt"], ["/priser.html", "Priser"])
    ),
    [["/priser.html", "Priser"], ["/s%C3%A5-fungerar-det", "Så fungerar det"], ["/kontakt", "Kontakt"], ["/rantor", "Räntor"]]
  );
});

test("leaves out other sites, accounts, legal pages, files and actions", () => {
  assert.deepEqual(
    picked([
      ...links(
        "menu",
        ["https://other.test/pricing", "Pricing"], ["https://docs.acme.test/guide", "Docs"],
        ["mailto:hi@acme.test", "Contact"], ["/login", "Log in"], ["/logga-in", "Logga in"],
        ["/auth/start", "Start"], ["/go", "Sign up"], ["/privacy-policy", "Privacy"], ["/villkor", "Villkor"],
        ["/menu.pdf", "Menu"], ["/shop?add=12", "Shop"], ["/#pricing", "Pricing"], ["/", "Home"],
        ["/de/preise", "Preise"], ["/de", "Deutsch"], ["/a/b/c/d", "Deep"], ["/cart/remove/3", "Remove"]
      ),
    ]),
    []
  );
});

test("stays in the language of the first page", () => {
  assert.deepEqual(
    picked(links("menu", ["/sv/priser", "Priser"], ["/en/pricing", "Pricing"], ["/sv", "Hem"]), "https://www.acme.test/sv/"),
    [["/sv/priser", "Priser"]]
  );
});

test("knows a first page from a page inside the site", () => {
  for (const path of ["/", "/index.html", "/sv", "/en-us/", "/?ref=a"]) {
    assert.equal(isHomePage(`https://acme.test${path}`), true, path);
  }
  for (const path of ["/pricing", "/sv/priser", "/ai"]) {
    assert.equal(isHomePage(`https://acme.test${path}`), false, path);
  }
});

test("follows robots.txt", () => {
  const allowed = readRobots(
    `# hello
User-agent: OtherBot
Disallow: /

User-agent: *
Disallow: /private
Allow: /private/open
Disallow: /*/draft$
Disallow:`,
    "web2prompt"
  );
  assert.equal(allowed("/pricing"), true);
  assert.equal(allowed("/private/x"), false);
  assert.equal(allowed("/private/open/x"), true);
  assert.equal(allowed("/a/draft"), false);
  assert.equal(allowed("/a/drafts"), true);

  const own = readRobots("User-agent: *\nDisallow: /\n\nUser-agent: Web2Prompt\nDisallow: /no", "web2prompt");
  assert.equal(own("/yes"), true);
  assert.equal(own("/no"), false);
  assert.equal(readRobots("", "web2prompt")("/any"), true);
});

test("a hostile robots.txt stays fast", () => {
  const started = performance.now();
  const allowed = readRobots(`User-agent: *\nDisallow: /${"*a".repeat(90_000)}$`, "web2prompt");
  allowed(`/${"a".repeat(2000)}`);
  assert.ok(performance.now() - started < 1000);
});

// A small site on this machine.
let server: http.Server;
let origin = "";
let robots: { status: number; body: string };
let hits: string[] = [];
const policy: AddressPolicy = {
  hostname: () => true,
  address: (address) => address === "127.0.0.1" || address === "::1",
  port: () => true,
};
const page = (body: string) =>
  `<nav><a href="/">Acme</a><a href="/pricing">Pricing</a><a href="/about">About</a>
   <a href="/kom-i-gang">Read more about how to start</a><a href="/tour">Tour</a><a href="/customers">Customers</a></nav>${body}
   <h2>Ready to start?</h2>`;
const SITE: Record<string, string> = {
  "/": page("<h1>Plan your week</h1><h2>Boards</h2>"),
  "/pricing": page(`<h1>Simple prices</h1><p>Pay for what your team really uses.</p><h2>Team plan</h2>
    <label><input type="checkbox"> Billed yearly</label>
    <form><input name="email" aria-label="Work email"><button>Ask for a quote</button></form>`),
  "/about-us": page("<h1>We are Acme</h1><h2>Our story</h2>"),
  "/kom-i-gang": page("<h1>Kom i gång.</h1><h2>Första steget</h2>"),
  "/login": page("<h1>Log in</h1>"),
};

before(async () => {
  server = http.createServer((req, res) => {
    const url = req.url ?? "";
    hits.push(url);
    if (url === "/robots.txt") {
      return res.writeHead(robots.status, { "content-type": "text/plain" }).end(robots.body);
    }
    if (url === "/about") return res.writeHead(301, { location: "/about-us" }).end();
    if (url === "/customers") return res.writeHead(302, { location: "/login" }).end();
    const body = SITE[url];
    res.writeHead(body ? 200 : 404, { "content-type": "text/html" }).end(body ?? "missing");
  });
  await new Promise<void>((resolve) => server.listen(0, "localhost", resolve));
  origin = `http://localhost:${(server.address() as AddressInfo).port}`;
});
beforeEach(() => {
  hits = [];
  robots = { status: 404, body: "" };
});
after(() => {
  server.closeAllConnections();
  server.close();
});

test("reads the other pages and puts them in both prompts", async () => {
  const site = await readWebsite(`${origin}/`, false, policy);
  assert.deepEqual(
    site.pages.map(({ url, label }) => [new URL(url).pathname, label]),
    // The tour is missing and the customers page asks for a login.
    [["/pricing", "Pricing"], ["/about-us", "About"]]
  );
  const { quick, brief } = websitePrompts(site);
  assert.match(quick, /make pages for “Pricing” and “About”/);
  assert.match(brief, /### Pricing\n\n- Address: \/pricing\n- Headline: “Simple prices”/);
  assert.match(brief, /Sections: “Team plan”\n- Form: “Work email”, sent with “Ask for a quote”/);
  assert.equal(brief.match(/Ready to start/g)?.length, 1);
});

test("reads a pasted page inside a site alone", async () => {
  const site = await readWebsite(`${origin}/pricing`, false, policy);
  assert.equal(site.pages.length, 0);
  assert.deepEqual(hits, ["/pricing"]);
});

test("stays off pages that the site closes to automatic readers", async () => {
  robots = { status: 200, body: "User-agent: *\nDisallow: /pricing\nDisallow: /tour" };
  const some = await readWebsite(`${origin}/`, false, policy);
  assert.equal(some.keptOut, false);
  assert.ok(!hits.includes("/pricing"));
  // The next page takes its place, named by its own headline.
  assert.deepEqual(some.pages.map(({ label }) => label), ["About", "Kom i gång"]);

  robots = { status: 200, body: "User-agent: *\nDisallow: /" };
  hits = [];
  const none = await readWebsite(`${origin}/`, false, policy);
  assert.equal(none.keptOut, true);
  assert.equal(none.start.headline, "Plan your week");
  assert.deepEqual(hits, ["/", "/robots.txt"]);

  robots = { status: 500, body: "" };
  assert.equal((await readWebsite(`${origin}/`, false, policy)).pages.length, 0);
});
