import alternate from "./generated/onet/titles.json" with { type: "json" };
import official from "./generated/onet/occupations.json" with { type: "json" };

// Keep common searches and newer roles ahead of the O*NET variants.
const common = [
  "Software Engineer", "AI Engineer", "Machine Learning Engineer", "Data Scientist", "Data Engineer",
  "Product Manager", "Product Designer", "UX Designer", "UI Designer", "UX Researcher", "UI/UX Designer",
  "Backend Engineer", "Frontend Engineer", "Full Stack Engineer", "Full Stack Developer", "Software Developer",
  "Backend Developer", "Frontend Developer", "DevOps Engineer", "Site Reliability Engineer", "Platform Engineer",
  "Cloud Engineer", "Security Engineer", "QA Engineer", "Engineering Manager", "Mobile Developer",
  "iOS Engineer", "Android Engineer", "ML Engineer", "AI Researcher", "Research Scientist", "Solutions Architect",
  "Technical Program Manager", "Customer Success Manager", "Account Executive", "Business Analyst", "Data Analyst",
];

const key = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ").replace(/\b(front|back)[- ]end /, "$1end ").replace(/\bfull-stack /, "full stack ");
const titles = new Map<string, string>();
for (const title of [...common, ...alternate.titles.map(({ t }) => t), ...official.occupations.map(({ title }) => title)]) {
  // O*NET includes abbreviations inline, e.g. Registered Nurse (RN).
  for (const variant of [title, title.replace(/ \([^)]+\)$/, "")]) {
    const normalized = key(variant);
    if (!titles.has(normalized)) titles.set(normalized, variant);
  }
}

const level = /^(?:senior staff|senior|sr\.?|junior|jr\.?|staff|lead|principal|entry[- ]level|associate) /;

export function isJobTitle(value: string): boolean {
  const title = key(value);
  return titles.has(title) || titles.has(title.replace(level, "").replace(/ (?:i{1,3}|iv|[1-4]|intern)$/, ""));
}

export function suggestTitles(value: string): string[] {
  const query = key(value);
  if (!query) return [];
  const prefix = query.match(level)?.[0] ?? "";
  const search = query.slice(prefix.length);
  const matches: string[] = [];
  for (const [name, title] of titles) {
    if (name.startsWith(search)) matches.push(prefix ? value.trim().slice(0, prefix.length) + title : title);
    if (matches.length === 6) break;
  }
  return matches;
}
