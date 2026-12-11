import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  CreditCard,
  Download,
  Eye,
  Plus,
  Printer,
  RotateCcw,
} from 'lucide-react';
import { api } from '@/lib/api';
import {
  Badge,
  Button,
  Card,
  CurrencyText,
  DataTable,
  ErrorBanner,
  InputField,
  Modal,
  SelectField,
  Tabs,
  statusBadge,
  type ColumnDef,
} from '@/components/ui/Primitives';
import { useAuth } from '@/context/AuthContext';
import { formatINR } from '@shared/money';
import { downloadReceiptPdf } from '@/lib/pdfGenerator';

interface OpenDueRow {
  chit_category: 'FIXED' | 'BID';
  due_id: number;
  membership_id: number;
  membership_code: string;
  group_name: string;
  series_code: string;
  month_number: number;
  due_date: string;
  installment_paise: number;
  amount_paid_paise: number;
  balance_paise: number;
  status: string;
  customer_id: number;
  customer_name: string;
  customer_code: string;
  customer_mobile: string;
}

interface PaymentRow {
  id: number;
  payment_code: string;
  customer_id: number;
  customer_name: string;
  customer_code: string;
  chit_category: 'FIXED' | 'BID';
  month_number: number;
  amount_paise: number;
  payment_method: string;
  payment_status: string;
  payment_date: string;
  transaction_ref: string | null;
  group_name: string;
  receipt_id: number | null;
  receipt_number: string | null;
  recorded_by_name: string | null;
}

interface ReceiptListRow {
  id: number;
  receipt_number: string;
  payment_id: number;
  payment_code: string;
  customer_name: string;
  customer_code: string;
  chit_category: 'FIXED' | 'BID';
  group_name: string;
  month_number: number;
  amount_paise: number;
  remaining_outstanding_paise: number;
  payment_method: string;
  transaction_ref: string | null;
  issued_date: string;
  payment_status: string;
}

interface ReceiptDetailResponse {
  receipt: ReceiptListRow & { customer_mobile: string; customer_address: string };
  company: {
    company_name: string;
    company_logo_url: string | null;
    address: string;
    phone: string;
    email: string;
    receipt_footer_note: string;
  };
}

