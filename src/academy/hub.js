// Browser side of sign-in from the DICT Digital Workforce Hub. The work, and the
// client secret, are in supabase/functions/hub-sso.
import { supabase } from '../lib/supabase'

// Off unless the build says otherwise, so a site whose database and function are
// not set up yet shows nothing.
export const HUB_ENABLED = import.meta.env.VITE_HUB_SSO === 'true'
export const HUB_NAME = 'DICT Digital Workforce Hub'

const SECRET = 'aimnow:hub-secret' // ties the return to this tab
const TRIED = 'aimnow:hub-tried' // one automatic redirect per visit
const PENDING = 'aimnow:hub-link' // survives the emailed sign-in link

function get(storage, key) {
  try {
    return window[storage].getItem(key)
  } catch {
    return null
  }
}

function set(storage, key, value) {
  try {
    if (value === null) window[storage].removeItem(key)
    else window[storage].setItem(key, value)
  } catch {
    // Private window: the function will ask them to start again.
  }
}

async function call(body) {
  const { data, error } = await supabase.functions.invoke('hub-sso', { body })
  if (error) return { error: 'Hub sign-in is unavailable right now. Please try again.' }
  return data
}

// Leaves the page for the Hub's sign-in. Returns only if it could not.
export async function startHubSignIn({ returnTo = '/academy', link = false } = {}) {
  const secret = Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, '0')).join('')
  set('sessionStorage', SECRET, secret)
  set('sessionStorage', TRIED, '1')
  const result = await call({
    action: 'start',
    redirectUri: `${window.location.origin}/academy/hub-callback`,
    returnTo,
    secret,
    link,
  })
  if (result.url) window.location.assign(result.url)
  return result
}

export const alreadyTried = () => get('sessionStorage', TRIED) === '1'

export async function finishHubSignIn({ code, state }) {
  const result = await call({ action: 'callback', code, state, secret: get('sessionStorage', SECRET) })
  set('sessionStorage', SECRET, null)
  if (result.status === 'signed_in') {
    const { error } = await supabase.auth.verifyOtp({ type: 'email', token_hash: result.tokenHash })
    if (error) return { error: error.message }
  }
  if (result.status === 'confirm') {
    set('localStorage', PENDING, result.linkToken)
    // Fills in the sign-in form with the matching address.
    set('localStorage', 'aimnow:last-email', result.email)
  }
  return result
}

export const pendingHubLink = () => get('localStorage', PENDING)

// Called once they are signed in. Forgotten whatever the answer, so a refusal
// is shown once rather than on every visit.
export async function completePendingLink() {
  const linkToken = pendingHubLink()
  if (!linkToken) return null
  set('localStorage', PENDING, null)
  return call({ action: 'confirm', linkToken })
}

export async function loadHubLink() {
  const { data, error } = await supabase.rpc('hub_my_link')
  return error ? null : data
}

export async function setHubSharing(share) {
  const { error } = await supabase.rpc('hub_set_sharing', { p_share: share })
  return { error }
}
