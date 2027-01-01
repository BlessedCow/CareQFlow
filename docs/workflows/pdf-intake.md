# PDF Intake

<details>
<summary>On this page</summary>

- [Scope](#scope)
- [Access](#access)
- [Request Format](#request-format)
- [File Size Limit](#file-size-limit)
- [Processing and Persistence](#processing-and-persistence)
- [Validation](#validation)
- [Extraction Sources](#extraction-sources)
- [Usable Text](#usable-text)
- [Scanned PDFs](#scanned-pdfs)
- [Supported Template](#supported-template)
- [Candidate Fields](#candidate-fields)
- [Candidate Structure](#candidate-structure)
- [Empty Values](#empty-values)
- [Identifier Handling](#identifier-handling)
- [Review Panel](#review-panel)
- [Review-Required Confirmation](#review-required-confirmation)
- [Date Handling](#date-handling)
- [Registered Facility and Insurance Matching](#registered-facility-and-insurance-matching)
- [Authorization Phone](#authorization-phone)
- [Cancel and Clear](#cancel-and-clear)
- [Applying Values](#applying-values)
- [Audit Event](#audit-event)
- [Local Inspection Tool](#local-inspection-tool)
- [Adding a Template](#adding-a-template)
- [Confidence Guidance](#confidence-guidance)
- [Conflict Priority](#conflict-priority)
- [Testing Expectations](#testing-expectations)
- [Common Problems](#common-problems)

</details>

CareQFlow includes a local PDF-assisted intake workflow for supported verification-of-benefits documents.

The workflow reduces repetitive entry, but it does not treat the PDF as authoritative. CareQFlow extracts candidate values, identifies the source of each candidate, assigns confidence, and requires user review before values are copied into the authorization form.

Current supported template family:

```text
standard_vob_v1
```

Other layouts may upload successfully but produce no mapped values.

## Scope

PDF intake is a preview-and-review workflow.

It can:

- Accept a PDF from the add-authorization form
- Read fillable PDF fields
- Read embedded page text
- Recognize text from scanned pages using local OCR
- Match supported templates
- Extract supported candidate values
- Report each candidate source
- Assign candidate confidence
- Mark uncertain values for review
- Let the user edit extracted values before applying them
- Let the user choose medical or behavioral-health identifiers
- Warn when extracted facility or insurance values are not registered options
- Record a limited audit event for successful previews

It does not:

- Create an authorization automatically
- Guarantee extracted values are correct
- Store the uploaded PDF with the authorization
- Store extracted page text
- Interpret handwritten responses or unsupported checkbox and radio-button scores
- Support encrypted PDFs
- Support every document layout
- Add unknown facilities or insurers automatically
- Choose the correct identifier pair without user review
- Replace payer, portal, or source-document verification

## Access

Preview endpoint:

```text
POST /api/pdf-intake/preview
```

Allowed roles:

```text
Admin
UR
```

Read Only users cannot preview PDFs.

PDF intake is a protected application workflow. The user must have an active authenticated session, satisfy the current governance requirement, and have a role permitted to use the preview endpoint.

Because preview is a state-changing authenticated request, the browser client also supplies the required CSRF protection.

## Request Format

The frontend sends the PDF as the raw request body.

Required content type:

```text
application/pdf
```

The endpoint does not use multipart form upload.

The request and response use no-store caching behavior.

## File Size Limit

Maximum size:

```text
10 MiB
```

The backend checks both declared length and streamed bytes.

Oversized requests return:

```text
413 Request Entity Too Large
```

## Processing and Persistence

The preview workflow reads native PDF text and form fields in an isolated worker. Eligible pages are rendered and recognized by a separate OCR worker. Both workers share the same extraction deadline and are subject to the worker memory limit. No PDF, rendered image or recognized text is written to an intermediate file.

It does not write the uploaded document to the CareQFlow database or a permanent upload directory.

Operators must still account for browser behavior, proxy limits, crash dumps, endpoint security, operating-system protections, and infrastructure logging.

Do not add request-body logging around the PDF endpoint, and do not log extracted page text or candidate values.

## Validation

CareQFlow checks that:

1. The request is not empty.
2. The file is within the size limit.
3. The bytes begin with `%PDF-`.
4. The PDF can be parsed.
5. The document is not encrypted.

Common responses:

```text
415 The request must contain a PDF.
422 The uploaded PDF could not be read.
422 Encrypted PDFs are not supported.
422 The uploaded PDF could not be processed.
422 The uploaded PDF could not be processed in time.
```

Internal parser details should not be returned to the client.

## Extraction Sources

Candidate source values:

```text
form_field
embedded_text
ocr
```

### Fillable fields

Recognized fillable fields are currently assigned:

```text
Confidence: high
Needs review: false
```

High confidence still requires the user to verify the value before applying it.

### Embedded text

Recognized embedded-text values are currently assigned:

```text
Confidence: medium
Needs review: true
```

Embedded text is more sensitive to layout order, line breaks, and PDF-generation differences.

## Usable Text

CareQFlow considers embedded text usable when it contains at least:

```text
20 alphanumeric characters
```

When the threshold is not met:

```text
has_usable_text: false
```

A PDF may still contain usable fillable fields even when embedded text is limited.

## Scanned PDFs

The preview endpoints use PDFium and Tesseract for local English OCR. Pages with qualifying raster images and fewer than 20 native alphanumeric characters are prioritized, followed by text-bearing raster pages, then remaining sparse pages. Image resources and inline images are recognized using bounded detection; small or unsupported images may be missed.

OCR is limited to four pages per preview at 200 DPI, with a five-million-pixel page cap, a 4,096-pixel maximum dimension, a 40,000-character output cap and the shared ten-second extraction deadline. Each worker has a 768 MiB memory limit.

OCR-derived candidates have low confidence and require review. Page numbers are returned as `ocr_pages`. Native and OCR candidates are evaluated separately; conflicting assessment values and affected VOB fields are withheld. A matching OCR value may corroborate a native candidate without overriding its source.

The preview reports `ocr_status`: `not_requested`, `not_needed`, `completed`, `limited`, `unavailable`, `failed`, or `timed_out`. Native extraction remains available if OCR cannot complete. `has_usable_text` continues to describe native text, not OCR.

Recognition accuracy depends on scan quality, font, orientation and document layout. A scanned document may still require manual entry. The assessment preview first recognizes explicit instrument titles and documented results. It also supports deterministic response scoring for PHQ-2, PHQ-9, GAD-2, GAD-7, PCL-5, DAST-10, PC-PTSD-5, BDI-II, AUDIT, AUDIT-C, CAGE, CAGE-AID and ISI when the response encoding is recognized. Complete documented withdrawal components can be summed. Instruments with other scoring formats retain documented result extraction.
PHQ-2 and GAD-2 accept integer totals from 0 to 6; CAGE and CAGE-AID accept 0 to 4;
the Insomnia Severity Index (ISI) accepts 0 to 28. Scoring references include the
[NIH Common Data Elements PHQ-2 entry](https://cde.nlm.nih.gov/formView?tinyId=XJzVz1TZDe),
[NICE GAD-2 scoring guidance](https://pmc.ncbi.nlm.nih.gov/articles/PMC3252532/),
[Oregon Health Authority CAGE/CAGE-AID reference](https://www.oregon.gov/oha/BH/Providers/Shared%20Documents/CAGE-and-CAGE-AID.pdf),
and the [VA Insomnia Disorder Screening Guide](https://www.healthquality.va.gov/HEALTHQUALITY/guidelines/CD/insomnia/CST-03-Insomnia-Disorder-Screening-Guide-Final-508.pdf).
These are result-recording rules, not clinical diagnosis or authorization decisions.

Numbered form fields, explicitly labeled text responses, and supported visual response grids can provide response evidence. A separate bounded local mark-recognition worker uses PDFium text positions or Tesseract word positions and in-memory grayscale pixels. It recognizes supported circled options, filled radial bubbles, and marked checkboxes without relying on a facility-specific template or fixed page coordinates. Question numbering, unique response options and complete response sets are required. The mark worker shares the existing extraction deadline, memory limit and rendering limits, and does not return images or raw item text. It processes documents of up to four pages.

The preview distinguishes reported scores from scores calculated from responses. Calculated values have low confidence, require review and include form, text, OCR or visual-mark page provenance. An explicit reported total that disagrees with a calculated total is withheld from the editable score field; the conflicting values remain available for review. Unanswered, ambiguous or unsupported selections are not assigned default values. Verified PC-PTSD-5 negative exposure screening is a defined exception; DAST-10 item 3 is reverse-scored and AUDIT items 9–10 use their instrument-specific values.

The response-scoring rules are based on the scoring documentation for the relevant instruments, including the [NIDA DAST-10](https://cde.nida.nih.gov/system/files/DrugAbuseScreeningTest_2014Mar24.pdf), [NIDA AUDIT](https://nida.nih.gov/sites/default/files/files/AUDIT.pdf), and VA [PCL-5](https://www.ptsd.va.gov/professional/assessment/adult-sr/ptsd-checklist.asp) and [PC-PTSD-5](https://www.ptsd.va.gov/professional/assessment/screens/pc-ptsd.asp) reference materials. The preview does not diagnose, recommend care, or automatically save clinical information.

Unsupported layouts, unclear handwriting, missing item identifiers and visual marks that cannot be confidently associated with one response still require manual verification. Extraction of an instrument or a reported score does not imply that every item was readable.

When an extracted numeric score is saved with its supporting PDF, CareQFlow retains the original suggested instrument and score separately from the recorded result. Changing the recorded result does not overwrite the original suggestion. A discrepancy is displayed for review and remains visible in the assessment history. The original suggestion is not treated as the authoritative clinical result. Preview verification is tied to the signed-in user and exact PDF and expires after one hour; repeat extraction if the preview expires.

An empty preview means the current extraction method found no mapped values. It does not mean the document contains no information.

## Supported Template

Current template ID:

```text
standard_vob_v1
```

The parser expects stable labels such as:

```text
ADMIT DATE RANGE:
FACILITY:
PATIENT INFORMATION
INSURANCE COMPANY:
MEDICAL ID#:
PHONE NUMBER FOR AUTHORIZATION:
```

All required match signals must be present. A similar document with different labels may not match.

## Candidate Fields

The preview may return:

```text
facility
client_name
admit_date_range
date_of_birth
insurance
insurance_phone
authorization_phone
medical_member_id
medical_group_number
behavioral_health_member_id
behavioral_health_group_number
```

The review panel applies these reviewed values to the authorization form when available:

```text
clientName
memberId
groupNumber
dateOfBirth
facility
startDate
insurance
phoneNumber
```

`insurance_phone` may be returned for review, but the review panel applies `authorization_phone` to the authorization phone field.

## Candidate Structure

Example:

```json
{
  "value": "Example value",
  "source": "form_field",
  "confidence": "high",
  "needs_review": false,
  "ocr_pages": []
}
```

Allowed confidence values:

```text
high
medium
low
```

## Empty Values

The parser ignores values that normalize to:

```text
-
N/A
N A
NA
NONE
NOT APPLICABLE
```

Whitespace-only values are also ignored.

Missing values appear in the review panel as:

```text
Not extracted. Review required.
```

## Identifier Handling

The preview can surface separate medical and behavioral-health identifiers.

The user chooses one of:

```text
Behavioral health identifiers
Medical identifiers
Do not apply a member ID or group number
```

Initial selection order:

1. Behavioral-health pair when either behavioral-health candidate exists
2. Medical pair when either medical candidate exists
3. No pair when neither pair exists

Only the selected pair is copied into the authorization form.

### `SAME` rule

When a document uses:

```text
SAME
```

for behavioral-health identifiers, the parser copies the corresponding medical identifier when available.

Example:

```text
Medical ID: MED-123
BH ID: SAME
```

Result:

```text
Behavioral-health member ID: MED-123
```

The user must still choose which identifier pair to apply.

## Review Panel

The review panel allows editing of:

- Client name
- Date of birth
- Facility
- Initial admit date
- Insurance
- Authorization phone
- Medical member ID
- Medical group number
- Behavioral-health member ID
- Behavioral-health group number

The panel instructs the user to verify every value before applying it.

## Review-Required Confirmation

When any candidate has:

```text
needs_review: true
```

the panel requires the user to confirm:

```text
I reviewed the fields marked as needing review and confirmed or corrected their values.
```

Until checked, `Apply to authorization` remains disabled.

## Date Handling

The review panel accepts:

```text
YYYY-MM-DD
M/D/YYYY
MM/DD/YYYY
```

For supported, high-confidence admit-date ranges, it proposes the first recognized date as the admission date. The user must confirm that it is the actual original admit date. Applying the date updates the authorization start date when **Same as admission date** is enabled. Uncheck that option when the payer requires a different date.

## Registered Facility and Insurance Matching

CareQFlow attempts to match extracted facility and insurance values against registered options.

When no match exists, review suggested names and confirm the intended value. Confirmed unregistered names can be saved through the authorization workflow and queued for Admin review. The preview does not automatically register options or save an authorization. See [notes and alerts](notes-and-alerts.md).

See [Registered Options](../administration/registered-options.md).

## Authorization Phone

The review panel applies `authorization_phone`, not `insurance_phone`.

Confirm that the number is the correct authorization contact and not merely the general insurance line.

## Cancel and Clear

Before preview, `Clear` removes the selected file or upload error.

During review, `Cancel PDF intake` discards the preview.

Canceling does not remove values already entered manually in the authorization form.

After applying values, the preview state and file input are cleared.

## Applying Values

`Apply to authorization` copies reviewed values into the ordinary add-authorization form.

It does not submit the authorization.

Only nonempty reviewed values are applied.

The ordinary form remains editable and runs final validation on submission.

## Audit Event

Successful preview records:

```text
pdf_intake.preview
```

Current metadata includes:

```text
template_matched
candidate_count
has_usable_text
ocr_status
```

It does not include PDF bytes, extracted text, candidate values, patient identifiers, or authorization data.

The audit event participates in CareQFlow's normal application audit pipeline. See [Audit Log](../administration/audit-log.md) for audit-chain and integrity-verification behavior.

## Local Inspection Tool

Development utility:

```text
backend/scripts/inspect_pdf_intake.py
```

From `backend`:

```powershell
python scripts\inspect_pdf_intake.py `
    "..\local_vobs\example.pdf"
```

Include normalized embedded text only when necessary:

```powershell
python scripts\inspect_pdf_intake.py `
    "..\local_vobs\example.pdf" `
    --show-text
```

The tool prints document-derived information to the terminal.

Use synthetic or approved stripped PDFs. Do not place real output in public issues, repository files, screenshots, or recorded terminals.

## Adding a Template

Template modules belong under:

```text
backend/authstatus_api/pdf_intake/templates/
```

Tests belong under:

```text
backend/tests/pdf_intake/templates/
```

A new parser should define:

- Stable template ID
- Reliable match criteria
- Fillable-field mappings when available
- Embedded-text fallbacks
- Empty-value handling
- Candidate confidence
- Review requirements
- Identifier fallback behavior
- Positive and false-match tests

Keep unrelated layouts in separate modules.

False-positive matches are more dangerous than requiring manual entry.

## Confidence Guidance

### High

Use for stable, recognized fillable-field mappings.

### Medium

Use for labeled embedded-text extraction from a matched template.

Set:

```text
needs_review: true
```

### Low

Use for weak or heuristic matches.

When uncertainty is too high, return no candidate.

## Conflict Priority

The current parser prefers:

```text
1. Meaningful recognized form-field value
2. Embedded-text value
3. No candidate
```

Future conflict handling should surface competing values rather than silently choosing between equally strong candidates.

## Testing Expectations

PDF intake tests should cover:

- File signature
- Empty request
- Wrong content type
- Oversized request
- Invalid PDF
- Encrypted PDF
- Extraction timeout
- Text normalization
- Form-field extraction
- Template matching
- Embedded-text fallback
- Placeholder values
- Identifier fallback
- False-positive prevention
- Role access
- Governance enforcement
- CSRF protection
- No-store headers
- Safe error messages
- Safe audit metadata
- Review behavior
- Registered-option matching

Use synthetic fixtures only.

Do not create fixtures by partially redacting a real document.

## Common Problems

### No values appear

Possible causes:

- Template did not match
- OCR could not recognize the scanned document, or processing limits were reached
- Embedded text is missing and OCR is unavailable
- Fillable fields use unknown names
- Labels changed
- Document is a different layout

An empty preview should be treated as a request for manual review, not as evidence that the source document contains no relevant information.

### Dates do not appear

The current review panel recognizes:

```text
YYYY-MM-DD
M/D/YYYY
MM/DD/YYYY
```

Other formats require manual correction.

### Facility or insurance is not applied

The value did not match a registered option.

Correct it, select an existing option, or add the approved value in Settings.

### Wrong identifier pair is selected

Choose the medical pair, behavioral-health pair, or no pair after comparing both with the source document.

### 403 response

A `403` can indicate that:

- The current role is not allowed to use PDF intake.
- CSRF validation failed for the authenticated request.
- A required password-change state is still active.

Confirm the signed-in role, session state, and browser request path before retrying.

### 428 Governance attestation required

The user is authenticated, but the current organization governance attestation has not been completed.

An Admin must complete the current governance requirement before PDF intake and other normal protected workflows become available.

### 413 response

The PDF exceeds 10 MiB.

### 415 response

The request was not sent as `application/pdf`.

### 422 encrypted PDF

Use an approved unencrypted source only when policy permits.
