/**
 * What Nori keeps from answers the person gives on the employer's own page. The pages are saved public forms (Lever,
 * Ashby, Greenhouse; packages/apply/src/fixtures/forms) served from this machine: nothing is sent anywhere.
 */
import { build } from "esbuild";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startFormServer, type FormServer } from "../../../packages/apply/src/test-helpers.js";

let browser: Browser, forms: FormServer, script: string;
beforeAll(async () => {
  const built = await build({ entryPoints: ["apps/extension/src/form.ts"], globalName: "fixture", format: "iife", bundle: true, write: false });
  script = built.outputFiles[0]!.text;
  forms = await startFormServer();
  browser = await chromium.launch();
}, 60_000);
const newPage = async () => {
  const page = await browser.newPage();
  page.setDefaultTimeout(10_000);
  return page;
};
afterAll(async () => {
  await browser?.close();
  await forms?.close();
});

type Given = { answers?: Record<string, string>; slots?: Record<string, string>; hints?: unknown[] };
/** Fills the page as the extension does, and keeps the person's edits the way its worker does: the last one per question. */
async function start(page: Page, given: Given = {}) {
  await page.addScriptTag({ content: script });
  return page.evaluate(`window.kept = {}; fixture.fillForm(${JSON.stringify({ hints: [], slots: {}, answers: {}, ...given })},
    c => { if (c.value) kept[c.label] = c.value; else delete kept[c.label]; }, new AbortController().signal).then(r => ({ filled: r.filled, missing: r.missing }))`);
}
const kept = (page: Page) => page.evaluate("window.kept");
async function open(id: string, given?: Given) {
  const page = await newPage();
  await page.goto(`${forms.origin}/forms/${id}.html`);
  await start(page, given);
  return page;
}
async function show(html: string, given?: Given) {
  const page = await newPage();
  await page.setContent(html);
  return { page, result: await start(page, given) };
}

/** One question the way Lever writes its custom cards and surveys. Made-up words around its real markup. */
const lever = (kind: string, question: string, answer: string, required = true) =>
  `<li class="application-question custom-question"><div><div class="application-label full-width ${kind}"><div class="text">${question}${required ? '<span class="required">✱</span>' : ""}</div></div><div class="application-field full-width${required ? " required-field" : ""}">${answer}</div></div></li>`;
const choices = (type: "radio" | "checkbox", name: string, options: string[], required = false) =>
  `<ul data-qa="${type === "radio" ? "multiple-choice" : "checkboxes"}">${options.map((o) => `<li><label><input type="${type}" name="${name}" value="${o}"${required ? " required" : ""}><span class="application-answer-alternative">${o}</span></label></li>`).join("")}</ul>`;
const area = (name: string) => `<textarea class="card-field-input" name="${name}" placeholder="Type your response" required="required"></textarea>`;
const leverForm = (...questions: string[]) => `<form id="application-form"><ul>${questions.join("")}</ul></form>`;

