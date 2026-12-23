/** Outgoing email for account links: Resend when RESEND_API_KEY is set, otherwise the console implementation. */
export type Mail = { to: string; subject: string; text: string; html?: string };

export interface Mailer {
  send(mail: Mail): Promise<void>;
}

const RESEND_URL = "https://api.resend.com/emails";

/**
 * Sends through Resend's HTTP API. `from` must be on a domain verified in Resend (e.g. `Nori <hello@norinote.xyz>`).
 * A failed send throws with the status only: the response may echo the body, which holds a one-time token.
 */
export function createResendMailer(opts: { apiKey: string; from: string; fetch?: typeof fetch; timeoutMs?: number }): Mailer {
  const doFetch = opts.fetch ?? fetch;
  return {
    async send(mail) {
      const res = await doFetch(RESEND_URL, {
        method: "POST",
        headers: { Authorization: `Bearer ${opts.apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({ from: opts.from, to: [mail.to], subject: mail.subject, text: mail.text, ...(mail.html ? { html: mail.html } : {}) }),
        signal: AbortSignal.timeout(opts.timeoutMs ?? 10_000),
      });
      if (!res.ok) throw new Error(`Resend refused the message (HTTP ${res.status})`);
    },
  };
}

/** The mailer the config asks for: Resend when both its key and sender are set, otherwise the console. */
export function createMailer(config: { production: boolean; resendApiKey?: string | undefined; mailFrom?: string | undefined }, log?: (line: string) => void): Mailer {
  if (config.resendApiKey && config.mailFrom) return createResendMailer({ apiKey: config.resendApiKey, from: config.mailFrom });
  return createConsoleMailer({ production: config.production, ...(log ? { log } : {}) });
}

/**
 * Prints the message instead of sending it, so a developer can click the link. In production it prints only the
 * recipient and subject: the body holds a one-time token and must never reach the logs.
 */
export function createConsoleMailer(opts: { production?: boolean; log?: (line: string) => void } = {}): Mailer {
  const log = opts.log ?? ((line) => console.log(line));
  return {
    async send(mail) {
      if (opts.production) {
        log(`[mail] not delivered (no mail provider configured): to=${mail.to} subject="${mail.subject}"`);
        throw new Error("No mail provider configured");
      }
      log(`[mail] not sent (console mailer): to=${mail.to} subject="${mail.subject}"\n${mail.text}`);
    },
  };
}

/** For a sign-up with an address that already has an account: the page cannot say so, but its owner can be told. */
export function existingAccountEmail(site: string, google: boolean): Pick<Mail, "subject" | "text"> {
  return {
    subject: "You already have a Nori account",
    text: `Someone, probably you, tried to sign up for Nori with this email address. It already has an account, so nothing was changed.\n\nSign in:\n${site}/signin\n\nForgot your password? Choose a new one:\n${site}/forgot-password\n\n${google ? "If you joined with Google, choose Continue with Google on the sign-in page.\n\n" : ""}If this was not you, ignore this message. Your account is safe.`,
  };
}

export function verificationEmail(link: string): Pick<Mail, "subject" | "text"> {
  return {
    subject: "Confirm your email for Nori",
    text: `Confirm your email address to finish setting up Nori:\n\n${link}\n\nThe link works for 3 days. If you did not create an account, ignore this message.`,
  };
}

export function resetEmail(link: string): Pick<Mail, "subject" | "text"> {
  return {
    subject: "Reset your Nori password",
    text: `Someone asked to reset the password for this Nori account. To choose a new one, open:\n\n${link}\n\nThe link works for one hour and only once. If this was not you, ignore this message; your password stays as it is.`,
  };
}
