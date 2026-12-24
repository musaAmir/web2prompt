import { PromptHome } from "@/components/prompt-home";

type PageProps = {
  searchParams: Promise<{ url?: string | string[] }>;
};

export default async function Home({ searchParams }: PageProps) {
  const { url } = await searchParams;
  return <PromptHome sharedInput={typeof url === "string" ? url : ""} />;
}