describe("Lever", () => {
  it("keeps the answers typed on its page under the question, but not a home address", async () => {
    const { page } = await show(leverForm(
      lever("multiple-choice", "Are you willing to relocate to Denver?", choices("radio", "cards[a][field0]", ["Yes", "No"], true)),
      lever("textarea", "What is your full address?", area("cards[a][field1]")),
      lever("textarea", "Do you have at least 5 years of experience with TypeScript?", area("cards[a][field2]")),
      lever("dropdown", "Which shift do you like best?", '<div class="application-dropdown"><select name="cards[a][field3]"><option value="">Select ...</option><option value="Early">Early</option><option value="Late">Late</option></select></div>'),
      lever("text", "What is your favourite editor?", '<input class="card-field-input" type="text" name="cards[a][field4]" placeholder="Type your response">'),
    ));
    await page.getByLabel("Yes").check();
    await page.locator("textarea").nth(0).fill("1 Example Street, Sampletown");
    await page.locator("textarea").nth(1).fill("Yes, six years.");
    await page.locator("select").press("End"); // a real key press: what Playwright selects by itself is no person's change
    await page.locator("[name='cards[a][field4]']").fill("Vim");
    await page.locator("select").focus();
    expect(await kept(page)).toEqual({
      "Are you willing to relocate to Denver?": "Yes",
      "Do you have at least 5 years of experience with TypeScript?": "Yes, six years.",
      "Which shift do you like best?": "Late",
      "What is your favourite editor?": "Vim",
    });
    await page.getByLabel("No").check();
    expect(await kept(page)).toMatchObject({ "Are you willing to relocate to Denver?": "No" });
    await page.close();
  }, 60_000);

  it("fills as before, ticks only the box an answer names, and counts what is required", async () => {
    const { page, result } = await show(leverForm(
      lever("multiple-select", "Are you eligible to work in the United States?", choices("checkbox", "cards[a][field0]", ["Yes", "No"])),
      lever("multiple-select", "Which languages do you speak?", choices("checkbox", "cards[a][field1]", ["English", "French", "German"])),
      lever("multiple-select", "Stay connected", choices("checkbox", "cards[a][field2]", ["I understand that next steps come by email"], true)),
      lever("textarea", "Do you have experience with payment systems?", area("cards[a][field3]")),
      lever("textarea", "Why Acme?", area("cards[a][field4]")),
      lever("multiple-choice", "Can you travel?", choices("radio", "cards[a][field5]", ["Yes", "No"])),
    ), { answers: { "field:cards[a][field0]": "Yes", "field:cards[a][field1]": "English; German", "field:cards[a][field2]": "Yes", "field:cards[a][field3]": "Four years.", "field:Can you travel?": "No" } });
    expect(await page.locator("input:checked").evaluateAll((all) => all.map((e) => (e as HTMLInputElement).value)))
      .toEqual(["Yes", "English", "German", "I understand that next steps come by email", "No"]);
    expect(await page.locator("textarea").first().inputValue()).toBe("Four years.");
    expect(result).toEqual({ filled: 6, missing: 1 });
    expect(await page.locator("textarea").last().evaluate((e) => e.style.outline)).toContain("solid");
    await page.close();
  }, 60_000);

  it("a group of boxes is one answer (saved page)", async () => {
    const page = await open("lever-palantir-0ccbe620");
    const box = (value: string) => page.locator(`input[name^="cards["][value="${value}"]`);
    await box("English (ENG)").press("Space");
    await page.locator('input[name^="cards["][type=checkbox]').nth(2).press("Space");
    const second = await page.locator('input[name^="cards["][type=checkbox]').nth(2).getAttribute("value");
    expect(await kept(page)).toEqual({ "Language Skill(s) (Check all that apply)": `English (ENG); ${second}` });
    await box("English (ENG)").press("Space");
    expect(await kept(page)).toEqual({ "Language Skill(s) (Check all that apply)": second });
    await page.close();
  }, 60_000);

  it.each([["lever-leverdemo-ad208490", 20], ["lever-spotify-2a55d6c9", 50], ["lever-shieldai-66ab9907", 9]])("its survey is never learned (saved page %s)", async (id, atLeast) => {
    const page = await open(id);
    // Some surveys show for one country only.
    await page.evaluate(() => {
      for (const el of document.querySelectorAll('[name^="surveysResponses["]')) for (let up = el.parentElement; up; up = up.parentElement) if (getComputedStyle(up).display === "none") up.style.setProperty("display", "block", "important");
    });
    await start(page);
    const survey = page.locator('[name^="surveysResponses["]:is([type=radio],[type=checkbox]), [name^="eeo["]:is([type=radio],select), [name=pronouns][type=checkbox]');
    let answered = 0;
    for (const el of await survey.all()) {
      if (!await el.isVisible()) continue;
      if (await el.evaluate((e) => e.tagName) === "SELECT") await el.press("ArrowDown"); else await el.press("Space");
      answered++;
    }
    expect(answered, id).toBeGreaterThanOrEqual(atLeast);
    expect(await kept(page), id).toEqual({});
    await page.close();
  }, 60_000);
});

describe("surveys on any site", () => {
  it.each([
    ["boxes with a neutral question", `<fieldset><legend>Which of these describe you?</legend>${["Asian", "White", "Prefer not to say"].map((o) => `<label><input type="checkbox" name="d">${o}</label>`).join("")}</fieldset>`],
    ["boxes with no question", ["Asian", "Two or more races"].map((o) => `<label><input type="checkbox">${o}</label>`).join("")],
    ["radios", `<div role="radiogroup" aria-label="Which describes you best?">${["Man", "Woman", "Non-binary"].map((o) => `<label><input type="radio" name="g">${o}</label>`).join("")}</div>`],
    ["an age range", `<div role="radiogroup" aria-label="Your age range">${["18-24", "25-34"].map((o) => `<label><input type="radio" name="g">${o}</label>`).join("")}</div>`],
    ["a disability statement", `<div role="radiogroup" aria-label="Please choose one">${["Yes, I have a disability, or have had one in the past", "No, I do not have a disability"].map((o) => `<label><input type="radio" name="g">${o}</label>`).join("")}</div>`],
    ["Ashby's survey", `<div class="ashby-survey-form-container"><div data-field-path="q"><fieldset><label class="ashby-application-form-question-title">How do you see yourself?</label>${["Group one", "Group two"].map((o, i) => `<span><input type="checkbox" id="o${i}" name="${o}"></span><label for="o${i}">${o}</label>`).join("")}</fieldset></div></div>`],
  ])("%s", async (_, html) => {
    const { page } = await show(`<form>${html}</form>`);
    for (const el of await page.locator("input").all()) await el.check();
    expect(await kept(page)).toEqual({});
    await page.close();
  }, 60_000);

  it("boxes with names of their own are ticked by their own answers", async () => {
    const { page } = await show(`<form><fieldset><legend>Your tools</legend><label><input type="checkbox" name="figma">Figma</label><label><input type="checkbox" name="linear">Linear</label><label><input type="checkbox" id="g">GitHub</label></fieldset></form>`,
      { answers: { "field:linear": "Yes", "field:g": "Yes" } });
    expect(await page.locator("input").evaluateAll((all) => all.map((e) => (e as HTMLInputElement).checked))).toEqual([false, true, true]);
    await page.close();
  }, 60_000);

  it("boxes with no question teach nothing, and a single box still does", async () => {
    const { page } = await show(`<form><label><input type="checkbox" name="t">Red</label><label><input type="checkbox" name="t">Blue</label>
      <fieldset><legend>About you</legend><label>Nickname<input></label><label>Team<select><option>A</option></select></label>
        <label><input type="checkbox" name="car">I own a car</label><label><input type="checkbox" name="boat">I own a boat</label></fieldset></form>`);
    await page.getByLabel("Red").check();
    await page.getByLabel("I own a car").check();
    expect(await kept(page)).toEqual({ "I own a car": "Yes" });
    await page.close();
  }, 60_000);
});

