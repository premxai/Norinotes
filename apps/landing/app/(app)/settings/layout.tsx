import { SettingsFrame } from "@/components/app/settings/SettingsFrame";

/** The settings pages share the title and the list of sections. */
export default function SettingsLayout({ children }: { children: React.ReactNode }) {
  return <SettingsFrame>{children}</SettingsFrame>;
}
