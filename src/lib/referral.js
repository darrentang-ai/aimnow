import { useEffect } from 'react'
import { supabase } from './supabase'

// Remembers where a visitor came from, for partner reporting. The DICT Digital
// Workforce Hub links to /academy?ref=dict-hub; the tag is kept until the
// person signs in, then stored against their account by record_referral() in
// supabase/referrals.sql, where the first source recorded wins.
//
// Kept in localStorage rather than the URL because the magic link brings
// someone back to a different page: by the time they are signed in, the
// address no longer carries the tag.

const KEY = 'aimnow:ref'
const TAG = /^[a-z0-9-]{1,40}$/

function clean(value) {
  const tag = String(value ?? '').trim().toLowerCase()
  return TAG.test(tag) ? tag : ''
}

// Storage throws in a private window rather than returning null, and a
// referral tag is never worth breaking a page over.
function read() {
  try {
    return clean(localStorage.getItem(KEY))
  } catch {
    return ''
  }
}

function write(tag) {
  try {
    if (tag) localStorage.setItem(KEY, tag)
    else localStorage.removeItem(KEY)
  } catch {
    // Not remembered is no worse than before this existed.
  }
}

// Called once at start-up. A newer tag replaces an older one that was never
// recorded; the server's first-touch rule decides what finally sticks.
export function captureReferral() {
  if (typeof window === 'undefined') return
  const tag = clean(new URLSearchParams(window.location.search).get('ref'))
  if (!tag) return
  write(tag)

  // One analytics event per browsing session, so visitors who never sign up
  // still show in Google Analytics. gtag is absent when an ad blocker drops
  // it; the page_view already carries ?ref= in its URL either way.
  try {
    if (sessionStorage.getItem('aimnow:ref-sent') !== tag && typeof window.gtag === 'function') {
      window.gtag('event', 'referral_arrival', { source: tag })
      sessionStorage.setItem('aimnow:ref-sent', tag)
    }
  } catch {
    // As above.
  }
}

// The tag waiting on this device, for the sign-up form to send as metadata. A
// magic link can be opened on a different device from the one that asked for
// it, and the metadata is what survives that.
export function pendingReferral() {
  return read()
}

// Stores the tag against the signed-in account, then forgets it. Falls back to
// the tag sent as sign-up metadata when this device has none. Quiet on failure:
// attribution is a convenience and must never get in the way of signing in, and
// the likeliest cause is referrals.sql not having been run yet.
export function useRecordReferral(user) {
  const userId = user?.id
  const fromMetadata = user?.user_metadata?.ref
  useEffect(() => {
    if (!userId) return
    const tag = read() || clean(fromMetadata)
    if (!tag) return
    // The sign-up metadata stays on the account for good, so without this a
    // member who arrived from the Hub would make the call on every page load.
    const doneKey = `aimnow:ref-recorded:${userId}`
    try {
      if (sessionStorage.getItem(doneKey) === tag) return
    } catch {
      // Carry on and make the call.
    }
    supabase.rpc('record_referral', { p_source: tag }).then(({ error }) => {
      if (error) return
      write('')
      try {
        sessionStorage.setItem(doneKey, tag)
      } catch {
        // As above.
      }
    })
  }, [userId, fromMetadata])
}
