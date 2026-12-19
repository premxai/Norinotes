import type { Metadata } from "next";
import { ResumePage } from "@/components/app/ResumePage";

export const metadata: Metadata = { title: "Resume & Answers", robots: { index: false, follow: false } };

export default async function ResumeRoute({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  return <ResumePage initialTab={(await searchParams).tab === "answers" ? "answers" : "builder"} />;
}
