"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { PromptResult } from "@/lib/generate";
import { parseInput, sharePath } from "@/lib/parse-input";

const EXAMPLES = [
  { label: "stripe.com", input: "https://stripe.com" },
  { label: "linear.app", input: "https://linear.app" },
  { label: "shadcn-ui/ui", input: "shadcn-ui/ui" },
  { label: "excalidraw/excalidraw", input: "excalidraw/excalidraw" },
] as const;

const VERSIONS = [
  { id: "quick", label: "Quick prompt" },
  { id: "brief", label: "Full brief" },
] as const;

type Version = (typeof VERSIONS)[number]["id"];

const FOCUS_RING =
  "focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-blue-700";

type PromptHomeProps = {
  /** From a shared link; the prompt is made as soon as the page opens. */
  sharedInput?: string;
};

export function PromptHome({ sharedInput = "" }: PromptHomeProps) {
  const [input, setInput] = useState(sharedInput);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<PromptResult | null>(null);
  const [version, setVersion] = useState<Version>("quick");
  const [copied, setCopied] = useState(false);
  const resultsRef = useRef<HTMLDivElement | null>(null);
  const requestRef = useRef<AbortController | null>(null);
  const sharedStartedRef = useRef(false);

  const makePrompt = useCallback(async (text: string) => {
    requestRef.current?.abort();
    setError(null);
    setResult(null);
    setCopied(false);

    const parsed = parseInput(text);
    if (!parsed.ok) {
      setLoading(false);
      setError(parsed.error);
      return;
    }

    const controller = new AbortController();
    requestRef.current = controller;
    setLoading(true);
    try {
      const res = await fetch("/api/reverse-prompt", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ input: text }),
        signal: controller.signal,
      });
      // A timeout or a proxy answers with a page instead of JSON.
      const data = (await res.json().catch(() => null)) as
        | (Partial<PromptResult> & { error?: string })
        | null;
      if (controller.signal.aborted) return;
      if (!res.ok || !data?.quick) {
        setError(data?.error ?? "That took too long or went wrong. Try again in a moment.");
        return;
      }
      setResult(data as PromptResult);
      window.history.replaceState(null, "", sharePath(parsed.input));
    } catch {
      if (!controller.signal.aborted) {
        setError("We couldn't reach Web2Prompt. Check your connection and try again.");
      }
    } finally {
      if (requestRef.current === controller) setLoading(false);
    }
  }, []);

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    void makePrompt(input);
  }

  useEffect(() => {
    if (!sharedInput || sharedStartedRef.current) return;
    sharedStartedRef.current = true;
    void makePrompt(sharedInput);
  }, [sharedInput, makePrompt]);

  useEffect(() => {
    if (!result) return;
    const id = requestAnimationFrame(() => {
      const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      resultsRef.current?.scrollIntoView({
        behavior: calm ? "auto" : "smooth",
        block: "start",
      });
    });
    return () => cancelAnimationFrame(id);
  }, [result]);

  useEffect(() => {
    if (!copied) return;
    const id = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(id);
  }, [copied]);

  async function copyPrompt() {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(result[version]);
      setCopied(true);
    } catch {
      setError("Your browser didn't allow copying. Select the text and copy it yourself.");
    }
  }

  return (
    <div className="min-h-screen bg-[#FFFDF8] text-zinc-900">
      <nav className="sticky top-0 z-50 border-b-[3px] border-zinc-900 bg-[#FFFDF8]">
        <div className="mx-auto flex h-16 max-w-4xl items-center justify-between px-4 sm:px-6">
          <span className="text-xl font-bold tracking-tight">
            <span className="text-zinc-900">Web</span>
            <span className="text-[#d31611]">2Prompt</span>
          </span>
          <a
            href="https://github.com/musaAmir/web2prompt"
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-2 font-semibold text-zinc-900 transition-transform hover:-translate-y-0.5 focus-visible:outline-[3px] focus-visible:outline-offset-4 focus-visible:outline-blue-700"
          >
            <svg
              className="h-5 w-5 shrink-0"
              viewBox="0 0 98 96"
              xmlns="http://www.w3.org/2000/svg"
              aria-hidden="true"
            >
              <path
                fillRule="evenodd"
                clipRule="evenodd"
                d="M48.854 0C21.839 0 0 22 0 49.217c0 21.756 13.993 40.172 33.405 46.69 2.427.49 3.316-1.059 3.316-2.362 0-1.141-.08-5.096-.08-9.211-13.588 2.963-16.424-5.867-16.424-5.867-2.184-5.704-5.42-7.17-5.42-7.17-4.448-3.015.324-3.015.324-3.015 4.934.326 7.523 5.052 7.523 5.052 4.367 7.496 11.404 5.378 14.235 4.074.404-3.178 1.699-5.378 3.074-6.613-10.839-1.22-22.229-5.412-22.229-24.054 0-5.312 1.895-9.718 5.424-13.126-.526-1.324-2.356-6.74.505-14.052 0 0 4.432-1.505 14.5 5.008 4.172-1.095 8.73-1.63 13.168-1.656 4.469.026 8.971.561 13.166 1.656 10.06-6.513 14.48-5.008 14.48-5.008 2.866 7.326 1.052 12.728.53 14.052 3.532 3.408 5.414 7.814 5.414 13.126 0 18.728-11.401 22.813-22.285 23.985 1.772 1.514 3.316 4.539 3.316 9.119 0 6.613-.08 11.898-.08 13.526 0 1.304.878 2.853 3.316 2.364C84.974 89.385 98 70.983 98 49.204 98 22 76.038 0 48.854 0z"
                fill="currentColor"
              />
            </svg>
            GitHub
          </a>
        </div>
      </nav>

      <main className="mx-auto flex max-w-4xl flex-col items-center gap-12 px-4 py-12 sm:px-6">
        <div className="flex w-full flex-col items-center gap-6">
          <div className="relative flex w-full flex-col items-center text-center">
            <svg
              className="absolute left-0 top-0 hidden h-16 w-16 sm:block lg:left-8"
              viewBox="0 0 91 98"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
              aria-hidden="true"
            >
              <path
                d="m35.878 14.162 1.333-5.369 1.933 5.183c4.47 11.982 14.036 21.085 25.828 24.467l5.42 1.555-5.209 2.16c-11.332 4.697-19.806 14.826-22.888 27.237l-1.333 5.369-1.933-5.183C34.56 57.599 24.993 48.496 13.201 45.114l-5.42-1.555 5.21-2.16c11.331-4.697 19.805-14.826 22.887-27.237Z"
                fill="#FE4A60"
                stroke="#000"
                strokeWidth="3.445"
              />
              <path
                d="M79.653 5.729c-2.436 5.323-9.515 15.25-18.341 12.374m9.197 16.336c2.6-5.851 10.008-16.834 18.842-13.956m-9.738-15.07c-.374 3.787 1.076 12.078 9.869 14.943M70.61 34.6c.503-4.21-.69-13.346-9.49-16.214M14.922 65.967c1.338 5.677 6.372 16.756 15.808 15.659M18.21 95.832c-1.392-6.226-6.54-18.404-15.984-17.305m12.85-12.892c-.41 3.771-3.576 11.588-12.968 12.681M18.025 96c.367-4.21 3.453-12.905 12.854-14"
                stroke="#000"
                strokeWidth="2.548"
                strokeLinecap="round"
              />
            </svg>

            <svg
              className="absolute right-0 top-4 hidden h-14 w-14 sm:block lg:right-8"
              viewBox="0 0 92 80"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
              aria-hidden="true"
            >
              <path
                d="m35.213 16.953.595-5.261 2.644 4.587a35.056 35.056 0 0 0 26.432 17.33l5.261.594-4.587 2.644A35.056 35.056 0 0 0 48.23 63.28l-.595 5.26-2.644-4.587a35.056 35.056 0 0 0-26.432-17.328l-5.261-.595 4.587-2.644a35.056 35.056 0 0 0 17.329-26.433Z"
                fill="#5CF1A4"
                stroke="#000"
                strokeWidth="2.868"
              />
              <path
                d="M75.062 40.108c1.07 5.255 1.072 16.52-7.472 19.54m7.422-19.682c1.836 2.965 7.643 8.14 16.187 5.121-8.544 3.02-8.207 15.23-6.971 20.957-1.97-3.343-8.044-9.274-16.588-6.254M12.054 28.012c1.34-5.22 6.126-15.4 14.554-14.369M12.035 28.162c-.274-3.487-2.93-10.719-11.358-11.75C9.104 17.443 14.013 6.262 15.414.542c.226 3.888 2.784 11.92 11.212 12.95"
                stroke="#000"
                strokeWidth="2.319"
                strokeLinecap="round"
              />
            </svg>

            <h1 className="text-5xl font-extrabold tracking-tighter sm:text-6xl lg:text-7xl">
              Web to
              <br />
              Prompt
            </h1>
            <p className="mt-4 max-w-xl text-lg text-zinc-700">
              Paste a website address or a public GitHub repo. You get a
              plain-language prompt, and a fuller brief, for building something
              like it with a coding agent.
            </p>
          </div>

          <div className="relative w-full max-w-2xl">
            <div className="absolute inset-0 translate-x-2 translate-y-2 rounded-xl bg-zinc-900" />
            <form
              onSubmit={onSubmit}
              className="relative z-10 rounded-xl border-[3px] border-zinc-900 bg-[#fff4da] p-6"
            >
              <label
                htmlFor="address"
                className="mb-2 block text-sm font-semibold text-zinc-900"
              >
                Website or GitHub repo
              </label>
              <div className="flex flex-col gap-3 sm:flex-row">
                <div className="relative flex-1">
                  <div className="absolute inset-0 translate-x-1 translate-y-1 rounded bg-zinc-900" />
                  <input
                    id="address"
                    name="address"
                    type="text"
                    inputMode="url"
                    autoComplete="off"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    className={`relative z-10 w-full rounded border-[3px] border-zinc-900 bg-white px-4 py-3 text-base text-zinc-900 placeholder-zinc-500 ${FOCUS_RING}`}
                    placeholder="example.com or owner/repo"
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    aria-invalid={error ? true : undefined}
                    aria-describedby={error ? "address-error" : undefined}
                    required
                  />
                </div>
                <div className="group relative shrink-0">
                  <div className="absolute inset-0 translate-x-1 translate-y-1 rounded bg-zinc-800" />
                  <button
                    type="submit"
                    disabled={loading}
                    aria-busy={loading}
                    className={`relative z-10 flex w-full items-center justify-center gap-2 rounded border-[3px] border-zinc-900 px-6 py-3 font-medium text-white transition-transform group-hover:-translate-x-px group-hover:-translate-y-px disabled:pointer-events-none ${FOCUS_RING} ${
                      loading ? "bg-[#b5120e]" : "bg-[#d31611]"
                    }`}
                  >
                    {loading ? (
                      <>
                        <svg
                          className="h-5 w-5 shrink-0 animate-spin text-white motion-reduce:animate-none"
                          xmlns="http://www.w3.org/2000/svg"
                          fill="none"
                          viewBox="0 0 24 24"
                          aria-hidden
                        >
                          <circle
                            className="opacity-25"
                            cx="12"
                            cy="12"
                            r="10"
                            stroke="currentColor"
                            strokeWidth="4"
                          />
                          <path
                            className="opacity-75"
                            fill="currentColor"
                            d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
                          />
                        </svg>
                        <span>Reading…</span>
                      </>
                    ) : (
                      "Get prompt"
                    )}
                  </button>
                </div>
              </div>

              <div className="mt-4 flex flex-wrap gap-2">
                <span className="w-full text-sm text-zinc-700">
                  Or try one of these:
                </span>
                {EXAMPLES.map(({ label, input: example }) => (
                  <div key={example} className="group relative">
                    <div className="absolute inset-0 translate-x-0.5 translate-y-0.5 rounded bg-zinc-900" />
                    <button
                      type="button"
                      disabled={loading}
                      onClick={() => {
                        setInput(example);
                        void makePrompt(example);
                      }}
                      className={`relative z-10 rounded border-[3px] border-zinc-900 bg-[#EBDBB7] px-3 py-1 text-sm font-medium text-zinc-900 transition-transform hover:bg-[#ffc480] group-hover:-translate-x-px group-hover:-translate-y-px disabled:pointer-events-none ${FOCUS_RING}`}
                    >
                      {label}
                    </button>
                  </div>
                ))}
              </div>

              {error ? (
                <p
                  id="address-error"
                  className="mt-4 text-sm font-medium text-red-800"
                  role="alert"
                >
                  {error}
                </p>
              ) : null}
            </form>
          </div>
        </div>

        <p className="sr-only" role="status">
          {loading ? "Reading the page. This can take up to a minute." : ""}
          {result ? `The prompt for ${result.name} is ready.` : ""}
          {copied ? "Copied." : ""}
        </p>

        {result ? (
          <div
            ref={resultsRef}
            className="relative w-full max-w-2xl scroll-mt-24"
          >
            <div className="absolute inset-0 translate-x-2 translate-y-2 rounded-xl bg-zinc-900" />
            <section
              aria-labelledby="result-heading"
              className="relative z-10 rounded-xl border-[3px] border-zinc-900 bg-[#fafafa] p-4 sm:p-6"
            >
              <h2
                id="result-heading"
                className="text-lg font-bold wrap-anywhere text-zinc-900"
              >
                {result.name}
              </h2>
              <p className="mt-1 text-sm text-zinc-700">
                {version === "brief"
                  ? "Everything we found, laid out for a coding agent."
                  : result.writtenBy === "ai"
                    ? "Written by AI from what we read. Check it before you use it."
                    : "Put together from what we read, without AI. Edit it to fit your idea."}
              </p>
              {result.pages?.length > 1 ? (
                <div className="mt-3 flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm">
                  <h3 id="pages-heading" className="font-semibold text-zinc-900">
                    {result.pages.length} pages read:
                  </h3>
                  <ul
                    aria-labelledby="pages-heading"
                    className="flex flex-wrap gap-x-3 gap-y-1"
                  >
                    {result.pages.map(({ url, label }) => (
                      <li key={url}>
                        <a
                          href={url}
                          target="_blank"
                          rel="noopener noreferrer nofollow"
                          className={`text-zinc-900 underline underline-offset-2 wrap-anywhere hover:text-[#b5120e] ${FOCUS_RING}`}
                        >
                          {label}
                        </a>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {result.notes.map((note) => (
                <p
                  key={note}
                  className="mt-3 rounded border-2 border-zinc-900 bg-[#fff4da] px-3 py-2 text-sm text-zinc-900"
                >
                  {note}
                </p>
              ))}

              <div className="mt-4 mb-3 flex flex-wrap items-center justify-between gap-3">
                <div
                  role="group"
                  aria-label="Version"
                  className="flex rounded border-[3px] border-zinc-900"
                >
                  {VERSIONS.map(({ id, label }) => (
                    <button
                      key={id}
                      type="button"
                      aria-pressed={version === id}
                      onClick={() => {
                        setVersion(id);
                        setCopied(false);
                      }}
                      className={`px-3 py-1.5 text-sm font-medium ${FOCUS_RING} ${
                        version === id
                          ? "bg-zinc-900 text-white"
                          : "bg-white text-zinc-900 hover:bg-[#ffc480]"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <div className="group relative">
                  <div className="absolute inset-0 translate-x-0.5 translate-y-0.5 rounded bg-zinc-900" />
                  <button
                    type="button"
                    onClick={copyPrompt}
                    className={`relative z-10 min-w-20 rounded border-[3px] border-zinc-900 bg-[#ffc480] px-4 py-1.5 text-sm font-medium text-zinc-900 transition-transform group-hover:-translate-x-px group-hover:-translate-y-px ${FOCUS_RING}`}
                  >
                    {copied ? "Copied" : "Copy"}
                  </button>
                </div>
              </div>
              <pre
                tabIndex={0}
                aria-label={VERSIONS.find(({ id }) => id === version)?.label}
                className={`max-h-[min(70vh,32rem)] overflow-auto rounded-lg border border-zinc-300 bg-white p-4 font-sans text-sm leading-relaxed whitespace-pre-wrap wrap-anywhere text-zinc-900 ${FOCUS_RING}`}
              >
                {result[version]}
              </pre>
            </section>
          </div>
        ) : null}
      </main>
    </div>
  );
}
