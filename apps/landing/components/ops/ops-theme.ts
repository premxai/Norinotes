import type { OpsServiceStatus } from "@/lib/api";

export type Palette = {
  dark: boolean;
  bg: string;
  sidebar: string;
  card: string;
  raised: string;
  hover: string;
  border: string;
  borderStrong: string;
  grid: string;
  ink: string;
  secondary: string;
  muted: string;
  sage: string;
  sageSoft: string;
  blue: string;
  blueSoft: string;
  ochre: string;
  ochreSoft: string;
  terracotta: string;
  terracottaSoft: string;
  stone: string;
  stoneSoft: string;
};

export const GRAPHITE: Palette = {
  dark: true,
  bg: "#09090b",
  sidebar: "#0c0c0f",
  card: "#0f0f12",
  raised: "#16161a",
  hover: "#1c1c21",
  border: "#222227",
  borderStrong: "#32323a",
  grid: "#1d1d22",
  ink: "#f4f4f5",
  secondary: "#a1a1aa",
  muted: "#71717a",
  sage: "#34a06a",
  sageSoft: "rgba(52,160,106,0.13)",
  blue: "#4c86c6",
  blueSoft: "rgba(76,134,198,0.14)",
  ochre: "#cc8b33",
  ochreSoft: "rgba(204,139,51,0.14)",
  terracotta: "#cc5460",
  terracottaSoft: "rgba(204,84,96,0.14)",
  stone: "#8b8378",
  stoneSoft: "rgba(139,131,120,0.15)",
};

export const PAPER: Palette = {
  dark: false,
  bg: "#fafaf9",
  sidebar: "#f5f5f4",
  card: "#ffffff",
  raised: "#f4f4f5",
  hover: "#ededef",
  border: "#e4e4e7",
  borderStrong: "#d4d4d8",
  grid: "#ececef",
  ink: "#18181b",
  secondary: "#52525b",
  muted: "#71717a",
  sage: "#1f7d4f",
  sageSoft: "rgba(31,125,79,0.10)",
  blue: "#29609e",
  blueSoft: "rgba(41,96,158,0.10)",
  ochre: "#b06d15",
  ochreSoft: "rgba(176,109,21,0.10)",
  terracotta: "#b83b48",
  terracottaSoft: "rgba(184,59,72,0.10)",
  stone: "#736b62",
  stoneSoft: "rgba(115,107,98,0.11)",
};

export function fmtNum(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 10_000) return `${(n / 1_000).toFixed(1)}k`;
  if (n >= 1_000) return n.toLocaleString("en-US");
  return String(n);
}

export function fmtExact(n: number): string {
  return Math.round(n).toLocaleString("en-US");
}

export function fmtUsd(n: number, digits = 2): string {
  if (n > 0 && n < 0.01 && digits === 2) return `$${n.toFixed(4)}`;
  return `$${n.toFixed(digits)}`;
}

export function fmtShortDate(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

export function fmtAgo(iso: string | null): string {
  if (!iso) return "never";
  const diff = Math.max(0, Date.now() - Date.parse(iso));
  const mins = Math.round(diff / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.round(hrs / 24)}d ago`;
}

export function fmtUptime(sec: number): string {
  const days = Math.floor(sec / 86_400);
  const hrs = Math.floor((sec % 86_400) / 3_600);
  const mins = Math.floor((sec % 3_600) / 60);
  if (days > 0) return `${days}d ${hrs}h`;
  if (hrs > 0) return `${hrs}h ${mins}m`;
  return `${mins}m`;
}

export function fmtDurationSec(sec: number | null): string {
  if (sec === null) return "—";
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}m ${s}s`;
}

export function shortModelLabel(model: string): string {
  if (model.startsWith("user-sessions")) return "user-sessions";
  return model;
}

export function statusMeta(status: OpsServiceStatus, p: Palette) {
  if (status === "operational") return { label: "Operational", color: p.sage, bg: p.sageSoft };
  if (status === "degraded") return { label: "Degraded", color: p.ochre, bg: p.ochreSoft };
  if (status === "down") return { label: "Down", color: p.terracotta, bg: p.terracottaSoft };
  return { label: "Unconfigured", color: p.muted, bg: p.raised };
}

export function modelTone(index: number, p: Palette): string {
  const tones = [p.blue, p.sage, p.ochre, p.stone, p.terracotta];
  return tones[index % tones.length] ?? p.blue;
}

export function humanizeReason(reason: string): string {
  return reason.replace(/_/g, " ").replace(/\b\w/g, (ch) => ch.toUpperCase());
}
