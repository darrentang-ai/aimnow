-- =============================================================================
-- Run ONLY after quiz.sql and quiz-answers.sql, and after every site sharing
-- this database has deployed the server-marked quizzes. Older builds insert
-- attempts directly and will fail to submit once this has run.
--
-- From here the only way to write an attempt is academy_submit_quiz().
-- =============================================================================

drop policy if exists academy_attempts_insert_own on academy_quiz_attempts;
revoke insert, update on academy_quiz_attempts from anon, authenticated;
