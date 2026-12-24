import { createTransport } from 'nodemailer'
import { config } from '../config.ts'

export type Mail = { to: string; subject: string; text: string }
type Send = (m: Mail) => Promise<unknown>

const local = ['localhost', '127.0.0.1'].includes(new URL(config.publicUrl).hostname)

let send: Send | null = null
if (config.smtpUrl) {
  if (!config.mailFrom) throw new Error('Set MAIL_FROM as well as SMTP_URL, for example "Liberia Connect <hello@your-domain.example>".')
  const transport = createTransport({ url: config.smtpUrl, connectionTimeout: 15_000, greetingTimeout: 15_000, socketTimeout: 30_000 }, { from: config.mailFrom })
  send = (m) => transport.sendMail(m)
} else if (local) {
  // On a developer's own computer, show the email in the terminal. Never done on a live address, because it would put codes in the logs.
  send = async (m) => console.log(`\n--- Email to ${m.to}\n${m.subject}\n\n${m.text}\n---\n`)
}

/** False on a live site with no email provider. The email screens are hidden then. */
export const mailOn = () => send !== null
/** For tests. */
export const useTransport = (s: Send | null) => { send = s }

/** Sends in the background, so a slow provider doesn't hold up the page or reveal who has an account. */
export function mail(to: string, subject: string, text: string) {
  send?.({ to, subject, text: `${text}\n\n${config.appName}\n${config.publicUrl}` })
    .catch((e) => console.error('Email could not be sent:', e?.code ?? '', e?.responseCode ?? '', e?.message ?? e))
}
