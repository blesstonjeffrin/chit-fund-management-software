import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Clock,
  CreditCard,
  Database,
  FileCheck2,
  FileWarning,
  IndianRupee,
  Layers,
  ShieldAlert,
  ShieldCheck,
  TrendingUp,
  Users,
  Wallet,
} from 'lucide-react';
import { kycStatusBadge } from '@/components/kyc/CustomerKycSection';
import { api } from '@/lib/api';
import {
  Badge,
  Button,
  Card,
  CurrencyText,
  ErrorBanner,
  LoadingState,
  statusBadge,
} from '@/components/ui/Primitives';
import {
  MonthlyCollectionChart,
  MonthlyPayoutChart,
  PaymentStatusChart,
} from '@/components/ui/Charts';
import type { NavRoute } from '@/components/layout/AppShell';
import { useAuth } from '@/context/AuthContext';

interface DashboardSummary {
  metrics: {
    totalCustomers: number;
    activeChitGroups: number;
    activeFixedGroups: number;
    activeBidGroups: number;
    totalCollectionPaise: number;
    totalOutstandingPaise: number;
    totalPayoutsPaise: number;
    pendingPaymentsCount: number;
  };
  charts: {
    monthlyCollection: Array<{
      month: string;
      fixed_paise: number;
      bid_paise: number;
      total_paise: number;
    }>;
    monthlyPayouts: Array<{ month: string; total_paise: number }>;
    paymentStatusDistribution: Array<{ status: string; count: number; total_paise: number }>;
    chitComparison: {
      fixed: { members: number; collectedPaise: number; groups: number };
      bid: { members: number; collectedPaise: number; groups: number };
    };
  };
  lists: {
    recentPayments: Array<{
      id: number;
      payment_code: string;
      chit_category: string;
      month_number: number;
      amount_paise: number;
      payment_method: string;
      payment_status: string;
      payment_date: string;
      customer_name: string;
      is_demo: number;
    }>;
    upcomingPayouts: Array<{
      id: number;
      membership_code: string;
      series_code: string;
      withdrawal_month: number;
      payout_amount_paise: number;
      customer_name: string;
      group_name: string;
      expected_payout_date: string;
    }>;
    recentCustomers: Array<{
      id: number;
      customer_code: string;
      full_name: string;
      mobile: string;
      registration_date: string;
      status: string;
    }>;
    pendingPaymentAlerts: Array<{
      chit_category: string;
      due_id: number;
      month_number: number;
      due_date: string;
      balance_paise: number;
      status: string;
      customer_name: string;
      group_name: string;
    }>;
    recentActivities: Array<{
      id: number;
      username: string;
      action: string;
      entity_type: string;
      created_at: string;
    }>;
  };
  kyc?: {
    summary: {
      verifiedCount: number;
      pendingVerificationCount: number;
      rejectedDocumentsCount: number;
      incompleteCount: number;
    };
    queue: Array<{
      customer_id: number;
      customer_code: string;
      customer_name: string;
      kyc_status: string;
      submitted_date: string;
      document_count: number;
      approved_count: number;
      rejected_count: number;
      document_types: string;
    }>;
  };
  hasDemoData: boolean;
}

