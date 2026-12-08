import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import SignIn from '../portal/SignIn'
import { Alert } from '../portal/ui'
import { HUB_NAME, finishHubSignIn, loadHubLink, setHubSharing, startHubSignIn } from './hub'

export function HubButton({ returnTo, link = false, className = 'btn-ghost w-full' }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const go = async () => {
    setBusy(true)
    setError('')
    const result = await startHubSignIn({ returnTo, link })
    if (result.error) {
      setError(result.error)
      setBusy(false)
    }
  }
  return (
    <>
      <button type="button" onClick={go} disabled={busy} className={`${className} disabled:opacity-70`}>
        {busy ? 'Opening the Hub…' : link ? `Link your ${HUB_NAME} account` : `Sign in with ${HUB_NAME}`}
      </button>
      {error && <Alert>{error}</Alert>}
    </>
  )
}

// Where the Hub sends learners back to: /academy/hub-callback.
export function HubCallback() {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const [result, setResult] = useState(null)
  // The code can only be used once, and StrictMode runs effects twice.
  const started = useRef(false)

  useEffect(() => {
    if (started.current) return
    started.current = true
    const code = params.get('code')
    if (!code) {
      setResult({ error: 'The Hub did not sign you in. You can try again, or use your email instead.' })
      return
    }
    finishHubSignIn({ code, state: params.get('state') }).then((r) => {
      if (r.status === 'signed_in' || r.status === 'linked') navigate(r.returnTo, { replace: true })
      else setResult(r)
    })
  }, [params, navigate])

  if (!result) return <p className="text-sm text-slate-400">Signing you in…</p>

  if (result.status === 'confirm') {
    return (
      <div className="mx-auto max-w-lg">
        <div className="mb-6">
          <Alert kind="info">
            You already have an AIM Now account for <span className="font-semibold">{result.email}</span>. Sign in to it
            once, in this browser, to link your Hub account. After that the Hub signs you in directly.
          </Alert>
        </div>
        <SignIn returnTo="/academy" />
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-lg space-y-4">
      <Alert>{result.error}</Alert>
      <Link to="/academy" className="btn-ghost">
        Back to the Academy
      </Link>
    </div>
  )
}

// On the course page: offers the link, then asks about sharing progress.
export function HubPanel() {
  const [link, setLink] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    loadHubLink().then(setLink)
  }, [])

  if (!link) return null

  const choose = async (share) => {
    setError('')
    const { error } = await setHubSharing(share)
    if (error) setError(error.message)
    else setLink({ linked: true, share_progress: share })
  }

  const sharing = link.share_progress

  return (
    <div className="mx-auto mb-8 max-w-4xl rounded-2xl border border-white/10 bg-white/[0.03] p-5">
      {!link.linked ? (
        <>
          <p className="mb-3 text-sm leading-relaxed text-slate-300">
            Learning through the {HUB_NAME}? Link your account so your progress can show there.
          </p>
          <HubButton link returnTo="/academy" className="btn-ghost !py-2.5 !text-xs" />
        </>
      ) : (
        <>
          <p className="text-sm font-semibold text-white">Share your progress with the {HUB_NAME}?</p>
          <p className="mt-1.5 text-sm leading-relaxed text-slate-400">
            If you share, the Hub and DICT can see when you started and were last active, lessons completed, your final
            assessment result and any certificate, including what you did before linking. You can change this at any
            time.
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <button
              onClick={() => choose(true)}
              aria-pressed={sharing === true}
              className={`${sharing === true ? 'btn-primary' : 'btn-ghost'} !py-2.5 !text-xs`}
            >
              Share my progress
            </button>
            <button
              onClick={() => choose(false)}
              aria-pressed={sharing === false}
              className={`${sharing === false ? 'btn-primary' : 'btn-ghost'} !py-2.5 !text-xs`}
            >
              Don’t share
            </button>
            {sharing === null && <span className="text-xs text-slate-500">Nothing is shared until you choose.</span>}
          </div>
        </>
      )}
      {error && <Alert>{error}</Alert>}
    </div>
  )
}
