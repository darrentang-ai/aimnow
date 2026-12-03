import { supabase } from '../lib/supabase'
import { COURSE_ID } from './ids'

// One row per learner who has done anything at all. The function is
// security definer and admin-gated in supabase/academy.sql, so a non-admin
// simply gets an empty list rather than an error — see the note there.
//
// Imports ../ids rather than ./content on purpose: this is reached from the
// portal bundle, which has no business carrying the course text.
// Who has paid for their certificate. Separate from the overview because that
// function's columns are fixed by a security definer function, and a plain
// select under the admin's read policy is all this needs.
export async function loadCertificatePayments() {
  const { data, error } = await supabase.from('academy_certificate_payments').select('user_id').eq('course_id', COURSE_ID)
  return { paid: new Set((data ?? []).map((r) => r.user_id)), error }
}

// When each learner asked for the payment link, keyed by user id. Read under the
// admin's select policy on academy_payment_requests.
export async function loadPaymentRequests() {
  const { data, error } = await supabase
    .from('academy_payment_requests')
    // '*' so this keeps working before academy.sql adds reported_paid_at.
    .select('*')
    .eq('course_id', COURSE_ID)
  return {
    requested: Object.fromEntries((data ?? []).map((r) => [r.user_id, r.requested_at])),
    // Only those who said they paid online.
    reported: Object.fromEntries(
      (data ?? []).filter((r) => r.reported_paid_at).map((r) => [r.user_id, r.reported_paid_at])
    ),
    error,
  }
}

// Where each member came from, keyed by user id, for the referral funnel.
// Admin-only under the select policy in supabase/referrals.sql, so anyone else
// gets nothing back. Quiet when the table is missing: the funnel simply does
// not appear until referrals.sql has been run.
export async function loadReferralSources() {
  const { data, error } = await supabase.from('referral_sources').select('user_id, source, recorded_at')
  return {
    sources: Object.fromEntries((data ?? []).map((r) => [r.user_id, r.source])),
    // When each person was first seen arriving from that source, for reports
    // that cover a period.
    arrivedAt: Object.fromEntries((data ?? []).map((r) => [r.user_id, r.recorded_at])),
    error,
  }
}

export async function setCertificatePaid(userId, paid) {
  const { error } = await supabase.rpc('academy_set_certificate_paid', {
    p_user_id: userId,
    p_course_id: COURSE_ID,
    p_paid: paid,
  })
  return { error }
}

export async function loadAcademyOverview() {
  const { data, error } = await supabase.rpc('academy_admin_overview', { p_course_id: COURSE_ID })
  return { learners: data ?? [], error }
}
