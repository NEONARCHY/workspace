# Grouped AI Referent delivery

The letter retains one outgoing number, approval flow, signed PDF, attachment packet and ordered recipient list. The first send creates one command per channel for addresses that can share a To field. A channel with one address and directory identifiers without an email address use the existing single-recipient command.

The agent polls with `mailingVersion=1&groupedMailingVersion=1`. An agent with only `mailingVersion=1` can still claim existing single-recipient jobs. A grouped command uses `kind: "send_group"`, a common `route` and ordered `recipients: [{id, address, organization}]`. The regular letter, lease, signed file and attachment fields still apply. The database retains the exact membership of each command through the result and any manual reconciliation.

The worker writes the addresses to one To field. E-XAT uses a semicolon-separated string and requires evidence for the exact set of addresses in one transport mail record. Webmail verifies the complete To field, empty Cc and Bcc fields and the acceptance of that compose operation. Before the single send action, the worker rechecks the approved packet and active lease.

The result carries one outcome, `sent`, `failed` or `unknown`, and diagnostic detail. A transport acceptance applies to all addresses in that command. An error proven to precede the send can be marked failed. An expired lease, ambiguous outcome or partial transport evidence requires reconciliation and marks all affected addresses unknown. The API updates the recipient states and letter in one transaction and retains an event for each affected recipient. While an outcome is unknown, the operator can reconcile each address and retry only those confirmed as unsent. Pending jobs can be stopped before they are claimed.

The worker stores a durable accepted-send marker for each canonical address and the fenced result of a successful command in one local transaction. Before reusing the local letter row, it also recovers address markers from an already confirmed journal entry. A surviving start record with no confirmed result blocks replay of the external send.

## Deployment and rollback

Pause every robot process that can claim delivery commands and let active work finish or reconcile it. Stop all old API instances before applying migration `0134_referent_recipient_groups`. Start only the updated API against the migrated database, then resume the updated robots. An old API can claim a grouped command without starting its members, so the two API versions cannot share a live delivery queue during a rolling deployment.

Once grouped commands exist, rolling back the API image alone is unsafe. Keep claimers paused while draining or reconciling grouped commands and confirming the delivery history. Coordinate any database and API rollback together. Preserve the recipient-level record of external sends so restoring database state cannot replay an already accepted message.
