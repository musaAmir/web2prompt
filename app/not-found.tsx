import Link from "next/link";

export default function NotFound() {
  return (
    <main className="mx-auto flex max-w-xl flex-col items-start gap-4 px-4 py-24">
      <h1 className="text-4xl font-extrabold tracking-tight">Page not found</h1>
      <p className="text-lg text-zinc-700">
        There&apos;s nothing at this address. You can make a new prompt from the
        start page.
      </p>
      <Link
        href="/"
        className="rounded border-[3px] border-zinc-900 bg-[#d31611] px-6 py-3 font-medium text-white focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-blue-700"
      >
        Go to the start page
      </Link>
    </main>
  );
}
