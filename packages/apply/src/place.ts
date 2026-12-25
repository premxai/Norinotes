/** Which of a site's place suggestions is the person's. No browser here: the Chrome extension uses it too. */
const norm = (s: string) => s.toLowerCase().replace(/\*/g, "").replace(/\s+/g, " ").trim();

const US_STATES: Record<string, string> = {
  AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado", CT: "Connecticut", DE: "Delaware",
  DC: "District of Columbia", FL: "Florida", GA: "Georgia", HI: "Hawaii", ID: "Idaho", IL: "Illinois", IN: "Indiana", IA: "Iowa",
  KS: "Kansas", KY: "Kentucky", LA: "Louisiana", ME: "Maine", MD: "Maryland", MA: "Massachusetts", MI: "Michigan", MN: "Minnesota",
  MS: "Mississippi", MO: "Missouri", MT: "Montana", NE: "Nebraska", NV: "Nevada", NH: "New Hampshire", NJ: "New Jersey",
  NM: "New Mexico", NY: "New York", NC: "North Carolina", ND: "North Dakota", OH: "Ohio", OK: "Oklahoma", OR: "Oregon",
  PA: "Pennsylvania", RI: "Rhode Island", SC: "South Carolina", SD: "South Dakota", TN: "Tennessee", TX: "Texas", UT: "Utah",
  VT: "Vermont", VA: "Virginia", WA: "Washington", WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming",
};

const STATE_NAMES = new Set(Object.values(US_STATES).map(norm));
/** "TX" and "Texas", "USA" and "United States" are the same place. */
const placeName = (seg: string): string =>
  /^(us|usa|u\.s\.(a\.)?|united states( of america)?)$/.test(seg) ? "united states" : norm(US_STATES[seg.toUpperCase()] ?? seg);

/**
 * The suggestion that means `value` ("San Francisco, CA, United States"): it starts with the city, and names the state
 * and the country when the value does (spelled out or short, either way round). Never one in another state than the value
 * names: "Portland, Maine" is not Portland, Oregon. -1 when none fits.
 */
export function pickLocation(texts: string[], value: string): number {
  const parts = (s: string) => norm(s).split(",").map((x) => x.trim()).filter(Boolean);
  const [city, ...rest] = parts(value);
  if (!city) return -1;
  const extras = rest.map(placeName);
  const state = extras.find((x) => STATE_NAMES.has(x));
  let best = -1;
  let bestScore = 0;
  texts.forEach((raw, i) => {
    const [first, ...more] = parts(raw);
    if (first !== city) return;
    const segs = more.map(placeName);
    if (state && segs.length && !segs.includes(state)) return;
    const score = 1 + segs.filter((seg) => extras.includes(seg)).length;
    if (score > bestScore) { best = i; bestScore = score; }
  });
  return best;
}
