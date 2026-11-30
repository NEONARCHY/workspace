# Queue notice spacing

Owner refinement, 30 November 2026. Keep the existing enterprise workspace,
semantic notice fills, typography, controls and access rules. This is a spacing
correction: quiet, predictable queues with the same interval on both sides of
page-level warnings. No new visuals or motion.

## Composition

Payment and trip toolbars already supply the leading queue interval. Notices
after those toolbars must add only the trailing `--ws-queue-space`, including
when an error and an explanatory warning appear together. Previously payments
added another 10 px above the notice: 22 px above / 10 px below on desktop,
18 px / 10 px on phones.

Grant notices precede the toolbar, so they supply the leading interval only.
On phones the grant container owns both intervals through its existing flex
gap. The mail sending warning also precedes a work area with its own leading
margin; its trailing margin is zero. Mail matching requires an immediately
following `.mail-workspace`, leaving notices inside threads and forms alone.

Use the queue token: 12 px on desktop and 8 px on phones. Preserve trip inline
gutters. Do not change WorkspaceNotice's default margins globally: dialogs,
forms, map/designer notices and other page compositions own their own spacing.
HR notice spacing was inspected and is already balanced.

## Verification

Before/after gallery and measured element rectangles are saved locally under
`tmp/notice-spacing-qa/`. Synthetic data only; installed Electron and servers
are outside this renderer check. No API or database changes are required.
