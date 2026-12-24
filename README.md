# Web2Prompt

Paste a website address or a public GitHub repository. Web2Prompt reads it and
gives you two texts for a coding agent such as Claude Code, Codex or Cursor:

- **Quick prompt:** one plain request, the way a person would write it.
- **Full brief:** the sections, menu, forms, colors, fonts, features and tools
  that were found, with a checklist for when it is done.

Live at [web2prompt.vercel.app](https://web2prompt.vercel.app).

## Run it

```bash
pnpm install
pnpm dev
```

Open [localhost:3000](http://localhost:3000). It works with no settings at all.
`.env.example` lists the optional ones:

| Setting | What it does |
| --- | --- |
| `OPENROUTER_API_KEY` | Lets a model write the quick prompt. Without it, or when the model fails, a template fills in the same facts. |
| `OPENROUTER_MODEL` | Picks another OpenRouter model. |
| `GITHUB_TOKEN` | Raises GitHub's limit from 60 to 5,000 lookups an hour. Give it read access to public repositories only. |

## Check it

```bash
pnpm test        # needs Node 22.18 or newer
pnpm lint
pnpm typecheck
pnpm build
```

## How it works

1. `lib/parse-input.ts` decides whether the address is a repository or a website.
2. `lib/read-website.ts` or `lib/github-client.ts` collects the facts.
   For a site's first page, `lib/pick-pages.ts` also chooses up to four other
   pages, such as pricing and about, and `lib/robots.ts` checks that the site
   allows it. A page inside a site is read alone.
3. `lib/build-prompt.ts` writes both texts from those facts.
4. `lib/openrouter.ts` rewrites the quick prompt when a key is set.

Visitors choose the address, so `lib/fetch-page.ts` connects only to public
addresses on the standard ports, checks every redirect again, and limits time
and size. Text from a page is treated as data: hidden text and invisible
characters are left out, and quotes are marked as quotes.

## Links

- `/owner/repo` opens the prompt for a repository.
- `/?url=https://example.com` opens the prompt for a website.
