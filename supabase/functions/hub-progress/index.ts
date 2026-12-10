// Learner progress for the DICT Digital Workforce Hub. See supabase/progress.sql
// and docs/hub-progress-api.md.
//
// Secrets (Supabase dashboard → Edge Functions → Secrets):
//   HUB_API_KEY   a long random key, different for test and live
//   HUB_SITE_URL  where certificate links point, e.g. https://test.aimnow.io
//
// Deploy with JWT checking off: the caller sends our API key, not a Supabase one.
//   npx supabase functions deploy hub-progress --no-verify-jwt --project-ref <ref>
import { createClient } from 'npm:@supabase/supabase-js@2'
import { createProgressApi } from './core.js'

const env = (name: string) => Deno.env.get(name)?.trim() ?? ''

const admin = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), {
  auth: { persistSession: false, autoRefreshToken: false },
})

const handle = createProgressApi({
  apiKey: env('HUB_API_KEY'),
  siteUrl: env('HUB_SITE_URL'),
  query: async (args: Record<string, unknown>) => {
    const { data, error } = await admin.rpc('hub_progress', args)
    if (error) throw error
    return data
  },
})

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  })

Deno.serve(async (req) => {
  try {
    const { status, body } = await handle({
      method: req.method,
      url: req.url,
      authorization: req.headers.get('Authorization'),
    })
    return json(status, body)
  } catch (error) {
    console.error(error)
    return json(500, { error: 'server_error' })
  }
})
