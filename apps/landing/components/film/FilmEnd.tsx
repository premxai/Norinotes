import Link from "next/link";
import styles from "./FilmEnd.module.css";

const questions = [
  ["Can I use my current resume?", "Yes. Upload your resume and check the skills, projects and past roles Nori found."],
  ["Where does Nori find jobs?", "Nori checks employers’ careers pages for openings that match your experience and preferences."],
  ["Can I review each application?", "Yes. You can check your tailored resume and answers before sending them. Automatic applications are optional."],
];

export function FilmEnd() {
  return (
    <section id="get-started" className={styles.end} aria-labelledby="film-invitation">
      <div className={styles.invitation}>
        <h2 id="film-invitation">What would you do with your evenings back?</h2>
        <Link className={styles.start} href="/signup">
          Get started free <span aria-hidden="true">→</span>
        </Link>
      </div>

      <div className={styles.info}>
        <section id="pricing" aria-label="Pricing">
          <h3>Free to start</h3>
          <p>Create a free account, upload your resume and see which jobs match your experience.</p>
          <Link className={styles.signup} href="/signup">Create your account</Link>
        </section>
        <section id="faq" aria-label="Frequently asked questions">
          <h3>Common questions</h3>
          {questions.map(([question, answer]) => (
            <details key={question}>
              <summary>{question}</summary>
              <p>{answer}</p>
            </details>
          ))}
        </section>
      </div>

      <footer>
        <div className={styles.wordmark} aria-hidden="true">Norinote</div>
        <div className={styles.links}>
          <span>© Norinote</span>
          <Link href="/signin">Sign in</Link>
          <Link href="/privacy">Privacy</Link>
          <Link href="/terms">Terms</Link>
        </div>
      </footer>
    </section>
  );
}
