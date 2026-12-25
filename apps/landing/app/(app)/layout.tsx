import type { Viewport } from "next";
import { AppShell } from "@/components/app/AppShell";
import { Figtree, FigtreeExt, Newsreader, NewsreaderExt } from "../fonts";

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#161615" },
  ],
};

/** The dashboard's pages share one shell: the sidebar or the phone's tabs, the messages, the theme and the fonts. */
export default function AppLayout({ children }: { children: React.ReactNode }) {
  return <AppShell fonts={`${Figtree.variable} ${FigtreeExt.variable} ${Newsreader.variable} ${NewsreaderExt.variable}`}>{children}</AppShell>;
}
