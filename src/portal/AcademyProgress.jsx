import { useEffect, useMemo, useState } from 'react'
import {
  loadCertificatePayments,
  loadPaymentRequests,
  loadReferralSources,
  setCertificatePaid,
} from '../academy/admin'
import { modules, totalLessons } from '../academy/content'
import { formatDate } from './data'
import { Alert, Empty } from './ui'

// Lazy-loaded from AdminDashboard. It is the only thing in the portal that
// needs the course structure, and the lesson text behind that import is far
// too large to put in the chunk every signed-in user downloads.

function Stat({ value, label, hint }) {
  return (
    <div className="card !p-5">
      <p className="font-display text-2xl font-700 text-white">{value}</p>
      <p className="mt-0.5 text-xs uppercase tracking-wider text-slate-500">{label}</p>
      {hint && <p className="mt-1.5 text-xs leading-relaxed text-slate-500">{hint}</p>}
    </div>
  )
}

function Bar({ done, total }) {
  const percent = Math.round((done / total) * 100)
  return (
    <div className="flex items-center gap-2">
      <div className="h-1.5 w-20 shrink-0 overflow-hidden rounded-full bg-white/10">
        <div className="h-full rounded-full bg-gradient-to-r from-aim-blue to-cyan-glow" style={{ width: `${percent}%` }} />
      </div>
      <span className="text-xs tabular-nums text-slate-400">
        {done}/{total}
      </span>
    </div>
  )
}

