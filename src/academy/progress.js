import { supabase } from '../lib/supabase'
import { COURSE_ID, FINAL_ID, allLessonIds, modules } from './content'

// Everything the academy screens need about one learner, in two queries. Both
// tables are small per user and the whole course is on screen at once — a
// sidebar showing every module's state would otherwise mean a query per module.
export async function loadProgress(userId) {
  const [lessons, attempts, exercises, payment, request] = await Promise.all([
    supabase
      .from('academy_lesson_progress')
      .select('lesson_id, created_at')
      .eq('user_id', userId)
      .eq('course_id', COURSE_ID),
    supabase
      .from('academy_quiz_attempts')
      .select('id, assessment_id, score, total, pass_mark, passed, answers, created_at')
      .eq('user_id', userId)
      .eq('course_id', COURSE_ID)
      .order('created_at', { ascending: false }),
    supabase
      .from('academy_exercise_responses')
      .select('exercise_id, score, total, response')
      .eq('user_id', userId)
      .eq('course_id', COURSE_ID),
    supabase
      .from('academy_certificate_payments')
      .select('paid_at')
      .eq('user_id', userId)
      .eq('course_id', COURSE_ID)
      .maybeSingle(),
    supabase
      .from('academy_payment_requests')
      // '*' on purpose: reported_paid_at is newer than the table, and naming it
      // would break the whole Academy until academy.sql has been re-run.
      .select('*')
      .eq('user_id', userId)
      .eq('course_id', COURSE_ID)
      .maybeSingle(),
  ])

  if (lessons.error) return { error: lessons.error }
  if (attempts.error) return { error: attempts.error }
  if (exercises.error) return { error: exercises.error }
  if (payment.error) return { error: payment.error }
  if (request.error) return { error: request.error }

  return {
    // The certificate is charged for; passing the final is not enough on its
    // own. See academy_certificate_payments in supabase/academy.sql.
    certificatePaid: Boolean(payment.data),
    // When they asked for the payment link, or null. The certificate screen
    // shows it and disables the button.
    paymentRequestedAt: request.data?.requested_at ?? null,
    // When they said they had paid online, or null.
    paymentReportedAt: request.data?.reported_paid_at ?? null,
    // A Set because every lesson row in the sidebar asks the same question.
    completed: new Set((lessons.data ?? []).map((r) => r.lesson_id)),
    attempts: attempts.data ?? [],
    // Keyed by exercise id: a lesson asks about its own exercises by name, and
    // never iterates them.
    exercises: Object.fromEntries((exercises.data ?? []).map((r) => [r.exercise_id, r])),
  }
}

// Asks AIM Now for the payment link. The function builds the message itself, so
// there is no text to send; see academy_request_payment in supabase/academy.sql.
export async function requestPaymentLink() {
  const { data, error } = await supabase.rpc('academy_request_payment', { p_course_id: COURSE_ID })
  return { requestedAt: data ?? null, error }
}

// Tells AIM Now the learner has paid online. Unlocks nothing by itself.
export async function reportPaid() {
  const { data, error } = await supabase.rpc('academy_report_paid', { p_course_id: COURSE_ID })
  return { reportedAt: data ?? null, error }
}

// upsert rather than insert: finishing a lesson twice is a normal thing for a
// learner to do (re-reading, or a double click), and it should be a no-op
// rather than a primary-key error surfaced as a red banner. ignoreDuplicates
// keeps it a plain insert: updating a row would need a permission and a policy
// that lesson progress deliberately does not have, and a project without
// Supabase's default grants refuses the whole write.
export async function completeLesson(userId, lessonId) {
  const { error } = await supabase
    .from('academy_lesson_progress')
    .upsert(
      { user_id: userId, course_id: COURSE_ID, lesson_id: lessonId },
      { onConflict: 'user_id,course_id,lesson_id', ignoreDuplicates: true }
    )
  return { error }
}

