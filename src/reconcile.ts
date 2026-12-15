import { compactVendor, levenshtein, normalizeId, normalizeVendor } from './normalize.ts';
import { num, str } from './flags.ts';
import type { ExtractedDoc, Flag, Severity } from './types.ts';

/** Groups vendor spellings ("Summit Steel Works" / "Summit Steelworks LLC") under one key. */
class VendorClusters {
  private keys: string[] = [];
  keyFor(name: string): string {
    const k = compactVendor(name);
    const hit = this.keys.find((e) => e === k || (Math.min(e.length, k.length) >= 6 && levenshtein(e, k) <= 2));
    if (hit) return hit;
    this.keys.push(k);
    return k;
  }
}

const money = (n: number) => n.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
const same = (a: string | null, b: string | null) => !!a && !!b && a.toLowerCase().replace(/\W/g, '') === b.toLowerCase().replace(/\W/g, '');

/** Checks that compare documents to each other. Each flag is attached to the document a reviewer should open. */
export function reconcile(docs: ExtractedDoc[]): Flag[] {
  const flags: Flag[] = [];
  const add = (docId: string, code: string, severity: Severity, message: string, related: string[] = [], field?: string) =>
    flags.push({ docId, code, severity, message, field, relatedDocIds: related.length ? related : undefined });

  const clusters = new VendorClusters();
  const vendorKey = new Map<string, string>();
  for (const d of docs) {
    const v = str(d, 'vendor');
    if (v) vendorKey.set(d.id, clusters.keyFor(v));
  }
  const of = (type: ExtractedDoc['type']) => docs.filter((d) => d.type === type);
  const vk = (d: ExtractedDoc) => vendorKey.get(d.id) ?? null;

  // 1. One vendor spelled several ways.
  const byVendor = new Map<string, ExtractedDoc[]>();
  for (const d of docs) if (vk(d)) byVendor.set(vk(d)!, [...(byVendor.get(vk(d)!) ?? []), d]);
  for (const group of byVendor.values()) {
    const spellings = new Set(group.map((d) => normalizeVendor(str(d, 'vendor')!)));
    if (spellings.size > 1) {
      for (const d of group) {
        add(d.id, 'VENDOR_NAME_VARIANT', 'warning',
          `Vendor "${str(d, 'vendor')}" appears under ${spellings.size} spellings across documents: ${[...new Set(group.map((x) => str(x, 'vendor')))].join(' | ')}.`,
          group.filter((x) => x.id !== d.id).map((x) => x.id), 'vendor');
      }
    }
  }

  // 2. Duplicate invoice numbers from the same vendor.
  const seen = new Map<string, ExtractedDoc[]>();
  for (const inv of of('invoice')) {
    const n = str(inv, 'invoiceNumber');
    if (!n || !vk(inv)) continue;
    const key = `${vk(inv)}|${normalizeId(n)}`;
    seen.set(key, [...(seen.get(key) ?? []), inv]);
  }
  for (const group of seen.values()) {
    if (group.length < 2) continue;
    const totals = new Set(group.map((d) => num(d, 'total')));
    for (const d of group) {
      add(d.id, 'DUPLICATE_INVOICE_NUMBER', 'error',
        totals.size > 1
          ? `Invoice ${str(d, 'invoiceNumber')} appears ${group.length} times with conflicting totals (${[...totals].map((t) => (t === null ? 'n/a' : money(t))).join(' vs ')}).`
          : `Invoice ${str(d, 'invoiceNumber')} appears ${group.length} times with the same total; possible double submission.`,
        group.filter((x) => x.id !== d.id).map((x) => x.id), 'invoiceNumber');
    }
  }

  // 3. Invoice vs purchase order, and invoice vs insurance.
  const pos = new Map(of('purchase_order').filter((p) => str(p, 'poNumber')).map((p) => [normalizeId(str(p, 'poNumber')!), p]));
  const cois = of('insurance_certificate');
  for (const inv of of('invoice')) {
    const poRef = str(inv, 'poNumber');
    if (poRef) {
      const po = pos.get(normalizeId(poRef));
      if (!po) {
        add(inv.id, 'PO_NOT_FOUND', 'error', `Invoice references ${poRef}, which is not in the document set.`, [], 'poNumber');
      } else {
        if (vk(po) && vk(inv) && vk(po) !== vk(inv)) {
          add(inv.id, 'PO_VENDOR_MISMATCH', 'error', `Invoice vendor "${str(inv, 'vendor')}" differs from PO vendor "${str(po, 'vendor')}".`, [po.id], 'vendor');
        }
        const t = num(inv, 'total'), pt = num(po, 'total');
        if (t !== null && pt !== null && t > pt + 0.005) {
          add(inv.id, 'INVOICE_EXCEEDS_PO', 'error', `Invoice total ${money(t)} exceeds ${poRef} amount ${money(pt)} by ${money(t - pt)}.`, [po.id], 'total');
        }
        const pa = str(inv, 'project'), pb = str(po, 'project');
        if (pa && pb && !same(pa, pb)) {
          add(inv.id, 'PROJECT_MISMATCH', 'warning', `Invoice project "${pa}" differs from PO project "${pb}".`, [po.id], 'project');
        }
      }
    }

    const mine = cois.filter((c) => vk(c) && vk(c) === vk(inv));
    if (vk(inv) && mine.length === 0) {
      add(inv.id, 'NO_INSURANCE_ON_FILE', 'warning', `No certificate of insurance on file for "${str(inv, 'vendor')}".`, [], 'vendor');
    } else if (mine.length && str(inv, 'invoiceDate')) {
      const d = str(inv, 'invoiceDate')!;
      const active = mine.some((c) => (str(c, 'effectiveDate') ?? '0000') <= d && d <= (str(c, 'expirationDate') ?? '0000'));
      if (!active) {
        const latest = mine.map((c) => str(c, 'expirationDate') ?? 'unknown').sort().pop();
        add(inv.id, 'INSURANCE_NOT_ACTIVE_AT_INVOICE_DATE', 'error',
          `No insurance policy for this vendor covers the invoice date ${d} (latest expiration: ${latest}).`, mine.map((c) => c.id), 'invoiceDate');
      }
    }
  }

  // 4. Cumulative billing vs contract amount (unique invoice numbers only, so duplicates are not double counted).
  for (const c of of('contract')) {
    const cap = num(c, 'contractAmount');
    if (cap === null || !vk(c)) continue;
    const billed = new Map<string, ExtractedDoc>();
    for (const inv of of('invoice')) {
      if (vk(inv) !== vk(c)) continue;
      const pa = str(inv, 'project'), pb = str(c, 'project');
      if (pa && pb && !same(pa, pb)) continue;
      billed.set(normalizeId(str(inv, 'invoiceNumber') ?? inv.id), inv);
    }
    const sum = [...billed.values()].reduce((s, i) => s + (num(i, 'total') ?? 0), 0);
    if (sum > cap + 0.005) {
      add(c.id, 'BILLING_EXCEEDS_CONTRACT', 'error',
        `Invoices on file total ${money(sum)}, which exceeds the contract amount ${money(cap)} by ${money(sum - cap)}; check for an approved change order.`,
        [...billed.values()].map((i) => i.id), 'contractAmount');
    }
  }
  return flags;
}
