import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import zlib from "node:zlib";
import { UserFacingError } from "../lib/errors.ts";
import { fetchPage, type AddressPolicy } from "../lib/fetch-page.ts";
import { isPublicAddress, isPublicHostname } from "../lib/public-address.ts";

const HTML = { "content-type": "text/html; charset=utf-8" };
let server: http.Server;
let origin = "";
let hits: string[] = [];

/** Lets the tests reach their own server; everything else stays blocked. */
const testPolicy: AddressPolicy = {
  hostname: (host) => host === "localhost" || isPublicHostname(host),
  address: (address) => address === "127.0.0.1" || address === "::1",
  port: () => true,
};

const options = {
  accept: "text/html",
  allowedTypes: ["text/html"],
  maxBytes: 1000,
  timeoutMs: 2000,
  policy: testPolicy,
};

before(async () => {
  server = http.createServer((req, res) => {
    hits.push(req.url ?? "");
    switch (req.url) {
      case "/page":
        return res.writeHead(200, HTML).end("<h1>Hello</h1>");
      case "/gzip":
        return res
          .writeHead(200, { ...HTML, "content-encoding": "gzip" })
          .end(zlib.gzipSync("<h1>Packed</h1>"));
      case "/bomb":
        return res
          .writeHead(200, { ...HTML, "content-encoding": "gzip" })
          .end(zlib.gzipSync(Buffer.alloc(20_000_000)));
      case "/broken-gzip":
        return res.writeHead(200, { ...HTML, "content-encoding": "gzip" }).end("not gzip");
      case "/move":
        return res.writeHead(302, { location: "/page" }).end();
      case "/loop":
        return res.writeHead(302, { location: "/loop" }).end();
      case "/to-metadata":
        return res.writeHead(302, { location: "http://169.254.169.254/latest" }).end();
      case "/to-file":
        return res.writeHead(302, { location: "file:///etc/passwd" }).end();
      case "/pdf":
        return res.writeHead(200, { "content-type": "application/pdf" }).end("%PDF");
      case "/forbidden":
        return res.writeHead(403, HTML).end("no");
      case "/slow":
        return res.writeHead(200, HTML).write("<h1>");
      default:
        return res.writeHead(404, HTML).end("missing");
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "localhost", resolve));
  origin = `http://localhost:${(server.address() as AddressInfo).port}`;
});

after(() => {
  server.closeAllConnections();
  server.close();
});

const refuses = (promise: Promise<unknown>, message: RegExp) =>
  assert.rejects(promise, (error: unknown) => {
    assert.ok(error instanceof UserFacingError, String(error));
    assert.match(error.message, message);
    return true;
  });

test("knows which addresses are public", () => {
  for (const address of ["1.1.1.1", "8.8.8.8", "172.32.0.1", "2606:4700::1111"]) {
    assert.equal(isPublicAddress(address), true, address);
  }
  for (const address of [
    "0.0.0.0", "10.0.0.1", "100.64.0.1", "127.0.0.1", "127.9.9.9", "169.254.169.254",
    "172.16.0.1", "172.31.255.255", "192.168.1.1", "198.18.0.1", "224.0.0.1",
    "255.255.255.255", "::", "::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "::ffff:8.8.8.8",
    "64:ff9b::7f00:1", "2002:7f00:1::", "2001::1", "2001:db8::1", "fc00::1", "fd00:ec2::254",
    "fe80::1", "fe80::1%eth0", "ff02::1", "not-an-address", "",
  ]) {
    assert.equal(isPublicAddress(address), false, address);
  }
});

test("sees through other ways to write a local address", () => {
  for (const text of [
    "http://2130706433/", "http://0x7f.1/", "http://0177.0.0.1/", "http://127.1/",
    "http://[::1]/", "http://[::ffff:127.0.0.1]/", "http://localhost/", "http://LOCALHOST./",
    "http://app.localhost/", "http://metadata.google.internal/", "http://printer.local/",
    "http://intranet/", "http://①②⑦.0.0.1/",
  ]) {
    assert.equal(isPublicHostname(new URL(text).hostname), false, text);
  }
  assert.equal(isPublicHostname("example.com"), true);
  assert.equal(isPublicHostname("localhost.com"), true);
});

test("refuses private addresses, odd ports and other schemes by default", async () => {
  const strict = { ...options, policy: undefined };
  hits = [];
  await refuses(fetchPage(`${origin}/page`, strict), /port number/);
  await refuses(fetchPage("http://localhost/", strict), /public internet/);
  await refuses(fetchPage("http://169.254.169.254/latest", strict), /public internet/);
  await refuses(fetchPage("ftp://example.com/", strict), /http and https/);
  await refuses(fetchPage("http://a:b@example.com/", strict), /user name and password/);
  assert.deepEqual(hits, []);
});

test("checks the address that a name really points to", async () => {
  hits = [];
  const policy = { ...testPolicy, hostname: () => true, address: isPublicAddress };
  await refuses(fetchPage(`${origin}/page`, { ...options, policy }), /public internet/);
  assert.deepEqual(hits, [], "nothing may be sent before the address is checked");
});

test("checks every redirect again", async () => {
  await refuses(fetchPage(`${origin}/to-metadata`, options), /public internet/);
  await refuses(fetchPage(`${origin}/to-file`, options), /http and https/);
  await refuses(fetchPage(`${origin}/loop`, options), /too many times/);
});

test("follows a normal redirect and gives the final address", async () => {
  const page = await fetchPage(`${origin}/move`, options);
  assert.equal(page.url, `${origin}/page`);
  assert.equal(page.body.toString(), "<h1>Hello</h1>");
  assert.equal(page.truncated, false);
});

test("unpacks a page but stops at the size limit", async () => {
  const page = await fetchPage(`${origin}/gzip`, options);
  assert.equal(page.body.toString(), "<h1>Packed</h1>");
  const bomb = await fetchPage(`${origin}/bomb`, options);
  assert.equal(bomb.body.length, 1000);
  assert.equal(bomb.truncated, true);
});

test("explains failures in words a visitor understands", async () => {
  await refuses(fetchPage(`${origin}/pdf`, options), /not a web page/);
  await refuses(fetchPage(`${origin}/forbidden`, options), /turned our reader away/);
  await refuses(fetchPage(`${origin}/nothing`, options), /doesn't exist/);
  await refuses(fetchPage(`${origin}/broken-gzip`, options), /couldn't connect/);
  await refuses(fetchPage(`${origin}/slow`, { ...options, timeoutMs: 200 }), /too long/);
});
