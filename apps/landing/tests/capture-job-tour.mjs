// Run from apps/landing with the local development app on :3400, Chrome and ffmpeg.
import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { once } from "node:events";

const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 820 } });
  await page.goto("http://localhost:3400/jobs?demo=1");
  await page.getByText("Elena Vance", { exact: true }).first().waitFor();
  await page.getByText("Senior Product Engineer", { exact: true }).first().waitFor();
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
    "-movflags", "+faststart", "public/tour/job-search.mp4",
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
    await moveTo(387, 349, 21);
    for (const name of ["Details", "Fit Breakdown", "Form Preview"]) {
      const control = page.getByText(name, { exact: true }).first();
      await control.waitFor();
      const rect = await control.boundingBox();
      await moveTo(rect.x + rect.width / 2, rect.y + rect.height / 2, 15);
      await control.click();
      await frame();
      await moveTo(1090, name === "Details" ? 388 : 503, 26);
      if (name === "Form Preview") {
        const question = page.getByText("What excites you about this team?", { exact: true });
        await question.scrollIntoViewIfNeeded();
        const box = await question.boundingBox();
        await moveTo(box.x + 80, box.y + 20, 20);
        await moveTo(x, y, 20);
      }
    }
  } finally {
    encoder.stdin.end();
  }
  if ((await result)[0] !== 0) throw new Error("Video encoding failed");
} finally {
  await browser.close();
}