describe("Ashby and Greenhouse (saved pages)", () => {
  it("Ashby: texts, yes or no, radios and groups of boxes are kept under their question", async () => {
    let page = await open("ashby-cohere-7133d205");
    await page.locator("fieldset").getByLabel("Yes").check();
    await page.locator('[data-field-path="6ad514c7-1228-4b7c-99cc-5ba3af59c967"] textarea').fill("A map of our services");
    await page.locator('[data-field-path="ffb715a5-0eb6-437b-8b25-ca7860a47435"]').getByRole("button", { name: "No" }).click();
    expect(await kept(page)).toEqual({
      "Are you authorized to work in the country you currently reside in?": "Yes",
      "In a few words, what is the favourite internal application you've built?": "A map of our services",
      "Do you, now or in the future, require sponorship to work in the country you currently reside in?": "No",
    });
    await page.close();

    // Its boxes are named after their own words.
    const ashby = (title: string, options: string[]) => `<div data-field-path="${title.length}"><fieldset class="ashby-application-form-input-checkbox-group"><label class="_required ashby-application-form-question-title" for="${title.length}">${title}</label>${options.map((o, i) => `<div><span><input type="checkbox" id="${title.length}-labeled-checkbox-${i}" name="${o}"></span><label for="${title.length}-labeled-checkbox-${i}">${o}</label></div>`).join("")}</fieldset></div>`;
    ({ page } = await show(ashby("Which tools do you use?", ["GitHub", "Figma", "Linear"]) + ashby("What do you want to build here?", ["Yes", "No"]), { answers: { "field:23": "Figma", "field:31": "Yes" }, slots: { github: "https://github.com/ada-example" } }));
    expect(await page.locator("input:checked").evaluateAll((all) => all.map((e) => (e as HTMLInputElement).name))).toEqual(["Figma", "Yes"]);
    await page.getByLabel("GitHub").check();
    expect(await kept(page)).toEqual({ "Which tools do you use?": "GitHub; Figma" });
    await page.close();
  }, 60_000);

  it("Greenhouse: texts and boxes are kept under their question", async () => {
    let page = await open("greenhouse-discord-88407560");
    await page.getByLabel("Why do you want to work at Discord?").fill("Small teams.");
    await page.getByLabel("LinkedIn Profile").fill("https://www.linkedin.com/in/ada-example");
    await page.getByLabel("LinkedIn Profile").blur();
    expect(await kept(page)).toEqual({ "Why do you want to work at Discord?": "Small teams." });
    await page.close();

    // Its boxes, around a question that is learned.
    const box = (value: number, text: string) => `<div class="checkbox__wrapper"><div class="checkbox__input"><input description="Which tools do you use?" required type="checkbox" id="question_1[]_${value}" name="question_1[]" value="${value}"></div><label for="question_1[]_${value}">${text}</label></div>`;
    ({ page } = await show(`<form><fieldset class="checkbox" id="question_1[]" aria-required="true"><legend class="label checkbox__description">Which tools do you use?<!-- --> <span class="required">*</span></legend>${box(11, "Figma")}${box(12, "Linear")}</fieldset></form>`));
    await page.getByLabel("Figma").check();
    await page.getByLabel("Linear").check();
    expect(await kept(page)).toEqual({ "Which tools do you use?": "Figma; Linear" });
    await page.close();
  }, 60_000);
});
