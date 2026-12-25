import type { Metadata } from "next";
import { Account } from "@/components/app/settings/Account";

export const metadata: Metadata = { title: "Account · Settings", robots: { index: false, follow: false } };

export default function Page() {
  return <Account />;
}
