# Authorization Workflow

<details>
<summary>On this page</summary>

- [Roles](#roles)
- [Governance Requirement](#governance-requirement)
- [Authorization Record](#authorization-record)
- [Create an Authorization](#create-an-authorization)
- [Core Fields](#core-fields)
- [Save the Record](#save-the-record)
- [View and Edit](#view-and-edit)
- [Editing Dates](#editing-dates)
- [Editing Level of Care](#editing-level-of-care)
- [Delete an Authorization](#delete-an-authorization)
- [Duplicate Records](#duplicate-records)
- [Authorization Queue](#authorization-queue)
- [Filters](#filters)
- [Dashboard Interaction](#dashboard-interaction)
- [Calendar Interaction](#calendar-interaction)
- [Follow-up Decisions and Clinical History](#follow-up-decisions-and-clinical-history)
- [Timeline Events](#timeline-events)
- [Current Record Versus Timeline](#current-record-versus-timeline)
- [PDF-Assisted Intake](#pdf-assisted-intake)
- [Session Behavior During Authorization Work](#session-behavior-during-authorization-work)
- [Sensitive Fields](#sensitive-fields)
- [Audit Events](#audit-events)
- [Common Problems](#common-problems)

</details>

CareQFlow’s primary workflow is the creation, tracking, review, and completion of authorization records.

This guide covers the authorization record itself, the queue, filters, dashboard and calendar behavior, editing, deletion, and the relationship between the current record and its timeline.

For PDF-assisted data entry, see [PDF Intake](pdf-intake.md).

For registered facilities, insurers, portals, and option naming rules, see [Registered Options](../administration/registered-options.md).

## Roles

Current roles:

```text
Admin
UR
Read Only
```

Admin and UR users can create and manage authorization records.

Read Only users can view records but cannot create, edit, or delete them.

Authorization workflows are protected application functionality. Users must have an active authenticated session, satisfy the current governance requirement, and hold a role permitted for the requested operation.

Backend permission checks are authoritative. Frontend controls should make the workflow clear, but the API remains the enforcement point.

## Governance Requirement

The authorization queue, record detail views, timeline workflows, PDF intake, and other normal application functions require the current organization governance attestation.

If the attestation is incomplete:

- An Admin is directed to the governance setup workflow.
- A non-Admin user cannot accept the organization-level attestation.
- Protected authorization endpoints return HTTP `428` until the requirement is completed.
- Login, logout, required password change, session management, and governance setup remain available as needed to complete setup safely.

The governance requirement is versioned independently from the CareQFlow application release version.

## Authorization Record

An authorization record may include:

- Client name
- Member ID
- Group number
- Date of birth
- Facility
- Insurance
- Level of care
- Initial admit date
- Requested review date
- Authorization type
- Submission method
- Submission details
- Status
- Authorization phone
- Notes
- Timeline events
- Created and updated timestamps

The form and backend schema determine which fields are required.

## Create an Authorization

Open the authorization queue and select:

```text
Add Authorization
```

Complete the form and review every value before submitting.

After successful creation:

- The record appears in the queue
- Dashboard counts may change
- Calendar entries may change
- Filters may include the new values
- `auth.create` is recorded

## Core Fields

### Client name

Enter the approved client name format.

Do not add dates, diagnoses, room numbers, payer notes, or identifiers to the name field.

### Member ID and group number

Enter the identifiers used for the authorization workflow.

Confirm whether the payer expects:

- Medical identifiers
- Behavioral-health identifiers
- Another payer-specific identifier

Use the correct pair for the authorization being tracked.

### Date of birth

Enter the client’s date of birth.

Do not substitute:

- Admit date
- Review date
- Insurance effective date
- Document creation date

### Facility

Select a registered facility.

When the facility is missing:

- Check for an existing spelling variant
- Ask an Admin to add the approved value
- Use `Other` only when appropriate

### Insurance

Select the approved insurance or payer value.

Use the organization’s established naming convention, especially when distinguishing:

- Insurance company
- Behavioral-health administrator
- Utilization-management vendor

### Level of care

Select the current level of care.

Current workflows may include:

```text
DTX
RTC
PHP
IOP
```

Level of care affects filters, dashboard summaries, queue views, and reporting.

Legacy records may contain older values. Review them rather than silently rewriting them.

### Initial admit date

The initial admit date is the original admission date for the tracked episode or level of care.

It is not the same as:

- Requested review date
- Concurrent review date
- Last covered date
- Submission date

### Requested review date

The requested review date is the next authorization or review action date.

It drives due and overdue visibility in:

- Queue
- Dashboard
- Calendar

### Authorization type

Use the type that matches the workflow.

Examples:

```text
Initial
Concurrent
```

### Submission method

Select the actual submission method.

Current workflows may include:

- Fax
- Phone
- Web portal
- Another supported method

The selected method may reveal additional fields.

For web portals, store only the registered portal name. Do not place credentials in the authorization record.

### Status

Status should describe the current operational state.

Use the values provided by the form.

Use timeline events for dated details and workflow history.

### Notes

Use notes for concise operational context that belongs on the current record.

Do not place passwords, portal credentials, session tokens, encryption keys, copied documents, or unnecessary clinical detail in notes.

## Save the Record

A successful create operation:

1. Validates the authenticated session and role.
2. Verifies required governance setup is current.
3. Validates CSRF protection for the state-changing request.
4. Validates the authorization data.
5. Encrypts selected sensitive fields.
6. Writes the authorization.
7. Updates frontend state.
8. Records `auth.create`.

Audit metadata identifies submitted field names rather than copying sensitive values.

## View and Edit

Open a record from the queue to review its details and timeline.

Admin and UR users may edit the record.

A successful update:

1. Validates the authenticated session and role.
2. Verifies required governance setup is current.
3. Validates CSRF protection for the state-changing request.
4. Validates the submitted changes.
5. Encrypts selected sensitive fields.
6. Writes the update.
7. Refreshes frontend state.
8. Records `auth.update`.

Audit metadata identifies changed field names.

## Editing Dates

New authorization drafts have **Same as admission date** and **Same as auth end date**
enabled by default. The linked authorization start date and review due date update
automatically and cannot be edited while linked. Uncheck the corresponding option when
the dates differ. Existing records with different dates retain their separate values;
continued-stay and level-of-care change drafts keep the original admission date separate
from the new authorization period.

When editing:

- Keep the initial admit date as the original admission date
- Keep the requested review date aligned with the next action
- Do not overwrite history merely to make a record appear current
- Use timeline events to preserve review history

## Editing Level of Care

Use a currently accepted value.

When correcting a legacy record:

- Confirm the actual level of care
- Preserve important history through timeline events
- Recheck dashboard and filter behavior

## Delete an Authorization

Prefer voiding an incorrectly entered record when history needs to be preserved. Admin and UR users can void an authorization with a reason; voided records leave the active workflow and appear in the voided workspace. Admins can restore a voided record.

Permanent deletion is Admin-only and requires MFA verification and a deletion reason. It is not routine workflow completion. The corresponding audit actions are `auth.void`, `auth.restore` and `auth.delete`.

> [!CAUTION]
> Permanent deletion is destructive. Follow retention requirements and verify the correct record before confirming.

## Duplicate Records

Before creating a new record, search for the same:

- Client
- Facility
- Insurance
- Level of care
- Admit date
- Review date

When a duplicate exists, update the valid record when appropriate and remove only the mistaken duplicate.

## Authorization Queue

Use the queue to:

- Identify due items
- Identify overdue items
- Filter by facility
- Filter by insurance
- Filter by level of care
- Filter by status
- Search for a record
- Open details

## Filters

Filter values may come from:

- Registered options
- Existing authorization records

This preserves access to legacy facility and insurance values after a registered option is removed.

Clear filters before concluding that a record is missing.

A record may be hidden by:

- Facility filter
- Insurance filter
- Level-of-care filter
- Status filter
- Search text
- Dashboard-applied filter
- Calendar context

## Dashboard Interaction

Dashboard cards summarize authorization data.

Current behavior may allow a level-of-care item to filter the queue.

For example:

- Double-click to apply the level-of-care filter
- Double-click again to clear it

A filtered dashboard count is not the total database count.

## Calendar Interaction

Calendar also displays personal note reminders. See [notes and alerts](notes-and-alerts.md).

The calendar presents authorization workflow dates.

Use it to review:

- Upcoming review dates
- Due items
- Overdue items
- Daily workload

The calendar is a view of authorization data, not a separate master record.

## Follow-up Decisions and Clinical History

Use the Denials and follow-up workspace for denied authorizations, peer-to-peer reviews, appeals and retro authorizations. Decision history links follow-ups to their originating decision. Review assessments and attached PDFs in the authorization detail workspace.

When CareQFlow saves a new decision snapshot, it also saves a summary of the eligible numeric scores already recorded for that authorization. The cutoff is the decision time for an original review and the follow-up time for a subsequent review. The most recent eligible score linked to the same event takes precedence. If none exists, CareQFlow uses the latest eligible score for the authorization. Trends compare results with the same instrument, version and scoring method.

Open **Decision History** and expand **Clinical evidence** under the decision you want to inspect. The panel is available in both workflow views. Each follow-up has its own assessment cutoff even when it inherits coverage details from the original decision.

- **Captured with decision** shows the saved numeric result, assessment ID, entry source and comparable score history. If the selected assessment changes or is deleted, the panel flags the change and retains the saved values. The comparison covers the selected assessment only.
- **No eligible score at capture** stays empty even if an earlier assessment is entered later.
- **Reconstructed from current records** uses today's assessment history for an older decision. A reconstructed score can change.
- **Evidence unavailable** means the evidence could not be loaded or interpreted reliably. Use **Refresh decisions** to check again.

A calculated previous score comes from the saved score minus the recorded change. A warning about matching dates or times identifies possible duplicates. Review those entries in **Clinical Assessments** before interpreting the change. The highest assessment ID breaks a timestamp tie.

**Supporting PDFs at capture** lists the document IDs linked to the selected assessment when the snapshot was saved. Match each number to the PDF in **Clinical Assessments**. A later attachment does not become part of a saved decision. A removed attachment retains its historical reference without retaining a copy of the file. Older captures without document history show that the links were not recorded. The entry source describes how the assessment was entered. An imported source alone does not identify a specific PDF.

In **Denial Insights**, expand **Clinical assessment dimensions** and select **Clinical Score Origin** to distinguish the following cases.

| Origin | Meaning |
| --- | --- |
| Captured with decision | The snapshot retains the score and summary even if someone later corrects or deletes the assessment. |
| No eligible score at capture | No eligible numeric score was available. Adding a backdated score later leaves this snapshot unchanged. |
| Reconstructed from current records | The decision has no saved score summary. Results come from the current assessment history and can change with edits. |
| Evidence unavailable | A historical date prevented reconstruction. The decision remains in the results. |

A snapshot records what was available in CareQFlow when someone saved the decision. It does not establish which records the payer received or reviewed. The summary excludes PDF contents, notes and assessments that have only component results.

## Timeline Events

Use timeline events for dated workflow history, such as:

- Submission
- Follow-up
- Approval
- Denial
- Peer-to-peer
- Appeal
- Additional information sent
- Review-date change
- Coverage update

Use the main authorization record for the current state.

Use timeline events for what happened and when.

## Current Record Versus Timeline

Use the authorization record for:

- Current status
- Current requested review date
- Current submission method
- Current facility
- Current payer
- Current level of care
- Current member information

Use the timeline for:

- Follow-up attempts
- Responses
- Decisions
- Changes over time
- Historical context

## PDF-Assisted Intake

PDF intake previews supported documents and copies reviewed values into the ordinary authorization form.

It does not create the authorization automatically.

After applying PDF values:

- Review the full form
- Confirm dates
- Confirm identifiers
- Confirm facility and insurance
- Confirm authorization phone
- Correct fields marked as needing review
- Submit only after correction

See [PDF Intake](pdf-intake.md) for supported templates, confidence, review requirements, and file limits.

## Session Behavior During Authorization Work

CareQFlow uses a server-enforced inactivity timeout for authenticated sessions.

Normal authenticated use can extend a valid session, while an already expired session cannot be revived.

The frontend may display a warning before expiration and can offer explicit session renewal. Logout and expiration state are synchronized across open CareQFlow tabs when supported by the browser.

If the same account signs in again from another browser or device, the previous active session is revoked because CareQFlow allows one active authenticated session per account.

A remembered device affects only whether the TOTP MFA step can be skipped on a later login. It does not extend an active authorization-workflow session.

## Sensitive Fields

Selected authorization fields are encrypted before database storage.

CareQFlow's storage protections do not change the need to limit collected information to what is operationally necessary.

Adding a new sensitive field requires review of:

- Field-level encryption
- SQLCipher storage
- Role restrictions
- Audit exclusion
- Log exclusion
- Backup and restore behavior
- PDF intake behavior
- Export or reporting behavior
- Whether the field is necessary for the workflow

## Audit Events

Authorization actions:

```text
auth.create
auth.update
auth.delete
```

Timeline actions:

```text
auth_event.create
auth_event.update
auth_event.delete
```

Audit metadata should contain field names and resource identifiers, not sensitive values.

These events participate in CareQFlow's application audit pipeline and tamper-evident audit chain. See [Audit Log](../administration/audit-log.md) for integrity-verification behavior and audit limitations.

## Common Problems

### Add Authorization is missing

Check:

- The user role.
- Session status.
- Required password-change state.
- Current governance status.

Read Only users cannot create records.

If governance has not been completed, normal protected authorization workflows remain unavailable until an Admin accepts the current organization attestation.

### Form will not submit

Review:

- Required fields
- Date formats
- Level of care
- Registered facility
- Registered insurance
- Submission details
- Validation messages
- Session status
- CSRF state
- Current governance status
- API response

### Record does not appear

Check:

- Create request succeeded
- Active filters
- Dashboard-applied filter
- Correct environment
- API readiness

### Edit or delete fails

Check:

- Current role
- Session status
- Required password-change state
- Current governance status
- CSRF handling
- Record still exists
- Submitted values are valid
- API response

A `403` can indicate a role, password-change, or CSRF restriction.

A `428` indicates that the current governance attestation is required before protected application access can continue.

### Queue appears empty

Clear all filters and search text.

### Dashboard count does not match the queue

Check active filters, selected dashboard items, legacy values, and whether both views use the same loaded dataset.

### Calendar date appears wrong

Review the requested review date, time zone, edit history, and timeline events before changing the record.

## Reviewing data quality

Open **Data quality checks** on a record to see the fields that need review.
The red indicator beside a client in the authorization list identifies current actionable
authorization and assessment issues. Expand it to see the affected assessment, date and issue.
Admins can also review active records in **Admin Alerts**. These checks are derived from current
records and linked document metadata. Administrators may acknowledge or dismiss these alerts
individually or in batches without changing the source record. Correct the source record
through the existing authorized workflow. Read-only users can inspect alerts but cannot
correct records. Voided authorizations are excluded from the active alerts.

In **Authorization Work Queue**, the **Assessment** action opens the existing Clinical Assessments
tab for an editable authorization. The separate **Clinical Assessments** workspace supports
search by patient, facility or authorization reference, admission date filters and sorting.
Instrument and assessment date filters remain selected when switching authorizations.
For instruments with overall scores and recorded components, the overall trend is displayed
first. Expand it to view the component trends.

- **Authorization information** checks missing payer, facility and level of care, calendar dates,
  reversed periods, excess day allocations and incomplete follow-up decisions.
- **Clinical Assessments** checks historical results against the current instrument catalog and
  checks for missing pre-admission documentation, future dates and dates before birth.
  New or corrected dates before birth or in the future are rejected. Documented historical assessments
  are allowed; the age relative to admission is displayed without applying an arbitrary age cutoff.
  A custom instrument whose score cannot be verified receives an advisory in its assessment history,
  not an actionable authorization alert solely because the instrument is unregistered.
  Possible duplicates share an instrument, version, scoring method and time. Date-only records
  remain distinct from timed records. Offset timestamps are compared in UTC.
- **Decision History** checks snapshot fields, denial details, day allocations, treatment duration,
  review dates, follow-up links and clinical evidence. It also shows changes to source assessments and
  document links. Check the source before correcting an entry. Historical snapshots remain intact.

New decision snapshots reject negative day counts. Other findings are advisory.
A partial approval does not imply a denial of every remaining requested day.
Unallocated days remain unallocated, and denial metadata is checked only for a documented
denial or explicitly denied days. A repeated decision
can be legitimate. CareQFlow flags matching authorization, event, review, level of care, outcome and
time within the selected population without deleting or merging records.

## Comparing payers and facilities

In **Denial Insights**, select a decision date range and expand **Data quality** to review snapshot
checks and clinical evidence coverage. Each flagged decision contributes once to the total. Individual
checks overlap. The summary covers original and legacy decisions for nonvoided records.
Standalone retrospective reviews and follow-ups have separate metrics. Current document links and
source corrections are checked only in the individual history.

Choose **Compare by** to open a comparison alongside the existing grouped results.

| Selection | Peer population at the same review type and level of care |
| --- | --- |
| Payer | Other known payers |
| Facility | Other known facilities across payers |
| Plans within payer | Other plans from the same payer |
| Facilities within payer | Other facilities with the same payer |

Comparisons ignore differences in case and repeated whitespace. Unknown groups remain visible and
do not contribute to peer rates. Search and sorting change only the displayed rows. The peer rate
pools classified decisions from the other matching groups. The difference is the selected group's
denial rate minus that peer rate in percentage points. Each side needs at least five classified
decisions by default. Samples of five through nineteen are preliminary. Differences are descriptive
and can reflect differences in case mix.

- Full denials and partial decisions both count toward the adverse rate. Only full denials count
  toward the denial rate and denial category totals. Unclassified outcomes are excluded from both
  rate denominators. Evidence calculation version 1.1 also excludes unclassified outcomes from
  the Wilson interval and evidence sample sizes. They still reduce the completeness score.
- **Outcomes, days and data quality** shows the number of decisions with consistent day counts.
  Duration totals use only that subset. Mean days granted divides approved days by decisions
  with positive grants. The resulting mean measures recorded authorization days.
- Peer-to-peer and appeal results follow the original adverse decision. The overturn rate divides
  explicit overturns by eligible resolved reviews. Pending reviews and approvals are shown separately.
  A missing rate means the comparison lacks eligible data or falls below its sample threshold.
