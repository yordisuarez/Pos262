import React, { useMemo, useState } from 'react';
import { CheckCircle2, Plus, Wallet } from 'lucide-react';
import type { AccountPayable, Branch, Cashier, Customer, CustomerPaymentRecord, Sale, SupplierQuote } from '../types/pos';
import { db } from '../db/posDb';
import { buildSyncQueueItem } from '../services/syncQueue';
import { buildReceivables, payableBalanceUsd, payablePaidUsd, payableStatus, round2, supplierSuggestions, totalPayablesUsd } from '../utils/accounts';
import { CustomersModule } from './CustomersModule';

interface Props {
  customers: Customer[]; sales: Sale[]; customerPayments: CustomerPaymentRecord[];
  accountsPayable: AccountPayable[]; supplierQuotes: SupplierQuote[];
  activeCashier: Cashier; activeBranch?: Branch | null; exchangeRate: number;
  cloudUserId?: string | null; onRefreshData: () => Promise<void>;
  onAddCustomer: (customer: Customer) => Promise<void>; onDeleteCustomer: (id: string) => Promise<void>;
}
const usd = (v: number) => `$${v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const ves = (v: number) => `Bs ${v.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const input = 'w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-sm font-bold text-slate-900 tabular-nums focus:border-[#76B900] focus:bg-white focus:outline-none';
const label = 'block text-[11px] font-extrabold uppercase tracking-wide text-slate-500';
const today = () => new Date().toISOString().slice(0, 10);

export const AccountsManager: React.FC<Props> = (p) => {
  const [tab, setTab] = useState<'receivable' | 'payable'>('receivable');
  const [showForm, setShowForm] = useState(false);
  const [supplierName, setSupplierName] = useState(''); const [reference, setReference] = useState('');
  const [issueDate, setIssueDate] = useState(today()); const [dueDate, setDueDate] = useState('');
  const [total, setTotal] = useState(''); const [initial, setInitial] = useState('');
  const [paymentInputs, setPaymentInputs] = useState<Record<string, string>>({});
  const [feedback, setFeedback] = useState('');
  const receivables = useMemo(() => buildReceivables(p.customers, p.sales), [p.customers, p.sales]);
  const payablesTotal = useMemo(() => totalPayablesUsd(p.accountsPayable), [p.accountsPayable]);
  const suppliers = useMemo(() => supplierSuggestions([
    ...p.supplierQuotes.map((q) => q.supplierName), ...p.accountsPayable.map((a) => a.supplierName),
  ], supplierName), [p.supplierQuotes, p.accountsPayable, supplierName]);

  const savePayable = async (item: AccountPayable, operation: 'create' | 'update', summary: string) => {
    await db.transaction('rw', [db.accountsPayable, db.syncQueue], async () => {
      await db.accountsPayable.put(item);
      await db.syncQueue.put(buildSyncQueueItem({ entityType: 'accountPayable', entityId: item.id, operation, summary, timestamp: item.updatedAt }));
    });
    await p.onRefreshData();
  };

  const createPayable = async () => {
    const totalUsd = round2(parseFloat(total.replace(',', '.')) || 0);
    const initialUsd = Math.min(totalUsd, Math.max(0, round2(parseFloat(initial.replace(',', '.')) || 0)));
    if (!supplierName.trim() || totalUsd <= 0) { setFeedback('Escribe proveedor y monto total mayor a $0.'); return; }
    const now = new Date().toISOString();
    await savePayable({
      id: `payable-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      supplierName: supplierName.trim(), reference: reference.trim() || undefined,
      issueDate, dueDate: dueDate || undefined, totalUsd,
      payments: initialUsd > 0 ? [{ id: `pay-${Date.now()}`, amountUsd: initialUsd, createdAt: now, note: 'Abono inicial' }] : [],
      source: 'manual', createdAt: now, updatedAt: now, syncStatus: 'pending',
    }, 'create', `Cuenta por pagar: ${supplierName.trim()} ${usd(totalUsd)}`);
    setSupplierName(''); setReference(''); setTotal(''); setInitial(''); setDueDate(''); setShowForm(false);
    setFeedback('Cuenta por pagar creada.');
  };

  const addPayment = async (item: AccountPayable, payAll = false) => {
    const balance = payableBalanceUsd(item);
    const amount = payAll ? balance : round2(parseFloat((paymentInputs[item.id] || '').replace(',', '.')) || 0);
    if (amount <= 0 || amount > balance) { setFeedback(`Abono inválido. Saldo: ${usd(balance)}.`); return; }
    const now = new Date().toISOString();
    await savePayable({ ...item, payments: [...item.payments, { id: `pay-${Date.now()}`, amountUsd: amount, createdAt: now }], updatedAt: now, syncStatus: 'pending', syncedAt: undefined },
      'update', `Abono cuenta por pagar: ${item.supplierName} ${usd(amount)}`);
    setPaymentInputs((prev) => ({ ...prev, [item.id]: '' })); setFeedback('Abono registrado.');
  };

  return <div className="mx-auto max-w-6xl space-y-4 p-3 sm:p-5">
    <div className="grid gap-3 sm:grid-cols-2">
      <button onClick={() => setTab('receivable')} className={`rounded-xl border p-4 text-left ${tab === 'receivable' ? 'border-[#76B900] bg-[#F7FEE7]' : 'border-slate-200 bg-white'}`}>
        <span className="text-xs font-extrabold uppercase text-slate-500">Total cuentas por cobrar</span>
        <b className="block text-2xl tabular-nums text-slate-900">{usd(receivables.totalUsd)}</b>
        <span className="text-xs font-bold text-slate-500 tabular-nums">{ves(receivables.totalUsd * p.exchangeRate)} · {receivables.customerCount} cliente(s) con saldo</span>
      </button>
      <button onClick={() => setTab('payable')} className={`rounded-xl border p-4 text-left ${tab === 'payable' ? 'border-[#76B900] bg-[#F7FEE7]' : 'border-slate-200 bg-white'}`}>
        <span className="text-xs font-extrabold uppercase text-slate-500">Total cuentas por pagar</span>
        <b className="block text-2xl tabular-nums text-slate-900">{usd(payablesTotal)}</b>
        <span className="text-xs font-bold text-slate-500 tabular-nums">{ves(payablesTotal * p.exchangeRate)} · {p.accountsPayable.filter((a) => payableBalanceUsd(a) > 0).length} pendiente(s)</span>
      </button>
    </div>

    {tab === 'receivable' ? <CustomersModule customers={p.customers} sales={p.sales} customerPayments={p.customerPayments}
      activeCashier={p.activeCashier} activeBranch={p.activeBranch} exchangeRate={p.exchangeRate} cloudUserId={p.cloudUserId}
      onRefreshData={p.onRefreshData} onAddCustomer={p.onAddCustomer} onDeleteCustomer={p.onDeleteCustomer} debtOnly />
    : <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-extrabold text-slate-900"><Wallet className="h-5 w-5 text-[#76B900]" /> Cuentas por pagar</h2>
        <button onClick={() => setShowForm((v) => !v)} className="inline-flex items-center gap-1 rounded-lg bg-[#76B900] px-3 py-2 text-xs font-extrabold text-slate-950"><Plus className="h-4 w-4" /> Nueva cuenta</button>
      </div>
      {feedback && <p className="mt-3 rounded-lg bg-slate-50 px-3 py-2 text-xs font-bold text-slate-700">{feedback}</p>}
      {showForm && <div className="mt-4 grid gap-3 rounded-xl bg-slate-50 p-3 sm:grid-cols-2 lg:grid-cols-3">
        <label><span className={label}>Proveedor</span><input list="supplier-suggestions" value={supplierName} onChange={(e) => setSupplierName(e.target.value)} placeholder="Existente o nuevo" className={input} />
          <datalist id="supplier-suggestions">{suppliers.map((s) => <option key={s} value={s} />)}</datalist></label>
        <label><span className={label}>Referencia / lote</span><input value={reference} onChange={(e) => setReference(e.target.value)} className={input} /></label>
        <label><span className={label}>Fecha</span><input type="date" value={issueDate} onChange={(e) => setIssueDate(e.target.value)} className={input} /></label>
        <label><span className={label}>Vencimiento</span><input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} className={input} /></label>
        <label><span className={label}>Monto total $</span><input type="number" min="0" step="0.01" value={total} onChange={(e) => setTotal(e.target.value)} className={input} /></label>
        <label><span className={label}>Abono inicial $</span><input type="number" min="0" step="0.01" value={initial} onChange={(e) => setInitial(e.target.value)} className={input} /></label>
        <button onClick={() => void createPayable()} className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-extrabold text-white sm:col-span-2 lg:col-span-3">Guardar cuenta por pagar</button>
      </div>}
      <div className="mt-4 space-y-2">
        {p.accountsPayable.length === 0 && <p className="py-8 text-center text-sm font-bold text-slate-500">No hay cuentas por pagar.</p>}
        {[...p.accountsPayable].sort((a, b) => payableBalanceUsd(b) - payableBalanceUsd(a)).map((item) => {
          const paid = payablePaidUsd(item); const balance = payableBalanceUsd(item); const status = payableStatus(item);
          return <article key={item.id} className="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <div className="flex flex-wrap justify-between gap-2">
              <div><b className="text-slate-900">{item.supplierName}</b><p className="text-xs font-bold text-slate-500">{item.reference || item.lotId || 'Manual'} · {item.issueDate}{item.dueDate ? ` · Vence ${item.dueDate}` : ''}</p></div>
              <span className={`rounded-full px-2 py-1 text-[11px] font-extrabold ${status === 'paid' ? 'bg-green-100 text-green-800' : status === 'partial' ? 'bg-amber-100 text-amber-800' : 'bg-red-100 text-red-800'}`}>{status === 'paid' ? 'Pagada' : status === 'partial' ? 'Parcial' : 'Pendiente'}</span>
            </div>
            <div className="mt-2 grid grid-cols-3 gap-2 text-xs font-bold text-slate-600 tabular-nums">
              <span>Total<b className="block text-sm text-slate-900">{usd(item.totalUsd)}</b>{ves(item.totalUsd * p.exchangeRate)}</span>
              <span>Abonado<b className="block text-sm text-slate-900">{usd(paid)}</b>{ves(paid * p.exchangeRate)}</span>
              <span>Saldo<b className="block text-sm text-slate-900">{usd(balance)}</b>{ves(balance * p.exchangeRate)}</span>
            </div>
            {balance > 0 && <div className="mt-3 flex flex-wrap gap-2">
              <input type="number" min="0" step="0.01" value={paymentInputs[item.id] || ''} onChange={(e) => setPaymentInputs((prev) => ({ ...prev, [item.id]: e.target.value }))} placeholder="Abono $" className={`${input} max-w-36 bg-white`} />
              <button onClick={() => void addPayment(item)} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-extrabold text-slate-900">Registrar abono</button>
              <button onClick={() => void addPayment(item, true)} className="inline-flex items-center gap-1 rounded-lg bg-[#76B900] px-3 py-2 text-xs font-extrabold text-slate-950"><CheckCircle2 className="h-4 w-4" /> Marcar pagada</button>
            </div>}
          </article>;
        })}
      </div>
    </section>}
  </div>;
};
