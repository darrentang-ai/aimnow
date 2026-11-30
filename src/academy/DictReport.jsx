import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { isConfigured, supabase } from '../lib/supabase'
import { loadAcademyOverview, loadReferralSources } from './admin'
import { COURSE_SHAPE } from './ids'

// A one-page referral report for a partner, printed or saved as PDF from the
// browser. Counts only: nothing in it names a learner, and nothing in it says
// who paid, so what a partner receives is outcomes and not revenue.
//
// Its own light page outside the portal shell, for two reasons: the shell's
// header and navigation would print around it, and a dark page prints as a
// sheet of ink. It is admin-only because the data behind it is. A visitor who
// is not an admin gets empty lists from the database, not an error, so the page
// checks the role itself and says so rather than printing a report of zeros.

const fmtDay = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })

// <input type="date"> yields 'YYYY-MM-DD'. Read as local time, so "to 30 Nov"
// runs to the end of that day where the admin is, not to midnight UTC.
const startOf = (day) => (day ? new Date(`${day}T00:00:00`) : null)
const endOf = (day) => (day ? new Date(`${day}T23:59:59.999`) : null)

function Shell({ children }) {
  return <main className="min-h-screen bg-white px-6 py-10 text-slate-900 print:p-0">{children}</main>
}

export default function DictReport() {
  // undefined = still checking, null = signed out.
  const [session, setSession] = useState(isConfigured ? undefined : null)
  const [isAdmin, setIsAdmin] = useState(null)
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [source, setSource] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')

  useEffect(() => {
    if (!isConfigured) return
    supabase.auth.getSession().then(({ data: d }) => setSession(d.session ?? null))
  }, [])

  const userId = session?.user?.id
  useEffect(() => {
    if (!userId) return
    let cancelled = false
    ;(async () => {
      const { data: me } = await supabase.from('profiles').select('role').eq('id', userId).maybeSingle()
      if (cancelled) return
      const admin = me?.role === 'admin'
      setIsAdmin(admin)
      if (!admin) return
      const [overview, refs] = await Promise.all([loadAcademyOverview(), loadReferralSources()])
      if (cancelled) return
      const failure = overview.error ?? refs.error
      if (failure) {
        setError(`${failure.message} — if this mentions a missing table, run supabase/referrals.sql.`)
        return
      }
      setData({ learners: overview.learners, sources: refs.sources, arrivedAt: refs.arrivedAt })
    })()
    return () => {
      cancelled = true
    }
  }, [userId])

  // Sources that exist, most people first, with the Hub preselected when it is
  // there — it is the report this page was made for.
  const sourceNames = useMemo(() => {
    const tally = {}
    for (const s of Object.values(data?.sources ?? {})) tally[s] = (tally[s] ?? 0) + 1
    return Object.keys(tally).sort((a, b) => tally[b] - tally[a])
  }, [data])
  const chosen = source || (sourceNames.includes('dict-hub') ? 'dict-hub' : sourceNames[0] ?? '')

  const figures = useMemo(() => {
    if (!data || !chosen) return null
    const start = startOf(from)
    const end = endOf(to)
    const inPeriod = (id) => {
      if (data.sources[id] !== chosen) return false
      const at = new Date(data.arrivedAt[id])
      return (!start || at >= start) && (!end || at <= end)
    }
    const signedIn = Object.keys(data.sources).filter(inPeriod).length
    const mine = data.learners.filter((l) => inPeriod(l.user_id))
    return {
      signedIn,
      started: mine.length,
      finished: mine.filter((l) => l.lessons_done >= COURSE_SHAPE.lessons).length,
      passed: mine.filter((l) => l.final_passed).length,
    }
  }, [data, chosen, from, to])

  if (session === undefined) {
    return (
      <Shell>
        <p className="text-sm text-slate-500">Loading…</p>
      </Shell>
    )
  }
  if (!session) {
    return (
      <Shell>
        <p className="text-sm text-slate-700">
          Sign in to the <Link to="/portal" className="font-semibold underline">portal</Link> as an admin, then open
          this page again.
        </p>
      </Shell>
    )
  }
  if (isAdmin === false) {
    return (
      <Shell>
        <p className="text-sm text-slate-700">This report is for AIM Now admins.</p>
      </Shell>
    )
  }
  if (error) {
    return (
      <Shell>
        <p className="text-sm text-red-700">{error}</p>
      </Shell>
    )
  }
  if (!figures) {
    return (
      <Shell>
        <p className="text-sm text-slate-500">
          {data ? 'Nobody has been recorded from a referral link yet, so there is nothing to report.' : 'Loading…'}
        </p>
      </Shell>
    )
  }

  const period = from || to
    ? `${from ? fmtDay.format(startOf(from)) : 'the start'} to ${to ? fmtDay.format(endOf(to)) : 'today'}`
    : 'All time'
  const rows = [
    ['Arrived from the link and signed in', figures.signedIn, 'People who followed the link and created or used an AIM Now account.'],
    ['Started the course', figures.started, 'Completed at least one lesson or sat a quiz.'],
    ['Finished all lessons', figures.finished, `All ${COURSE_SHAPE.lessons} lessons marked complete.`],
    ['Passed the final assessment', figures.passed, 'Eligible for the AIM Now Academy certificate.'],
  ]

  return (
    <Shell>
      {/* The controls are for whoever is making the report, not part of it. */}
      <div className="mx-auto mb-8 flex max-w-3xl flex-wrap items-end gap-4 rounded-xl border border-slate-200 bg-slate-50 p-4 print:hidden">
        <label className="text-xs font-semibold text-slate-600">
          Source
          <select
            value={chosen}
            onChange={(e) => setSource(e.target.value)}
            className="mt-1 block rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-900"
          >
            {sourceNames.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
        <label className="text-xs font-semibold text-slate-600">
          From
          <input
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
            className="mt-1 block rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-900"
          />
        </label>
        <label className="text-xs font-semibold text-slate-600">
          To
          <input
            type="date"
            value={to}
            onChange={(e) => setTo(e.target.value)}
            className="mt-1 block rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-900"
          />
        </label>
        {(from || to) && (
          <button
            type="button"
            onClick={() => {
              setFrom('')
              setTo('')
            }}
            className="pb-2 text-xs font-semibold text-slate-500 underline"
          >
            All time
          </button>
        )}
        <button
          type="button"
          onClick={() => window.print()}
          className="ml-auto rounded-full bg-slate-900 px-5 py-2 text-xs font-semibold text-white"
        >
          Print or save as PDF
        </button>
      </div>

      <article className="mx-auto max-w-3xl">
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-500">AIM Now Academy</p>
        <h1 className="mt-2 text-2xl font-bold text-slate-900">Referral report: DICT Digital Workforce Hub</h1>
        <p className="mt-2 text-sm text-slate-600">
          Generative AI Fundamentals · {COURSE_SHAPE.modules} modules, {COURSE_SHAPE.lessons} lessons · free to take
        </p>

        <dl className="mt-6 grid gap-x-8 gap-y-2 text-sm sm:grid-cols-3">
          <div>
            <dt className="text-xs font-semibold uppercase tracking-wider text-slate-500">Source</dt>
            <dd className="mt-0.5 font-semibold">{chosen}</dd>
          </div>
          <div>
            <dt className="text-xs font-semibold uppercase tracking-wider text-slate-500">Arrivals in</dt>
            <dd className="mt-0.5 font-semibold">{period}</dd>
          </div>
          <div>
            <dt className="text-xs font-semibold uppercase tracking-wider text-slate-500">Prepared</dt>
            <dd className="mt-0.5 font-semibold">{fmtDay.format(new Date())}</dd>
          </div>
        </dl>

        <table className="mt-8 w-full border-collapse text-left text-sm">
          <thead>
            <tr className="border-b-2 border-slate-900 text-xs uppercase tracking-wider text-slate-600">
              <th className="py-2 pr-4 font-semibold">Step</th>
              <th className="py-2 pr-4 text-right font-semibold">Learners</th>
              <th className="py-2 text-right font-semibold">Of those who signed in</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([label, n, note], i) => (
              <tr key={label} className="border-b border-slate-200 align-top">
                <td className="py-3 pr-4">
                  <p className="font-semibold text-slate-900">{label}</p>
                  <p className="text-xs text-slate-500">{note}</p>
                </td>
                <td className="py-3 pr-4 text-right text-lg font-bold tabular-nums">{n}</td>
                <td className="py-3 text-right tabular-nums text-slate-600">
                  {i === 0 ? '' : figures.signedIn > 0 ? `${Math.round((n / figures.signedIn) * 100)}%` : '—'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className="mt-8 space-y-2 text-xs leading-relaxed text-slate-500">
          <p>
            Learners are counted from the link they arrived by (the source above) and by the date they were first
            seen. Progress is as at {fmtDay.format(new Date())}, so people who arrived recently may not have started
            yet.
          </p>
          <p>
            This report contains counts only. No names, emails or other personal details are included. Figures come
            from AIM Now Academy records and have not been audited by a third party.
          </p>
        </div>
      </article>
    </Shell>
  )
}
