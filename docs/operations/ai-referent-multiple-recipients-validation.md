# Multiple recipients: verification and handoff, 1 December 2026

Workspace now uses one recipient list for directory selections and manually entered
addresses. A single recipient follows the existing delivery flow. Two or more
compatible addresses use one To field in one send per channel, preserving the
letter number, approval, signed PDF and attachment packet. The subject placeholder
is «Если пропустить — будет автоматически поставлен исходящий номер».

## Verified locally

- 69 composer tests passed, including multiple directory/manual addresses,
  deduplication, editing and error recovery. Synthetic browser checks covered the
  composer at 1440, 390 and 320 pixels, light/dark surfaces, keyboard input,
  attachment selection and scrolling to the footer.
- Type checks for all packages, desktop lint, release-note validation and all
  41 workflow tests passed.
- The physical robot's complete unittest discovery passed 636 tests, no skips,
  failures or errors. The test guard blocked access to real desktop controls,
  external transports, credentials and working databases; no prohibited calls
  were attempted. Twelve credential-availability probes received synthetic
  “not found” responses, never real credentials.
- 70 Workspace adapter checks passed, including fenced group delivery, replay,
  atomic recipient journals and preserved normal delivery/document behavior.
- Both complete offline-workflow/preflight modules passed all 41 tests after
  updating synthetic protocol fixtures: verified Telegram file receipts include
  the actor, file identity and size; the dispatch row names its delivery route.
  The production adapter and packaged robot were unchanged by this test update.
- All 23 adapter Python files are byte-identical between Workspace and the
  physical robot source. The recorded source patch was applied to a temporary
  copy of the original robot source; all 149 resulting hashes matched the final
  source manifest. The original baseline was not modified.
- PyInstaller built the Windows EXE. The frozen EXE passed its isolated
  `--self-check-output` run in an empty directory without launching the GUI or
  watch workers. It verified recipient parsing, sender/worker imports, PDF/YAML/
  timezone support and packaged Playwright driver files. Required application
  modules are present in the frozen archive.
- The update ZIP has an exact whitelist of the EXE, Python source overlay,
  build spec, README and checksums. All ZIP members and the outer ZIP were
  verified with SHA-256. Runtime settings, databases, signatures, credentials,
  browser sessions and QA screenshots/HTML are excluded.

## Authorized Webmail test

One clearly labelled technical test email with one test PDF was submitted to the
owner's two explicitly authorized addresses. The actual Roundcube recipient-chip
format was verified, including its bare-address variant. The outgoing request
contained exactly those two To addresses, empty Cc/Bcc and the expected subject.
There was one Send invocation and one send request. The provider displayed its
dedicated visible success confirmation. No automatic retry was made.

This proves provider acceptance of the two-recipient message, not inbox delivery.
Live mailbox HTML, cookies, credentials and recipient addresses are not stored in
this report or committed. E-XAT verification used synthetic controls and transport
metadata only; no real E-XAT send was attempted.

## Installation boundary

The first full CI run also detected the newly published
[cross-spawn Windows advisory](https://github.com/advisories/GHSA-ghv9-86vm-4v8m).
The affected 7.x dependency is pinned to the patched 7.1.0 release through the
workspace override and regenerated lockfile. Audit thresholds were not changed.

No office/TEST deployment or production configuration change was performed. The
operator must install the new robot and update Workspace using the coordinated
steps in [the integration contract](../architecture/ai-referent-recipient-groups.md)
and [the packaged update guide](../../integrations/exat/releases/20261201-recipient-groups/README.md).
Migration `0134_referent_recipient_groups` is required. Old and new API instances
must not serve the delivery queue together; an API-image-only rollback after
grouped jobs exist is unsafe.

The robot folder has no usable Git repository. Its source delta and hashes are
therefore retained in this Workspace change under
`integrations/exat/releases/20261201-recipient-groups`. The EXE/ZIP remain external
handoff artifacts; neither installers nor working data are committed.
