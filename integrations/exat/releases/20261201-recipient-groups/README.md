# AI Referent: grouped recipient delivery

This update contains the Windows robot executable and a source overlay for the
matching developer checkout. Workspace keeps one approved letter, number and
document packet. The robot submits one message per compatible delivery channel.

## Install

1. Verify the ZIP against the supplied SHA-256 file. After extracting it, verify
   the executable and source overlay against the SHA256SUMS.txt inside the ZIP.
2. Pause the delivery robots. Let active jobs finish or reconcile them against
   the external sent records. Close the old robot before replacing its EXE.
3. Stop all old API instances that can handle robot claims, apply Workspace
   migration 0134_referent_recipient_groups, and start the updated API. Every
   instance serving the delivery queue must run the updated API before claims
   resume.
4. Replace the installed YuksalishAIReferent.exe. Keep the existing runtime
   settings, database, delivery journal, attachments and runtime directories
   in place. Copy source-overlay into the matching source checkout only if
   maintaining or rebuilding the robot. The installed robot needs the EXE.
5. Start the updated robot using the existing operating setup. It reports
   mailingVersion=1 and groupedMailingVersion=1 when polling the updated API.

For an exact source update from the recorded baseline, use the versioned
source.patch and source-sha256.json. Apply the patch with
`git -c core.autocrlf=false apply /path/to/source.patch` from the baseline
source directory. This preserves the recorded file hashes and removes any
source files deleted by the release.

## Rollback

Pause all delivery robots and keep them paused until the API and database are
on mutually compatible versions. Drain or reconcile all grouped jobs and
preserve the recipient-level delivery records before coordinating an API and
database rollback. Rolling back the API alone against a queue with grouped
commands can leave deliveries in an incorrect state. The migration guards
against dropping group membership while grouped commands exist. Keep the
existing delivery journal so an accepted send cannot be replayed.
