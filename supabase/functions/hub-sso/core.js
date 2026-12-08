// The sign-in logic, kept free of Deno and Supabase so it can be tested against
// a stand-in Hub. index.ts supplies the real database and account calls.

const SIGN_IN_MINUTES = 10
const LINK_MINUTES = 70 // a little longer than the emailed sign-in link lasts

const encoder = new TextEncoder()

function base64url(bytes) {
  return btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
}

export function random() {
  return base64url(crypto.getRandomValues(new Uint8Array(32)))
}

export async function sha256(text) {
  return base64url(await crypto.subtle.digest('SHA-256', encoder.encode(text)))
}

// A message meant for the learner. Anything else thrown is logged, not shown.
export class HubError extends Error {}

const expired = (createdAt, minutes) => Date.now() - new Date(createdAt).getTime() > minutes * 60000

export function createHub({ config, jose, store, accounts, fetch }) {
  let discovered
  async function discover() {
    if (!discovered) {
      const res = await fetch(`${config.issuer.replace(/\/$/, '')}/.well-known/openid-configuration`)
      if (!res.ok) throw new Error(`discovery failed: ${res.status}`)
      const doc = await res.json()
      discovered = { ...doc, jwks: config.jwks ?? jose.createRemoteJWKSet(new URL(doc.jwks_uri)) }
    }
    return discovered
  }

  async function start({ redirectUri, returnTo, secret, user }) {
    if (!config.redirectUris.includes(redirectUri)) throw new HubError('This address is not set up for Hub sign-in.')
    if (typeof secret !== 'string' || secret.length < 32) throw new HubError('Sign-in could not be started.')
    const state = random()
    const verifier = random()
    const nonce = random()
    await store.saveSignIn({
      state,
      verifier,
      nonce,
      browser_hash: await sha256(secret),
      redirect_uri: redirectUri,
      // A path inside the Academy only, so this cannot be used to send someone elsewhere.
      return_to: /^\/academy(\/[a-z0-9\-/]*)?$/.test(returnTo ?? '') ? returnTo : '/academy',
      link_user_id: user?.id ?? null,
    })
    const url = new URL((await discover()).authorization_endpoint)
    // No `prompt`: Entomo asked for none, so Hub learners are not signed in twice.
    url.search = new URLSearchParams({
      response_type: 'code',
      client_id: config.clientId,
      redirect_uri: redirectUri,
      scope: ['openid', 'profile', 'email', config.scope].filter(Boolean).join(' '),
      state,
      nonce,
      code_challenge: await sha256(verifier),
      code_challenge_method: 'S256',
    }).toString()
    return { url: url.toString() }
  }

  // Swaps the code for the learner's details and checks they are genuine.
  async function claimsFor(code, signIn) {
    const doc = await discover()
    const basic = btoa(`${encodeURIComponent(config.clientId)}:${encodeURIComponent(config.clientSecret)}`)
    const res = await fetch(doc.token_endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Authorization: `Basic ${basic}` },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: signIn.redirect_uri,
        code_verifier: signIn.verifier,
      }).toString(),
    })
    if (!res.ok) throw new Error(`token exchange failed: ${res.status} ${await res.text()}`)
    const tokens = await res.json()
    const { payload } = await jose.jwtVerify(tokens.id_token, doc.jwks, {
      issuer: doc.issuer,
      audience: config.clientId,
    })
    if (payload.nonce !== signIn.nonce) throw new Error('nonce mismatch')

    // Name and email are not necessarily inside the ID token.
    const info = await fetch(doc.userinfo_endpoint, { headers: { Authorization: `Bearer ${tokens.access_token}` } })
    if (!info.ok) throw new Error(`userinfo failed: ${info.status}`)
    const user = await info.json()
    if (user.sub !== payload.sub) throw new Error('userinfo is for a different learner')
    return { ...payload, ...user }
  }

  async function link(sub, userId) {
    const bySub = await store.findBySub(sub)
    if (bySub) {
      if (bySub.user_id === userId) return
      throw new HubError('That Hub account is already linked to a different AIM Now account.')
    }
    if (await store.findByUser(userId)) {
      throw new HubError('This AIM Now account is already linked to a different Hub account.')
    }
    // An admin account can see everyone, so it is never opened by another service.
    if (await accounts.isAdmin(userId)) throw new HubError('Admin accounts cannot be linked to the Hub.')
    await store.addIdentity({ sub, user_id: userId })
  }

  async function callback({ code, state, secret }) {
    const retry = 'That sign-in has expired. Please start again.'
    const signIn = state ? await store.takeSignIn(state) : null
    if (!signIn || expired(signIn.created_at, SIGN_IN_MINUTES)) throw new HubError(retry)
    if (signIn.browser_hash !== (await sha256(String(secret ?? '')))) throw new HubError(retry)

    const claims = await claimsFor(code, signIn)
    const returnTo = signIn.return_to

    if (signIn.link_user_id) {
      await link(claims.sub, signIn.link_user_id)
      return { status: 'linked', returnTo }
    }

    const known = await store.findBySub(claims.sub)
    if (known) {
      // The account's own address, which may differ from the Hub's by now.
      return { status: 'signed_in', tokenHash: await accounts.tokenHashFor(known.user_id), returnTo }
    }

    const email = String(claims.email ?? '').trim().toLowerCase()
    if (!email || claims.email_verified !== true) {
      throw new HubError('Your Hub account needs a verified email address before it can be used here.')
    }

    if (await store.userIdByEmail(email)) {
      const linkToken = random()
      await store.savePending({ token_hash: await sha256(linkToken), sub: claims.sub, email })
      return { status: 'confirm', email, linkToken, returnTo }
    }

    const userId = await accounts.create({
      email,
      fullName: claims.name || [claims.given_name, claims.family_name].filter(Boolean).join(' '),
    })
    await store.addIdentity({ sub: claims.sub, user_id: userId })
    return { status: 'signed_in', tokenHash: await accounts.tokenHashFor(userId), returnTo }
  }

  // Finishes a link after the member has signed in to the matching account.
  async function confirm({ linkToken, user }) {
    if (!user) throw new HubError('Sign in first.')
    const hash = await sha256(String(linkToken ?? ''))
    const pending = await store.getPending(hash)
    if (!pending || expired(pending.created_at, LINK_MINUTES)) {
      throw new HubError('The request to link your Hub account has expired. Use the Hub button to try again.')
    }
    // Guards a shared computer: only the account that was matched.
    if (String(user.email ?? '').toLowerCase() !== pending.email) {
      throw new HubError(`Your Hub account was not linked. Sign in as ${pending.email} to link it.`)
    }
    await link(pending.sub, user.id)
    await store.deletePending(hash)
    return { status: 'linked' }
  }

  return { start, callback, confirm }
}