export function PaymentsPage({ onViewReceipt }: { onViewReceipt?: (receiptId: number) => void }) {
  const { hasPermission } = useAuth();
  const [tab, setTab] = useState<'dues' | 'history'>('dues');
  const [openDues, setOpenDues] = useState<OpenDueRow[]>([]);
  const [payments, setPayments] = useState<PaymentRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [statusFilter, setStatusFilter] = useState('ALL');
  const [methodFilter, setMethodFilter] = useState('ALL');
  const [categoryFilter, setCategoryFilter] = useState('ALL');

  // Record Payment Modal
  const [selectedDue, setSelectedDue] = useState<OpenDueRow | null>(null);
  const [amountRupees, setAmountRupees] = useState('');
  const [method, setMethod] = useState<'UPI' | 'CASH' | 'BANK_TRANSFER' | 'CHEQUE' | 'OTHER'>('UPI');
  const [payStatus, setPayStatus] = useState<'COMPLETED' | 'PENDING_VERIFICATION'>('COMPLETED');
  const [payDate, setPayDate] = useState(new Date().toISOString().slice(0, 10));
  const [txRef, setTxRef] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Reversal Modal
  const [reverseId, setReverseId] = useState<number | null>(null);
  const [reverseReason, setReverseReason] = useState('');
  const [reversing, setReversing] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (statusFilter !== 'ALL') qs.set('status', statusFilter);
      if (methodFilter !== 'ALL') qs.set('method', methodFilter);
      if (categoryFilter !== 'ALL') qs.set('category', categoryFilter);

      const [duesRes, payRes] = await Promise.all([
        api.get<{ dues: OpenDueRow[] }>('/api/payments/dues/open'),
        api.get<{ payments: PaymentRow[] }>(`/api/payments?${qs.toString()}`),
      ]);
      setOpenDues(duesRes.dues);
      setPayments(payRes.payments);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load payments');
    } finally {
      setLoading(false);
    }
  }, [statusFilter, methodFilter, categoryFilter]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const openCollectModal = (due: OpenDueRow) => {
    setSelectedDue(due);
    setAmountRupees(String(due.balance_paise / 100));
    setMethod('UPI');
    setPayStatus('COMPLETED');
    setPayDate(new Date().toISOString().slice(0, 10));
    setTxRef('');
    setNotes('');
    setFormError(null);
  };

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedDue) return;
    setFormError(null);
    setSaving(true);
    try {
      const amountPaise = Math.round(Number(amountRupees) * 100);
      await api.post('/api/payments', {
        chitCategory: selectedDue.chit_category,
        dueId: selectedDue.due_id,
        amountPaise,
        paymentMethod: method,
        paymentStatus: payStatus,
        paymentDate: payDate,
        transactionRef: txRef || null,
        notes: notes || null,
        idempotencyKey: `${selectedDue.chit_category}-${selectedDue.due_id}-${Date.now()}`,
      });
      setSelectedDue(null);
      await loadData();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Payment failed');
    } finally {
      setSaving(false);
    }
  };

  const handleVerifyPayment = async (id: number) => {
    try {
      await api.patch(`/api/payments/${id}/verify`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification failed');
    }
  };

  const handleReversePayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reverseId) return;
    setReversing(true);
    try {
      await api.post(`/api/payments/${reverseId}/reverse`, { reason: reverseReason });
      setReverseId(null);
      setReverseReason('');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Reversal failed');
    } finally {
      setReversing(false);
    }
  };

  const dueCols: ColumnDef<OpenDueRow>[] = [
    {
      key: 'customer',
      header: 'Customer',
      sortValue: (r) => r.customer_name,
      render: (r) => (
        <div>
          <div className="font-semibold text-[#182230]">{r.customer_name}</div>
          <div className="text-[11px] text-[#758195]">{r.customer_code} · {r.customer_mobile}</div>
        </div>
      ),
    },
    {
      key: 'group',
      header: 'Chit Group',
      render: (r) => (
        <div>
          <div className="font-medium">{r.group_name}</div>
          <div className="text-[11px] text-[#758195]">
            <Badge tone={r.chit_category === 'FIXED' ? 'navy' : 'info'}>{r.chit_category}</Badge> · Month {r.month_number}
          </div>
        </div>
      ),
    },
    { key: 'due', header: 'Due Date', sortValue: (r) => r.due_date, render: (r) => r.due_date },
    {
      key: 'inst',
      header: 'Installment',
      align: 'right',
      render: (r) => <CurrencyText paise={r.installment_paise} />,
    },
    {
      key: 'bal',
      header: 'Balance Due',
      align: 'right',
      sortValue: (r) => r.balance_paise,
      render: (r) => <CurrencyText paise={r.balance_paise} className="font-bold text-[#D94B4B]" />,
    },
    { key: 'status', header: 'Status', render: (r) => statusBadge(r.status) },
    {
      key: 'act',
      header: 'Action',
      align: 'right',
      render: (r) =>
        hasPermission('payments.record') ? (
          <Button size="sm" icon={<Plus className="w-3.5 h-3.5" />} onClick={() => openCollectModal(r)}>
            Collect
          </Button>
        ) : null,
    },
  ];

  const paymentCols: ColumnDef<PaymentRow>[] = [
    { key: 'code', header: 'Payment ID', render: (r) => <span className="font-semibold">{r.payment_code}</span> },
    {
      key: 'customer',
      header: 'Customer',
      render: (r) => (
        <div>
          <div className="font-semibold">{r.customer_name}</div>
          <div className="text-[11px] text-[#758195]">{r.group_name || r.chit_category} · M{r.month_number}</div>
        </div>
      ),
    },
    { key: 'date', header: 'Date', sortValue: (r) => r.payment_date, render: (r) => r.payment_date },
    {
      key: 'method',
      header: 'Method',
      render: (r) => (
        <div>
          <span className="font-medium">{r.payment_method.replace('_', ' ')}</span>
          {r.transaction_ref && <div className="text-[10px] text-[#758195]">{r.transaction_ref}</div>}
        </div>
      ),
    },
    {
      key: 'amount',
      header: 'Amount',
      align: 'right',
      sortValue: (r) => r.amount_paise,
      render: (r) => <CurrencyText paise={r.amount_paise} className="font-bold text-[#16865C]" />,
    },
    { key: 'status', header: 'Status', render: (r) => statusBadge(r.payment_status) },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (r) => (
        <div className="inline-flex items-center gap-1">
          {r.receipt_id && onViewReceipt && (
            <Button size="sm" variant="ghost" onClick={() => onViewReceipt(r.receipt_id!)}>
              Receipt
            </Button>
          )}
          {r.payment_status === 'PENDING_VERIFICATION' && hasPermission('payments.verify') && (
            <Button
              size="sm"
              variant="secondary"
              icon={<CheckCircle2 className="w-3.5 h-3.5 text-[#16865C]" />}
              onClick={() => handleVerifyPayment(r.id)}
            >
              Verify
            </Button>
          )}
          {r.payment_status !== 'REVERSED' && hasPermission('payments.reverse') && (
            <Button
              size="sm"
              variant="ghost"
              title="Reverse Payment"
              onClick={() => {
                setReverseId(r.id);
                setReverseReason('');
              }}
            >
              <RotateCcw className="w-3.5 h-3.5 text-[#D94B4B]" />
            </Button>
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-[#182230]">Payments & Collections</h2>
          <p className="text-xs text-[#758195]">
            Record full or partial installments, verify cheque/bank entries, and issue automatic receipts.
          </p>
        </div>
        {openDues.length > 0 && hasPermission('payments.record') && (
          <Button
            size="sm"
            icon={<CreditCard className="w-4 h-4" />}
            onClick={() => openCollectModal(openDues[0])}
          >
            Quick Record Payment
          </Button>
        )}
      </div>

      <Card noPadding>
        <div className="px-4 pt-2">
          <Tabs
            active={tab}
            onChange={setTab}
            tabs={[
              { id: 'dues', label: 'Open & Overdue Dues', count: openDues.length },
              { id: 'history', label: 'Payment History', count: payments.length },
            ]}
          />
        </div>
        <div className="p-4">
          {tab === 'dues' ? (
            <DataTable
              rows={openDues}
              columns={dueCols}
              keyExtractor={(r) => `${r.chit_category}-${r.due_id}`}
              loading={loading}
              error={error}
              onRetry={loadData}
              emptyTitle="No open dues"
              emptyDescription="All scheduled dues across Fixed and Bid chits have been settled."
            />
          ) : (
            <DataTable
              rows={payments}
              columns={paymentCols}
              keyExtractor={(r) => r.id}
              loading={loading}
              error={error}
              onRetry={loadData}
              filterSlot={
                <>
                  <select
                    value={categoryFilter}
                    onChange={(e) => setCategoryFilter(e.target.value)}
                    className="px-2.5 py-1.5 text-xs bg-white border border-[#CBD5E1] rounded-md"
                  >
                    <option value="ALL">All Types</option>
                    <option value="FIXED">Fixed Chit</option>
                    <option value="BID">Bid Chit</option>
                  </select>
                  <select
                    value={methodFilter}
                    onChange={(e) => setMethodFilter(e.target.value)}
                    className="px-2.5 py-1.5 text-xs bg-white border border-[#CBD5E1] rounded-md"
                  >
                    <option value="ALL">All Methods</option>
                    <option value="CASH">Cash</option>
                    <option value="UPI">UPI</option>
                    <option value="BANK_TRANSFER">Bank Transfer</option>
                    <option value="CHEQUE">Cheque</option>
                  </select>
                  <select
                    value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value)}
                    className="px-2.5 py-1.5 text-xs bg-white border border-[#CBD5E1] rounded-md"
                  >
                    <option value="ALL">All Statuses</option>
                    <option value="COMPLETED">Completed</option>
                    <option value="PENDING_VERIFICATION">Pending Verification</option>
                    <option value="REVERSED">Reversed</option>
                  </select>
                </>
              }
              emptyTitle="No payments recorded"
            />
          )}
        </div>
      </Card>

      {/* Collect Payment Modal */}
      <Modal
        open={Boolean(selectedDue)}
        onClose={() => setSelectedDue(null)}
        title="Record Installment Payment"
        subtitle={
          selectedDue
            ? `${selectedDue.customer_name} · ${selectedDue.group_name} · Month ${selectedDue.month_number}`
            : undefined
        }
        size="md"
      >
        {selectedDue && (
          <form onSubmit={handleRecordPayment} className="space-y-4">
            {formError && <ErrorBanner message={formError} />}
            <div className="p-3 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] grid grid-cols-3 gap-2 text-xs">
              <div>
                <span className="text-[#758195]">Installment</span>
                <div className="font-semibold"><CurrencyText paise={selectedDue.installment_paise} /></div>
              </div>
              <div>
                <span className="text-[#758195]">Already Paid</span>
                <div className="font-semibold text-[#16865C]"><CurrencyText paise={selectedDue.amount_paid_paise} /></div>
              </div>
              <div>
                <span className="text-[#758195]">Open Balance</span>
                <div className="font-bold text-[#D94B4B]"><CurrencyText paise={selectedDue.balance_paise} /></div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <InputField
                label="Payment Amount (INR)"
                type="number"
                step="1"
                min="1"
                max={selectedDue.balance_paise / 100}
                required
                value={amountRupees}
                onChange={(e) => setAmountRupees(e.target.value)}
                hint={`Supports partial or full payment up to ${formatINR(selectedDue.balance_paise)}`}
              />
              <InputField
                label="Payment Date"
                type="date"
                required
                value={payDate}
                onChange={(e) => setPayDate(e.target.value)}
              />
              <SelectField
                label="Payment Method"
                value={method}
                onChange={(e) => setMethod(e.target.value as typeof method)}
              >
                <option value="UPI">UPI</option>
                <option value="CASH">Cash</option>
                <option value="BANK_TRANSFER">Bank Transfer</option>
                <option value="CHEQUE">Cheque</option>
                <option value="OTHER">Other</option>
              </SelectField>
              <SelectField
                label="Payment Status"
                value={payStatus}
                onChange={(e) => setPayStatus(e.target.value as typeof payStatus)}
              >
                <option value="COMPLETED">Completed (Issue Receipt Immediately)</option>
                <option value="PENDING_VERIFICATION">Pending Verification (Cheque / Manual Check)</option>
              </SelectField>
            </div>

            <InputField
              label="Transaction Reference"
              value={txRef}
              onChange={(e) => setTxRef(e.target.value)}
              placeholder="UTR / UPI Ref / Cheque Number (duplicate refs prevented)"
            />
            <InputField
              label="Notes (Optional)"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Additional remarks"
            />
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="secondary" onClick={() => setSelectedDue(null)}>
                Cancel
              </Button>
              <Button type="submit" loading={saving}>
                Confirm Payment
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Reversal Modal */}
      <Modal
        open={Boolean(reverseId)}
        onClose={() => setReverseId(null)}
        title="Reverse Payment Record"
        subtitle="Restores open balance on the customer's due and creates a permanent audit entry."
        size="sm"
      >
        <form onSubmit={handleReversePayment} className="space-y-3.5">
          <InputField
            label="Reason for Reversal"
            required
            minLength={5}
            value={reverseReason}
            onChange={(e) => setReverseReason(e.target.value)}
            placeholder="e.g. Cheque dishonored / Duplicate entry"
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setReverseId(null)}>
              Cancel
            </Button>
            <Button type="submit" variant="danger" loading={reversing}>
              Confirm Reversal
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

// ==========================================
// RECEIPTS PAGE
// ==========================================
export function ReceiptsPage({ initialReceiptId }: { initialReceiptId?: number | null }) {
  const [receipts, setReceipts] = useState<ReceiptListRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [detail, setDetail] = useState<ReceiptDetailResponse | null>(null);

  const loadReceipts = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<{ receipts: ReceiptListRow[] }>(
        `/api/payments/receipts?search=${encodeURIComponent(search)}`,
      );
      setReceipts(res.receipts);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load receipts');
    } finally {
      setLoading(false);
    }
  }, [search]);

  useEffect(() => {
    void loadReceipts();
  }, [loadReceipts]);

  const openReceipt = useCallback(async (id: number) => {
    try {
      const res = await api.get<ReceiptDetailResponse>(`/api/payments/receipts/${id}`);
      setDetail(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load receipt');
    }
  }, []);

  useEffect(() => {
    if (initialReceiptId) void openReceipt(initialReceiptId);
  }, [initialReceiptId, openReceipt]);

  const handleDownloadPdf = (d: ReceiptDetailResponse) => {
    downloadReceiptPdf({
      receiptNumber: d.receipt.receipt_number,
      companyName: d.company.company_name,
      companyAddress: d.company.address,
      companyPhone: d.company.phone,
      companyEmail: d.company.email,
      customerName: d.receipt.customer_name,
      customerCode: d.receipt.customer_code,
      customerMobile: d.receipt.customer_mobile,
      groupName: d.receipt.group_name,
      chitCategory: d.receipt.chit_category,
      monthNumber: d.receipt.month_number,
      issuedDate: d.receipt.issued_date,
      amountPaise: d.receipt.amount_paise,
      remainingOutstandingPaise: d.receipt.remaining_outstanding_paise,
      paymentMethod: d.receipt.payment_method,
      transactionRef: d.receipt.transaction_ref,
      footerNote: d.company.receipt_footer_note,
    });
  };

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-base font-bold text-[#182230]">Payment Receipts</h2>
        <p className="text-xs text-[#758195]">
          Search, preview, print, and download official PDF payment receipts.
        </p>
      </div>

      <DataTable
        rows={receipts}
        keyExtractor={(r) => r.id}
        loading={loading}
        error={error}
        onRetry={loadReceipts}
        searchValue={search}
        onSearchChange={setSearch}
        searchPlaceholder="Search by receipt #, customer, or group..."
        columns={[
          { key: 'num', header: 'Receipt #', render: (r) => <span className="font-semibold text-[#14243A]">{r.receipt_number}</span> },
          { key: 'cust', header: 'Customer', render: (r) => `${r.customer_name} (${r.customer_code})` },
          { key: 'grp', header: 'Chit Group', render: (r) => `${r.group_name} (${r.chit_category} M${r.month_number})` },
          { key: 'date', header: 'Date', render: (r) => r.issued_date },
          { key: 'method', header: 'Method', render: (r) => r.payment_method.replace('_', ' ') },
          {
            key: 'amt',
            header: 'Amount',
            align: 'right',
            render: (r) => <CurrencyText paise={r.amount_paise} className="font-bold text-[#16865C]" />,
          },
          { key: 'status', header: 'Status', render: (r) => statusBadge(r.payment_status) },
          {
            key: 'act',
            header: 'Actions',
            align: 'right',
            render: (r) => (
              <Button size="sm" variant="secondary" icon={<Eye className="w-3.5 h-3.5" />} onClick={() => openReceipt(r.id)}>
                View / PDF
              </Button>
            ),
          },
        ]}
        emptyTitle="No receipts generated yet"
        emptyDescription="Receipts are generated automatically whenever a completed payment is recorded."
      />

      {/* Professional Receipt Modal */}
      <Modal
        open={Boolean(detail)}
        onClose={() => setDetail(null)}
        title={detail ? `Official Receipt — ${detail.receipt.receipt_number}` : ''}
        size="lg"
      >
        {detail && (
          <div className="space-y-4">
            <div className="flex justify-end gap-2 no-print">
              <Button
                size="sm"
                variant="secondary"
                icon={<Printer className="w-3.5 h-3.5" />}
                onClick={() => window.print()}
              >
                Print Receipt
              </Button>
              <Button
                size="sm"
                icon={<Download className="w-3.5 h-3.5" />}
                onClick={() => handleDownloadPdf(detail)}
              >
                Download PDF
              </Button>
            </div>

            {/* Crisp Financial Document Preview */}
            <div className="border border-[#CBD5E1] rounded-lg overflow-hidden bg-white">
              <div className="bg-[#14243A] text-white p-5 flex flex-col sm:flex-row justify-between gap-4">
                <div className="flex items-start gap-3">
                  {detail.company.company_logo_url ? (
                    <img
                      src={detail.company.company_logo_url}
                      alt="Logo"
                      className="w-11 h-11 rounded bg-white object-contain p-1"
                    />
                  ) : (
                    <div className="w-11 h-11 rounded bg-[#3676B8] flex items-center justify-center font-bold">
                      CF
                    </div>
                  )}
                  <div>
                    <div className="text-base font-bold">{detail.company.company_name}</div>
                    <div className="text-[11px] text-white/75">{detail.company.address}</div>
                    <div className="text-[11px] text-white/75">
                      {detail.company.phone} · {detail.company.email}
                    </div>
                  </div>
                </div>
                <div className="sm:text-right">
                  <div className="text-xs uppercase tracking-wider text-white/70 font-semibold">
                    Payment Receipt
                  </div>
                  <div className="text-sm font-bold mt-0.5">{detail.receipt.receipt_number}</div>
                  <div className="text-[11px] text-white/80">Date: {detail.receipt.issued_date}</div>
                </div>
              </div>

              <div className="p-5 space-y-5 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 bg-[#F8FAFC] p-4 rounded-lg border border-[#E2E8F0]">
                  <div>
                    <div className="text-[10px] font-semibold uppercase text-[#758195]">
                      Received From
                    </div>
                    <div className="text-sm font-bold text-[#182230] mt-1">
                      {detail.receipt.customer_name}
                    </div>
                    <div className="text-[#475569] mt-0.5">
                      Customer ID: <strong>{detail.receipt.customer_code}</strong>
                    </div>
                    <div className="text-[#475569]">Mobile: {detail.receipt.customer_mobile}</div>
                  </div>
                  <div>
                    <div className="text-[10px] font-semibold uppercase text-[#758195]">
                      Chit Details
                    </div>
                    <div className="text-sm font-bold text-[#14243A] mt-1">
                      {detail.receipt.group_name}
                    </div>
                    <div className="text-[#475569] mt-0.5">
                      Chit Type:{' '}
                      <strong>
                        {detail.receipt.chit_category === 'FIXED' ? 'Fixed Chit' : 'Bid Chit'}
                      </strong>
                    </div>
                    <div className="text-[#475569]">
                      Installment Month: <strong>Month {detail.receipt.month_number}</strong>
                    </div>
                  </div>
                </div>

                <table className="w-full border border-[#E2E8F0] text-xs">
                  <thead className="bg-[#244A73] text-white">
                    <tr>
                      <th className="px-3 py-2 text-left">Description</th>
                      <th className="px-3 py-2 text-left">Method</th>
                      <th className="px-3 py-2 text-left">Transaction Ref</th>
                      <th className="px-3 py-2 text-right">Amount Paid</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td className="px-3 py-3">
                        Chit Installment — Month {detail.receipt.month_number} ({detail.receipt.group_name})
                      </td>
                      <td className="px-3 py-3">{detail.receipt.payment_method.replace('_', ' ')}</td>
                      <td className="px-3 py-3">{detail.receipt.transaction_ref || '—'}</td>
                      <td className="px-3 py-3 text-right font-bold text-[#16865C]">
                        <CurrencyText paise={detail.receipt.amount_paise} />
                      </td>
                    </tr>
                  </tbody>
                </table>

                <div className="flex flex-col sm:flex-row justify-between items-start sm:items-end gap-4 pt-2">
                  <div className="max-w-sm text-[11px] text-[#758195]">
                    {detail.company.receipt_footer_note}
                  </div>
                  <div className="w-full sm:w-64 bg-[#F4F6F9] p-3 rounded-lg space-y-1.5">
                    <div className="flex justify-between">
                      <span className="text-[#758195]">Amount Paid:</span>
                      <span className="font-bold text-[#16865C]">
                        <CurrencyText paise={detail.receipt.amount_paise} />
                      </span>
                    </div>
                    <div className="flex justify-between border-t border-[#CBD5E1] pt-1.5">
                      <span className="text-[#758195]">Remaining Balance:</span>
                      <span className="font-bold text-[#182230]">
                        <CurrencyText paise={detail.receipt.remaining_outstanding_paise} />
                      </span>
                    </div>
                  </div>
                </div>

                <div className="pt-8 flex justify-end">
                  <div className="w-48 border-t border-[#94A3B8] pt-1.5 text-center text-[11px] text-[#758195]">
                    Authorized Signatory
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
