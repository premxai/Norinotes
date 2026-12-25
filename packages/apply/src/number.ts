/**
 * What a box that takes only digits holds for an answer: "165,000 USD per year" is 165000, a phone number is its digits
 * without the country code. Null when the answer holds no number, or more than one ("5 to 7"). No browser
 * here: the Chrome extension can use it too.
 */
export function bareNumber(value: string, phone: boolean): string | null {
  if (phone) return value.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "") || null;
  const found = [...value.replace(/(\d),(?=\d{3}\b)/g, "$1").matchAll(/(\d+(?:\.\d+)?)\s*([km]\b)?/gi)];
  if (found.length !== 1) return null;
  const [, n, scale] = found[0]!;
  return String(Number(n) * (/k/i.test(scale ?? "") ? 1000 : scale ? 1_000_000 : 1));
}
