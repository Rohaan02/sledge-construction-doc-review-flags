# Construction document extraction with review flags

Reads a folder of text documents (invoices, purchase orders, subcontracts, insurance certificates, lien waivers), extracts structured fields, and flags missing, unreadable, or conflicting values, both within a document and across documents.

System-design write-up: [DESIGN.md](./DESIGN.md)

## Run

```bash
npm install
npm test               # 35 tests
npm run typecheck
npm run extract        # prints findings, writes output/report.json
npm run extract -- path/to/other/folder
```
Requires Node 22+. Input is `.txt` (the output of OCR or PDF text extraction).

## Live demo (Vercel)

The same pipeline is bundled for the browser (`web/`), so it deploys as a static site. Nothing is uploaded to a server.

```bash
npm start              # builds the page and serves it at http://localhost:3000
npm run build          # only builds public/ (what Vercel runs)
```
On Vercel: import the repo. `vercel.json` already sets the build command and output folder (`public`). No environment variables are needed.

## What it does

| Stage | File | Notes |
|---|---|---|
| Classify | `src/classify.ts` | Title line in first 5 lines (+4) plus body cues (+1 each). Below threshold becomes `unknown`. |
| Extract | `src/extract.ts` | Label-driven regex specs per document type. Each field keeps `value`, `raw`, `confidence`. |
| Normalize | `src/normalize.ts` | Dates (ISO, US, long, day-month-name), money (`$`, `USD`, parentheses), vendor names. |
| Validate | `src/flags.ts` | Single-document checks. |
| Reconcile | `src/reconcile.ts` | Cross-document checks, vendor spellings clustered by edit distance. |

## Review flags

| Code | Severity | Trigger |
|---|---|---|
| `MISSING_FIELD` | error/warning | Required (error) or expected (warning) field not found |
| `UNPARSEABLE_VALUE` | error/warning | Text found but not a valid date/amount (e.g. "illegible", Feb 30) |
| `INVOICE_TOTAL_MISMATCH` | error | subtotal + tax != total |
| `LINE_ITEMS_SUM_MISMATCH` | error | line items != subtotal |
| `DUE_BEFORE_INVOICE_DATE` | error | due date earlier than invoice date |
| `NON_POSITIVE_TOTAL` | warning | zero or negative total |
| `DUPLICATE_INVOICE_NUMBER` | error | same vendor + number more than once; message says whether totals conflict |
| `PO_NOT_FOUND` | error | invoice cites a PO that is not in the set |
| `PO_VENDOR_MISMATCH` | error | invoice and PO vendors differ |
| `INVOICE_EXCEEDS_PO` | error | invoice total above PO amount |
| `PROJECT_MISMATCH` | warning | invoice and PO projects differ |
| `BILLING_EXCEEDS_CONTRACT` | error | unique invoices for vendor+project exceed contract sum |
| `NO_INSURANCE_ON_FILE` | warning | no COI for the invoicing vendor |
| `INSURANCE_NOT_ACTIVE_AT_INVOICE_DATE` | error | no COI covers the invoice date (inclusive) |
| `COI_DATES_INVALID` | error | expiration on or before effective date |
| `LIEN_WAIVER_UNSIGNED` | error | blank, underscored or missing signature |
| `VENDOR_NAME_VARIANT` | warning | one vendor spelled differently across documents |
| `AMBIGUOUS_DATE` | info | `04/05/2026` could be MM/DD or DD/MM and no other date in the document settles it |
| `LOW_CONFIDENCE_FIELD` / `LOW_CONFIDENCE_TYPE` / `UNKNOWN_DOCUMENT_TYPE` | info/warning | weak or no basis for the extraction |

## Sample data

`data/docs/` is a synthetic set of 12 documents written for this task, with one or more problems planted in most of them (duplicate invoice with a different total, arithmetic error, due date before invoice date, expired insurance, PO over-run, contract over-run, illegible date, missing invoice number, unsigned waiver, vendor spelling drift, a non-document email). `tests/pipeline.test.ts` asserts the exact flags expected on each file.

## Assumptions and limits

- Dates default to US order (MM/DD/YYYY) unless the document shows otherwise.
- Amounts are USD.
- The extractor is rule-based and tuned to label styles in the sample set. It is the baseline behind the `Extractor` interface; real-world variety is what the LLM extractor in DESIGN.md is for.
- No change-order handling, no OCR, no persistence.
