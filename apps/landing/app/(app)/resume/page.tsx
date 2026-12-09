import type { Metadata } from "next";
import { ResumePage } from "@/components/app/ResumePage";

export const metadata: Metadata = { title: "Resume & Answers", robots: { index: false, follow: false } };

export default function ResumeRoute() {
  return <ResumePage />;
}
