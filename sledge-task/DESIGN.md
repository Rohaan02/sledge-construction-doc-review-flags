# Sledge: Construction Document Intake. System Design

**Goal.** Turn the pile of PDFs, scans and emails a construction back office receives (invoices, POs, subcontracts, insurance certificates, lien waivers) into trusted structured records, and put a human in front of only the records that need one.

**Design stance.** In this domain a wrong extraction that looks right is worse than a slow one. Paying a duplicate invoice or missing a lapsed insurance policy costs real money and legal exposure. So the system is built around *confidence, provenance and review*, not around maximizing automation rate.

## 1. Pipeline

```
upload / email / API ──► Ingest ──► Store ──► Classify ──► Extract ──► Validate ──► Reconcile ──► Review UI ──► Export
                          │          │                        │           │            │             │            │
                       hash+dedupe  S3 (SSE)           LLM + rules   per-document   cross-doc    approve/fix    accounting
                       virus scan   raw + pages        per-field      checks         checks      writes audit    ERP / API
                                                       confidence
```

1. **Ingest.** Sources are a per-tenant inbound email address, drag-and-drop upload, and an API. Each file gets a SHA-256 content hash; an exact re-upload is rejected before any compute is spent. The raw file goes to S3 (encrypted, tenant-prefixed) and a `documents` row is created in `received` state. The HTTP request returns immediately.
2. **Queue.** A Postgres-backed queue (pg-boss or similar) drives the stages. This avoids a new infra dependency at founding-team stage, gives transactional enqueue with the DB write, and is easy to swap for SQS later. Every stage is idempotent and keyed by `(document_id, stage, version)`, so retries are safe.
3. **Text and layout.** Digital PDFs: extract text with positions. Scans and photos: OCR (cloud OCR with table support). Keep word-level bounding boxes; they power the review UI highlight.
4. **Classify.** Cheap first-pass rules (title line, keywords), falling back to an LLM for ambiguous cases. Output is a type plus confidence. Low confidence goes straight to triage rather than guessing a schema.
5. **Extract.** One typed schema per document type. Primary extractor is an LLM with schema-constrained (JSON) output over the OCR text and page images, run with a deterministic rules extractor alongside as a cross-check. Each field stores `value`, `raw`, `confidence`, and `source` (page + bounding box). Normalization (dates, money, vendor names, IDs) is deterministic code, never the model.
6. **Validate (single document).** Arithmetic and sanity checks that need only that document.
7. **Reconcile (across documents).** Checks that compare documents to each other, scoped to a tenant and project.
8. **Review.** Flags become tasks. A reviewer sees the document beside the extracted fields, with each flagged field highlighted on the page. Approving or correcting writes an audit row and produces a labeled example for evaluation.
9. **Export.** Approved records sync to the customer's accounting system. Records with open `error` flags cannot be exported without an explicit override that is logged.

## 2. Data model (PostgreSQL)

| Table | Key columns | Notes |
|---|---|---|
| `tenants` | id, name | Every table below carries `tenant_id`; row-level security enforces it. |
| `documents` | id, tenant_id, content_hash (unique per tenant), s3_key, type, type_confidence, status, received_at | status: received → extracted → needs_review → approved / rejected |
| `extractions` | id, document_id, version, extractor (`rules-1.2`, `llm-sonnet-x`), fields JSONB, line_items JSONB | Versioned, so re-extraction never destroys history. |
| `field_values` | extraction_id, name, value, raw, confidence, page, bbox | Optional normalized form of `fields` for querying and metrics. |
| `vendors` | id, tenant_id, canonical_name, aliases text[] | Alias resolution replaces fuzzy matching over time as reviewers confirm merges. |
| `flags` | id, document_id, code, severity, message, field, related_document_ids[], status (open/resolved/waived), resolved_by | One row per finding. |
| `review_events` | id, document_id, user_id, action, before JSONB, after JSONB, at | Append-only audit log. |

Indexes: `(tenant_id, content_hash)` unique; `(tenant_id, status)`; GIN on `flags.related_document_ids`; `(tenant_id, vendor_id, invoice_number)` for duplicate detection.

## 3. Review flags

Severity decides what the system does, not just how it looks.

