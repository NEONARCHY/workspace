# Incoming sender organization

## Resolution policy

The AI Referent robot release `20261204-sender-organization` applies to incoming
E-XAT letters (with or without attachments), Webmail and folder imports.
The previous implementation accepted any non-placeholder AI organization before
looking at the address book; a confident but incorrect AI answer therefore won.

The worker now resolves the sender in this order:

1. Explicit `exat_runtime.sender_organization_overrides` for the exact mailbox.
2. A unique organization for that exact mailbox in the configured
   `outgoing.address_book_path` (default `organizations_unified.md`).
3. The AI result if the mailbox is unlisted, absent or the catalog unavailable.
   The resolution records the reason for falling back to AI.

Sender display names are parsed as mailbox headers. An email mentioned inside a
display name is not the mailbox; domains and partial addresses are not matches.
Multiple actual sender mailboxes or conflicting catalog organizations produce
`UNKNOWN_ORG` and force review even when AI confidence is high. Explicit address
overrides remain available for intentionally shared mailboxes.

Catalog identity uses Unicode normalization, case, punctuation spacing and
apostrophe typography. It does not transliterate names, remove non-Latin text
or merge q/k. Search normalization remains available for search only. The index
is cached by resolved path, modification time and file size; catalog edits take
effect on the next resolution. No new per-letter network request is added.

Gemini receives JSON-encoded sender transport metadata in an explicitly
untrusted section of the existing analysis prompt. It must distinguish the
author from recipient, forwarder and agencies merely mentioned in the body.
Unknown authors remain unknown. This is deterministic resolution and prompt
improvement, not model weight training or a measured accuracy guarantee.

## EDO registration guard

The organization dropdown no longer accepts a fuzzy substring or the first
similar option. It requires one unique complete name, an explicit full-name
alias, or a complete Uzbek Cyrillic/Latin spelling equivalent. Distinct letters
such as q/k, o/o' and g/g' remain distinct; duplicate matches are rejected.
The underlying selected field is checked again immediately before submission.
An unrelated visible label cannot authorize a different actual select value.
Other form controls keep their existing matching behavior.

Generic Other/Boshqa may still appear in an operator preview, but cannot
authorize automatic registration of a known or unresolved organization.
Uncertain matches require operator review. Broad Customs/body-word and parent
organization substring guesses have been removed. The original AI organization
and the final resolution source remain in audit data. Existing registered
letters are not bulk rewritten and no database migration is required.

## Delivery and validation

The robot is a separate Windows program, not code executed by the Workspace
server. The reviewed source delta and complete before/after SHA-256 manifest are
in `integrations/exat/releases/20261204-sender-organization/`. The baseline is
the 149-file `20261201-recipient-groups` release, verified against the current
robot checkout before staging; the new overlay contains 151 source files.

The local frozen update ZIP contains only the EXE, source overlay, README and
checksums. Runtime configuration, catalog, SQLite data, signatures, archives,
delivery journals and credentials are not included. Recipient-group delivery
and confirmation safeguards from the baseline are preserved. Follow the release
README on the robot PC; a Workspace merge does not install its EXE.

Validation on the reviewed source:

- 658 robot tests passed, no skips, including catalog precedence, conflicting
  identities, real JavaScript selection/submit guards, prompt/provider metadata,
  worker persistence, GUI/Excel/archive/platform propagation and old delivery tests.
- Tests ran in an isolated Windows profile with credential access disabled and
  external sockets blocked. Loopback-only synthetic fixtures were permitted;
  no external connection was attempted.
- Eight modules extracted from the built EXE matched freshly compiled reviewed
  source. The actual EXE passed all 14 installation probes using a fresh profile,
  including catalog priority, conflicting identities, explicit overrides and
  unmatched AI fallback. No GUI, worker, sending or registration was started.
- Three Workspace packager tests cover named releases, unchanged legacy defaults,
  patch application, hashes, protected-data exclusions, unsafe archive names and
  byte preservation of the published source patch after Git checkout.
  Ruff, release-note validation and 41 workflow tests passed.

The locally verified EXE SHA-256 is
`f02ca7ac04d8d1256bdb9f9e516df27ba2785044a996bfc3e85aa647a2bf6630`.
No live Gemini or EDO registration test was performed; the office server and
historical correspondence are outside this update.
