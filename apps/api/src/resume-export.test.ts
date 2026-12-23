import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getDocumentProxy } from "unpdf";
import { chromiumInstalled } from "@norinote/tailor";
import { makeApi, type Api } from "./testkit.js";
import { draftContent, ResumeDraft } from "./resume-export.js";

const path = "/api/profile/resume-pdf";
const draft = {
  fullName: "Alex Morgan",
  contact: { email: "alex@example.test", phone: "", location: "Austin", linkedin: "", github: "", website: "" },
  summary: "Platform engineer building reliable systems.",
  skills: [{ group: "Core", items: "Rust, SQL" }],
  experience: Array.from({ length: 25 }, (_, i) => ({
    company: "Company " + i, title: "Engineer", start: String(2025 - i), end: String(2026 - i),
    companyUrl: "", titleUrl: "", location: "Remote",
    bullets: Array.from({ length: 3 }, (_, j) => ({ id: "duplicate", text: `Delivered service ${j} and improved its reliability for the payments team.` })),
  })),
  education: [], projects: [], certifications: [],
  template: "classic", size: "a4", font: "inter", trim: false, maxPages: 9, theme: { margin: 2 },
};

describe("builder PDF export", () => {
  let api: Api;
  beforeAll(async () => { api = await makeApi(); });
  afterAll(() => api.close());

  it("requires authentication and validates the draft before rendering", async () => {
    expect((await api.call("POST", path, { body: draft })).status).toBe(401);
    const { cookie } = await api.signup("invalid-draft@example.com");
    expect((await api.call("POST", path, { cookie, body: { ...draft, fullName: "" } })).status).toBe(400);
    const content = draftContent(ResumeDraft.parse(draft));
    expect(content.skills[0]?.items).toEqual(["Rust", "SQL"]);
    expect(new Set(content.experience.flatMap((r) => r.bullets.map((b) => b.id))).size).toBe(75);
  });

  it.skipIf(!chromiumInstalled())("downloads one Letter page even when the role floor alone overflows", async () => {
    const { cookie } = await api.signup("builder@example.com");
    const res = await api.app.request(path, {
      method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify(draft),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/pdf");
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect(res.headers.get("content-disposition")).toContain("Alex-Morgan-Resume.pdf");
    const doc = await getDocumentProxy(new Uint8Array(await res.arrayBuffer()));
    expect(doc.numPages).toBe(1);
    const page = await doc.getPage(1);
    expect(page.view).toEqual([0, 0, 612, 792]);
    const text = (await page.getTextContent()).items.map((i) => "str" in i ? i.str : "").join(" ");
    expect(text).toContain("Alex Morgan");
    expect(text).toContain("Company 0");
    expect(text).not.toContain("Company 24");
    expect(api.queued).toEqual([]);
  });
});
