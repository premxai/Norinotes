import Image from "next/image";
import Link from "next/link";
import { InteractiveNori } from "./InteractiveNori";
import styles from "./FilmEnd.module.css";

const questions = [
  [
    "Does Nori apply without asking me?",
    "No. Nori gets each application ready: the tailored resume, the answers and the filled form. You check it and press Submit yourself, from Chrome on your own computer. If you turn it on, Nori presses Submit for you there, only on jobs you press Apply or Send on.",
  ],
  ["Will it make things up on my resume?", "No. Every change comes from your own history, and each one shows the line it came from. Legal and eligibility questions are answered only from your profile."],
  ["Which job sites does it work with?", "Nori’s Chrome extension fills Greenhouse, Lever and Ashby forms by itself. On Workday and companies’ own sites you sign in if asked and press its button to fill each step, and you press Submit."],
  ["Can I use my current resume?", "Yes. Upload it, then check the skills, projects and past roles Nori found. That becomes the source for every tailored version."],
  ["What happens to my email?", "Nori uses its own inbox address for codes and replies. It keeps the text of those messages for 90 days by default, never keeps attachments, and deletes them with your account."],
  ["How much does it cost?", "Nori is free during the beta, for up to 10 tailored applications a day. Pro will be $9 a month. Nothing is charged yet."],
] as const;

export function FilmEnd() {
  return (
    <section id="get-started" className={styles.end} aria-labelledby="film-invitation">
      <div className={styles.invitation}>
        <h2 id="film-invitation">What would you do with your evenings back?</h2>
        <p>Set your rules once. Nori finds the jobs, tailors your resume and gets every application ready. Nothing is sent without your OK.</p>
        <Link className={styles.start} href="/signup">
          Get started free <span aria-hidden="true">→</span>
        </Link>
      </div>

      <div className={styles.info}>
        <section id="pricing" aria-labelledby="pricing-heading">
          <h2 id="pricing-heading">Free during the beta</h2>
          <p className={styles.price}>
            <strong>$0</strong> up to 10 tailored applications a day
          </p>
          <p>Pro will be $9 a month. Nothing is charged yet, and you’ll hear from us before that changes.</p>
          <Link className={styles.signup} href="/signup">Create your free account</Link>
        </section>
        <section id="faq" aria-labelledby="faq-heading">
          <h2 id="faq-heading">Common questions</h2>
          {questions.map(([question, answer]) => (
            <details key={question}>
              <summary>{question}</summary>
              <p>{answer}</p>
            </details>
          ))}
        </section>
      </div>

      <footer className={styles.footer}>
        <div className={styles.top}>
          <div className={styles.brand}>
            <Link href="/" className={styles.logo}>
              <Image src="/icon-32.png" width={30} height={30} alt="" />
              nori
            </Link>
            <p>Your AI job agent. It finds jobs that fit, tailors your resume and gets each application ready. Nothing is sent without your OK.</p>
            <Link className={styles.cta} href="/signup">
              Start free <span aria-hidden="true">→</span>
            </Link>
          </div>
          <nav aria-label="Footer">
            <div>
              <h2>Product</h2>
              <a href="#film">Watch the demo</a>
              <a href="#pricing">Pricing</a>
              <a href="#faq">FAQ</a>
            </div>
            <div>
              <h2>Account</h2>
              <Link href="/signup">Create an account</Link>
              <Link href="/signin">Sign in</Link>
            </div>
            <div>
              <h2>Legal</h2>
              <Link href="/privacy">Privacy</Link>
              <Link href="/terms">Terms</Link>
            </div>
          </nav>
        </div>

        <div className={styles.sign}>
          <span className={styles.wordmark}>
            Nori
            <InteractiveNori className={styles.nori} pose="idle" line="Ready when you are. Start free whenever you like." />
          </span>
        </div>

        <div className={styles.bottom}>
          <span>© 2026 Nori</span>
          <span>Open source under the MIT license</span>
        </div>
      </footer>
    </section>
  );
}
