import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Eye,
  Plus,
  ShieldAlert,
  TableProperties,
  Wallet,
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
  LoadingState,
  Modal,
  SelectField,
  Tabs,
  statusBadge,
  type ColumnDef,
} from '@/components/ui/Primitives';
import { useAuth } from '@/context/AuthContext';
import { formatINR } from '@shared/money';
import type { FixedSeriesCode } from '@shared/types';
import type { FixedRegistrationPreview } from '@shared/fixedChitEngine';

interface FixedSeriesRow {
  series_code: FixedSeriesCode;
  name: string;
  chit_value_paise: number;
  payout_paise: number;
  company_cut_paise: number;
  duration_months: number;
  multiplier_from_a: number;
}

interface FixedScheduleItem {
  seriesCode: FixedSeriesCode;
  monthNumber: number;
  beforeAmountPaise: number;
  afterAmountPaise: number;
}

interface FixedGroupRow {
  id: number;
  group_code: string;
  group_name: string;
  series_code: FixedSeriesCode;
  series_name: string;
  chit_value_paise: number;
  payout_paise: number;
  start_date: string;
  enforce_unique_withdrawal_month: number;
  status: string;
  member_count: number;
  taken_months_csv: string | null;
}

interface FixedMembershipRow {
  id: number;
  membership_code: string;
  customer_id: number;
  customer_name: string;
  customer_code: string;
  group_id: number;
  group_name: string;
  series_code: FixedSeriesCode;
  chit_value_paise: number;
  withdrawal_month: number;
  payout_amount_paise: number;
  total_payable_paise: number;
  total_paid_paise: number;
  remaining_paise: number;
  payout_status: 'PENDING' | 'PAID';
  membership_status: string;
  registration_date: string;
}

interface FixedDueRow {
  id: number;
  month_number: number;
  due_date: string;
  installment_type: 'BEFORE' | 'AFTER';
  installment_paise: number;
  amount_paid_paise: number;
  balance_paise: number;
  status: string;
  is_withdrawal_month: number;
}

