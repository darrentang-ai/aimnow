import { Suspense, lazy } from 'react'
import { Route, Routes } from 'react-router-dom'
import Landing from './Landing'

// Lazy so the marketing page doesn't ship the Supabase client. Loading it
// eagerly roughly doubled the landing bundle, and that page is the conversion
// surface — it should not pay for code only /portal uses.
const PortalApp = lazy(() => import('./portal/PortalApp'))
// Same reasoning, and separately: the course content is a few hundred KB of
// text nobody browsing the marketing page should download.
const AcademyApp = lazy(() => import('./academy/AcademyApp'))
// Its own route rather than under /academy: that whole tree is members-only,
// and this page has to open for a business with no account.
const VerifyCertificate = lazy(() => import('./academy/VerifyCertificate'))
// A printable partner report, admin-only. Outside /portal so none of the portal
// shell prints around it.
const DictReport = lazy(() => import('./academy/DictReport'))

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<Landing />} />
      {/* Splat so PortalApp can own its own nested routes. */}
      <Route
        path="/portal/*"
        element={
          <Suspense fallback={<div className="min-h-screen bg-ink-900" />}>
            <PortalApp />
          </Suspense>
        }
      />
      {/* Splat for the same reason: AcademyApp routes its own modules,
          lessons and assessments. */}
      <Route
        path="/academy/*"
        element={
          <Suspense fallback={<div className="min-h-screen bg-ink-900" />}>
            <AcademyApp />
          </Suspense>
        }
      />
      <Route
        path="/verify/:id"
        element={
          <Suspense fallback={<div className="min-h-screen bg-ink-900" />}>
            <VerifyCertificate />
          </Suspense>
        }
      />
      <Route
        path="/dict-report"
        element={
          <Suspense fallback={<div className="min-h-screen bg-white" />}>
            <DictReport />
          </Suspense>
        }
      />
      {/* Anything else falls back to the marketing page rather than a blank
          screen — there are no other real paths yet. */}
      <Route path="*" element={<Landing />} />
    </Routes>
  )
}
