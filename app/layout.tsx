import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  metadataBase: new URL("https://web2prompt.vercel.app"),
  title: { default: "Web2Prompt", template: "%s | Web2Prompt" },
  description:
    "Turn any website or public GitHub repo into a plain-language prompt for a coding agent.",
  openGraph: {
    title: "Web2Prompt",
    description:
      "Turn any website or public GitHub repo into a plain-language prompt for a coding agent.",
    siteName: "Web2Prompt",
    type: "website",
  },
  icons: {
    icon: [{ url: "/icon.svg", type: "image/svg+xml" }],
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full bg-[#fffdf8] antialiased`}
    >
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
