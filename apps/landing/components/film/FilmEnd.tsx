import Image from "next/image";
import Link from "next/link";
import { InteractiveNori } from "./InteractiveNori";
import styles from "./FilmEnd.module.css";

const questions = [
  [
    "Does Nori apply without asking me?",
    "Only if you turn on Autopilot, and then only within your daily limit and skip list. With Autopilot off, you check each tailored resume and its answers before anything is sent.",
  ],
  ["Will it make things up on my resume?", "No. Every change comes from your own history, and each one shows the line it came from. Legal and eligibility questions are answered only from your profile."],
  ["Which job sites does it work with?", "Nori applies on Greenhouse, Lever and Ashby today. Workday needs an account with each employer, which Nori never creates, so those jobs come to you."],
  ["Can I use my current resume?", "Yes. Upload it, then check the skills, projects and past roles Nori found. That becomes the source for every tailored version."],
  ["What happens to my email?", "Nori uses its own inbox address for codes and replies. It keeps the text of those messages for 90 days by default, never keeps attachments, and deletes them with your account."],
  ["How much does it cost?", "Nori is free during the beta, for up to 10 tailored applications a day. Pro will be $9 a month. Nothing is charged yet."],
] as const;

export function FilmEnd() {
  return (
    <section id="get-started" className={styles.end} aria-labelledby="film-invitation">
      <div className={styles.invitation}>
        <h2 id="film-invitation">What would you do with your evenings back?</h2>
        <p>Set your rules once. Nori finds the jobs, tailors your resume and applies, and tells you when it needs you.</p>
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
            <p>Your AI job agent. It finds jobs that fit, tailors your resume and applies, within limits you set.</p>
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
