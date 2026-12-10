# AIM Now learner progress API

Read-only, JSON over HTTPS. For the DICT Digital Workforce Hub.

## Access

Send the API key in every request:

```
Authorization: Bearer <key>
```

Test and live have separate addresses and keys. Keys do not expire.

| Environment | Base address |
|---|---|
| Test | `https://vecpeflnykfvkkxgtqgn.supabase.co/functions/v1/hub-progress` |
| Live | sent with the live key |

## Who is included

Only learners who signed in through the Hub, chose to share their progress, and
have some course activity. A learner who stops sharing is left out from then on.

## One learner

```
GET /learners/{sub}/progress
```

```json
{ "data": [ { "learner_id": "...", "course_id": "genai-fundamentals" } ] }
```

`data` is an empty list for a learner who is unknown, not sharing, or has no
activity.

## Everyone, or changes since a time

```
GET /progress
GET /progress?updated_since=2026-12-01T00:00:00Z
```

| Parameter | Meaning |
|---|---|
| `updated_since` | ISO 8601 with a time zone. Records changed at or after it. |
| `limit` | Records per page. Default 100, maximum 500. |
| `cursor` | `next_cursor` from the previous page. |

```json
{ "data": [], "next_cursor": null }
```

Keep requesting with `cursor` until `next_cursor` is null. A record that changes
while you page can appear twice; the later one is current.

A learner who has stopped sharing does not appear in changes. Read everything
(without `updated_since`) to find who to remove.

## Record

```json
{
  "learner_id": "hub-sub",
  "course_id": "genai-fundamentals",
  "started_at": "2026-12-10T08:15:00.000000+00:00",
  "last_active_at": "2026-12-10T09:40:00.000000+00:00",
  "lessons_completed": 24,
  "lessons_total": 24,
  "completed_at": "2026-12-10T09:20:00.000000+00:00",
  "final_assessment": {
    "passed": true,
    "passed_at": "2026-12-10T09:40:00.000000+00:00",
    "score_percent": 93
  },
  "certificate": {
    "id": "00000000-0000-0000-0000-000000000000",
    "issued_at": "2026-12-11T10:00:00.000000+00:00",
    "expires_at": null,
    "status": "valid",
    "verification_url": "https://test.aimnow.io/verify/00000000-0000-0000-0000-000000000000"
  },
  "updated_at": "2026-12-11T10:00:00.000000+00:00"
}
```

- `completed_at` is null until every lesson has been finished.
- `final_assessment.score_percent` is the best score, and null if not attempted.
- `certificate` is null until one is issued. `status` is `valid` or `revoked`.
- Certificates do not expire.

## Errors

| Status | Meaning |
|---|---|
| 400 | Bad `updated_since` or `cursor` |
| 401 | Missing or wrong key |
| 404 | Unknown address |
| 405 | Only GET is allowed |
| 500 | Our fault; please retry |
