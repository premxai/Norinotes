# Accounts go-live: settings only the owner can enter

Do these in order. Never paste a key into chat, a commit or a screenshot. Why each one matters: [accounts.md](accounts.md).
Project links use the live Supabase project; for a rehearsal, use the same pages in that other project.

## 1. Supabase: sign-in ([Email provider](https://supabase.com/dashboard/project/vwqdgsoqbgykgiuukkbr/auth/providers))

- [ ] Email provider: on. Confirm email: **on**. Secure email change: on.
- [ ] Minimum password length: **8**. Required characters: none (Nori's form only asks for 8 characters).
- [ ] Email OTP expiration: **3600** seconds.
- [ ] Require reauthentication when changing password: **off**. Require current password when changing: **off**. Nori
      checks the current password itself; either setting makes "Change password" fail.
- [ ] Anonymous sign-ins: off. Manual linking: off.
- [ ] [Sessions](https://supabase.com/dashboard/project/vwqdgsoqbgykgiuukkbr/auth/sessions): time-box **720 hours** (30 days),
      single session per user off, refresh token reuse detection on with a 10 second interval, JWT expiry 3600.

## 2. Supabase: addresses ([URL configuration](https://supabase.com/dashboard/project/vwqdgsoqbgykgiuukkbr/auth/url-configuration))

- [ ] Site URL: `https://norinote.xyz` (no slash at the end).
- [ ] Redirect URLs: Google sign-in no longer returns through Supabase, so none are needed. Keep
      `https://api.norinote.xyz/api/auth/google/callback` until the new version is live and works, then remove it.

## 3. Supabase: email sender ([SMTP](https://supabase.com/dashboard/project/vwqdgsoqbgykgiuukkbr/auth/smtp))

- [ ] Custom SMTP: on. Sender `hello@norinote.xyz`, name `Nori`.
- [ ] Host `smtp.resend.com`, port `465`, username `resend`, password: a Resend API key with sending access only.
- [ ] Minimum interval per user: **60** seconds (not more: Nori makes everyone wait 65).
- [ ] In Resend: `norinote.xyz` shows as verified; click and open tracking are **off** (tracking rewrites the links).

## 4. Supabase: email templates ([Templates](https://supabase.com/dashboard/project/vwqdgsoqbgykgiuukkbr/auth/templates))

Replace the link address in each. Do not leave `{{ .ConfirmationURL }}` anywhere in these two.

- [ ] Confirm signup: `{{ .SiteURL }}/verify-email#token={{ .TokenHash }}`
- [ ] Reset password: `{{ .SiteURL }}/reset-password#token={{ .TokenHash }}`

## 5. Supabase: limits ([Rate limits](https://supabase.com/dashboard/project/vwqdgsoqbgykgiuukkbr/auth/rate-limits))

Supabase counts these per address, and every Nori user reaches it from the API's one address. The defaults would be
shared by everyone. Nori already limits each visitor. Suggested starting values:

- [ ] Emails sent: **100** per hour (keep it under your Resend plan's daily limit).
- [ ] Sign-ups and recovery: **300** per 5 minutes. Token verifications: **300** per 5 minutes.
- [ ] Sign-ins and token refreshes: **1000** per 5 minutes.

## 6. Google (optional; can be added later)

- [ ] Google Cloud, OAuth client (web): authorised redirect URI `https://api.norinote.xyz/api/auth/google/callback`.
      Keep `https://vwqdgsoqbgykgiuukkbr.supabase.co/auth/v1/callback` until the new version is live and Google sign-in
      works, then remove it.
- [ ] Consent screen: published, with only the email and profile scopes. App name `Nori`, home page `https://norinote.xyz`,
      authorised domain `norinote.xyz`. Google may keep showing the domain, not the name, until it verifies the brand.
- [ ] Supabase, Google provider: on, with that client ID and secret. **Skip nonce checks: off.**
- [ ] The same client ID and secret go into Nori too (section 8). If the two client IDs differ, every Google sign-in fails.

## 7. Supabase: files

- [ ] Storage: the `artifacts` bucket is **private**. The API refuses to start if it is public.

## 8. Fly secrets, on `norinote-api` only

Get both keys from [API keys](https://supabase.com/dashboard/project/vwqdgsoqbgykgiuukkbr/settings/api-keys): use the new
`sb_publishable_…` and `sb_secret_…` keys, not the old `anon` / `service_role` ones. Set them **before** the deploy
(`fly secrets set --stage`, or `fly secrets import --stage` from a private file): without the first three the API will not start.

- [ ] `SUPABASE_URL` = `https://vwqdgsoqbgykgiuukkbr.supabase.co`
- [ ] `SUPABASE_PUBLISHABLE_KEY`
- [ ] `SUPABASE_SECRET_KEY`
- [ ] `SUPABASE_GOOGLE_ENABLED` = `true` only after section 6; otherwise `false`.
- [ ] `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`: the same values as in section 6. Without both, the Google button is hidden.
- [ ] `OPS_TOKEN`: check that it is set, so you can open the operator page before your account exists.
- [ ] After you sign up: `OPS_ADMIN_IDS` = your user ID from Supabase → Authentication → Users. It replaces
      `OPS_ADMIN_EMAILS`, which no longer does anything.
- [ ] Unchanged: `SESSION_SECRET`, `DATABASE_URL`, `S3_*`. The worker needs no new secret.
- [ ] No longer used, remove once live: `OPS_ADMIN_EMAILS`.
