# AI Referent: incoming sender organization

The robot resolves an incoming sender by an explicit address override first,
then by a unique exact mailbox in the configured address book. That catalog name
replaces a contradictory AI name. Multiple catalog organizations sharing a
mailbox remain unresolved; search transliteration is not used to merge identities.
For unmatched senders Gemini receives clearly labelled transport metadata and
uses the letterhead/signature, rather than the recipient or a mentioned agency.

EDO selection requires one exact normalized organization name or explicit alias.
The actual selected field is checked again before submission. Similar options,
duplicates and generic Other/Boshqa fallbacks cannot authorize automatic
registration. A generic preview may still be shown for an operator to review.
Historical registered letters are not rewritten by this update.

## Install on the robot PC

1. Verify the supplied ZIP checksum, then verify its members with SHA256SUMS.txt.
2. Let active robot work finish, close the old robot and keep the previous EXE
   for rollback. Preserve existing configuration, SQLite databases, archives,
   delivery journals, signatures, catalog and Windows credentials.
3. Replace only the installed YuksalishAIReferent.exe. The source-overlay is for
   the matching developer checkout; it contains no runtime configuration/data.
4. Before normal startup, run:

   YuksalishAIReferent.exe --self-check-output sender-organization-check.json

   Choose a new output filename. Check ok=true and all checks=true, including
   sender_catalog_overrides_ai, sender_conflicting_catalog_unresolved,
   sender_override_priority and sender_unlisted_ai_fallback. This mode starts
   no GUI, worker or delivery.
5. Start the robot using the existing profile and data root. No Workspace
   migration or office-server update is required for this change.

The source patch applies to the recorded 20261201-recipient-groups source
baseline. It preserves recipient-group delivery and its confirmation safeguards.
Use the before/after hashes in source-sha256.json to check compatibility before
applying it. Keep the old EXE for a program-only rollback; do not roll back data
or the delivery journal.

For a matching source checkout, apply the patch with
`git -c core.autocrlf=false apply source.patch` to preserve the recorded bytes,
then verify all after hashes. The ZIP source-overlay already contains those
exact bytes and needs no Git line-ending conversion.

## Build

Build the reviewed robot source with the existing YuksalishAIReferent.spec,
then use the repository packager with:

    --release 20261204-sender-organization
    --release-dir integrations/exat/releases/20261204-sender-organization
    --archive-name YuksalishAIReferent-sender-organization-20261204.zip

Supply the matching --robot-root, --baseline-root (with source-manifest.json),
--exe and --output-dir. Local update archives and EXEs are not committed.
