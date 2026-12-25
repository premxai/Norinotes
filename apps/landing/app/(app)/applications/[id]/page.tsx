import type { Metadata } from "next";
import { ApplicationPage } from "@/components/app/application/ApplicationPage";

export const metadata: Metadata = { title: "Application", robots: { index: false, follow: false } };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  return <ApplicationPage id={(await params).id} />;
}