function StageBadge({ learner }) {
  // Three states worth distinguishing at a glance: finished, working through
  // it, and signed up but stalled. Anything finer belongs in the row itself.
  const stage = learner.final_passed
    ? ['Certified', 'border-emerald-400/30 bg-emerald-400/10 text-emerald-300']
    : learner.lessons_done > 0
      ? ['In progress', 'border-cyan-glow/30 bg-cyan-glow/10 text-cyan-glow']
      : ['Started', 'border-white/15 bg-white/5 text-slate-400']
  return (
    <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide ${stage[1]}`}>
      {stage[0]}
    </span>
  )
}

// The learner rows are loaded by AdminDashboard along with everything else,
// because the tab label carries the count and so it cannot wait for a click.
// This screen is handed them rather than fetching the same RPC a second time.
export default function AcademyProgress({ learners, error }) {
  const [query, setQuery] = useState('')
  const [paid, setPaid] = useState(new Set())
  const [requested, setRequested] = useState({})
  const [reported, setReported] = useState({})
  // user id -> where they came from. Empty until supabase/referrals.sql has
  // been run, in which case the funnel below simply does not appear.
  const [sources, setSources] = useState({})
  const [sourcesError, setSourcesError] = useState('')
  const [busyId, setBusyId] = useState(null)
  const [payError, setPayError] = useState('')

  useEffect(() => {
    loadCertificatePayments().then((r) => {
      if (r.error) setPayError(r.error.message)
      else setPaid(r.paid)
    })
    // Quiet on failure: the marker is a convenience, and the message in the
    // person's thread says the same thing.
    loadPaymentRequests().then((r) => {
      if (r.error) return
      setRequested(r.requested)
      setReported(r.reported)
    })
    loadReferralSources().then((r) => {
      if (r.error) setSourcesError(r.error.message)
      else setSources(r.sources)
    })
  }, [])

  // One row per source: of the people who arrived through it, how many got to
  // each step. "Started" and later come from the learner rows, which only hold
  // people who have done something, so everyone else in the source is someone
  // who signed in and stopped. Counts only; no one is named here.
  const funnels = useMemo(() => {
    const bySource = {}
    for (const source of Object.values(sources)) {
      bySource[source] ??= { source, signedIn: 0, started: 0, finished: 0, passed: 0, paid: 0 }
      bySource[source].signedIn += 1
    }
    for (const l of learners ?? []) {
      const row = bySource[sources[l.user_id]]
      if (!row) continue
      row.started += 1
      if (l.lessons_done >= totalLessons) row.finished += 1
      if (l.final_passed) {
        row.passed += 1
        if (paid.has(l.user_id)) row.paid += 1
      }
    }
    return Object.values(bySource).sort((a, b) => b.signedIn - a.signedIn)
  }, [sources, learners, paid])

  const togglePaid = async (userId) => {
    const next = !paid.has(userId)
    setBusyId(userId)
    setPayError('')
    const { error } = await setCertificatePaid(userId, next)
    setBusyId(null)
    if (error) return setPayError(error.message)
    setPaid((prev) => {
      const copy = new Set(prev)
      if (next) copy.add(userId)
      else copy.delete(userId)
      return copy
    })
  }

  const needle = query.trim().toLowerCase()
  const matching = useMemo(
    () =>
      (learners ?? []).filter((l) =>
        !needle
          ? true
          : [l.full_name, l.email, l.company].filter(Boolean).some((f) => f.toLowerCase().includes(needle))
      ),
    [learners, needle]
  )

  // The likeliest cause by far is academy.sql not having been run yet, and a
  // bare "function does not exist" would send someone looking in the wrong
  // place entirely.
  if (error) {
    return (
      <Alert>
        {error} — if this mentions a missing function, run supabase/academy.sql in the Supabase SQL editor.
      </Alert>
    )
  }
  if (!learners) return <p className="text-sm text-slate-400">Loading Academy progress…</p>

  const certified = learners.filter((l) => l.final_passed).length
  const awaitingPayment = learners.filter((l) => l.final_passed && !paid.has(l.user_id)).length
  const requestedCount = learners.filter((l) => l.final_passed && !paid.has(l.user_id) && requested[l.user_id]).length
  const finished = learners.filter((l) => l.lessons_done >= totalLessons).length

  return (
    <>
      {payError && (
        <div className="mb-4">
          <Alert>{payError} — if this mentions a missing function or table, run supabase/academy.sql.</Alert>
        </div>
      )}
      <div className="mb-8 grid gap-4 sm:grid-cols-4">
        <Stat value={learners.length} label="Learners started" hint="Anyone who has completed a lesson or sat a quiz." />
        <Stat value={finished} label="Finished the reading" hint={`All ${totalLessons} lessons marked complete.`} />
        <Stat value={certified} label="Certified" hint="Passed the final assessment." />
        <Stat value={awaitingPayment} label="Awaiting payment" hint={`Passed, but not paid for. ${requestedCount} asked or reported paying.`} />
      </div>

      {/* Always shown, so a panel that is empty says why rather than looking
          like a change that never arrived. */}
      <section className="mb-8">
        <div className="mb-1 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-xs font-semibold uppercase tracking-[0.2em] text-cyan-glow">Where learners came from</h2>
          {/* Opens the printable partner report in its own tab. A plain link,
              not a route change, because it lives outside the portal shell so
              that nothing of the shell prints with it. */}
          {funnels.length > 0 && (
            <a
              href="/dict-report"
              target="_blank"
              rel="noopener"
              className="rounded-full border border-white/15 bg-white/5 px-3 py-1 text-[11px] font-semibold uppercase tracking-wide text-slate-300 transition-colors hover:border-cyan-glow/40 hover:text-cyan-glow"
            >
              Partner report
            </a>
          )}
        </div>
        {sourcesError ? (
          <Alert>
            {sourcesError} — if this mentions a missing table, run supabase/referrals.sql in the Supabase SQL editor.
          </Alert>
        ) : funnels.length === 0 ? (
          <p className="text-xs leading-relaxed text-slate-500">
            Nobody has been recorded from a referral link yet. Someone appears here after they sign in having arrived
            by a link ending <code className="text-slate-400">?ref=dict-hub</code>, for example{' '}
            <code className="text-slate-400">aimnow.io/academy?ref=dict-hub</code>. Open that link in a browser
            where you are signed out, or with a new account, to try it.
          </p>
        ) : null}
      </section>

      {funnels.length > 0 && (
        <section className="-mt-4 mb-8">
          <p className="mb-3 text-xs leading-relaxed text-slate-500">
            Counted from the <code className="text-slate-400">?ref=</code> tag on the link someone arrived by, so{' '}
            <code className="text-slate-400">dict-hub</code> is people who came from the DICT Digital Workforce Hub. A
            member is counted under the first source they were seen with. Counts only.
          </p>
          <div className="-mx-5 overflow-x-auto px-5 sm:mx-0 sm:px-0">
            <table className="w-full min-w-[36rem] border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-white/15 text-xs uppercase tracking-wider text-slate-400">
                  <th className="py-2.5 pr-4 font-semibold">Source</th>
                  <th className="py-2.5 pr-4 font-semibold">Signed in</th>
                  <th className="py-2.5 pr-4 font-semibold">Started</th>
                  <th className="py-2.5 pr-4 font-semibold">Finished the reading</th>
                  <th className="py-2.5 pr-4 font-semibold">Passed</th>
                  <th className="py-2.5 font-semibold">Certificate paid</th>
                </tr>
              </thead>
              <tbody>
                {funnels.map((f) => (
                  <tr key={f.source} className="border-b border-white/5">
                    <td className="py-3 pr-4 font-semibold text-white">{f.source}</td>
                    {[f.signedIn, f.started, f.finished, f.passed, f.paid].map((n, i) => (
                      <td key={i} className={`py-3 tabular-nums text-slate-300 ${i < 4 ? 'pr-4' : ''}`}>
                        {n}
                        {i > 0 && f.signedIn > 0 && (
                          <span className="ml-1.5 text-xs text-slate-500">{Math.round((n / f.signedIn) * 100)}%</span>
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-xs text-slate-500">Percentages are of everyone who signed in from that source.</p>
        </section>
      )}

      {learners.length === 0 ? (
        <Empty>
          Nobody has started the course yet. It is at <code className="text-xs text-slate-300">/academy</code>, open to
          anyone signed in.
        </Empty>
      ) : (
        <>
          <div className="mb-4 flex flex-wrap items-center gap-3">
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              type="search"
              className="input !py-2 !text-xs sm:max-w-sm"
              placeholder="Search learners by name, email or company…"
            />
            {query && (
              <span className="text-xs text-slate-500">
                {matching.length} of {learners.length}
              </span>
            )}
          </div>

          {matching.length === 0 ? (
            <Empty>Nobody here matches that search.</Empty>
          ) : (
            // Horizontal scroll rather than a stacked card layout on phones:
            // this is a comparison table, and six numbers per person are only
            // worth anything side by side.
            <div className="-mx-5 overflow-x-auto px-5 sm:mx-0 sm:px-0">
              <table className="w-full min-w-[54rem] border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-white/15 text-xs uppercase tracking-wider text-slate-400">
                    <th className="py-2.5 pr-4 font-semibold">Learner</th>
                    <th className="py-2.5 pr-4 font-semibold">Lessons</th>
                    <th className="py-2.5 pr-4 font-semibold">Quizzes passed</th>
                    <th className="py-2.5 pr-4 font-semibold">Attempts</th>
                    <th className="py-2.5 pr-4 font-semibold">Status</th>
                    <th className="py-2.5 pr-4 font-semibold">Last active</th>
                    <th className="py-2.5 font-semibold">Certificate</th>
                  </tr>
                </thead>
                <tbody>
                  {matching.map((l) => (
                    <tr key={l.user_id} className="border-b border-white/5 align-middle">
                      <td className="py-3 pr-4">
                        <p className="font-semibold text-white">{l.full_name || l.email}</p>
                        <p className="text-xs text-slate-500">
                          {l.full_name ? l.email : null}
                          {l.company ? `${l.full_name ? ' · ' : ''}${l.company}` : ''}
                        </p>
                        {sources[l.user_id] && (
                          <p className="mt-0.5 text-[11px] font-semibold text-cyan-glow">via {sources[l.user_id]}</p>
                        )}
                      </td>
                      <td className="py-3 pr-4">
                        <Bar done={l.lessons_done} total={totalLessons} />
                      </td>
                      {/* The final counts as an assessment in the function's
                          tally, so the denominator is the modules plus it. */}
                      <td className="py-3 pr-4 tabular-nums text-slate-400">
                        {l.assessments_passed}/{modules.length + 1}
                      </td>
                      {/* Attempts beside passes is the point of keeping the
                          history: eight attempts for six passes is a different
                          training record from six for six. */}
                      <td className="py-3 pr-4 tabular-nums text-slate-400">{l.attempts}</td>
                      <td className="py-3 pr-4">
                        <StageBadge learner={l} />
                      </td>
                      <td className="py-3 pr-4 text-xs text-slate-400">
                        {l.last_activity ? formatDate(l.last_activity) : '—'}
                      </td>
                      <td className="py-3">
                        {l.final_passed ? (
                          <button
                            onClick={() => togglePaid(l.user_id)}
                            disabled={busyId === l.user_id}
                            className={`rounded-full border px-3 py-1 text-[11px] font-semibold uppercase tracking-wide disabled:opacity-50 ${
                              paid.has(l.user_id)
                                ? 'border-emerald-400/30 bg-emerald-400/10 text-emerald-300'
                                : 'border-white/15 bg-white/5 text-slate-300 hover:border-cyan-glow/40'
                            }`}
                            title={paid.has(l.user_id) ? 'Click to take back' : 'Click once payment has arrived'}
                          >
                            {paid.has(l.user_id) ? 'Paid' : 'Mark paid'}
                          </button>
                        ) : (
                          <span className="text-xs text-slate-600">—</span>
                        )}
                        {/* Asked for the link and not yet paid: the one state an
                            admin has to act on. Gone once marked paid. */}
                        {l.final_passed && !paid.has(l.user_id) && requested[l.user_id] && (
                          <p className="mt-1.5 text-[11px] font-semibold text-amber-300">
                            {reported[l.user_id]
                              ? `Says paid ${formatDate(reported[l.user_id])}`
                              : `Requested ${formatDate(requested[l.user_id])}`}
                          </p>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </>
  )
}
