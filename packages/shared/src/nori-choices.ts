/*
 * How Nori's two choices are said in words, the same in Settings and in Ask Nori: how close a job must be before Nori
 * picks it by itself (`minFit`), and how many it gets ready by itself (`aggressiveness`). Best Picks uses neither.
 */
export type FitChoice = "close" | "most" | "near";
export const FIT_CHOICES: { value: FitChoice; label: string; minFit: number }[] = [
  { value: "close", label: "Only close fits", minFit: 0.8 },
  { value: "most", label: "Most that fit", minFit: 0.6 },
  { value: "near", label: "Anything near", minFit: 0.4 },
];
export const minFitOf = (choice: FitChoice): number => FIT_CHOICES.find((c) => c.value === choice)!.minFit;
/** The nearest choice for any saved number; halfway between two, the usual one. */
export const fitChoiceOf = (minFit: number): FitChoice => (minFit > 0.705 ? "close" : minFit < 0.495 ? "near" : "most");
export const fitWords = (minFit: number): string => FIT_CHOICES.find((c) => c.value === fitChoiceOf(minFit))!.label;

export type AmountChoice = "cautious" | "balanced" | "wide";
export const AMOUNT_CHOICES: { value: AmountChoice; label: string }[] = [
  { value: "cautious", label: "Up to 10 a week, the very best" },
  { value: "balanced", label: "Up to 20 a week, good ones too" },
  { value: "wide", label: "Up to 30 a week, some long shots too" },
];
export const amountWords = (choice: AmountChoice): string => AMOUNT_CHOICES.find((c) => c.value === choice)!.label;
