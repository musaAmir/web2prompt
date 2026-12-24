import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PromptHome } from "@/components/prompt-home";
import { isValidGitHubRepoPath, normalizeRepoSegment } from "@/lib/parse-input";

type PageProps = {
  params: Promise<{ owner: string; repo: string }>;
};

async function repoName(params: PageProps["params"]): Promise<string | null> {
  const { owner, repo } = await params;
  // Valid names need no decoding, so anything encoded is not a repository.
  return isValidGitHubRepoPath(owner, repo)
    ? `${owner}/${normalizeRepoSegment(repo)}`
    : null;
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const name = await repoName(params);
  if (!name) return {};
  return {
    title: `${name} as a prompt`,
    description: `A prompt for building something like ${name} with a coding agent.`,
    // One page for every repository on GitHub is not something to index.
    robots: { index: false },
  };
}

export default async function RepoPage({ params }: PageProps) {
  const name = await repoName(params);
  if (!name) notFound();
  return <PromptHome sharedInput={name} />;
}
