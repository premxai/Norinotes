import type { Metadata } from "next";
import { AutopilotFilm } from "@/components/film/AutopilotFilm";
import { FilmEnd } from "@/components/film/FilmEnd";

export const metadata: Metadata = {
  title: { absolute: "Norinote — Close your laptop. Nori keeps applying." },
  description:
    "Set your preferences once, close your laptop, and Nori finds jobs, tailors your resume, and applies while you sleep.",
};

export default function Home() {
  return (
    <main id="main">
      <AutopilotFilm />
      <FilmEnd />
    </main>
  );
}
