import type { Viewport } from "next";
import { AppShell } from "@/components/app/AppShell";
import { Figtree, FigtreeExt } from "./fonts";

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#fafaf7" },
    { media: "(prefers-color-scheme: dark)", color: "#141711" },
  ],
};

/** The dashboard's pages share one shell: the sidebar or the phone's tabs, the messages, the theme and the fonts. */
export default function AppLayout({ children }: { children: React.ReactNode }) {
  return <AppShell fonts={`${Figtree.variable} ${FigtreeExt.variable}`}>{children}</AppShell>;
}