| Severity | Meaning | System behavior |
|---|---|---|
| `error` | Money or compliance risk, or data we cannot trust | Blocks export; must be resolved or waived with a reason |
| `warning` | Probably fine, but a person should glance | Appears in queue; export allowed after review |
| `info` | Worth knowing (e.g. ambiguous date format) | Shown in the document view only |

Implemented in the code task: missing required fields, unreadable values, invoice arithmetic (subtotal + tax vs total, line items vs subtotal), due date before invoice date, duplicate invoice numbers (conflicting vs identical totals), PO not found, invoice over PO, vendor mismatch against PO, invoice over cumulative contract amount (counting duplicates once), no insurance on file, insurance not active on the invoice date, invalid COI dates, unsigned lien waiver, vendor name variants, ambiguous dates, unknown document type.

## 4. Handling the messy cases

- **Same vendor, many spellings.** Normalize (case, punctuation, legal suffix), then cluster by edit distance. Flag variants once; when a reviewer confirms a merge, store it as an alias so it never needs fuzzy matching again.
- **Ambiguous dates.** Default to US order, but infer the writer's convention from any unambiguous date in the same document. Otherwise emit an `info` flag instead of silently choosing.
- **Duplicates and re-sends.** Exact duplicates are caught by content hash at ingest. Semantic duplicates (same invoice number, different file or different total) are caught at reconcile and surfaced as an error.
- **Illegible or missing values.** Never fabricate. Keep the raw text, set value to null, flag it.
- **Corrections after approval.** Edits create a new extraction version and re-run reconcile for every document that referenced the changed one.

## 5. Quality and evaluation

- **Golden set** of real documents labeled by reviewers. Metrics per field: exact-match precision/recall, plus flag-level precision/recall (a missed `INVOICE_EXCEEDS_PO` matters more than a missed `info`).
- **Calibration.** Confidence is only useful if a 0.9 is right about 90% of the time. Track calibration curves per field and tune the auto-approve threshold per tenant; start with *no* auto-approval and earn it field by field.
- **Regression gate in CI.** Any prompt, model or rules change must not drop golden-set metrics beyond a tolerance. Reviewer corrections feed the golden set automatically.
- **Unit tests** (as in the code task) pin every flag and every parser edge case.

## 6. Scaling, reliability, security

- **Throughput.** Stages are stateless workers scaled on queue depth. The expensive stages (OCR, LLM) are rate-limited per tenant to prevent one bulk upload from starving others. Very large PDFs are split per page for OCR and merged.
- **Cost.** Rules first, LLM only where rules are unsure; cache by content hash; use a smaller model for classification and a larger one only for hard extraction.
- **Failure handling.** Retries with backoff, a dead-letter queue, and a `failed` status visible in the UI. Model or OCR outages degrade to "needs manual entry", never to dropped documents.
- **Reconcile cost.** Cross-document checks are scoped by `(tenant, project, vendor)`, so each run touches a small set indexed by those keys, not the whole corpus.
- **Security.** Per-tenant encryption keys and S3 prefixes, Postgres row-level security, signed URLs for document viewing, redaction of bank details in logs, retention policy per tenant, and no customer documents used for model training without opt-in.
- **Observability.** Per-stage latency, queue depth, extraction-confidence histograms, flag rates by code, and reviewer time per document. A sudden jump in one flag code usually means a vendor changed their template.

## 7. Trade-offs I made

- **Rules + LLM instead of LLM only.** Slightly more code, but deterministic parts are testable and cheap, and the LLM's mistakes get caught by arithmetic and cross-document checks it cannot talk its way past.
- **Flags over auto-fixes.** The system never "corrects" an invoice total. It reports the discrepancy and the reviewer decides which number is right.
- **Postgres queue first.** Fewer moving parts now; the stage interface is the same if we move to SQS/Temporal at scale.
- **Per-vendor insurance matching by date, not by "latest COI".** More accurate for historical invoices; costs a slightly more complex query.

## 8. What the code task implements vs. what it leaves out

Implemented: classification, rule-based extraction with per-field confidence and raw text, normalization, 21 flag codes across single-document and cross-document checks, CLI with JSON report, 35 tests. The `Extractor` interface is where an LLM extractor plugs in without touching validation or reconciliation.

Not implemented (deliberately, time-box): OCR, PDF parsing, LLM extraction, persistence, review UI, vendor alias table, change orders (so `BILLING_EXCEEDS_CONTRACT` says "check for an approved change order" instead of resolving it).