export async function uncompleteLesson(userId, lessonId) {
  const { error } = await supabase
    .from('academy_lesson_progress')
    .delete()
    .eq('user_id', userId)
    .eq('course_id', COURSE_ID)
    .eq('lesson_id', lessonId)
  return { error }
}

// Upsert, not insert: redoing a drill replaces the row. See the note on
// academy_exercise_responses in supabase/academy.sql for why these are kept
// differently from quiz attempts.
export async function recordExercise(userId, { exerciseId, score, total, response }) {
  const { data, error } = await supabase
    .from('academy_exercise_responses')
    .upsert(
      {
        user_id: userId,
        course_id: COURSE_ID,
        exercise_id: exerciseId,
        score,
        total,
        response,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'user_id,course_id,exercise_id' }
    )
    .select('exercise_id, score, total, response')
    .single()
  return { exercise: data, error }
}

// Sends only the choices. academy_submit_quiz() in supabase/quiz.sql marks
// them, records the attempt and says what to show; the answer key is never in
// the browser.
export async function submitQuiz({ assessmentId, answers }) {
  const { data, error } = await supabase.rpc('academy_submit_quiz', {
    p_course_id: COURSE_ID,
    p_assessment_id: assessmentId,
    p_answers: answers,
  })
  return { attempt: data?.attempt ?? null, feedback: data?.feedback ?? null, error }
}

// -----------------------------------------------------------------------------
// Derivations. Whether something is passed is always computed from the attempt
// rows rather than stored, so a screen can never show a pass the history does
// not support.
// -----------------------------------------------------------------------------

export function bestAttempt(attempts, assessmentId) {
  return (attempts ?? [])
    .filter((a) => a.assessment_id === assessmentId)
    .reduce((best, a) => {
      if (!best) return a
      // Ratio rather than raw score: an assessment may gain or lose questions
      // between attempts, and 8/10 should still beat 7/8.
      return a.score / a.total > best.score / best.total ? a : best
    }, null)
}

export function latestAttempt(attempts, assessmentId) {
  // loadProgress returns newest first, so the first match is the latest.
  return (attempts ?? []).find((a) => a.assessment_id === assessmentId) ?? null
}

export function hasPassed(attempts, assessmentId) {
  return (attempts ?? []).some((a) => a.assessment_id === assessmentId && a.passed)
}

export function moduleState(mod, { completed, attempts }) {
  const ids = mod.lessons.map((l) => `${mod.slug}/${l.slug}`)
  const done = ids.filter((id) => completed.has(id)).length
  const passed = hasPassed(attempts, mod.slug)
  return {
    lessonsDone: done,
    lessonsTotal: ids.length,
    lessonsComplete: done === ids.length,
    quizPassed: passed,
    // The quiz is the module's gate, so a module is only finished once both
    // halves are.
    complete: done === ids.length && passed,
    best: bestAttempt(attempts, mod.slug),
  }
}

export function courseState({ completed, attempts }) {
  const lessonsDone = allLessonIds.filter((id) => completed.has(id)).length
  const modulesComplete = modules.filter((m) => moduleState(m, { completed, attempts }).complete).length
  const finalPassed = hasPassed(attempts, FINAL_ID)
  return {
    lessonsDone,
    lessonsTotal: allLessonIds.length,
    modulesComplete,
    modulesTotal: modules.length,
    finalPassed,
    // The certificate is the whole course: every lesson read, every module
    // quiz passed, and the final passed. Anything looser would make it a
    // participation badge.
    certified: lessonsDone === allLessonIds.length && modulesComplete === modules.length && finalPassed,
    percent: Math.round((lessonsDone / allLessonIds.length) * 100),
  }
}

// The final is only offered once the course has been worked through — it is the
// assessment, not a shortcut past the material.
export function finalUnlocked(state) {
  return modules.every((m) => moduleState(m, state).complete)
}
