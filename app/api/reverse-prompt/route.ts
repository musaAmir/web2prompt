import { NextResponse, type NextRequest } from "next/server";
import { UserFacingError } from "@/lib/errors";
import { generatePrompt } from "@/lib/generate";
import { parseInput } from "@/lib/parse-input";
import { RateLimiter } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const maxDuration = 60;

const MAX_BODY_CHARS = 8_000;
const perMinute = new RateLimiter(10, 60_000);
const perHour = new RateLimiter(60, 60 * 60_000);

function errorResponse(error: string, status: number, headers?: HeadersInit) {
  return NextResponse.json({ error }, { status, headers });
}

function visitorKey(request: NextRequest): string {
  // Vercel sets these itself and drops what the visitor sent.
  return (
    request.headers.get("x-real-ip") ??
    request.headers.get("x-forwarded-for")?.split(",")[0].trim() ??
    "unknown"
  );
}

export async function POST(request: NextRequest) {
  // Other sites must not spend a visitor's requests from the visitor's browser.
  if (request.headers.get("sec-fetch-site") === "cross-site") {
    return errorResponse("This can only be used from Web2Prompt itself.", 403);
  }

  let input: unknown;
  try {
    const text = await request.text();
    if (text.length > MAX_BODY_CHARS) return errorResponse("That address is too long.", 413);
    const body = JSON.parse(text) as { input?: unknown; repoUrl?: unknown } | null;
    // `repoUrl` is the name that pages opened before this version still send.
    input = body?.input ?? body?.repoUrl;
  } catch {
    return errorResponse("The request wasn't valid JSON.", 400);
  }
  if (typeof input !== "string") {
    return errorResponse("Send the address as text in `input`.", 400);
  }

  const parsed = parseInput(input);
  if (!parsed.ok) return errorResponse(parsed.error, 400);

  const visitor = visitorKey(request);
  const wait = perMinute.take(visitor) || perHour.take(visitor);
  if (wait > 0) {
    const minutes = Math.ceil(wait / 60);
    return errorResponse(
      `That's a lot of prompts in a short time. Try again in ${minutes === 1 ? "a minute" : `${minutes} minutes`}.`,
      429,
      { "Retry-After": String(wait) }
    );
  }

  try {
    return NextResponse.json(await generatePrompt(parsed.input), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    if (error instanceof UserFacingError) return errorResponse(error.message, error.status);
    console.error("Could not make a prompt:", error);
    return errorResponse("Something went wrong on our side. Try again in a moment.", 500);
  }
}
