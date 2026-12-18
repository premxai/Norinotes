import { OnboardingFrame } from "@/components/onboarding/OnboardingFrame";

export default function OnboardingLayout({ children }: { children: React.ReactNode }) {
  return <OnboardingFrame>{children}</OnboardingFrame>;
}
