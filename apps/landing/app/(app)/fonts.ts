import localFont from "next/font/local";

/*
 * The app's font, loaded only by the pages that use it (a file of its own: Next preloads every font of a file wherever
 * that file is used). SIL OFL, licence beside the files. The "ext" file holds the accented letters of names like Łukasz
 * and loads only when a page has one.
 */

export const Figtree = localFont({
  src: "../fonts/figtree-latin.woff2",
  variable: "--font-figtree",
  weight: "300 900",
  fallback: ["system-ui", "Segoe UI", "sans-serif"],
});
export const FigtreeExt = localFont({
  src: "../fonts/figtree-latin-ext.woff2",
  variable: "--font-figtree-ext",
  weight: "300 900",
  preload: false,
  adjustFontFallback: false,
  declarations: [{ prop: "unicode-range", value: "U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF" }],
});
