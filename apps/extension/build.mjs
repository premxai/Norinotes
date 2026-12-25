import { copyFile, writeFile } from "node:fs/promises";
import { Buffer } from "node:buffer";
import { build } from "esbuild";

await build({
  entryPoints: ["dashboard", "worker", "popup", "employer", "frame"].map(name => `src/${name}.ts`),
  bundle: true, minify: true, outdir: "dist", target: "chrome116", format: "iife",
});
// The apply engine's own reading of "the employer has it" is kept as page script text. Extensions may not evaluate text,
// so it is written out as a file: one rule for what counts as sent, on the server and here.
const { outputFiles } = await build({ entryPoints: ["../../packages/apply/src/dom.ts"], bundle: true, write: false, format: "esm" });
const { RECEIPTS_SCRIPT, UPLOAD_READY_SCRIPT } = await import("data:text/javascript;base64," + Buffer.from(outputFiles[0].contents).toString("base64"));
await writeFile("dist/receipts.js", `globalThis.noriReceipts = ${RECEIPTS_SCRIPT};\nglobalThis.noriUploadReady = ${UPLOAD_READY_SCRIPT};\n`);
for (const file of ["popup.html", "manifest.json"]) await copyFile(file, "dist/" + file);
