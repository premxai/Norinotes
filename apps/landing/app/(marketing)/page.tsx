import type { Metadata } from "next";
import { AutopilotFilm } from "@/components/film/AutopilotFilm";
import { FilmEnd } from "@/components/film/FilmEnd";

export const metadata: Metadata = {
  title: { absolute: "Nori — Close your laptop. Nori keeps applying." },
  description:
    "Set your preferences once. Nori finds jobs, tailors your resume and gets each application ready; you check it and send it from your own Chrome.",
};

export default function Home() {
  return (
    <main id="main">
      <AutopilotFilm />
      <FilmEnd />
    </main>
  );
}
