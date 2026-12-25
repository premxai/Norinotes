import localFont from "next/font/local";

/**
 * Geist Mono, as the `geist` package sets it up (geist/font/mono), but not preloaded: the first screen only uses it for
 * one number, and the 70 KB file would otherwise compete with the hero for the first screen's budget (spec section 13).
 * The file comes from the `geist` package in the repo's node_modules.
 */
export const GeistMono = localFont({
  src: "../../../node_modules/geist/dist/fonts/geist-mono/GeistMono-Variable.woff2",
  variable: "--font-geist-mono",
  adjustFontFallback: false,
  fallback: ["ui-monospace", "SFMono-Regular", "Roboto Mono", "Menlo", "Monaco", "Liberation Mono", "DejaVu Sans Mono", "Courier New", "monospace"],
  weight: "100 900",
  preload: false,
});

/*
 * The dashboard's two fonts, loaded only by its layout: Figtree for text, Newsreader for headings. Both are SIL OFL
 * (licences beside the files). The Newsreader files are one cut (weight 400, optical size 36), 23 KB instead of the
 * variable font's 132 KB. The "ext" files hold the accented letters of names like Łukasz and load only when a page has one.
 */

export const Figtree = localFont({
  src: "./fonts/figtree-latin.woff2",
  variable: "--font-figtree",
  weight: "300 900",
  fallback: ["system-ui", "Segoe UI", "sans-serif"],
});
export const FigtreeExt = localFont({
  src: "./fonts/figtree-latin-ext.woff2",
  variable: "--font-figtree-ext",
  weight: "300 900",
  preload: false,
  adjustFontFallback: false,
  declarations: [{ prop: "unicode-range", value: "U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF" }],
});
export const Newsreader = localFont({
  src: "./fonts/newsreader-latin.woff2",
  variable: "--font-newsreader",
  weight: "400",
  adjustFontFallback: "Times New Roman",
  fallback: ["Georgia", "serif"],
});
export const NewsreaderExt = localFont({
  src: "./fonts/newsreader-latin-ext.woff2",
  variable: "--font-newsreader-ext",
  weight: "400",
  preload: false,
  adjustFontFallback: false,
  declarations: [{ prop: "unicode-range", value: "U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF" }],
});
