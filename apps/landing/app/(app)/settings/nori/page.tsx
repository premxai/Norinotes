import type { Metadata } from "next";
import { NoriControls } from "@/components/app/settings/NoriControls";

export const metadata: Metadata = { title: "Nori · Settings", robots: { index: false, follow: false } };

export default function Page() {
  return <NoriControls />;
}
