# Notes and Alerts

[Personal notes](#personal-notes) · [Calendar reminders](#calendar-reminders) · [Administrative review](#administrative-review) · [Security](#security)

## Personal notes

Admin, UR and Read Only users can create, edit and remove their own notes. Read Only access restricts authorization changes, not personal note management. Notes support a title, body, optional reminder date, pinning and completion. The current limit is 100 notes per user. Edits and deletes use revision checks to avoid silently overwriting concurrent changes.

## Calendar reminders

Personal notes with active reminder dates appear in Calendar. Mark a reminder completed when the work is finished. Authorization-related events remain separate from note reminders.

## Administrative review

The Admin Notes workspace allows inspection and removal of other users' notes, but does not allow editing them on their behalf.

The separate Admin **Alerts** workspace displays pending unregistered facility and insurance names submitted through authorization workflows. These reviews are deduplicated. Admins can confirm an appropriate registered option or dismiss the review; registration clears the matching pending entry. Existing authorization records are not automatically rewritten.

```mermaid
flowchart TD
    A[Authorization entry] --> B{Registered name?}
    B -->|Yes| C[Save authorization]
    B -->|Confirmed unregistered name| D[Save and queue review]
    D --> E[Admin Alerts]
    E --> F[Register approved name]
    E --> G[Dismiss review]
```

> [!TIP]
> Check the existing payer list and any similar-name warnings before adding an option. Different regional plans can have similar names.

Authorization data quality alerts also appear in the Admin Alerts workspace. Acknowledge an alert to move it out of Active, or dismiss it with a reason to archive it. Acknowledged and dismissed alerts can be restored while the underlying issue remains current. When the source record changes, unresolved issues can reappear for review; corrected issues are retained in the archive. These actions do not remove the clinical record or its quality checks. Review actions and status transitions are recorded in the audit log. Administrators can acknowledge all active quality alerts or dismiss all alerts in the current Active or Acknowledged view, with a common dismissal reason. Batches contain up to 1,000 alerts and are applied atomically. The navigation bell reflects only pending registered-name reviews or active quality alerts.

## Security

Note contents and registered-name review values are protected by field-level encryption in addition to the database encryption configuration. Note ownership, administrative access and governance are enforced by the backend. Audit events record operations without copying note bodies into audit metadata. Background alert status checks do not extend session inactivity timeouts.

> [!NOTE]
> Alerts cover registered-name reviews and authorization data quality. They are not a general intrusion detection or email/SMS notification service. Personal notes are not a substitute for an authoritative clinical record.

See [registered options](../administration/registered-options.md), [users and security](../administration/users-and-security.md) and [audit log](../administration/audit-log.md).
