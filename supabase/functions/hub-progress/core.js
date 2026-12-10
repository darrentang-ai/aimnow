// The two read-only endpoints, kept free of Deno and Supabase so they can be
// tested directly. index.ts supplies the database call.

const COURSE_ID = 'genai-fundamentals'
const DEFAULT_PAGE = 100
const MAX_PAGE = 500
// ISO 8601 with a time zone.
const SINCE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/

const digest = async (text) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))

// Compares hashes in full, so the time taken says nothing about the key.
async function sameKey(given, expected) {
  const [a, b] = await Promise.all([digest(given), digest(expected)])
  let differ = 0
  for (let i = 0; i < a.length; i++) differ |= a[i] ^ b[i]
  return differ === 0
}

const encodeCursor = (row) => btoa(JSON.stringify([row.changed_at, row.sub]))

function decodeCursor(cursor) {
  try {
    const [at, sub] = JSON.parse(atob(cursor))
    return typeof at === 'string' && typeof sub === 'string' && !Number.isNaN(Date.parse(at)) ? { at, sub } : null
  } catch {
    return null
  }
}

const reply = (status, body) => ({ status, body })

export function createProgressApi({ apiKey, siteUrl, query }) {
  const publish = ({ record }) => ({
    ...record,
    certificate: record.certificate && {
      ...record.certificate,
      verification_url: `${siteUrl.replace(/\/$/, '')}/verify/${record.certificate.id}`,
    },
  })

  return async function handle({ method, url, authorization }) {
    // A short or missing key would be guessable, so it counts as not set up.
    if (!apiKey || apiKey.length < 32 || !siteUrl) return reply(500, { error: 'not_configured' })
    const given = /^Bearer (.+)$/.exec(authorization ?? '')?.[1]
    if (!given || !(await sameKey(given, apiKey))) return reply(401, { error: 'unauthorized' })
    if (method !== 'GET') return reply(405, { error: 'method_not_allowed' })

    const { pathname, searchParams } = new URL(url)

    const one = /\/learners\/([^/]+)\/progress\/?$/.exec(pathname)
    if (one) {
      const rows = await query({ p_course: COURSE_ID, p_sub: decodeURIComponent(one[1]) })
      // Unknown, not sharing and no activity all look the same: an empty list.
      return reply(200, { data: rows.map(publish) })
    }

    if (!/\/progress\/?$/.test(pathname)) return reply(404, { error: 'not_found' })

    // An unencoded "+01:00" arrives as a space.
    const since = searchParams.get('updated_since')?.replace(/ /g, '+')
    if (since != null && (!SINCE.test(since) || Number.isNaN(Date.parse(since)))) {
      return reply(400, { error: 'updated_since must be ISO 8601 with a time zone' })
    }
    const cursor = searchParams.get('cursor')
    const after = cursor ? decodeCursor(cursor) : null
    if (cursor && !after) return reply(400, { error: 'bad_cursor' })
    const limit = Math.min(MAX_PAGE, Math.max(1, Math.floor(Number(searchParams.get('limit'))) || DEFAULT_PAGE))

    // One extra row says whether there is another page.
    const rows = await query({
      p_course: COURSE_ID,
      p_since: since ?? null,
      p_after_at: after?.at ?? null,
      p_after_sub: after?.sub ?? null,
      p_limit: limit + 1,
    })
    const page = rows.slice(0, limit)
    return reply(200, {
      data: page.map(publish),
      next_cursor: rows.length > limit ? encodeCursor(page[page.length - 1]) : null,
    })
  }
}
