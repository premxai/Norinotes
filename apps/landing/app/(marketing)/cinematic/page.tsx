import { redirect } from "next/navigation";

/** Kept so old /cinematic links land on the new homepage film. */
export default function CinematicPreview() {
  redirect("/");
}
