export type Change = {
  label: string;
  kind: "text" | "textarea" | "select" | "checkbox" | "radio";
  value: string;
};
export type Bundle = {
  applyUrl: string;
  title: string;
  answers: Record<string, string>;
  slots: Record<string, string>;
  hints: { label: string; slot: string; strategy?: string }[];
  resume: { url: string; filename: string } | null;
  pdf?: string;
};
export type Handoff = {
  id: string;
  dashboard: number;
  origin: string;
  title: string;
  expires: number;
};

export async function handoff(tab: number): Promise<Handoff | undefined> {
  const session: Handoff | undefined = (await chrome.storage.session.get(String(tab)))[tab];
  return session && session.expires > Date.now() ? session : undefined;
}
