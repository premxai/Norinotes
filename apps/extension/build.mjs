import { copyFile } from "node:fs/promises";
import { build } from "esbuild";

await build({
  entryPoints: ["dashboard", "worker", "popup", "employer"].map(name => `src/${name}.ts`),
  bundle: true, minify: true, outdir: "dist", target: "chrome116", format: "iife",
});
for (const file of ["popup.html", "manifest.json"]) await copyFile(file, "dist/" + file);
