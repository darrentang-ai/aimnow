// The online payment page for the certificate: a payment link made in Revolut
// Business. It is a public address, not a secret, set per site so test and live
// can differ.
//
// Empty (or not https) means online payment is off, and the certificate screen
// keeps the older "Request payment link" button. Nothing here takes money or
// confirms it: an admin checks it arrived and presses Mark paid.
const raw = (import.meta.env.VITE_CERTIFICATE_PAYMENT_URL ?? '').trim()

export const CERTIFICATE_PAYMENT_URL = raw.startsWith('https://') ? raw : ''
