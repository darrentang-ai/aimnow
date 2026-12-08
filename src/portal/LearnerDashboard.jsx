import { useState } from 'react'
import AcademyCard from './AcademyCard'
import CountryCard from './CountryCard'
import MessagesSection from './MessagesSection'
import { applyAsManager, becomeBusiness } from './data'
import { Alert, PageHead } from './ui'

// For someone here for the course. The two ways onward are offered below it,
// and each is a one-way change of account type — see learner.sql.
export default function LearnerDashboard({ userId, onProfileChanged }) {
  const [posting, setPosting] = useState(false)
  const [company, setCompany] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const change = async (run) => {
    setBusy(true)
    setError('')
    const { error } = await run()
    setBusy(false)
    if (error) setError(error.message)
    else onProfileChanged()
  }

  return (
    <>
      <PageHead title="Your learning" />
      <AcademyCard userId={userId} />

      <div className="card mb-10">
        <h2 className="font-display text-base font-700 text-white">Want more than the course?</h2>
        {posting ? (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              change(() => becomeBusiness(userId, company))
            }}
            className="mt-3 flex flex-wrap items-center gap-3"
          >
            <input
              required
              value={company}
              onChange={(e) => setCompany(e.target.value)}
              className="input !w-72 max-w-full !py-2.5 !text-xs"
              placeholder="Company name"
              aria-label="Company name"
            />
            <button type="submit" disabled={busy || !company.trim()} className="btn-primary !py-2.5 !text-xs disabled:opacity-50">
              {busy ? 'Saving…' : 'Switch to a business account'}
            </button>
            <button type="button" onClick={() => setPosting(false)} className="btn-ghost !py-2.5 !text-xs">
              Cancel
            </button>
          </form>
        ) : (
          <>
            <p className="mt-1.5 text-sm leading-relaxed text-slate-400">
              Post a project for an AI Manager to build, or apply to become an AI Manager yourself. Your course progress
              stays with you either way.
            </p>
            <div className="mt-4 flex flex-wrap gap-3">
              <button type="button" onClick={() => setPosting(true)} className="btn-ghost !py-2.5 !text-xs">
                Post a project
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => change(() => applyAsManager(userId))}
                className="btn-ghost !py-2.5 !text-xs disabled:opacity-50"
              >
                Become an AI Manager
              </button>
            </div>
          </>
        )}
        {error && (
          <div className="mt-3">
            <Alert>{error}</Alert>
          </div>
        )}
      </div>

      <CountryCard userId={userId} />
      <MessagesSection userId={userId} />
    </>
  )
}
