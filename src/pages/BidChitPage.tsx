import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Download,
  Eye,
  Gavel,
  Lock,
  Plus,
  RotateCcw,
  UserPlus,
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
import { downloadReportPdf } from '@/lib/pdfGenerator';
import type { BidMonthCalculationResult } from '@shared/bidChitEngine';

interface BidSchemeRow {
  id: number;
  scheme_code: string;
  name: string;
  chit_value_paise: number;
  duration_months: number;
  base_installment_paise: number;
  bid_method: 'STANDARDIZED' | 'LIVE_AUCTION';
  commission_bps: number;
  reserved_months_json: string;
}

interface BidStdRow {
  monthNumber: number;
  standardBidPaise: number | null;
  isReserved: boolean;
  notes: string | null;
}

interface BidGroupRow {
  id: number;
  group_code: string;
  group_name: string;
  scheme_id: number;
  scheme_code: string;
  scheme_name: string;
  chit_value_paise: number;
  duration_months: number;
  base_installment_paise: number;
  bid_method: 'STANDARDIZED' | 'LIVE_AUCTION';
  member_count: number;
  rounding_policy: 'FLOOR' | 'ROUND_HALF_UP' | 'CEIL';
  winner_receives_dividend: number;
  allow_duplicate_winners: number;
  max_bid_bps: number;
  start_date: string;
  status: string;
  enrolled_members: number;
  finalized_months: number;
}

interface BidMemberRow {
  id: number;
  membership_code: string;
  customer_id: number;
  customer_name: string;
  customer_code: string;
  customer_mobile: string;
  slot_number: number;
  has_won: number;
  won_month: number | null;
  total_paid_paise: number;
  outstanding_paise: number;
  status: string;
}

interface BidMonthRow {
  id: number;
  bid_group_id: number;
  month_number: number;
  due_date: string;
  auction_date: string | null;
  is_reserved: number;
  winner_member_id: number | null;
  winner_customer_id: number | null;
  winner_customer_name: string | null;
  applied_bid_paise: number;
  payout_paise: number;
  commission_paise: number;
  dividend_pool_paise: number;
  individual_dividend_paise: number;
  installment_paise: number;
  status: 'PENDING' | 'FINALIZED' | 'REVERSED';
  payout_record_id: number | null;
  payout_code: string | null;
  payout_date: string | null;
}

