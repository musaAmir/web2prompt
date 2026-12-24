/** Asks a model on OpenRouter to write the quick prompt. */
import { SYSTEM_PROMPT } from "./system-prompt.ts";
import { removeInvisible } from "./text.ts";

const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";
const DEFAULT_MODEL = "google/gemini-2.5-pro";
/** Reading a slow site can take 20 seconds of the 60 that a request gets. */
const TIMEOUT_MS = 35_000;
/** Room for a thinking model to think; the answer itself is short. */
const MAX_TOKENS = 4_000;
const MAX_SOURCE_CHARS = 20_000;
const MAX_ANSWER_CHARS = 4_000;

export function hasModel(): boolean {
  return Boolean(process.env.OPENROUTER_API_KEY?.trim());
}

export function readAnswer(data: unknown): string {
  const choices = (data as { choices?: unknown } | null)?.choices;
  if (!Array.isArray(choices)) return "";
  const content: unknown = choices[0]?.message?.content;
  const text = Array.isArray(content)
    ? content.map((part) => (typeof part?.text === "string" ? part.text : "")).join("")
    : content;
  return typeof text === "string"
    ? removeInvisible(text).trim().slice(0, MAX_ANSWER_CHARS)
    : "";
}

/** The source can't end its own block early and pose as our instructions. */
export function wrapSource(source: string): string {
  const inside = source.slice(0, MAX_SOURCE_CHARS).replace(/<(?=\s*\/?\s*source\b)/gi, "‹");
  return `<source>\n${inside}\n</source>`;
}

/**
 * Returns null when the model can't answer, whatever the reason. The visitor
 * then gets the prompt built from the facts, and the reason goes to the log.
 */
export async function writeWithModel(source: string): Promise<string | null> {
  const apiKey = process.env.OPENROUTER_API_KEY?.trim();
  if (!apiKey) return null;
  try {
    const res = await fetch(OPENROUTER_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: process.env.OPENROUTER_MODEL?.trim() || DEFAULT_MODEL,
        max_tokens: MAX_TOKENS,
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content: wrapSource(source) },
        ],
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
    if (!res.ok) {
      console.error(`OpenRouter answered ${res.status}: ${(await res.text()).slice(0, 300)}`);
      return null;
    }
    const answer = readAnswer(await res.json());
    if (!answer) console.error("OpenRouter gave no usable text.");
    return answer || null;
  } catch (error) {
    console.error("OpenRouter request failed:", error instanceof Error ? error.message : error);
    return null;
  }
}
