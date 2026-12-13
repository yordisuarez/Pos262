import type { AccountPayable, Customer, Sale } from '../types/pos';

export const round2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;
export const salePendingUsd = (s: Sale) => Math.max(0, round2(Number(s.pendingUsd) || 0));
export const isReceivableSale = (s: Sale) => salePendingUsd(s) > 0 && Boolean(s.customerId);

export function buildReceivables(customers: Customer[], sales: Sale[]) {
  const byCustomer = new Map<string, Sale[]>();
  sales.filter(isReceivableSale).forEach((s) => byCustomer.set(s.customerId, [...(byCustomer.get(s.customerId) ?? []), s]));
  const rows = customers.map((customer) => {
    const pendingSales = (byCustomer.get(customer.id) ?? []).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    return { customer, pendingSales, balanceUsd: round2(pendingSales.reduce((sum, s) => sum + salePendingUsd(s), 0)) };
  }).filter((r) => r.balanceUsd > 0).sort((a, b) => b.balanceUsd - a.balanceUsd);
  return { rows, totalUsd: round2(rows.reduce((sum, r) => sum + r.balanceUsd, 0)), customerCount: rows.length };
}

export const payablePaidUsd = (p: AccountPayable) => round2((p.payments ?? []).reduce((sum, x) => sum + Math.max(0, x.amountUsd || 0), 0));
export const payableBalanceUsd = (p: AccountPayable) => Math.max(0, round2(p.totalUsd - payablePaidUsd(p)));
export const payableStatus = (p: AccountPayable) => payableBalanceUsd(p) <= 0 ? 'paid' as const : payablePaidUsd(p) > 0 ? 'partial' as const : 'pending' as const;
export const totalPayablesUsd = (items: AccountPayable[]) => round2(items.reduce((sum, p) => sum + payableBalanceUsd(p), 0));
export const lotPayableId = (lotId: string) => `payable-lot-${lotId.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
export const shouldCreateLotPayable = (isCredit: boolean, totalUsd: number, initialPaymentUsd: number) =>
  totalUsd > 0 && (isCredit || round2(totalUsd - initialPaymentUsd) > 0) && round2(totalUsd - initialPaymentUsd) > 0;
export const supplierSuggestions = (names: string[], query: string) => {
  const q = query.trim().toLowerCase();
  const unique = new Map<string, string>();
  names.map((n) => n.trim()).filter(Boolean).forEach((n) => { if (!unique.has(n.toLowerCase())) unique.set(n.toLowerCase(), n); });
  return [...unique.values()].filter((n) => !q || n.toLowerCase().includes(q)).sort((a, b) => a.localeCompare(b)).slice(0, 8);
};
