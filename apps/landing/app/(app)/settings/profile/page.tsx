import type { Metadata } from "next";
import { AboutYou } from "@/components/app/settings/AboutYou";

export const metadata: Metadata = { title: "About you · Settings", robots: { index: false, follow: false } };

export default function Page() {
  return <AboutYou />;
}
