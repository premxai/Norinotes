// Run from apps/landing with the local development app on :3400, Chrome and ffmpeg: node tests/capture-job-tour.mjs [out.mp4]
import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { once } from "node:events";

const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 820 } });
  await page.goto("http://localhost:3400/jobs?demo=1");
  const job = page.locator("main").getByRole("button", { name: "Senior Product Designer", exact: true }).first();
  await job.waitFor();
  await page.addStyleTag({ content: "nextjs-portal { display: none !important }" });
  await page.evaluate(() => document.fonts.ready);
  // Chrome screenshots omit the hardware pointer. Give the recorded pointer a halo.
  const pointer = await page.evaluateHandle(() => {
    const el = document.createElement("div");
    el.style.cssText = "position:fixed;pointer-events:none;z-index:2147483647;width:16px;height:16px;background:#214f3d;border:2px solid white;border-radius:50%;box-shadow:0 0 0 11px #5c98684d;left:-8px;top:-8px";
    document.body.append(el);
    return el;
  });
  const encoder = spawn("ffmpeg", [
    "-y", "-loglevel", "error", "-f", "image2pipe", "-framerate", "12", "-i", "-",
    "-an", "-c:v", "libx264", "-preset", "fast", "-crf", "16", "-pix_fmt", "yuv420p",
    "-movflags", "+faststart", process.argv[2] ?? "public/tour/job-search.mp4",
  ], { stdio: ["pipe", "inherit", "inherit"] });
  const result = once(encoder, "close");
  async function frame() {
    const pixels = await page.screenshot({ type: "jpeg", quality: 96 });
    if (!encoder.stdin.write(pixels)) await once(encoder.stdin, "drain");
  }
  let x = 600, y = 195;
  async function moveTo(nextX, nextY, frames) {
    for (let i = 1; i <= frames; i++) {
      const t = (1 - Math.cos(Math.PI * i / frames)) / 2;
      const px = x + (nextX - x) * t, py = y + (nextY - y) * t;
      await page.mouse.move(px, py);
      await pointer.evaluate((el, [a, b]) => { el.style.transform = `translate(${a}px,${b}px)`; }, [px, py]);
      await frame();
    }
    x = nextX;
    y = nextY;
  }
  try {
    const card = await job.boundingBox();
    await moveTo(card.x + 90, card.y + card.height / 2, 21);
    await job.click();
    const panel = page.getByRole("dialog", { name: "Job", exact: true });
    await panel.waitFor();
    for (const part of ["Why it fits you", "About the job", "Their form"]) {
      const section = panel.getByRole("region", { name: part });
      await section.waitFor();
      const box = await section.boundingBox();
      const top = box.y > 620 ? box.y - 180 : 0;
      for (let i = 0; i < 18 && top; i++) {
        await page.mouse.wheel(0, top / 18);
        await frame();
      }
      const now = await section.boundingBox();
      await moveTo(now.x + 120, Math.min(now.y + 60, 700), 20);
      await moveTo(x, y, 14);
    }
  } finally {
    encoder.stdin.end();
  }
  if ((await result)[0] !== 0) throw new Error("Video encoding failed");
} finally {
  await browser.close();
}
