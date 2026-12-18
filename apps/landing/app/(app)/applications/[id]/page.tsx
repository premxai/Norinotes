import type { Metadata } from "next";

export const metadata: Metadata = { title: "Application", robots: { index: false, follow: false } };

/** One application open beside the list (dashboard v2): the same page as /applications, with this one chosen. */
export { default } from "../page";
