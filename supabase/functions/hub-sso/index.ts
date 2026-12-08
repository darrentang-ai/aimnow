// Sign-in from the DICT Digital Workforce Hub. See supabase/hub.sql.
//
// Secrets (Supabase dashboard → Edge Functions → Secrets):
//   HUB_ISSUER         e.g. https://auth.b2b2c.entomo.co
//   HUB_CLIENT_ID
//   HUB_CLIENT_SECRET  never in the repo or in a VITE_ variable
//   HUB_SCOPE          the DICT-specific scope
//   HUB_REDIRECT_URIS  comma-separated, e.g. https://test.aimnow.io/academy/hub-callback
//
// Deploy with JWT checking off, because signed-out learners call it:
//   npx supabase functions deploy hub-sso --no-verify-jwt --project-ref <ref>
import { createClient } from 'npm:@supabase/supabase-js@2'
import * as jose from 'npm:jose@5'
import { createHub, HubError } from './core.js'

const env = (name: string) => Deno.env.get(name)?.trim() ?? ''

const admin = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), {
  auth: { persistSession: false, autoRefreshToken: false },
})

const config = {
  issuer: env('HUB_ISSUER'),
  clientId: env('HUB_CLIENT_ID'),
  clientSecret: env('HUB_CLIENT_SECRET'),
  scope: env('HUB_SCOPE'),
  redirectUris: env('HUB_REDIRECT_URIS').split(',').map((s) => s.trim()).filter(Boolean),
}

// supabase-js reports errors rather than throwing them.
function must<T>({ data, error }: { data: T; error: unknown }): T {
  if (error) throw error
  return data
}

const row = (table: string, column: string, value: string) =>
  admin.from(table).select('*').eq(column, value).maybeSingle().then(must)

const store = {
  saveSignIn: async (values: Record<string, unknown>) => {
    // Abandoned attempts are cleared here rather than by a scheduled job.
    const old = new Date(Date.now() - 24 * 3600_000).toISOString()
    await admin.from('hub_sign_ins').delete().lt('created_at', old)
    await admin.from('hub_pending_links').delete().lt('created_at', old)
    must(await admin.from('hub_sign_ins').insert(values))
  },
  // Deleted as it is read, so a code and state can only be used once.
  takeSignIn: async (state: string) =>
    must(await admin.from('hub_sign_ins').delete().eq('state', state).select('*').maybeSingle()),
  findBySub: (sub: string) => row('hub_identities', 'sub', sub),
  findByUser: (userId: string) => row('hub_identities', 'user_id', userId),
  addIdentity: async (values: Record<string, unknown>) => {
    must(await admin.from('hub_identities').insert(values))
  },
  userIdByEmail: async (email: string) => must(await admin.rpc('hub_user_id_by_email', { p_email: email })),
  savePending: async (values: Record<string, unknown>) => {
    must(await admin.from('hub_pending_links').insert(values))
  },
  getPending: (hash: string) => row('hub_pending_links', 'token_hash', hash),
  deletePending: async (hash: string) => {
    must(await admin.from('hub_pending_links').delete().eq('token_hash', hash))
  },
}

const accounts = {
  create: async ({ email, fullName }: { email: string; fullName: string }) => {
    const { user } = must(
      await admin.auth.admin.createUser({
        email,
        email_confirm: true,
        user_metadata: { full_name: fullName, ref: 'dict-hub', signup_as: 'learner' },
      }),
    )
    return user!.id
  },
  // A one-time token the browser exchanges for a session. No email is sent.
  tokenHashFor: async (userId: string) => {
    const { user } = must(await admin.auth.admin.getUserById(userId))
    const { properties } = must(await admin.auth.admin.generateLink({ type: 'magiclink', email: user!.email! }))
    return properties!.hashed_token
  },
  isAdmin: async (userId: string) => (await row('profiles', 'id', userId))?.role === 'admin',
}

const hub = createHub({ config, jose, store, accounts, fetch })

const origins = config.redirectUris.map((u) => new URL(u).origin)

Deno.serve(async (req) => {
  const origin = req.headers.get('Origin') ?? ''
  const headers = {
    'Access-Control-Allow-Origin': origins.includes(origin) ? origin : (origins[0] ?? ''),
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Content-Type': 'application/json',
    Vary: 'Origin',
  }
  if (req.method === 'OPTIONS') return new Response('ok', { headers })

  // Errors come back as 200 with a message, which supabase-js passes through.
  const reply = (body: unknown) => new Response(JSON.stringify(body), { headers })
  try {
    if (!config.issuer || !config.clientId || !config.clientSecret) {
      throw new Error('HUB_ISSUER, HUB_CLIENT_ID and HUB_CLIENT_SECRET must be set')
    }
    const body = await req.json()
    // The anon key is also a bearer token; getUser returns no user for it.
    const token = req.headers.get('Authorization')?.replace(/^Bearer /, '') ?? ''
    const user = token ? (await admin.auth.getUser(token)).data.user : null

    if (body.action === 'start') return reply(await hub.start({ ...body, user: body.link ? user : null }))
    if (body.action === 'callback') return reply(await hub.callback(body))
    if (body.action === 'confirm') return reply(await hub.confirm({ linkToken: body.linkToken, user }))
    return reply({ error: 'Unknown request.' })
  } catch (error) {
    if (error instanceof HubError) return reply({ error: error.message })
    console.error(error)
    return reply({ error: 'Hub sign-in did not work. Please try again.' })
  }
})
