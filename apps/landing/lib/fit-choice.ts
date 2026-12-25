/*
 * How close a job must be before Nori picks it by itself (`minFit`), in three words instead of a number. Best Picks does
 * not use it. Somebody may have another number saved from before: the nearest choice shows, and nothing is saved until they
 * choose.
 */
export type FitChoice = "close" | "most" | "near";
export const FIT_CHOICES: { value: FitChoice; label: string; minFit: number }[] = [
  { value: "close", label: "Only close fits", minFit: 0.8 },
  { value: "most", label: "Most that fit", minFit: 0.6 },
  { value: "near", label: "Anything near", minFit: 0.4 },
];
export const minFitOf = (choice: FitChoice) => FIT_CHOICES.find((c) => c.value === choice)!.minFit;
/** Exactly between two, the usual one. */
export const fitChoiceOf = (minFit: number): FitChoice => (minFit > 0.705 ? "close" : minFit < 0.495 ? "near" : "most");
