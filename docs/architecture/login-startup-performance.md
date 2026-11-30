# Login startup performance

Owner report, 30 November 2026: entering Workspace sometimes takes 8–10 seconds.
The production account and office database were not profiled or modified.

## Critical path

`establishSession` used to await both Workspace bootstrap and the complete
support-request registry. A slow optional support read therefore held the login
screen even after authentication and workspace access had been verified.

Only bootstrap remains mandatory. Support starts after establishing the session,
using the existing per-user fallback until the registry arrives. Password login,
invitation/reset completion and saved-session restoration share this path.
Support refreshes coalesce through the existing refresh queue. Cleanup aborts
pending reads; token guards reject old-account responses. A registry returned
by the support dialog invalidates an older pending background snapshot.

The bootstrap also synchronized up to 200 unread-message notifications using
one SQL upsert per row. These bounded rows now use one multi-row upsert. The
same membership/visibility query, event keys, timestamps, truncation and mention
priority apply. On conflict only priority/title/body change; user read, resolved,
dismissal and desktop-delivery marks are preserved. All notification types use
the same value builder and conflict policy. UUID order keeps overlapping batch
lock acquisition consistent; the 200-row query bound remains unchanged.

## Measurements

Real renderer, intercepted synthetic API, three alternating pairs of fresh
browser contexts. Authentication delayed 150 ms, bootstrap 250 ms, support
8,000 ms. Click-to-usable-Home observations:

| Run | Before (ms) | After (ms) |
| --- | ---: | ---: |
| 1 | 9015 | 1068 |
| 2 | 8703 | 1085 |
| 3 | 8832 | 1055 |
| Median | 8832 | 1068 |

Support was still pending at Home in every new run; Tasks/Home navigation
worked and the support indicator updated after its response. JavaScript errors:
zero. The local comparison is under `tmp/login-startup-qa/`. These timings do not
predict production latency or measure database acceleration.

The real unread-sync boundary, using captured PostgreSQL statements, performs
0/1/1 write statements for 0/1/200 unread rows; the baseline performs 200
statements for 200 rows. The number of synchronized notifications is unchanged.
This query-count regression fails on the previous code and passes on the patch.
PostgreSQL integration additionally checks marks survive a repeated bootstrap.

## Checks and rollout

Five new real-App tests cover deferred support, saved-session restoration,
required bootstrap failure, support failure, abort and late old-account results.
Existing shell/support/realtime/refresh-queue tests also pass. Profiled Python
tests, Ruff, mypy, TypeScript and ESLint pass locally; PostgreSQL integration
requires the isolated CI database, never the office database.

Full CI exposed a pre-existing integration-fixture problem in trip submission:
the saved brief auto-opens FileViewer, whose lazy PDF.js import requires a
browser DOMMatrix unavailable in jsdom. The rejection reached RecoveryBoundary
and removed the trip card. The workflow test now follows opening/closing the
real viewer before submitting, substitutes only the canvas renderer (as the
existing FileViewer suite does), and checks status in the live trip dialog.
Dedicated PDF and FileViewer suites retain rendering/error/resource coverage.

Publish web and API from the tested main revision to obtain both improvements.
No migration is required. Office deployment needs the owner's separate explicit
instruction. TEST deployment is currently unavailable: Docker is stopped and
the canonical `.env.lan` is absent. Merge alone does not update running clients.

Unchanged potential costs include per-chat summaries in bootstrap and the
Electron LAN-first origin discovery. Web uses its own origin; this change does
not alter server identity verification, password hashing, MFA or authorization.