export function FixedChitPage() {
  const { hasPermission } = useAuth();
  const [tab, setTab] = useState<'memberships' | 'groups' | 'schedule'>('memberships');
  const [seriesList, setSeriesList] = useState<FixedSeriesRow[]>([]);
  const [scheduleList, setScheduleList] = useState<FixedScheduleItem[]>([]);
  const [consistencyValid, setConsistencyValid] = useState(true);
  const [groups, setGroups] = useState<FixedGroupRow[]>([]);
  const [memberships, setMemberships] = useState<FixedMembershipRow[]>([]);
  const [customers, setCustomers] = useState<Array<{ id: number; customer_code: string; full_name: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Selected membership schedule view
  const [selectedMembershipId, setSelectedMembershipId] = useState<number | null>(null);
  const [memberDetail, setMemberDetail] = useState<{
    membership: FixedMembershipRow;
    dues: FixedDueRow[];
    payout: { payout_code: string; payout_date: string; payment_method: string } | null;
  } | null>(null);

  // Create Group Modal
  const [groupModalOpen, setGroupModalOpen] = useState(false);
  const [groupForm, setGroupForm] = useState({
    groupName: '',
    seriesCode: 'A' as FixedSeriesCode,
    startDate: new Date().toISOString().slice(0, 10),
    enforceUniqueWithdrawalMonth: true,
  });
  const [groupSaving, setGroupSaving] = useState(false);
  const [groupError, setGroupError] = useState<string | null>(null);

  // Register Customer Modal + Live Preview
  const [regModalOpen, setRegModalOpen] = useState(false);
  const [regForm, setRegForm] = useState({
    customerId: '',
    groupId: '',
    withdrawalMonth: 7,
    registrationDate: new Date().toISOString().slice(0, 10),
  });
  const [regPreview, setRegPreview] = useState<
    (Omit<FixedRegistrationPreview, 'schedule'> & { schedule: Array<{ monthNumber: number; dueDate: string; installmentType: 'BEFORE' | 'AFTER'; installmentPaise: number; isWithdrawalMonth: boolean }> }) | null
  >(null);
  const [regError, setRegError] = useState<string | null>(null);
  const [regSaving, setRegSaving] = useState(false);

  // Quick Pay Due Modal
  const [payDueModal, setPayDueModal] = useState<FixedDueRow | null>(null);
  const [payAmountRupees, setPayAmountRupees] = useState('');
  const [payMethod, setPayMethod] = useState<'CASH' | 'UPI' | 'BANK_TRANSFER' | 'CHEQUE' | 'OTHER'>('UPI');
  const [payRef, setPayRef] = useState('');
  const [payDate, setPayDate] = useState(new Date().toISOString().slice(0, 10));
  const [payError, setPayError] = useState<string | null>(null);
  const [paySaving, setPaySaving] = useState(false);

  // Disburse Payout Modal
  const [payoutModalOpen, setPayoutModalOpen] = useState(false);
  const [payoutMethod, setPayoutMethod] = useState<'BANK_TRANSFER' | 'UPI' | 'CASH' | 'CHEQUE' | 'OTHER'>('BANK_TRANSFER');
  const [payoutDate, setPayoutDate] = useState(new Date().toISOString().slice(0, 10));
  const [payoutRef, setPayoutRef] = useState('');
  const [payoutSaving, setPayoutSaving] = useState(false);
  const [payoutError, setPayoutError] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [seriesRes, groupsRes, memRes, custRes] = await Promise.all([
        api.get<{
          series: FixedSeriesRow[];
          schedule: FixedScheduleItem[];
          consistency: { valid: boolean };
        }>('/api/fixed-chit/series'),
        api.get<{ groups: FixedGroupRow[] }>('/api/fixed-chit/groups'),
        api.get<{ memberships: FixedMembershipRow[] }>('/api/fixed-chit/memberships'),
        api.get<{ customers: Array<{ id: number; customer_code: string; full_name: string }> }>(
          '/api/customers?status=ACTIVE',
        ),
      ]);
      setSeriesList(seriesRes.series);
      setScheduleList(seriesRes.schedule);
      setConsistencyValid(seriesRes.consistency.valid);
      setGroups(groupsRes.groups);
      setMemberships(memRes.memberships);
      setCustomers(custRes.customers);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load Fixed Chit module');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const loadMembershipDetail = useCallback(async (id: number) => {
    try {
      const res = await api.get<{
        membership: FixedMembershipRow;
        dues: FixedDueRow[];
        payout: { payout_code: string; payout_date: string; payment_method: string } | null;
      }>(`/api/fixed-chit/memberships/${id}`);
      setMemberDetail(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load schedule');
    }
  }, []);

  useEffect(() => {
    if (selectedMembershipId) void loadMembershipDetail(selectedMembershipId);
  }, [selectedMembershipId, loadMembershipDetail]);

  // Live preview effect for registration modal
  useEffect(() => {
    if (!regModalOpen || !regForm.groupId) {
      setRegPreview(null);
      return;
    }
    const selectedGroup = groups.find((g) => g.id === Number(regForm.groupId));
    if (!selectedGroup) return;
    api
      .get<{ preview: typeof regPreview }>(
        `/api/fixed-chit/preview?seriesCode=${selectedGroup.series_code}&withdrawalMonth=${regForm.withdrawalMonth}&startDate=${selectedGroup.start_date}`,
      )
      .then((res) => setRegPreview(res.preview))
      .catch(() => setRegPreview(null));
  }, [regModalOpen, regForm.groupId, regForm.withdrawalMonth, groups]);

  const handleCreateGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    setGroupError(null);
    setGroupSaving(true);
    try {
      await api.post('/api/fixed-chit/groups', groupForm);
      setGroupModalOpen(false);
      setGroupForm({
        groupName: '',
        seriesCode: 'A',
        startDate: new Date().toISOString().slice(0, 10),
        enforceUniqueWithdrawalMonth: true,
      });
      await loadAll();
    } catch (err) {
      setGroupError(err instanceof Error ? err.message : 'Failed to create group');
    } finally {
      setGroupSaving(false);
    }
  };

  const handleRegisterMember = async (e: React.FormEvent) => {
    e.preventDefault();
    setRegError(null);
    setRegSaving(true);
    try {
      await api.post('/api/fixed-chit/memberships', {
        customerId: Number(regForm.customerId),
        groupId: Number(regForm.groupId),
        withdrawalMonth: Number(regForm.withdrawalMonth),
        registrationDate: regForm.registrationDate,
      });
      setRegModalOpen(false);
      await loadAll();
    } catch (err) {
      setRegError(err instanceof Error ? err.message : 'Registration failed');
    } finally {
      setRegSaving(false);
    }
  };

  const handlePayDue = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payDueModal) return;
    setPayError(null);
    setPaySaving(true);
    try {
      const paise = Math.round(Number(payAmountRupees) * 100);
      await api.post('/api/payments', {
        chitCategory: 'FIXED',
        dueId: payDueModal.id,
        amountPaise: paise,
        paymentMethod: payMethod,
        paymentStatus: 'COMPLETED',
        paymentDate: payDate,
        transactionRef: payRef || null,
        idempotencyKey: `FX-${payDueModal.id}-${Date.now()}`,
      });
      setPayDueModal(null);
      if (selectedMembershipId) await loadMembershipDetail(selectedMembershipId);
      await loadAll();
    } catch (err) {
      setPayError(err instanceof Error ? err.message : 'Payment failed');
    } finally {
      setPaySaving(false);
    }
  };

  const handleDisbursePayout = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedMembershipId) return;
    setPayoutError(null);
    setPayoutSaving(true);
    try {
      await api.post(`/api/fixed-chit/memberships/${selectedMembershipId}/payout`, {
        payoutDate,
        paymentMethod: payoutMethod,
        transactionRef: payoutRef || null,
      });
      setPayoutModalOpen(false);
      await loadMembershipDetail(selectedMembershipId);
      await loadAll();
    } catch (err) {
      setPayoutError(err instanceof Error ? err.message : 'Payout failed');
    } finally {
      setPayoutSaving(false);
    }
  };

  if (loading) return <LoadingState label="Loading Fixed Chit schedules..." />;
  if (error) return <ErrorBanner message={error} onRetry={loadAll} />;

  const selectedGroup = groups.find((g) => g.id === Number(regForm.groupId));
  const takenMonths = new Set(
    (selectedGroup?.taken_months_csv || '')
      .split(',')
      .filter(Boolean)
      .map((x) => Number(x)),
  );

  const membershipCols: ColumnDef<FixedMembershipRow>[] = [
    {
      key: 'code',
      header: 'Enrollment',
      render: (r) => <span className="font-semibold text-[#14243A]">{r.membership_code}</span>,
    },
    {
      key: 'customer',
      header: 'Customer',
      sortValue: (r) => r.customer_name,
      render: (r) => (
        <div>
          <div className="font-semibold text-[#182230]">{r.customer_name}</div>
          <div className="text-[11px] text-[#758195]">{r.group_name}</div>
        </div>
      ),
    },
    {
      key: 'series',
      header: 'Series',
      render: (r) => (
        <Badge tone="navy">
          Series {r.series_code} ({formatINR(r.chit_value_paise)})
        </Badge>
      ),
    },
    {
      key: 'wmonth',
      header: 'Withdrawal',
      sortValue: (r) => r.withdrawal_month,
      render: (r) => <span className="font-medium">Month {r.withdrawal_month}</span>,
    },
    {
      key: 'payable',
      header: 'Total Payable',
      align: 'right',
      render: (r) => <CurrencyText paise={r.total_payable_paise} />,
    },
    {
      key: 'paid',
      header: 'Paid',
      align: 'right',
      render: (r) => <CurrencyText paise={r.total_paid_paise} className="text-[#16865C] font-semibold" />,
    },
    {
      key: 'rem',
      header: 'Remaining',
      align: 'right',
      render: (r) => <CurrencyText paise={r.remaining_paise} className="font-semibold" />,
    },
    {
      key: 'payout',
      header: 'Payout Status',
      render: (r) => statusBadge(r.payout_status),
    },
    {
      key: 'actions',
      header: 'Schedule',
      align: 'right',
      render: (r) => (
        <Button
          size="sm"
          variant="secondary"
          icon={<Eye className="w-3.5 h-3.5" />}
          onClick={() => setSelectedMembershipId(r.id)}
        >
          20-Mo Schedule
        </Button>
      ),
    },
  ];

  // Detail Modal/Drawer View for a Member's 20-Month Fixed Chit Schedule
  if (selectedMembershipId && memberDetail) {
    const m = memberDetail.membership;
    return (
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              setSelectedMembershipId(null);
              setMemberDetail(null);
            }}
          >
            ← Back to Fixed Chit Overview
          </Button>
          {m.payout_status === 'PENDING' && hasPermission('payouts.manage') && (
            <Button
              size="sm"
              icon={<Wallet className="w-4 h-4" />}
              onClick={() => {
                setPayoutError(null);
                setPayoutModalOpen(true);
              }}
            >
              Disburse Month {m.withdrawal_month} Payout ({formatINR(m.payout_amount_paise)})
            </Button>
          )}
        </div>

        <Card>
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-5 gap-4 text-xs">
            <div>
              <div className="text-[#758195]">Customer</div>
              <div className="font-bold text-sm text-[#182230] mt-0.5">{m.customer_name}</div>
              <div className="text-[11px] text-[#758195]">{m.membership_code}</div>
            </div>
            <div>
              <div className="text-[#758195]">Series & Chit Value</div>
              <div className="font-bold text-sm text-[#14243A] mt-0.5">
                Series {m.series_code} · <CurrencyText paise={m.chit_value_paise} />
              </div>
              <div className="text-[11px] text-[#758195]">{m.group_name}</div>
            </div>
            <div>
              <div className="text-[#758195]">Withdrawal & Payout (96%)</div>
              <div className="font-bold text-sm text-[#16865C] mt-0.5">
                Month {m.withdrawal_month} · <CurrencyText paise={m.payout_amount_paise} />
              </div>
              <div className="mt-1">{statusBadge(m.payout_status)}</div>
            </div>
            <div>
              <div className="text-[#758195]">Total Payable / Paid</div>
              <div className="font-bold text-sm text-[#182230] mt-0.5 tabular-nums">
                <CurrencyText paise={m.total_paid_paise} /> / <CurrencyText paise={m.total_payable_paise} />
              </div>
              <div className="text-[11px] text-[#758195]">
                Remaining: <CurrencyText paise={m.remaining_paise} />
              </div>
            </div>
            <div>
              <div className="text-[#758195]">Membership Status</div>
              <div className="mt-1">{statusBadge(m.membership_status)}</div>
              {memberDetail.payout && (
                <div className="text-[11px] text-[#16865C] mt-1">
                  Paid on {memberDetail.payout.payout_date} ({memberDetail.payout.payout_code})
                </div>
              )}
            </div>
          </div>
        </Card>

        <Card title="20-Month Fixed Chit Payment Schedule" noPadding>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[#758195] uppercase text-[11px]">
                <tr>
                  <th className="px-4 py-2.5">Month</th>
                  <th className="px-4 py-2.5">Due Date</th>
                  <th className="px-4 py-2.5">Rule</th>
                  <th className="px-4 py-2.5 text-right">Installment</th>
                  <th className="px-4 py-2.5 text-right">Amount Paid</th>
                  <th className="px-4 py-2.5 text-right">Balance</th>
                  <th className="px-4 py-2.5">Payment Status</th>
                  <th className="px-4 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {memberDetail.dues.map((due) => {
                  const isWMonth = Boolean(due.is_withdrawal_month);
                  const displayStatus =
                    isWMonth && m.payout_status === 'PAID' && due.status === 'PAID'
                      ? 'PAYOUT_COMPLETED'
                      : due.month_number === 1 && due.status === 'PENDING'
                        ? 'COMPANY_RESERVED'
                        : due.status;

                  return (
                    <tr
                      key={due.id}
                      className={isWMonth ? 'bg-[#3676B8]/6 font-medium' : 'hover:bg-[#F8FAFC]'}
                    >
                      <td className="px-4 py-2.5 font-semibold text-[#182230]">
                        Month {due.month_number}
                        {due.month_number === 1 && (
                          <Badge tone="navy" className="ml-2">
                            Company Reserved
                          </Badge>
                        )}
                        {isWMonth && (
                          <Badge tone="info" className="ml-2">
                            Withdrawal Month
                          </Badge>
                        )}
                      </td>
                      <td className="px-4 py-2.5">{due.due_date}</td>
                      <td className="px-4 py-2.5">
                        <Badge tone={due.installment_type === 'BEFORE' ? 'neutral' : 'info'}>
                          {due.installment_type}
                        </Badge>
                      </td>
                      <td className="px-4 py-2.5 text-right font-semibold tabular-nums">
                        <CurrencyText paise={due.installment_paise} />
                      </td>
                      <td className="px-4 py-2.5 text-right text-[#16865C] font-semibold tabular-nums">
                        <CurrencyText paise={due.amount_paid_paise} />
                      </td>
                      <td className="px-4 py-2.5 text-right font-semibold tabular-nums">
                        <CurrencyText paise={due.balance_paise} />
                      </td>
                      <td className="px-4 py-2.5">{statusBadge(displayStatus)}</td>
                      <td className="px-4 py-2.5 text-right">
                        {due.balance_paise > 0 && hasPermission('payments.record') ? (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => {
                              setPayDueModal(due);
                              setPayAmountRupees(String(due.balance_paise / 100));
                              setPayRef('');
                              setPayError(null);
                            }}
                          >
                            Record Payment
                          </Button>
                        ) : (
                          <span className="text-[11px] text-[#758195]">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>

        {/* Record Payment Modal */}
        <Modal
          open={Boolean(payDueModal)}
          onClose={() => setPayDueModal(null)}
          title={`Record Fixed Chit Payment — Month ${payDueModal?.month_number}`}
          subtitle={
            payDueModal
              ? `Open Balance: ${formatINR(payDueModal.balance_paise)}`
              : undefined
          }
          size="sm"
        >
          <form onSubmit={handlePayDue} className="space-y-3.5">
            {payError && <ErrorBanner message={payError} />}
            <InputField
              label="Amount (INR)"
              type="number"
              step="1"
              min="1"
              required
              value={payAmountRupees}
              onChange={(e) => setPayAmountRupees(e.target.value)}
            />
            <SelectField
              label="Payment Method"
              value={payMethod}
              onChange={(e) => setPayMethod(e.target.value as typeof payMethod)}
            >
              <option value="UPI">UPI</option>
              <option value="CASH">Cash</option>
              <option value="BANK_TRANSFER">Bank Transfer</option>
              <option value="CHEQUE">Cheque</option>
              <option value="OTHER">Other</option>
            </SelectField>
            <InputField
              label="Payment Date"
              type="date"
              required
              value={payDate}
              onChange={(e) => setPayDate(e.target.value)}
            />
            <InputField
              label="Transaction Reference"
              value={payRef}
              onChange={(e) => setPayRef(e.target.value)}
              placeholder="UPI ID / UTR / Cheque #"
            />
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="secondary" onClick={() => setPayDueModal(null)}>
                Cancel
              </Button>
              <Button type="submit" loading={paySaving}>
                Confirm Payment
              </Button>
            </div>
          </form>
        </Modal>

        {/* Disburse Payout Modal */}
        <Modal
          open={payoutModalOpen}
          onClose={() => setPayoutModalOpen(false)}
          title="Disburse Fixed Chit Payout"
          subtitle={`Series ${m.series_code} · Month ${m.withdrawal_month} · 96% Fixed Payout`}
          size="sm"
        >
          <form onSubmit={handleDisbursePayout} className="space-y-3.5">
            {payoutError && <ErrorBanner message={payoutError} />}
            <div className="p-3 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-xs space-y-1">
              <div className="flex justify-between">
                <span className="text-[#758195]">Recipient:</span>
                <span className="font-semibold">{m.customer_name}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#758195]">Payout Amount:</span>
                <span className="font-bold text-[#16865C]">
                  <CurrencyText paise={m.payout_amount_paise} />
                </span>
              </div>
            </div>
            <InputField
              label="Disbursement Date"
              type="date"
              required
              value={payoutDate}
              onChange={(e) => setPayoutDate(e.target.value)}
            />
            <SelectField
              label="Disbursement Method"
              value={payoutMethod}
              onChange={(e) => setPayoutMethod(e.target.value as typeof payoutMethod)}
            >
              <option value="BANK_TRANSFER">Bank Transfer (NEFT/RTGS/IMPS)</option>
              <option value="UPI">UPI</option>
              <option value="CHEQUE">Cheque</option>
              <option value="CASH">Cash</option>
              <option value="OTHER">Other</option>
            </SelectField>
            <InputField
              label="Transaction / Cheque Reference"
              value={payoutRef}
              onChange={(e) => setPayoutRef(e.target.value)}
              placeholder="UTR or Cheque number"
            />
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="secondary" onClick={() => setPayoutModalOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" loading={payoutSaving}>
                Confirm Payout
              </Button>
            </div>
          </form>
        </Modal>
      </div>
    );
  }

  // Group rows by month for the 80-row reference viewer
  const scheduleByMonth = Array.from({ length: 20 }, (_, i) => {
    const m = i + 1;
    const find = (code: FixedSeriesCode) =>
      scheduleList.find((r) => r.seriesCode === code && r.monthNumber === m);
    return {
      month: m,
      A: find('A'),
      B: find('B'),
      C: find('C'),
      D: find('D'),
    };
  });

  return (
    <div className="space-y-5">
      {/* Header & Actions */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-[#182230]">Fixed Chit Management (Series A–D)</h2>
          <p className="text-xs text-[#758195]">
            20-month fixed schedules with 96% payout, 4% company cut, and Month 1 company reservation.
          </p>
        </div>
        {hasPermission('fixed_chit.manage') && (
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              icon={<Plus className="w-3.5 h-3.5" />}
              onClick={() => {
                setGroupError(null);
                setGroupModalOpen(true);
              }}
            >
              New Fixed Group
            </Button>
            <Button
              size="sm"
              icon={<Plus className="w-3.5 h-3.5" />}
              disabled={groups.length === 0 || customers.length === 0}
              onClick={() => {
                setRegError(null);
                setRegForm({
                  customerId: customers[0] ? String(customers[0].id) : '',
                  groupId: groups[0] ? String(groups[0].id) : '',
                  withdrawalMonth: 7,
                  registrationDate: new Date().toISOString().slice(0, 10),
                });
                setRegModalOpen(true);
              }}
            >
              Enroll Customer
            </Button>
          </div>
        )}
      </div>

      {/* Four Series Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {seriesList.map((s) => (
          <div
            key={s.series_code}
            className="bg-white border border-[#E2E8F0] rounded-lg p-4 shadow-card"
          >
            <div className="flex items-center justify-between">
              <Badge tone="navy">Series {s.series_code}</Badge>
              <span className="text-[11px] text-[#758195]">{s.duration_months} Months</span>
            </div>
            <div className="text-lg font-bold text-[#182230] mt-2.5 tabular-nums">
              <CurrencyText paise={s.chit_value_paise} />
            </div>
            <div className="mt-2 pt-2 border-t border-[#F1F5F9] flex justify-between text-xs">
              <span className="text-[#758195]">Payout (96%)</span>
              <span className="font-semibold text-[#16865C]">
                <CurrencyText paise={s.payout_paise} />
              </span>
            </div>
            <div className="flex justify-between text-xs mt-1">
              <span className="text-[#758195]">Company Cut (4%)</span>
              <span className="font-medium text-[#182230]">
                <CurrencyText paise={s.company_cut_paise} />
              </span>
            </div>
          </div>
        ))}
      </div>

      {/* Tabs */}
      <Card noPadding>
        <div className="px-4 pt-2 flex flex-wrap items-center justify-between gap-2">
          <Tabs
            active={tab}
            onChange={setTab}
            tabs={[
              { id: 'memberships', label: 'Enrolled Customers', count: memberships.length },
              { id: 'groups', label: 'Fixed Groups', count: groups.length },
              { id: 'schedule', label: 'Official 80-Row Schedule (V1.1)', count: 80 },
            ]}
          />
          <div className="pb-2 pr-2">
            {consistencyValid ? (
              <Badge tone="success">
                <CheckCircle2 className="w-3 h-3 mr-1" /> Multiplier Check Verified (B=2×A, C=5×A, D=10×A)
              </Badge>
            ) : (
              <Badge tone="danger">
                <ShieldAlert className="w-3 h-3 mr-1" /> Schedule Consistency Warning
              </Badge>
            )}
          </div>
        </div>

        <div className="p-4">
          {tab === 'memberships' && (
            <DataTable
              rows={memberships}
              columns={membershipCols}
              keyExtractor={(r) => r.id}
              onRowClick={(r) => setSelectedMembershipId(r.id)}
              emptyTitle="No Fixed Chit enrollments"
              emptyDescription="Create a Fixed Chit group and enroll a customer to generate their 20-month schedule."
            />
          )}

          {tab === 'groups' && (
            <DataTable
              rows={groups}
              keyExtractor={(r) => r.id}
              columns={[
                { key: 'code', header: 'Group Code', render: (r) => <span className="font-semibold">{r.group_code}</span> },
                { key: 'name', header: 'Group Name', render: (r) => r.group_name },
                { key: 'series', header: 'Series', render: (r) => <Badge tone="navy">Series {r.series_code}</Badge> },
                { key: 'start', header: 'Start Date', render: (r) => r.start_date },
                { key: 'members', header: 'Members', align: 'center', render: (r) => r.member_count },
                {
                  key: 'unique',
                  header: 'Unique Slot Rule',
                  render: (r) =>
                    r.enforce_unique_withdrawal_month ? (
                      <Badge tone="info">One Customer / Month</Badge>
                    ) : (
                      <Badge tone="neutral">Duplicates Allowed</Badge>
                    ),
                },
                { key: 'status', header: 'Status', render: (r) => statusBadge(r.status) },
              ]}
              emptyTitle="No Fixed Chit groups"
            />
          )}

          {tab === 'schedule' && (
            <div className="overflow-x-auto border border-[#E2E8F0] rounded-lg">
              <table className="w-full text-xs text-right">
                <thead className="bg-[#14243A] text-white">
                  <tr>
                    <th className="px-3 py-2.5 text-left">Month</th>
                    <th className="px-3 py-2.5">A / Before</th>
                    <th className="px-3 py-2.5">A / After</th>
                    <th className="px-3 py-2.5">B / Before</th>
                    <th className="px-3 py-2.5">B / After</th>
                    <th className="px-3 py-2.5">C / Before</th>
                    <th className="px-3 py-2.5">C / After</th>
                    <th className="px-3 py-2.5">D / Before</th>
                    <th className="px-3 py-2.5">D / After</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0] tabular-nums">
                  {scheduleByMonth.map((row) => (
                    <tr key={row.month} className={row.month === 1 ? 'bg-[#F8FAFC] font-medium' : 'hover:bg-[#F8FAFC]'}>
                      <td className="px-3 py-2 text-left font-semibold text-[#182230]">
                        Month {row.month}
                        {row.month === 1 && <span className="ml-1.5 text-[10px] text-[#758195]">(Reserved)</span>}
                      </td>
                      <td className="px-3 py-2">{row.A ? formatINR(row.A.beforeAmountPaise) : '-'}</td>
                      <td className="px-3 py-2 text-[#244A73] font-medium">{row.A ? formatINR(row.A.afterAmountPaise) : '-'}</td>
                      <td className="px-3 py-2">{row.B ? formatINR(row.B.beforeAmountPaise) : '-'}</td>
                      <td className="px-3 py-2 text-[#244A73] font-medium">{row.B ? formatINR(row.B.afterAmountPaise) : '-'}</td>
                      <td className="px-3 py-2">{row.C ? formatINR(row.C.beforeAmountPaise) : '-'}</td>
                      <td className="px-3 py-2 text-[#244A73] font-medium">{row.C ? formatINR(row.C.afterAmountPaise) : '-'}</td>
                      <td className="px-3 py-2">{row.D ? formatINR(row.D.beforeAmountPaise) : '-'}</td>
                      <td className="px-3 py-2 text-[#244A73] font-medium">{row.D ? formatINR(row.D.afterAmountPaise) : '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </Card>

      {/* New Group Modal */}
      <Modal
        open={groupModalOpen}
        onClose={() => setGroupModalOpen(false)}
        title="Create Fixed Chit Group"
        size="sm"
      >
        <form onSubmit={handleCreateGroup} className="space-y-4">
          {groupError && <ErrorBanner message={groupError} />}
          <InputField
            label="Group Name"
            required
            value={groupForm.groupName}
            onChange={(e) => setGroupForm({ ...groupForm, groupName: e.target.value })}
            placeholder="e.g. Series A Batch 2026-01"
          />
          <SelectField
            label="Fixed Chit Series"
            value={groupForm.seriesCode}
            onChange={(e) => setGroupForm({ ...groupForm, seriesCode: e.target.value as FixedSeriesCode })}
          >
            <option value="A">Series A — ₹1,00,000 (Payout ₹96,000)</option>
            <option value="B">Series B — ₹2,00,000 (Payout ₹1,92,000)</option>
            <option value="C">Series C — ₹5,00,000 (Payout ₹4,80,000)</option>
            <option value="D">Series D — ₹10,00,000 (Payout ₹9,60,000)</option>
          </SelectField>
          <InputField
            label="Batch Start Date (Month 1)"
            type="date"
            required
            value={groupForm.startDate}
            onChange={(e) => setGroupForm({ ...groupForm, startDate: e.target.value })}
          />
          <label className="flex items-start gap-2.5 text-xs text-[#182230] cursor-pointer">
            <input
              type="checkbox"
              checked={groupForm.enforceUniqueWithdrawalMonth}
              onChange={(e) =>
                setGroupForm({ ...groupForm, enforceUniqueWithdrawalMonth: e.target.checked })
              }
              className="mt-0.5 rounded border-[#CBD5E1]"
            />
            <span>
              Enforce <strong>one customer per withdrawal month</strong> (prevents duplicate withdrawal slot allocation in this group)
            </span>
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setGroupModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={groupSaving}>
              Create Group
            </Button>
          </div>
        </form>
      </Modal>

      {/* Enroll Customer Modal with Live Schedule Preview */}
      <Modal
        open={regModalOpen}
        onClose={() => setRegModalOpen(false)}
        title="Register Customer in Fixed Chit"
        subtitle="Automatically calculates exact 20-month Before/After dues and payout preview."
        size="xl"
      >
        <form onSubmit={handleRegisterMember} className="space-y-4">
          {regError && <ErrorBanner message={regError} />}
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3.5">
            <SelectField
              label="Customer"
              required
              value={regForm.customerId}
              onChange={(e) => setRegForm({ ...regForm, customerId: e.target.value })}
            >
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.full_name} ({c.customer_code})
                </option>
              ))}
            </SelectField>
            <SelectField
              label="Fixed Chit Group"
              required
              value={regForm.groupId}
              onChange={(e) => setRegForm({ ...regForm, groupId: e.target.value })}
            >
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.group_name} (Series {g.series_code})
                </option>
              ))}
            </SelectField>
            <SelectField
              label="Withdrawal Month (2–20)"
              required
              value={regForm.withdrawalMonth}
              onChange={(e) => setRegForm({ ...regForm, withdrawalMonth: Number(e.target.value) })}
            >
              {Array.from({ length: 19 }, (_, i) => i + 2).map((m) => {
                const isTaken =
                  Boolean(selectedGroup?.enforce_unique_withdrawal_month) && takenMonths.has(m);
                return (
                  <option key={m} value={m} disabled={isTaken}>
                    Month {m} {isTaken ? '(Already Allocated)' : ''}
                  </option>
                );
              })}
            </SelectField>
            <InputField
              label="Registration Date"
              type="date"
              required
              value={regForm.registrationDate}
              onChange={(e) => setRegForm({ ...regForm, registrationDate: e.target.value })}
            />
          </div>

          {regPreview && (
            <div className="space-y-3 pt-1">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-3.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-xs">
                <div>
                  <div className="text-[#758195]">Payout (Month {regPreview.withdrawalMonth})</div>
                  <div className="text-sm font-bold text-[#16865C] mt-0.5">
                    <CurrencyText paise={regPreview.payoutPaise} />
                  </div>
                </div>
                <div>
                  <div className="text-[#758195]">Total Expected Payment</div>
                  <div className="text-sm font-bold text-[#182230] mt-0.5">
                    <CurrencyText paise={regPreview.totalPayablePaise} />
                  </div>
                </div>
                <div>
                  <div className="text-[#758195]">Net Customer Position</div>
                  <div
                    className={`text-sm font-bold mt-0.5 ${
                      regPreview.netPositionPaise >= 0 ? 'text-[#16865C]' : 'text-[#D94B4B]'
                    }`}
                  >
                    <CurrencyText paise={regPreview.netPositionPaise} showSign />
                  </div>
                </div>
                <div>
                  <div className="text-[#758195]">Company Cut (4%)</div>
                  <div className="text-sm font-bold text-[#14243A] mt-0.5">
                    <CurrencyText paise={regPreview.series.companyCutPaise} />
                  </div>
                </div>
              </div>

              <div className="max-h-60 overflow-y-auto border border-[#E2E8F0] rounded-lg">
                <table className="w-full text-xs text-left">
                  <thead className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[#758195] sticky top-0">
                    <tr>
                      <th className="px-3 py-2">Month</th>
                      <th className="px-3 py-2">Due Date</th>
                      <th className="px-3 py-2">Formula Applied</th>
                      <th className="px-3 py-2 text-right">Monthly Due</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0]">
                    {regPreview.schedule.map((row) => (
                      <tr
                        key={row.monthNumber}
                        className={row.isWithdrawalMonth ? 'bg-[#3676B8]/8 font-semibold' : ''}
                      >
                        <td className="px-3 py-1.5">
                          Month {row.monthNumber}
                          {row.monthNumber === 1 && ' (Company Reserved)'}
                          {row.isWithdrawalMonth && ' (Payout Month)'}
                        </td>
                        <td className="px-3 py-1.5">{row.dueDate}</td>
                        <td className="px-3 py-1.5">
                          <Badge tone={row.installmentType === 'BEFORE' ? 'neutral' : 'info'}>
                            {row.installmentType}
                          </Badge>
                        </td>
                        <td className="px-3 py-1.5 text-right tabular-nums">
                          <CurrencyText paise={row.installmentPaise} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2.5 pt-2">
            <Button type="button" variant="secondary" onClick={() => setRegModalOpen(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              loading={regSaving}
              icon={<TableProperties className="w-4 h-4" />}
            >
              Confirm & Generate 20 Monthly Dues
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