export function DashboardPage({
  onNavigate,
  onOpenCustomerKyc,
  onDemoStateChange,
}: {
  onNavigate: (route: NavRoute) => void;
  onOpenCustomerKyc?: (customerId: number) => void;
  onDemoStateChange?: (hasDemo: boolean) => void;
}) {
  const { hasPermission } = useAuth();
  const [data, setData] = useState<DashboardSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [seeding, setSeeding] = useState(false);
  const [kycFilter, setKycFilter] = useState<'ALL' | 'PENDING' | 'UNDER_REVIEW' | 'APPROVED' | 'REJECTED'>('ALL');
  const [kycQueueRows, setKycQueueRows] = useState<NonNullable<DashboardSummary['kyc']>['queue']>([]);

  const loadSummary = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<DashboardSummary>('/api/dashboard/summary');
      setData(res);
      setKycQueueRows(res.kyc?.queue || []);
      onDemoStateChange?.(res.hasDemoData);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load dashboard');
    } finally {
      setLoading(false);
    }
  }, [onDemoStateChange]);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary]);

  const handleKycFilterChange = async (next: typeof kycFilter) => {
    setKycFilter(next);
    try {
      const res = await api.get<{ queue: NonNullable<DashboardSummary['kyc']>['queue'] }>(
        `/api/kyc/queue?status=${next}`,
      );
      setKycQueueRows(res.queue);
    } catch {
      // Keep current rows if filter query fails
    }
  };

  const handleLoadDemo = async () => {
    setSeeding(true);
    try {
      await api.post('/api/admin/demo-data/seed');
      await loadSummary();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to seed demo data');
    } finally {
      setSeeding(false);
    }
  };

  if (loading) return <LoadingState label="Loading financial dashboard..." />;
  if (error || !data) return <ErrorBanner message={error || 'Unable to load'} onRetry={loadSummary} />;

  const { metrics, charts, lists } = data;
  const isEmptyDatabase =
    metrics.totalCustomers === 0 &&
    metrics.activeChitGroups === 0 &&
    metrics.totalCollectionPaise === 0;

  const summaryCards = [
    {
      label: 'Total Customers',
      value: String(metrics.totalCustomers),
      sub: 'Active & registered members',
      icon: Users,
      accent: 'text-[#244A73] bg-[#244A73]/10',
      route: 'customers' as NavRoute,
    },
    {
      label: 'Active Chit Groups',
      value: String(metrics.activeChitGroups),
      sub: `${metrics.activeFixedGroups} Fixed · ${metrics.activeBidGroups} Bid`,
      icon: Layers,
      accent: 'text-[#3676B8] bg-[#3676B8]/10',
      route: 'fixed-chit' as NavRoute,
    },
    {
      label: 'Total Collection',
      value: <CurrencyText paise={metrics.totalCollectionPaise} />,
      sub: 'Completed installment inflows',
      icon: IndianRupee,
      accent: 'text-[#16865C] bg-[#16865C]/10',
      route: 'payments' as NavRoute,
    },
    {
      label: 'Total Outstanding',
      value: <CurrencyText paise={metrics.totalOutstandingPaise} />,
      sub: 'Open & overdue member dues',
      icon: Clock,
      accent: 'text-[#D99A28] bg-[#D99A28]/12',
      route: 'payments' as NavRoute,
    },
    {
      label: 'Total Payouts',
      value: <CurrencyText paise={metrics.totalPayoutsPaise} />,
      sub: 'Disbursed to winning members',
      icon: Wallet,
      accent: 'text-[#14243A] bg-[#14243A]/10',
      route: 'reports' as NavRoute,
    },
    {
      label: 'Pending Payments',
      value: String(metrics.pendingPaymentsCount),
      sub: 'Installment dues awaiting payment',
      icon: CreditCard,
      accent: 'text-[#D94B4B] bg-[#D94B4B]/10',
      route: 'payments' as NavRoute,
    },
  ];

  return (
    <div className="space-y-6">
      {isEmptyDatabase && (
        <div className="bg-white border border-[#CBD5E1] rounded-lg p-5 shadow-card flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold text-[#182230]">
              Clean Production Database Ready
            </h2>
            <p className="text-xs text-[#758195] mt-1">
              All dashboard figures are calculated live from database records. Start adding customers and chit groups, or load clearly-labeled sample demo data to evaluate workflows.
            </p>
          </div>
          <div className="flex items-center gap-2.5 shrink-0">
            <Button variant="secondary" size="sm" onClick={() => onNavigate('customers')}>
              Add First Customer
            </Button>
            {hasPermission('settings.manage') && (
              <Button
                size="sm"
                icon={<Database className="w-3.5 h-3.5" />}
                onClick={handleLoadDemo}
                loading={seeding}
              >
                Load Sample Demo Data
              </Button>
            )}
          </div>
        </div>
      )}

      {/* 6 Summary KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
        {summaryCards.map((card) => {
          const Icon = card.icon;
          return (
            <div
              key={card.label}
              onClick={() => onNavigate(card.route)}
              className="bg-white border border-[#E2E8F0] rounded-lg p-4 shadow-card hover:shadow-card-hover transition-all cursor-pointer flex items-start justify-between gap-3"
            >
              <div>
                <p className="text-xs font-medium text-[#758195]">{card.label}</p>
                <div className="text-xl font-bold text-[#182230] mt-1.5 tabular-nums">
                  {card.value}
                </div>
                <p className="text-[11px] text-[#758195] mt-1">{card.sub}</p>
              </div>
              <div className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 ${card.accent}`}>
                <Icon className="w-5 h-5" />
              </div>
            </div>
          );
        })}
      </div>

      {/* KYC & Document Verification Summary Cards */}
      {data.kyc && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <div className="bg-white border border-[#E2E8F0] rounded-lg p-4 shadow-card flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-medium text-[#758195]">Total KYC Verified</p>
                <div className="text-xl font-bold text-[#16865C] mt-1.5 tabular-nums">
                  {data.kyc.summary.verifiedCount}
                </div>
                <p className="text-[11px] text-[#758195] mt-1">All required documents approved</p>
              </div>
              <div className="w-9 h-9 rounded-lg bg-[#16865C]/10 text-[#16865C] flex items-center justify-center shrink-0">
                <ShieldCheck className="w-4 h-4" />
              </div>
            </div>

            <div className="bg-white border border-[#E2E8F0] rounded-lg p-4 shadow-card flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-medium text-[#758195]">KYC Pending Verification</p>
                <div className="text-xl font-bold text-[#D99A28] mt-1.5 tabular-nums">
                  {data.kyc.summary.pendingVerificationCount}
                </div>
                <p className="text-[11px] text-[#758195] mt-1">Awaiting or under admin review</p>
              </div>
              <div className="w-9 h-9 rounded-lg bg-[#D99A28]/12 text-[#9A6700] flex items-center justify-center shrink-0">
                <FileCheck2 className="w-4 h-4" />
              </div>
            </div>

            <div className="bg-white border border-[#E2E8F0] rounded-lg p-4 shadow-card flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-medium text-[#758195]">Rejected Documents</p>
                <div className="text-xl font-bold text-[#D94B4B] mt-1.5 tabular-nums">
                  {data.kyc.summary.rejectedDocumentsCount}
                </div>
                <p className="text-[11px] text-[#758195] mt-1">Requiring customer re-upload</p>
              </div>
              <div className="w-9 h-9 rounded-lg bg-[#D94B4B]/10 text-[#D94B4B] flex items-center justify-center shrink-0">
                <ShieldAlert className="w-4 h-4" />
              </div>
            </div>

            <div className="bg-white border border-[#E2E8F0] rounded-lg p-4 shadow-card flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-medium text-[#758195]">Incomplete KYC</p>
                <div className="text-xl font-bold text-[#244A73] mt-1.5 tabular-nums">
                  {data.kyc.summary.incompleteCount}
                </div>
                <p className="text-[11px] text-[#758195] mt-1">Not submitted or missing documents</p>
              </div>
              <div className="w-9 h-9 rounded-lg bg-[#3676B8]/10 text-[#244A73] flex items-center justify-center shrink-0">
                <FileWarning className="w-4 h-4" />
              </div>
            </div>
          </div>

          <Card
            title="Customer KYC Verification Queue"
            subtitle="Review submitted identity documents and verify customer KYC status"
            action={
              <div className="flex flex-wrap items-center gap-1.5">
                {(['ALL', 'PENDING', 'UNDER_REVIEW', 'APPROVED', 'REJECTED'] as const).map((f) => (
                  <button
                    key={f}
                    onClick={() => void handleKycFilterChange(f)}
                    className={`px-2.5 py-1 text-[11px] font-semibold rounded-md border transition-colors cursor-pointer ${
                      kycFilter === f
                        ? 'bg-[#14243A] text-white border-[#14243A]'
                        : 'bg-white text-[#475569] border-[#CBD5E1] hover:bg-[#F8FAFC]'
                    }`}
                  >
                    {f === 'ALL' ? 'All' : f.replace(/_/g, ' ')}
                  </button>
                ))}
              </div>
            }
            noPadding
          >
            {kycQueueRows.length === 0 ? (
              <p className="p-5 text-xs text-[#758195]">
                No KYC submissions match the selected filter.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[#758195] text-[11px] uppercase">
                    <tr>
                      <th className="px-4 py-2.5">Customer Name</th>
                      <th className="px-4 py-2.5">Customer ID</th>
                      <th className="px-4 py-2.5">Submitted Date</th>
                      <th className="px-4 py-2.5">Documents</th>
                      <th className="px-4 py-2.5">Status</th>
                      <th className="px-4 py-2.5 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0]">
                    {kycQueueRows.map((row) => (
                      <tr key={row.customer_id} className="hover:bg-[#F8FAFC]">
                        <td className="px-4 py-2.5 font-semibold text-[#182230]">
                          {row.customer_name}
                        </td>
                        <td className="px-4 py-2.5 font-medium text-[#14243A]">
                          {row.customer_code}
                        </td>
                        <td className="px-4 py-2.5 text-[#758195]">
                          {row.submitted_date ? row.submitted_date.slice(0, 10) : '—'}
                        </td>
                        <td className="px-4 py-2.5">
                          <span className="font-medium">
                            {row.approved_count}/{row.document_count} approved
                          </span>
                          <div className="text-[10px] text-[#758195] truncate max-w-[220px]">
                            {row.document_types}
                          </div>
                        </td>
                        <td className="px-4 py-2.5">{kycStatusBadge(row.kyc_status)}</td>
                        <td className="px-4 py-2.5 text-right">
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => {
                              if (onOpenCustomerKyc) onOpenCustomerKyc(row.customer_id);
                              else onNavigate('customers');
                            }}
                          >
                            View Details
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      )}

      {/* 4 Charts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <Card
          title="Monthly Collection"
          subtitle="Completed Fixed Chit vs Bid Chit collections by month"
        >
          <MonthlyCollectionChart data={charts.monthlyCollection} />
        </Card>

        <Card
          title="Payment Status Distribution"
          subtitle="Breakdown of recorded payments by verification status"
        >
          <PaymentStatusChart data={charts.paymentStatusDistribution} />
        </Card>

        <Card
          title="Fixed Chit vs Bid Chit Overview"
          subtitle="Active memberships and collected totals across both chit models"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 py-2">
            <div className="p-4 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC]">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[#14243A]">Fixed Chit (A–D)</span>
                <Layers className="w-4 h-4 text-[#14243A]" />
              </div>
              <div className="text-lg font-bold text-[#182230] mt-2 tabular-nums">
                <CurrencyText paise={charts.chitComparison.fixed.collectedPaise} />
              </div>
              <div className="text-[11px] text-[#758195] mt-1">
                {charts.chitComparison.fixed.groups} active groups · {charts.chitComparison.fixed.members} active members
              </div>
            </div>

            <div className="p-4 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC]">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[#244A73]">Bid Chit (1L–4.8L)</span>
                <TrendingUp className="w-4 h-4 text-[#3676B8]" />
              </div>
              <div className="text-lg font-bold text-[#182230] mt-2 tabular-nums">
                <CurrencyText paise={charts.chitComparison.bid.collectedPaise} />
              </div>
              <div className="text-[11px] text-[#758195] mt-1">
                {charts.chitComparison.bid.groups} active groups · {charts.chitComparison.bid.members} active members
              </div>
            </div>
          </div>
        </Card>

        <Card title="Monthly Payout Trends" subtitle="Disbursements completed by month">
          <MonthlyPayoutChart data={charts.monthlyPayouts} />
        </Card>
      </div>

      {/* Operational Lists */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <Card
          title="Recent Payments"
          action={
            <Button variant="ghost" size="sm" onClick={() => onNavigate('payments')}>
              View all <ArrowUpRight className="w-3.5 h-3.5" />
            </Button>
          }
          noPadding
        >
          {lists.recentPayments.length === 0 ? (
            <p className="p-5 text-xs text-[#758195]">No payments recorded yet.</p>
          ) : (
            <div className="divide-y divide-[#E2E8F0]">
              {lists.recentPayments.map((p) => (
                <div key={p.id} className="px-5 py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[#182230] truncate">
                      {p.customer_name}{' '}
                      {p.is_demo ? <Badge tone="warning">DEMO</Badge> : null}
                    </div>
                    <div className="text-[11px] text-[#758195]">
                      {p.payment_code} · {p.chit_category} M{p.month_number} · {p.payment_date}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-xs font-bold text-[#16865C] tabular-nums">
                      <CurrencyText paise={p.amount_paise} />
                    </div>
                    <div className="mt-0.5">{statusBadge(p.payment_status)}</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card
          title="Pending Payment Alerts"
          action={
            <Button variant="ghost" size="sm" onClick={() => onNavigate('payments')}>
              Collect <ArrowUpRight className="w-3.5 h-3.5" />
            </Button>
          }
          noPadding
        >
          {lists.pendingPaymentAlerts.length === 0 ? (
            <p className="p-5 text-xs text-[#758195]">No pending dues right now.</p>
          ) : (
            <div className="divide-y divide-[#E2E8F0]">
              {lists.pendingPaymentAlerts.map((a) => (
                <div
                  key={`${a.chit_category}-${a.due_id}`}
                  className="px-5 py-3 flex items-center justify-between gap-3"
                >
                  <div className="flex items-start gap-2.5 min-w-0">
                    <AlertTriangle className="w-4 h-4 text-[#D99A28] shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-[#182230] truncate">
                        {a.customer_name}
                      </div>
                      <div className="text-[11px] text-[#758195] truncate">
                        {a.group_name} · Month {a.month_number} · Due {a.due_date}
                      </div>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-xs font-bold text-[#182230] tabular-nums">
                      <CurrencyText paise={a.balance_paise} />
                    </div>
                    <div className="mt-0.5">{statusBadge(a.status)}</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <Card title="Upcoming Fixed Payouts" noPadding>
          {lists.upcomingPayouts.length === 0 ? (
            <p className="p-5 text-xs text-[#758195]">No upcoming payouts scheduled.</p>
          ) : (
            <div className="divide-y divide-[#E2E8F0]">
              {lists.upcomingPayouts.map((po) => (
                <div key={po.id} className="px-5 py-3 flex items-center justify-between">
                  <div>
                    <div className="text-xs font-semibold text-[#182230]">{po.customer_name}</div>
                    <div className="text-[11px] text-[#758195]">
                      Series {po.series_code} · Month {po.withdrawal_month} ({po.expected_payout_date})
                    </div>
                  </div>
                  <div className="text-xs font-bold text-[#14243A] tabular-nums">
                    <CurrencyText paise={po.payout_amount_paise} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card title="Recently Registered Customers" noPadding>
          {lists.recentCustomers.length === 0 ? (
            <p className="p-5 text-xs text-[#758195]">No customers registered yet.</p>
          ) : (
            <div className="divide-y divide-[#E2E8F0]">
              {lists.recentCustomers.map((c) => (
                <div key={c.id} className="px-5 py-3 flex items-center justify-between">
                  <div>
                    <div className="text-xs font-semibold text-[#182230]">{c.full_name}</div>
                    <div className="text-[11px] text-[#758195]">
                      {c.customer_code} · {c.mobile}
                    </div>
                  </div>
                  {statusBadge(c.status)}
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card title="Recent Admin Activities" noPadding>
          {lists.recentActivities.length === 0 ? (
            <p className="p-5 text-xs text-[#758195]">No audit events recorded yet.</p>
          ) : (
            <div className="divide-y divide-[#E2E8F0]">
              {lists.recentActivities.map((act) => (
                <div key={act.id} className="px-5 py-2.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-[#182230] truncate">
                      {act.action.replace(/_/g, ' ')}
                    </div>
                    <div className="text-[11px] text-[#758195]">
                      {act.username || 'SYSTEM'} · {act.entity_type}
                    </div>
                  </div>
                  <span className="text-[10px] text-[#758195] shrink-0">
                    {act.created_at.slice(0, 16)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
