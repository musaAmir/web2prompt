/**
 * Downloads a public text page for a visitor.
 *
 * The address comes from a stranger, so every hop is checked: the scheme, the
 * port, the name, and the IP address the connection is really made to. The
 * check sits in the DNS lookup of the connection itself, so a name can't
 * answer with one address when checked and another when used.
 */
import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import http from "node:http";
import https from "node:https";
import type { LookupFunction } from "node:net";
import type { Readable } from "node:stream";
import zlib from "node:zlib";
import { UserFacingError } from "./errors.ts";
import { isPublicAddress, isPublicHostname } from "./public-address.ts";

const MAX_REDIRECTS = 5;
const NOT_PUBLIC =
  "That address isn't on the public internet, so it can't be read from here.";

export interface FetchedPage {
  url: string;
  contentType: string;
  body: Buffer;
  /** True when the page was longer than the limit and was cut. */
  truncated: boolean;
}

export interface FetchPageOptions {
  accept: string;
  /** Media types that are read; anything else is refused. */
  allowedTypes: readonly string[];
  maxBytes: number;
  timeoutMs: number;
  /** Only tests replace this, to reach a server on their own machine. */
  policy?: AddressPolicy;
}

export interface AddressPolicy {
  hostname: (hostname: string) => boolean;
  address: (address: string) => boolean;
  port: (port: string) => boolean;
}

const PUBLIC_ONLY: AddressPolicy = {
  hostname: isPublicHostname,
  address: isPublicAddress,
  // URL drops the port when it is the scheme's own, 80 or 443.
  port: (port) => port === "",
};

class BlockedAddressError extends Error {}

function guardedLookup(policy: AddressPolicy): LookupFunction {
  return (hostname, options, callback) => {
    dnsLookup(hostname, { ...options, all: true }, (error, found) => {
      const addresses = found as LookupAddress[];
      if (error) return callback(error, "", 0);
      if (
        addresses.length === 0 ||
        addresses.some(({ address }) => !policy.address(address))
      ) {
        return callback(new BlockedAddressError(hostname), "", 0);
      }
      if (options.all) return callback(null, addresses);
      callback(null, addresses[0].address, addresses[0].family);
    });
  };
}

function checkUrl(url: URL, policy: AddressPolicy): void {
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new UserFacingError("Only http and https addresses work here.", 400);
  }
  if (url.username || url.password) {
    throw new UserFacingError(
      "Remove the user name and password from the address first.",
      400
    );
  }
  if (!policy.port(url.port)) {
    throw new UserFacingError(
      "Addresses with a port number can't be read from here.",
      400
    );
  }
  if (!policy.hostname(url.hostname)) throw new UserFacingError(NOT_PUBLIC, 400);
}

function request(
  url: URL,
  accept: string,
  policy: AddressPolicy,
  signal: AbortSignal
): Promise<http.IncomingMessage> {
  return new Promise((resolve, reject) => {
    const client = url.protocol === "https:" ? https : http;
    client
      .get(
        url,
        {
          agent: false,
          lookup: guardedLookup(policy),
          signal,
          maxHeaderSize: 32 * 1024,
          headers: {
            accept,
            "accept-encoding": "gzip, deflate, br",
            "accept-language": "en,*;q=0.5",
            "user-agent":
              "Mozilla/5.0 (compatible; Web2Prompt/1.0; +https://web2prompt.vercel.app)",
          },
        },
        resolve
      )
      .on("error", reject);
  });
}

function decoded(res: http.IncomingMessage): Readable {
  const flush = { finishFlush: zlib.constants.Z_SYNC_FLUSH };
  switch ((res.headers["content-encoding"] ?? "").trim().toLowerCase()) {
    case "":
    case "identity":
      return res;
    case "gzip":
    case "x-gzip":
      return res.pipe(zlib.createGunzip(flush));
    case "deflate":
      return res.pipe(zlib.createInflate(flush));
    case "br":
      return res.pipe(zlib.createBrotliDecompress());
    default:
      throw new UserFacingError("That page is packed in a way we can't read.", 422);
  }
}

/** Counts bytes after unpacking, so a small file can't unpack into a huge one. */
async function readLimited(
  res: http.IncomingMessage,
  maxBytes: number
): Promise<{ body: Buffer; truncated: boolean }> {
  const stream = decoded(res);
  if (stream !== res) res.on("error", (error) => stream.destroy(error));
  const chunks: Buffer[] = [];
  let size = 0;
  let truncated = false;
  try {
    for await (const chunk of stream as AsyncIterable<Buffer>) {
      if (size + chunk.length > maxBytes) {
        chunks.push(chunk.subarray(0, maxBytes - size));
        truncated = true;
        break;
      }
      chunks.push(chunk);
      size += chunk.length;
    }
  } finally {
    res.destroy();
  }
  return { body: Buffer.concat(chunks), truncated };
}

function statusMessage(status: number): string {
  if (status === 401 || status === 403 || status === 429) {
    return "That site turned our reader away. Some sites block automatic visits, or need you to sign in.";
  }
  if (status === 404 || status === 410) {
    return "That page doesn't exist. Check the address and try again.";
  }
  if (status >= 500) {
    return "That site is having trouble right now. Try again in a while.";
  }
  return `That site answered with an error (${status}).`;
}

function connectionError(error: unknown, signal: AbortSignal): UserFacingError {
  if (error instanceof UserFacingError) return error;
  if (error instanceof BlockedAddressError) {
    return new UserFacingError(NOT_PUBLIC, 400);
  }
  if (signal.aborted) {
    return new UserFacingError("That site took too long to answer.", 504);
  }
  const code = String((error as NodeJS.ErrnoException)?.code ?? "");
  if (code === "ENOTFOUND" || code === "EAI_AGAIN" || code === "ENODATA") {
    return new UserFacingError(
      "We couldn't find that site. Check the spelling of the address.",
      404
    );
  }
  if (code.includes("CERT") || code.includes("SSL") || code.includes("SIGNATURE")) {
    return new UserFacingError(
      "That site's security certificate isn't valid, so we didn't read it.",
      502
    );
  }
  return new UserFacingError("We couldn't connect to that site.", 502);
}

export async function fetchPage(
  address: string,
  options: FetchPageOptions
): Promise<FetchedPage> {
  const policy = options.policy ?? PUBLIC_ONLY;
  const signal = AbortSignal.timeout(options.timeoutMs);
  let url = new URL(address);

  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      checkUrl(url, policy);
      const res = await request(url, options.accept, policy, signal);
      const status = res.statusCode ?? 0;

      if (status >= 300 && status < 400 && res.headers.location) {
        res.destroy();
        if (!URL.canParse(res.headers.location, url)) {
          throw new UserFacingError("That site sent us to a broken address.", 502);
        }
        url = new URL(res.headers.location, url);
        continue;
      }
      if (status < 200 || status >= 300) {
        res.destroy();
        // Our own 4xx/5xx says who failed: the other site, not this request.
        throw new UserFacingError(statusMessage(status), status === 404 ? 404 : 502);
      }

      const contentType = res.headers["content-type"] ?? "";
      const mediaType = contentType.split(";")[0].trim().toLowerCase();
      if (!options.allowedTypes.includes(mediaType)) {
        res.destroy();
        throw new UserFacingError(
          "That address is a file, not a web page. Paste a page instead.",
          422
        );
      }

      const { body, truncated } = await readLimited(res, options.maxBytes);
      url.hash = "";
      return { url: url.href, contentType, body, truncated };
    }
    throw new UserFacingError("That site redirects too many times.", 502);
  } catch (error) {
    throw connectionError(error, signal);
  }
}