export function BidChitPage({ defaultFocus = 'groups' }: { defaultFocus?: 'groups' | 'auctions' }) {
  const { hasPermission } = useAuth();
  const [tab, setTab] = useState<'groups' | 'auctions' | 'standard'>(
    defaultFocus === 'auctions' ? 'auctions' : 'groups',
  );
  const [schemes, setSchemes] = useState<BidSchemeRow[]>([]);
  const [stdSchedule, setStdSchedule] = useState<BidStdRow[]>([]);
  const [groups, setGroups] = useState<BidGroupRow[]>([]);
  const [customers, setCustomers] = useState<Array<{ id: number; customer_code: string; full_name: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Selected Group Detail
  const [selectedGroupId, setSelectedGroupId] = useState<number | null>(null);
  const [groupDetail, setGroupDetail] = useState<{
    group: BidGroupRow;
    members: BidMemberRow[];
    months: BidMonthRow[];
  } | null>(null);

  // Create Bid Group Modal
  const [createOpen, setCreateOpen] = useState(false);
  const [createForm, setCreateForm] = useState({
    groupName: '',
    schemeId: '',
    memberCount: 20,
    roundingPolicy: 'FLOOR' as 'FLOOR' | 'ROUND_HALF_UP' | 'CEIL',
    winnerReceivesDividend: true,
    allowDuplicateWinners: false,
    maxBidBps: 4500,
    startDate: new Date().toISOString().slice(0, 10),
  });
  const [createSaving, setCreateSaving] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  // Add Member Modal
  const [addMemberOpen, setAddMemberOpen] = useState(false);
  const [addMemberCustomerId, setAddMemberCustomerId] = useState('');
  const [addMemberDate, setAddMemberDate] = useState(new Date().toISOString().slice(0, 10));
  const [addMemberError, setAddMemberError] = useState<string | null>(null);
  const [addMemberSaving, setAddMemberSaving] = useState(false);

  // Auction Workbench State
  const [auctionGroupId, setAuctionGroupId] = useState<string>('');
  const [auctionDetail, setAuctionDetail] = useState<{
    group: BidGroupRow;
    members: BidMemberRow[];
    months: BidMonthRow[];
  } | null>(null);
  const [auctionMonth, setAuctionMonth] = useState<number>(1);
  const [auctionDate, setAuctionDate] = useState(new Date().toISOString().slice(0, 10));
  const [auctionBidRupees, setAuctionBidRupees] = useState('50000');
  const [auctionWinnerMemberId, setAuctionWinnerMemberId] = useState('');
  const [previewCalc, setPreviewCalc] = useState<BidMonthCalculationResult | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [finalizing, setFinalizing] = useState(false);
  const [finalizeMsg, setFinalizeMsg] = useState<string | null>(null);

  // Reversal & Payout Modals
  const [reverseMonthId, setReverseMonthId] = useState<number | null>(null);
  const [reverseReason, setReverseReason] = useState('');
  const [reversing, setReversing] = useState(false);

  const [payoutMonth, setPayoutMonth] = useState<BidMonthRow | null>(null);
  const [payoutDate, setPayoutDate] = useState(new Date().toISOString().slice(0, 10));
  const [payoutMethod, setPayoutMethod] = useState<'BANK_TRANSFER' | 'UPI' | 'CASH' | 'CHEQUE' | 'OTHER'>('BANK_TRANSFER');
  const [payoutRef, setPayoutRef] = useState('');
  const [payoutSaving, setPayoutSaving] = useState(false);

  useEffect(() => {
    setTab(defaultFocus === 'auctions' ? 'auctions' : 'groups');
  }, [defaultFocus]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [schRes, grpRes, custRes] = await Promise.all([
        api.get<{ schemes: BidSchemeRow[]; standardSchedule: BidStdRow[] }>('/api/bid-chit/schemes'),
        api.get<{ groups: BidGroupRow[] }>('/api/bid-chit/groups'),
        api.get<{ customers: Array<{ id: number; customer_code: string; full_name: string }> }>(
          '/api/customers?status=ACTIVE',
        ),
      ]);
      setSchemes(schRes.schemes);
      setStdSchedule(schRes.standardSchedule);
      setGroups(grpRes.groups);
      setCustomers(custRes.customers);
      if (grpRes.groups.length > 0 && !auctionGroupId) {
        setAuctionGroupId(String(grpRes.groups[0].id));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load Bid Chit module');
    } finally {
      setLoading(false);
    }
  }, [auctionGroupId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const loadGroupDetail = useCallback(async (id: number, target: 'detail' | 'auction') => {
    try {
      const res = await api.get<{
        group: BidGroupRow;
        members: BidMemberRow[];
        months: BidMonthRow[];
      }>(`/api/bid-chit/groups/${id}`);
      if (target === 'detail') setGroupDetail(res);
      else setAuctionDetail(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load group details');
    }
  }, []);

  useEffect(() => {
    if (selectedGroupId) void loadGroupDetail(selectedGroupId, 'detail');
  }, [selectedGroupId, loadGroupDetail]);

  useEffect(() => {
    if (auctionGroupId) void loadGroupDetail(Number(auctionGroupId), 'auction');
  }, [auctionGroupId, loadGroupDetail]);

  // Live auction preview calculation
  useEffect(() => {
    if (tab !== 'auctions' || !auctionDetail) return;
    setPreviewError(null);
    const bidPaise =
      auctionDetail.group.bid_method === 'STANDARDIZED'
        ? null
        : Math.round((Number(auctionBidRupees) || 0) * 100);

    api
      .post<{ calculation: BidMonthCalculationResult }>('/api/bid-chit/auctions/preview', {
        bidGroupId: auctionDetail.group.id,
        monthNumber: auctionMonth,
        bidAmountPaise: bidPaise,
      })
      .then((res) => setPreviewCalc(res.calculation))
      .catch((err) => {
        setPreviewCalc(null);
        setPreviewError(err instanceof Error ? err.message : 'Calculation error');
      });
  }, [tab, auctionDetail, auctionMonth, auctionBidRupees]);

  const handleCreateGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateError(null);
    setCreateSaving(true);
    try {
      await api.post('/api/bid-chit/groups', {
        ...createForm,
        schemeId: Number(createForm.schemeId),
        memberCount: Number(createForm.memberCount),
        maxBidBps: Number(createForm.maxBidBps),
      });
      setCreateOpen(false);
      await loadAll();
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : 'Failed to create group');
    } finally {
      setCreateSaving(false);
    }
  };

  const handleAddMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedGroupId) return;
    setAddMemberError(null);
    setAddMemberSaving(true);
    try {
      await api.post(`/api/bid-chit/groups/${selectedGroupId}/members`, {
        customerId: Number(addMemberCustomerId),
        joinedDate: addMemberDate,
      });
      setAddMemberOpen(false);
      await loadGroupDetail(selectedGroupId, 'detail');
      await loadAll();
    } catch (err) {
      setAddMemberError(err instanceof Error ? err.message : 'Failed to enroll member');
    } finally {
      setAddMemberSaving(false);
    }
  };

  const handleFinalizeAuction = async () => {
    if (!auctionDetail) return;
    setPreviewError(null);
    setFinalizeMsg(null);
    setFinalizing(true);
    try {
      const bidPaise =
        auctionDetail.group.bid_method === 'STANDARDIZED'
          ? null
          : Math.round((Number(auctionBidRupees) || 0) * 100);

      await api.post('/api/bid-chit/auctions/finalize', {
        bidGroupId: auctionDetail.group.id,
        monthNumber: auctionMonth,
        auctionDate,
        winnerMemberId: auctionWinnerMemberId ? Number(auctionWinnerMemberId) : null,
        bidAmountPaise: bidPaise,
      });

      setFinalizeMsg(`Month ${auctionMonth} finalized and financial snapshot locked.`);
      await loadGroupDetail(auctionDetail.group.id, 'auction');
      await loadAll();
    } catch (err) {
      setPreviewError(err instanceof Error ? err.message : 'Failed to finalize auction');
    } finally {
      setFinalizing(false);
    }
  };

  const handleReverseMonth = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reverseMonthId) return;
    setReversing(true);
    try {
      await api.post(`/api/bid-chit/auctions/${reverseMonthId}/reverse`, {
        reason: reverseReason,
      });
      setReverseMonthId(null);
      setReverseReason('');
      if (selectedGroupId) await loadGroupDetail(selectedGroupId, 'detail');
      if (auctionGroupId) await loadGroupDetail(Number(auctionGroupId), 'auction');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Reversal failed');
    } finally {
      setReversing(false);
    }
  };

  const handleBidPayout = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payoutMonth) return;
    setPayoutSaving(true);
    try {
      await api.post(`/api/bid-chit/auctions/${payoutMonth.id}/payout`, {
        payoutDate,
        paymentMethod: payoutMethod,
        transactionRef: payoutRef || null,
      });
      setPayoutMonth(null);
      if (selectedGroupId) await loadGroupDetail(selectedGroupId, 'detail');
      if (auctionGroupId) await loadGroupDetail(Number(auctionGroupId), 'auction');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Payout failed');
    } finally {
      setPayoutSaving(false);
    }
  };

  const exportAuctionReport = (group: BidGroupRow, months: BidMonthRow[]) => {
    const finalized = months.filter((m) => m.status === 'FINALIZED');
    downloadReportPdf({
      title: `Bid Chit Auction Report — ${group.group_name}`,
      companyName: 'ChitFlow Financial Services Pvt. Ltd.',
      companyAddress: `${group.group_code} · ${group.scheme_name} · ${group.member_count} Members`,
      filterSummary: `Rounding: ${group.rounding_policy} | Commission: 3%`,
      columns: ['Month', 'Date', 'Type', 'Winner', 'Applied Bid', 'Payout', 'Commission', 'Dividend/Member', 'Installment'],
      rows: finalized.map((m) => [
        `M${m.month_number}`,
        m.auction_date || m.due_date,
        m.is_reserved ? 'Reserved' : 'Auction',
        m.winner_customer_name || (m.is_reserved ? 'Company Reserved' : 'Pending Recipient'),
        formatINR(m.applied_bid_paise),
        formatINR(m.payout_paise),
        formatINR(m.commission_paise),
        formatINR(m.individual_dividend_paise),
        formatINR(m.installment_paise),
      ]),
      summaryItems: [
        { label: 'Finalized Months', value: String(finalized.length) },
        { label: 'Total Commission', value: formatINR(finalized.reduce((s, m) => s + m.commission_paise, 0)) },
        { label: 'Total Payouts', value: formatINR(finalized.reduce((s, m) => s + m.payout_paise, 0)) },
      ],
      filename: `Auction-Report-${group.group_code}`,
    });
  };

  if (loading) return <LoadingState label="Loading Bid Chit schemes and groups..." />;
  if (error) return <ErrorBanner message={error} onRetry={loadAll} />;

  // Group Detail View
  if (selectedGroupId && groupDetail) {
    const { group, members, months } = groupDetail;
    return (
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              setSelectedGroupId(null);
              setGroupDetail(null);
            }}
          >
            ← Back to Bid Chit Groups
          </Button>
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="secondary"
              icon={<Download className="w-3.5 h-3.5" />}
              onClick={() => exportAuctionReport(group, months)}
            >
              Auction Report PDF
            </Button>
            {hasPermission('bid_chit.manage') && (
              <Button
                size="sm"
                icon={<UserPlus className="w-3.5 h-3.5" />}
                onClick={() => {
                  setAddMemberCustomerId(customers[0] ? String(customers[0].id) : '');
                  setAddMemberError(null);
                  setAddMemberOpen(true);
                }}
              >
                Add Member ({members.length}/{group.member_count})
              </Button>
            )}
          </div>
        </div>

        <Card>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
            <div>
              <div className="text-[#758195]">Group</div>
              <div className="font-bold text-sm text-[#182230] mt-0.5">{group.group_name}</div>
              <div className="text-[11px] text-[#758195]">{group.group_code} · {group.scheme_name}</div>
            </div>
            <div>
              <div className="text-[#758195]">Chit Value & Base Installment</div>
              <div className="font-bold text-sm text-[#14243A] mt-0.5">
                <CurrencyText paise={group.chit_value_paise} />
              </div>
              <div className="text-[11px] text-[#758195]">
                Base: <CurrencyText paise={group.base_installment_paise} /> / mo · {group.duration_months}m
              </div>
            </div>
            <div>
              <div className="text-[#758195]">Configurable Rules</div>
              <div className="font-medium mt-0.5">
                Divisor: <strong>{group.member_count}</strong> · Rounding: <strong>{group.rounding_policy}</strong>
              </div>
              <div className="text-[11px] text-[#758195]">
                Winner Dividend: {group.winner_receives_dividend ? 'Yes' : 'No'} · Max Bid: {group.max_bid_bps / 100}%
              </div>
            </div>
            <div>
              <div className="text-[#758195]">Enrolled / Finalized</div>
              <div className="font-bold text-sm text-[#16865C] mt-0.5">
                {members.length} / {group.member_count} Members
              </div>
              <div className="text-[11px] text-[#758195]">
                {months.filter((m) => m.status === 'FINALIZED').length} of {group.duration_months} months finalized
              </div>
            </div>
          </div>
        </Card>

        <Card title="Monthly Auction & Reserved Schedule" noPadding>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[#758195] text-[11px] uppercase">
                <tr>
                  <th className="px-4 py-2.5">Month</th>
                  <th className="px-4 py-2.5">Due Date</th>
                  <th className="px-4 py-2.5">Winner</th>
                  <th className="px-4 py-2.5 text-right">Bid</th>
                  <th className="px-4 py-2.5 text-right">Payout</th>
                  <th className="px-4 py-2.5 text-right">Commission (3%)</th>
                  <th className="px-4 py-2.5 text-right">Dividend / Member</th>
                  <th className="px-4 py-2.5 text-right">Installment</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] tabular-nums">
                {months.map((m) => (
                  <tr key={m.id} className={m.is_reserved ? 'bg-[#F8FAFC]' : ''}>
                    <td className="px-4 py-2.5 font-semibold">
                      Month {m.month_number}
                      {m.is_reserved ? (
                        <Badge tone="navy" className="ml-1.5">
                          Reserved
                        </Badge>
                      ) : null}
                    </td>
                    <td className="px-4 py-2.5">{m.due_date}</td>
                    <td className="px-4 py-2.5">
                      {m.is_reserved
                        ? 'Company Reserved'
                        : m.winner_customer_name || <span className="text-[#758195]">—</span>}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      {m.status === 'FINALIZED' ? <CurrencyText paise={m.applied_bid_paise} /> : '—'}
                    </td>
                    <td className="px-4 py-2.5 text-right font-semibold text-[#16865C]">
                      {m.status === 'FINALIZED' && m.payout_paise > 0 ? (
                        <CurrencyText paise={m.payout_paise} />
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      {m.status === 'FINALIZED' ? <CurrencyText paise={m.commission_paise} /> : '—'}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      {m.status === 'FINALIZED' ? (
                        <CurrencyText paise={m.individual_dividend_paise} />
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-right font-bold">
                      <CurrencyText paise={m.installment_paise} />
                    </td>
                    <td className="px-4 py-2.5">{statusBadge(m.status)}</td>
                    <td className="px-4 py-2.5 text-right space-x-1">
                      {m.status === 'PENDING' && (
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => {
                            setSelectedGroupId(null);
                            setAuctionGroupId(String(group.id));
                            setAuctionMonth(m.month_number);
                            setTab('auctions');
                          }}
                        >
                          Process
                        </Button>
                      )}
                      {m.status === 'FINALIZED' &&
                        !m.is_reserved &&
                        m.winner_customer_id &&
                        !m.payout_record_id &&
                        hasPermission('payouts.manage') && (
                          <Button
                            size="sm"
                            icon={<Wallet className="w-3 h-3" />}
                            onClick={() => setPayoutMonth(m)}
                          >
                            Payout
                          </Button>
                        )}
                      {m.payout_code && <Badge tone="success">{m.payout_code}</Badge>}
                      {m.status === 'FINALIZED' && hasPermission('payments.reverse') && !m.payout_record_id && (
                        <Button
                          size="sm"
                          variant="ghost"
                          title="Controlled Reversal"
                          onClick={() => {
                            setReverseMonthId(m.id);
                            setReverseReason('');
                          }}
                        >
                          <RotateCcw className="w-3.5 h-3.5 text-[#D94B4B]" />
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>

        <Card title="Enrolled Group Members" noPadding>
          <div className="p-4">
            <DataTable
              rows={members}
              keyExtractor={(r) => r.id}
              columns={[
                { key: 'slot', header: 'Slot #', render: (r) => `#${r.slot_number}` },
                { key: 'code', header: 'Member ID', render: (r) => r.membership_code },
                { key: 'name', header: 'Customer', render: (r) => r.customer_name },
                {
                  key: 'won',
                  header: 'Auction Status',
                  render: (r) =>
                    r.has_won ? <Badge tone="success">Won Month {r.won_month}</Badge> : <Badge>Eligible</Badge>,
                },
                {
                  key: 'paid',
                  header: 'Paid',
                  align: 'right',
                  render: (r) => <CurrencyText paise={r.total_paid_paise} className="text-[#16865C]" />,
                },
                {
                  key: 'out',
                  header: 'Outstanding',
                  align: 'right',
                  render: (r) => <CurrencyText paise={r.outstanding_paise} className="text-[#D94B4B]" />,
                },
              ]}
              emptyTitle="No members enrolled yet"
            />
          </div>
        </Card>

        {/* Add Member Modal */}
        <Modal open={addMemberOpen} onClose={() => setAddMemberOpen(false)} title="Enroll Member in Bid Group" size="sm">
          <form onSubmit={handleAddMember} className="space-y-4">
            {addMemberError && <ErrorBanner message={addMemberError} />}
            <SelectField
              label="Customer"
              required
              value={addMemberCustomerId}
              onChange={(e) => setAddMemberCustomerId(e.target.value)}
            >
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.full_name} ({c.customer_code})
                </option>
              ))}
            </SelectField>
            <InputField
              label="Enrollment Date"
              type="date"
              required
              value={addMemberDate}
              onChange={(e) => setAddMemberDate(e.target.value)}
            />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setAddMemberOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" loading={addMemberSaving}>
                Add Member
              </Button>
            </div>
          </form>
        </Modal>

        {/* Payout Modal */}
        <Modal
          open={Boolean(payoutMonth)}
          onClose={() => setPayoutMonth(null)}
          title={`Disburse Bid Payout — Month ${payoutMonth?.month_number}`}
          size="sm"
        >
          <form onSubmit={handleBidPayout} className="space-y-3.5">
            <div className="p-3 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-xs space-y-1">
              <div className="flex justify-between">
                <span className="text-[#758195]">Winner:</span>
                <span className="font-semibold">{payoutMonth?.winner_customer_name}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#758195]">Payout Amount:</span>
                <span className="font-bold text-[#16865C]">
                  {payoutMonth && <CurrencyText paise={payoutMonth.payout_paise} />}
                </span>
              </div>
            </div>
            <InputField label="Payout Date" type="date" required value={payoutDate} onChange={(e) => setPayoutDate(e.target.value)} />
            <SelectField label="Method" value={payoutMethod} onChange={(e) => setPayoutMethod(e.target.value as typeof payoutMethod)}>
              <option value="BANK_TRANSFER">Bank Transfer</option>
              <option value="UPI">UPI</option>
              <option value="CHEQUE">Cheque</option>
              <option value="CASH">Cash</option>
            </SelectField>
            <InputField label="Transaction Ref" value={payoutRef} onChange={(e) => setPayoutRef(e.target.value)} />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setPayoutMonth(null)}>Cancel</Button>
              <Button type="submit" loading={payoutSaving}>Confirm Payout</Button>
            </div>
          </form>
        </Modal>

        {/* Controlled Reversal Modal */}
        <Modal
          open={Boolean(reverseMonthId)}
          onClose={() => setReverseMonthId(null)}
          title="Controlled Auction Reversal"
          subtitle="Reversals are permanently logged in the audit trail."
          size="sm"
        >
          <form onSubmit={handleReverseMonth} className="space-y-3.5">
            <InputField
              label="Mandatory Reversal Reason"
              required
              minLength={5}
              value={reverseReason}
              onChange={(e) => setReverseReason(e.target.value)}
              placeholder="Explain why this finalized snapshot must be reversed"
            />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setReverseMonthId(null)}>Cancel</Button>
              <Button type="submit" variant="danger" loading={reversing}>Reverse Finalization</Button>
            </div>
          </form>
        </Modal>
      </div>
    );
  }

  const currentAuctionMonthObj = auctionDetail?.months.find((m) => m.month_number === auctionMonth);
  const eligibleMembers = auctionDetail
    ? auctionDetail.members.filter((m) => auctionDetail.group.allow_duplicate_winners || !m.has_won)
    : [];

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-[#182230]">
            {tab === 'auctions' ? 'Bid Chit Auction Workbench' : 'Bid Chit Schemes & Groups'}
          </h2>
          <p className="text-xs text-[#758195]">
            3% commission, Month 2 & final month company-reserved override, configurable divisor & rounding.
          </p>
        </div>
        {hasPermission('bid_chit.manage') && (
          <Button
            size="sm"
            icon={<Plus className="w-4 h-4" />}
            onClick={() => {
              setCreateError(null);
              setCreateForm({
                groupName: '',
                schemeId: schemes[0] ? String(schemes[0].id) : '',
                memberCount: 20,
                roundingPolicy: 'FLOOR',
                winnerReceivesDividend: true,
                allowDuplicateWinners: false,
                maxBidBps: 4500,
                startDate: new Date().toISOString().slice(0, 10),
              });
              setCreateOpen(true);
            }}
          >
            New Bid Group
          </Button>
        )}
      </div>

      {/* 4 Scheme Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {schemes.map((s) => (
          <div key={s.id} className="bg-white border border-[#E2E8F0] rounded-lg p-4 shadow-card">
            <div className="flex items-center justify-between">
              <Badge tone={s.bid_method === 'STANDARDIZED' ? 'info' : 'navy'}>
                {s.bid_method === 'STANDARDIZED' ? 'Standardized' : 'Live Auction'}
              </Badge>
              <span className="text-[11px] text-[#758195]">{s.duration_months} Months</span>
            </div>
            <div className="text-lg font-bold text-[#182230] mt-2 tabular-nums">
              <CurrencyText paise={s.chit_value_paise} />
            </div>
            <div className="mt-2 pt-2 border-t border-[#F1F5F9] text-xs space-y-1">
              <div className="flex justify-between">
                <span className="text-[#758195]">Base Installment</span>
                <span className="font-semibold"><CurrencyText paise={s.base_installment_paise} /></span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#758195]">Reserved Months</span>
                <span className="font-medium text-[#14243A]">2 & {s.duration_months}</span>
              </div>
            </div>
          </div>
        ))}
      </div>

      <Card noPadding>
        <div className="px-4 pt-2">
          <Tabs
            active={tab}
            onChange={setTab}
            tabs={[
              { id: 'groups', label: 'Bid Chit Groups', count: groups.length },
              { id: 'auctions', label: 'Auction & Monthly Finalization' },
              { id: 'standard', label: 'Standardized ₹1L Schedule', count: stdSchedule.length },
            ]}
          />
        </div>

        <div className="p-4">
          {tab === 'groups' && (
            <DataTable
              rows={groups}
              keyExtractor={(r) => r.id}
              onRowClick={(r) => setSelectedGroupId(r.id)}
              columns={[
                { key: 'code', header: 'Code', render: (r) => <span className="font-semibold">{r.group_code}</span> },
                {
                  key: 'name',
                  header: 'Group Name',
                  render: (r) => (
                    <div>
                      <div className="font-semibold text-[#182230]">{r.group_name}</div>
                      <div className="text-[11px] text-[#758195]">{r.scheme_name}</div>
                    </div>
                  ),
                },
                {
                  key: 'method',
                  header: 'Method',
                  render: (r) => (
                    <Badge tone={r.bid_method === 'STANDARDIZED' ? 'info' : 'navy'}>
                      {r.bid_method}
                    </Badge>
                  ),
                },
                {
                  key: 'members',
                  header: 'Members',
                  align: 'center',
                  render: (r) => `${r.enrolled_members} / ${r.member_count}`,
                },
                {
                  key: 'progress',
                  header: 'Finalized',
                  align: 'center',
                  render: (r) => `${r.finalized_months} / ${r.duration_months}`,
                },
                { key: 'status', header: 'Status', render: (r) => statusBadge(r.status) },
                {
                  key: 'act',
                  header: 'Action',
                  align: 'right',
                  render: (r) => (
                    <Button
                      size="sm"
                      variant="secondary"
                      icon={<Eye className="w-3.5 h-3.5" />}
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedGroupId(r.id);
                      }}
                    >
                      Manage
                    </Button>
                  ),
                },
              ]}
              emptyTitle="No Bid Chit groups created"
              emptyDescription="Create a Bid Chit group to run standardized or live monthly auctions."
            />
          )}

          {tab === 'auctions' && (
            <div className="space-y-5">
              {groups.length === 0 ? (
                <p className="text-xs text-[#758195] py-6 text-center">
                  Create a Bid Chit group first before running an auction.
                </p>
              ) : (
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                  {/* Left: Auction Inputs */}
                  <div className="lg:col-span-5 space-y-4">
                    <SelectField
                      label="Select Bid Chit Group"
                      value={auctionGroupId}
                      onChange={(e) => {
                        setAuctionGroupId(e.target.value);
                        setAuctionMonth(1);
                        setAuctionWinnerMemberId('');
                        setFinalizeMsg(null);
                      }}
                    >
                      {groups.map((g) => (
                        <option key={g.id} value={g.id}>
                          {g.group_name} ({g.scheme_code})
                        </option>
                      ))}
                    </SelectField>

                    {auctionDetail && (
                      <>
                        <div className="grid grid-cols-2 gap-3">
                          <SelectField
                            label="Auction Month"
                            value={auctionMonth}
                            onChange={(e) => {
                              setAuctionMonth(Number(e.target.value));
                              setFinalizeMsg(null);
                            }}
                          >
                            {auctionDetail.months.map((m) => (
                              <option key={m.id} value={m.month_number}>
                                Month {m.month_number} {m.is_reserved ? '(Reserved)' : ''} — {m.status}
                              </option>
                            ))}
                          </SelectField>
                          <InputField
                            label="Auction / Closure Date"
                            type="date"
                            value={auctionDate}
                            onChange={(e) => setAuctionDate(e.target.value)}
                          />
                        </div>

                        {currentAuctionMonthObj?.status === 'FINALIZED' ? (
                          <div className="p-3.5 rounded-lg bg-[#16865C]/10 border border-[#16865C]/30 text-xs text-[#16865C] flex items-center gap-2">
                            <Lock className="w-4 h-4 shrink-0" />
                            <span>
                              Month {auctionMonth} is already finalized with an immutable calculation snapshot.
                            </span>
                          </div>
                        ) : (
                          <>
                            {previewCalc?.isReserved ? (
                              <div className="p-3.5 rounded-lg bg-[#14243A]/8 border border-[#14243A]/20 text-xs text-[#14243A] space-y-1">
                                <div className="font-semibold flex items-center gap-1.5">
                                  <AlertTriangle className="w-4 h-4 text-[#D99A28]" />
                                  Company-Reserved Month Override Active
                                </div>
                                <p className="text-[#475569]">{previewCalc.ruleApplied}</p>
                              </div>
                            ) : (
                              <>
                                {auctionDetail.group.bid_method === 'LIVE_AUCTION' ? (
                                  <InputField
                                    label="Winning Highest Bid (INR)"
                                    type="number"
                                    min="1000"
                                    step="100"
                                    required
                                    value={auctionBidRupees}
                                    onChange={(e) => setAuctionBidRupees(e.target.value)}
                                    hint={`Max configurable bid: ${auctionDetail.group.max_bid_bps / 100}% of chit value`}
                                  />
                                ) : (
                                  <div className="p-3 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-xs">
                                    Standardized ₹1 Lakh Schedule automatically supplies the Month{' '}
                                    {auctionMonth} bid. No live auction entry needed.
                                  </div>
                                )}

                                <SelectField
                                  label={
                                    auctionDetail.group.bid_method === 'STANDARDIZED'
                                      ? 'Recipient Member (Optional / Configurable)'
                                      : 'Select Winning Member'
                                  }
                                  required={auctionDetail.group.bid_method === 'LIVE_AUCTION'}
                                  value={auctionWinnerMemberId}
                                  onChange={(e) => setAuctionWinnerMemberId(e.target.value)}
                                >
                                  <option value="">-- Select Eligible Member ({eligibleMembers.length}) --</option>
                                  {eligibleMembers.map((m) => (
                                    <option key={m.id} value={m.id}>
                                      Slot #{m.slot_number} — {m.customer_name} ({m.customer_code})
                                    </option>
                                  ))}
                                </SelectField>
                              </>
                            )}

                            {previewError && <ErrorBanner message={previewError} />}
                            {finalizeMsg && (
                              <div className="p-3 rounded-lg bg-[#16865C]/10 border border-[#16865C]/30 text-xs text-[#16865C] font-medium">
                                {finalizeMsg}
                              </div>
                            )}

                            {hasPermission('bid_chit.auction') && (
                              <Button
                                className="w-full"
                                icon={<Gavel className="w-4 h-4" />}
                                loading={finalizing}
                                disabled={Boolean(previewError) || !previewCalc}
                                onClick={handleFinalizeAuction}
                              >
                                Confirm & Finalize Month {auctionMonth} Snapshot
                              </Button>
                            )}
                          </>
                        )}
                      </>
                    )}
                  </div>

                  {/* Right: Calculation Preview Card */}
                  <div className="lg:col-span-7">
                    <div className="bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg p-5 space-y-4">
                      <div className="flex items-center justify-between">
                        <div>
                          <h4 className="text-sm font-bold text-[#14243A]">
                            Real-Time Financial Calculation Preview
                          </h4>
                          <p className="text-[11px] text-[#758195]">
                            Server-verified integer paise formulas (Specification V1.1)
                          </p>
                        </div>
                        {previewCalc?.isReserved ? (
                          <Badge tone="navy">COMPANY RESERVED</Badge>
                        ) : (
                          <Badge tone="info">NON-RESERVED MONTH</Badge>
                        )}
                      </div>

                      {previewCalc ? (
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                          <div className="bg-white p-3 rounded-lg border border-[#E2E8F0]">
                            <div className="text-[#758195]">Applicable Bid</div>
                            <div className="text-base font-bold text-[#182230] mt-1 tabular-nums">
                              <CurrencyText paise={previewCalc.appliedBidPaise} />
                            </div>
                          </div>
                          <div className="bg-white p-3 rounded-lg border border-[#E2E8F0]">
                            <div className="text-[#758195]">Winner Payout</div>
                            <div className="text-base font-bold text-[#16865C] mt-1 tabular-nums">
                              <CurrencyText paise={previewCalc.payoutPaise} />
                            </div>
                          </div>
                          <div className="bg-white p-3 rounded-lg border border-[#E2E8F0]">
                            <div className="text-[#758195]">Commission (3%)</div>
                            <div className="text-base font-bold text-[#14243A] mt-1 tabular-nums">
                              <CurrencyText paise={previewCalc.commissionPaise} />
                            </div>
                          </div>
                          <div className="bg-white p-3 rounded-lg border border-[#E2E8F0]">
                            <div className="text-[#758195]">Dividend Pool</div>
                            <div className="text-base font-bold text-[#244A73] mt-1 tabular-nums">
                              <CurrencyText paise={previewCalc.dividendPoolPaise} />
                            </div>
                          </div>
                          <div className="bg-white p-3 rounded-lg border border-[#E2E8F0]">
                            <div className="text-[#758195]">
                              Dividend / Member (÷{previewCalc.memberCount})
                            </div>
                            <div className="text-base font-bold text-[#3676B8] mt-1 tabular-nums">
                              <CurrencyText paise={previewCalc.individualDividendPaise} />
                            </div>
                          </div>
                          <div className="bg-[#14243A] p-3 rounded-lg text-white">
                            <div className="text-white/75">Monthly Installment</div>
                            <div className="text-base font-bold mt-1 tabular-nums">
                              <CurrencyText paise={previewCalc.installmentPaise} />
                            </div>
                          </div>
                        </div>
                      ) : (
                        <div className="py-10 text-center text-xs text-[#758195]">
                          Enter valid bid parameters to preview calculations.
                        </div>
                      )}

                      {auctionDetail && (
                        <div className="flex items-center justify-between pt-2 border-t border-[#E2E8F0] text-xs text-[#758195]">
                          <span>
                            Rounding Policy: <strong>{auctionDetail.group.rounding_policy}</strong>
                          </span>
                          <Button
                            size="sm"
                            variant="secondary"
                            icon={<Download className="w-3.5 h-3.5" />}
                            onClick={() => exportAuctionReport(auctionDetail.group, auctionDetail.months)}
                          >
                            Export Auction Report
                          </Button>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === 'standard' && (
            <div className="space-y-3">
              <div className="p-3 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-xs text-[#475569]">
                <strong>Rule Note:</strong> Commission is ₹3,000 (3%). Month 2 and Month 10 are company-reserved and charge the full ₹10,000 base installment. Month 10 displays ₹4,000 reference bid in the source table, which is ignored.
              </div>
              <div className="overflow-x-auto border border-[#E2E8F0] rounded-lg">
                <table className="w-full text-xs text-left">
                  <thead className="bg-[#14243A] text-white">
                    <tr>
                      <th className="px-4 py-2.5">Month</th>
                      <th className="px-4 py-2.5 text-right">Standard Bid</th>
                      <th className="px-4 py-2.5">Processing Rule</th>
                      <th className="px-4 py-2.5 text-right">Dividend Pool (₹)</th>
                      <th className="px-4 py-2.5 text-right">Div / Member (20)</th>
                      <th className="px-4 py-2.5 text-right">Member Installment</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0] tabular-nums">
                    {stdSchedule.map((row) => {
                      const pool = !row.isReserved && row.standardBidPaise ? row.standardBidPaise - 300000 : 0;
                      const divMember = !row.isReserved ? Math.floor(pool / 20) : 0;
                      const inst = 1000000 - divMember;
                      return (
                        <tr key={row.monthNumber} className={row.isReserved ? 'bg-[#F8FAFC] font-medium' : ''}>
                          <td className="px-4 py-2.5 font-semibold">Month {row.monthNumber}</td>
                          <td className="px-4 py-2.5 text-right">
                            {row.standardBidPaise !== null ? (
                              <>
                                <CurrencyText paise={row.standardBidPaise} />
                                {row.isReserved && <span className="text-[10px] text-[#758195] ml-1">(Ignored)</span>}
                              </>
                            ) : (
                              'Not applicable'
                            )}
                          </td>
                          <td className="px-4 py-2.5">
                            {row.isReserved ? <Badge tone="navy">Company Reserved</Badge> : <Badge tone="info">Standard Calculation</Badge>}
                          </td>
                          <td className="px-4 py-2.5 text-right">
                            {row.isReserved ? '—' : <CurrencyText paise={pool} />}
                          </td>
                          <td className="px-4 py-2.5 text-right">
                            {row.isReserved ? '—' : <CurrencyText paise={divMember} />}
                          </td>
                          <td className="px-4 py-2.5 text-right font-bold text-[#14243A]">
                            <CurrencyText paise={inst} />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </Card>

      {/* Create Bid Group Modal */}
      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Create Bid Chit Group" size="md">
        <form onSubmit={handleCreateGroup} className="space-y-4">
          {createError && <ErrorBanner message={createError} />}
          <InputField
            label="Group Name"
            required
            value={createForm.groupName}
            onChange={(e) => setCreateForm({ ...createForm, groupName: e.target.value })}
            placeholder="e.g. Bid 3L Evening Group"
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <SelectField
              label="Bid Scheme"
              value={createForm.schemeId}
              onChange={(e) => setCreateForm({ ...createForm, schemeId: e.target.value })}
            >
              {schemes.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.duration_months}m)
                </option>
              ))}
            </SelectField>
            <InputField
              label="Start Date (Month 1)"
              type="date"
              required
              value={createForm.startDate}
              onChange={(e) => setCreateForm({ ...createForm, startDate: e.target.value })}
            />
            <InputField
              label="Member Count / Dividend Divisor"
              type="number"
              min="2"
              max="100"
              required
              value={createForm.memberCount}
              onChange={(e) => setCreateForm({ ...createForm, memberCount: Number(e.target.value) })}
              hint="Default 20 (configurable pending client confirmation)"
            />
            <SelectField
              label="Dividend Rounding Policy"
              value={createForm.roundingPolicy}
              onChange={(e) =>
                setCreateForm({
                  ...createForm,
                  roundingPolicy: e.target.value as 'FLOOR' | 'ROUND_HALF_UP' | 'CEIL',
                })
              }
            >
              <option value="FLOOR">Floor (Truncate fractional paise)</option>
              <option value="ROUND_HALF_UP">Round Half Up</option>
              <option value="CEIL">Ceiling</option>
            </SelectField>
          </div>
          <div className="space-y-2 text-xs">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={createForm.winnerReceivesDividend}
                onChange={(e) =>
                  setCreateForm({ ...createForm, winnerReceivesDividend: e.target.checked })
                }
              />
              <span>Winning member also receives monthly dividend reduction</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={createForm.allowDuplicateWinners}
                onChange={(e) =>
                  setCreateForm({ ...createForm, allowDuplicateWinners: e.target.checked })
                }
              />
              <span>Allow same member to win multiple auctions in this group</span>
            </label>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={createSaving}>
              Create Bid Group
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
