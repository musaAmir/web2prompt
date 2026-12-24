/** Names the main tools a repository is built with. */

export interface PackageJson {
  description?: unknown;
  bin?: unknown;
  dependencies?: Record<string, unknown>;
  devDependencies?: Record<string, unknown>;
}

/** Ordered by how much each says about the project. */
const NPM: Array<[string, string]> = [
  ["next", "Next.js"], ["nuxt", "Nuxt"], ["astro", "Astro"],
  ["@sveltejs/kit", "SvelteKit"], ["@remix-run/react", "Remix"],
  ["expo", "Expo"], ["react-native", "React Native"], ["electron", "Electron"],
  ["@tauri-apps/api", "Tauri"], ["react", "React"], ["vue", "Vue"],
  ["svelte", "Svelte"], ["@angular/core", "Angular"], ["solid-js", "Solid"],
  ["express", "Express"], ["fastify", "Fastify"], ["hono", "Hono"],
  ["@nestjs/core", "NestJS"], ["three", "Three.js"], ["d3", "D3"],
  ["tailwindcss", "Tailwind CSS"], ["prisma", "Prisma"],
  ["@prisma/client", "Prisma"], ["drizzle-orm", "Drizzle"],
  ["@supabase/supabase-js", "Supabase"], ["firebase", "Firebase"],
  ["mongoose", "MongoDB"], ["pg", "PostgreSQL"], ["stripe", "Stripe"],
  ["socket.io", "Socket.IO"], ["vite", "Vite"], ["typescript", "TypeScript"],
];

const PYTHON: Array<[string, string]> = [
  ["django", "Django"], ["fastapi", "FastAPI"], ["flask", "Flask"],
  ["streamlit", "Streamlit"], ["torch", "PyTorch"], ["tensorflow", "TensorFlow"],
  ["scikit-learn", "scikit-learn"], ["pandas", "pandas"], ["numpy", "NumPy"],
  ["click", "Click"], ["typer", "Typer"],
];

const FILES: Array<[RegExp, string]> = [
  [/^Cargo\.toml$/, "Rust"], [/^go\.mod$/, "Go"], [/^Package\.swift$/, "Swift"],
  [/^pubspec\.yaml$/, "Flutter"], [/^Gemfile$/, "Ruby"], [/^composer\.json$/, "PHP"],
  [/^pom\.xml$/, "Java"], [/^build\.gradle(?:\.kts)?$/, "Gradle"],
  [/^mix\.exs$/, "Elixir"], [/\.csproj$|\.sln$/, "C# and .NET"],
  [/^pyproject\.toml$|^requirements\.txt$|^setup\.py$/, "Python"],
  [/^(?:Dockerfile|docker-compose\.ya?ml|compose\.ya?ml)$/, "Docker"],
];

export function detectStack(
  packageJson: PackageJson | null,
  pythonManifest: string,
  files: string[]
): string[] {
  const found = new Set<string>();
  const packages = { ...packageJson?.devDependencies, ...packageJson?.dependencies };
  for (const [name, label] of NPM) if (Object.hasOwn(packages, name)) found.add(label);

  const python = pythonManifest.toLowerCase();
  for (const [name, label] of PYTHON) {
    if (new RegExp(`(?:^|["'\\s])${name}(?=$|["'\\s=<>~!\\[;,])`, "m").test(python)) {
      found.add(label);
    }
  }
  for (const [pattern, label] of FILES) {
    if (files.some((file) => pattern.test(file))) found.add(label);
  }
  return [...found].slice(0, 7);
}
