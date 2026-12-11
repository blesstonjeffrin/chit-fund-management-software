import React, { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, Edit2, Eye, Plus, UserCheck } from 'lucide-react';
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
import type { CustomerKycStatus, CustomerStatus, KycIdentityMode } from '@shared/types';
import {
  CustomerKycSection,
  kycStatusBadge,
  type CustomerKycSummaryResponse,
} from '@/components/kyc/CustomerKycSection';

interface CustomerRow {
  id: number;
  customer_code: string;
  full_name: string;
  mobile: string;
  email: string | null;
  address: string;
  date_of_birth: string | null;
  government_id_ref: string | null;
  registration_date: string;
  status: CustomerStatus;
  kyc_status: CustomerKycStatus;
  kyc_identity_mode?: KycIdentityMode;
  kyc_alternative_id_type?: string | null;
  kyc_consent_given?: number;
  notes: string | null;
  is_demo: number;
  active_memberships: number;
  total_paid_paise: number;
  outstanding_paise: number;
}

interface CustomerProfileData {
  customer: CustomerRow;
  fixedMemberships: Array<{
    id: number;
    membership_code: string;
    group_name: string;
    series_code: string;
    chit_value_paise: number;
    withdrawal_month: number;
    payout_amount_paise: number;
    total_payable_paise: number;
    total_paid_paise: number;
    payout_status: string;
    membership_status: string;
  }>;
  bidMemberships: Array<{
    id: number;
    membership_code: string;
    group_name: string;
    scheme_name: string;
    chit_value_paise: number;
    slot_number: number;
    has_won: number;
    won_month: number | null;
    total_paid_paise: number;
    outstanding_paise: number;
    status: string;
  }>;
  payments: Array<{
    id: number;
    payment_code: string;
    chit_category: string;
    month_number: number;
    amount_paise: number;
    payment_method: string;
    payment_status: string;
    payment_date: string;
    transaction_ref: string | null;
  }>;
  outstandingDues: Array<{
    chit_category: string;
    due_id: number;
    group_name: string;
    month_number: number;
    due_date: string;
    installment_paise: number;
    amount_paid_paise: number;
    balance_paise: number;
    status: string;
  }>;
  receipts: Array<{
    id: number;
    receipt_number: string;
    group_name: string;
    month_number: number;
    amount_paise: number;
    issued_date: string;
    payment_status: string;
  }>;
  activityLogs: Array<{
    id: number;
    username: string;
    action: string;
    entity_type: string;
    created_at: string;
    details_json: string;
  }>;
  kycSummary: CustomerKycSummaryResponse;
}

const EMPTY_FORM = {
  fullName: '',
  mobile: '',
  email: '',
  address: '',
  dateOfBirth: '',
  governmentIdRef: '',
  registrationDate: new Date().toISOString().slice(0, 10),
  status: 'ACTIVE' as CustomerStatus,
  notes: '',
};

export function CustomersPage({
  initialCustomerId,
  initialTab = 'overview',
  onClearInitialCustomer,
  onNavigateToFixed,
}: {
  initialCustomerId?: number | null;
  initialTab?: 'overview' | 'kyc';
  onClearInitialCustomer?: () => void;
  onNavigateToFixed?: () => void;
}) {
  const { hasPermission } = useAuth();
  const [customers, setCustomers] = useState<CustomerRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [kycFilter, setKycFilter] = useState('ALL');

  const [modalOpen, setModalOpen] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState<CustomerRow | null>(null);
  const [regStep, setRegStep] = useState<'details' | 'kyc'>('details');
  const [newlyCreatedCustomerId, setNewlyCreatedCustomerId] = useState<number | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [selectedId, setSelectedId] = useState<number | null>(initialCustomerId || null);
  const [profile, setProfile] = useState<CustomerProfileData | null>(null);
  const [profileLoading, setProfileLoading] = useState(false);
  const [activeTab, setActiveTab] = useState<
    'overview' | 'kyc' | 'memberships' | 'payments' | 'dues' | 'receipts' | 'activity'
  >(initialTab);

  const loadCustomers = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (search.trim()) qs.set('search', search.trim());
      if (statusFilter !== 'ALL') qs.set('status', statusFilter);
      if (kycFilter !== 'ALL') qs.set('kycStatus', kycFilter);
      const res = await api.get<{ customers: CustomerRow[] }>(`/api/customers?${qs.toString()}`);
      setCustomers(res.customers);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load customers');
    } finally {
      setLoading(false);
    }
  }, [search, statusFilter, kycFilter]);

  useEffect(() => {
    void loadCustomers();
  }, [loadCustomers]);

  const loadProfile = useCallback(async (id: number) => {
    setProfileLoading(true);
    try {
      const res = await api.get<CustomerProfileData>(`/api/customers/${id}`);
      setProfile(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load customer profile');
    } finally {
      setProfileLoading(false);
    }
  }, []);

  useEffect(() => {
    if (selectedId) {
      void loadProfile(selectedId);
    }
  }, [selectedId, loadProfile]);

  useEffect(() => {
    if (initialCustomerId) {
      setSelectedId(initialCustomerId);
      setActiveTab(initialTab);
    }
  }, [initialCustomerId, initialTab]);

  const openCreateModal = () => {
    setEditingCustomer(null);
    setRegStep('details');
    setNewlyCreatedCustomerId(null);
    setForm(EMPTY_FORM);
    setFormError(null);
    setModalOpen(true);
  };

  const openEditModal = (c: CustomerRow) => {
    setEditingCustomer(c);
    setRegStep('details');
    setNewlyCreatedCustomerId(null);
    setForm({
      fullName: c.full_name,
      mobile: c.mobile,
      email: c.email || '',
      address: c.address,
      dateOfBirth: c.date_of_birth || '',
      governmentIdRef: c.government_id_ref || '',
      registrationDate: c.registration_date,
      status: c.status,
      notes: c.notes || '',
    });
    setFormError(null);
    setModalOpen(true);
  };

  const saveCustomerRecord = async (continueToKyc: boolean) => {
    setFormError(null);
    setSaving(true);
    try {
      const payload = {
        ...form,
        email: form.email.trim() || null,
        dateOfBirth: form.dateOfBirth || null,
        governmentIdRef: form.governmentIdRef.trim() || null,
        notes: form.notes.trim() || null,
      };
      if (editingCustomer) {
        await api.put(`/api/customers/${editingCustomer.id}`, payload);
        setModalOpen(false);
        await loadCustomers();
        if (selectedId && editingCustomer.id === selectedId) {
          await loadProfile(selectedId);
        }
      } else {
        const res = await api.post<{ customer: CustomerRow }>('/api/customers', payload);
        await loadCustomers();
        if (continueToKyc) {
          setNewlyCreatedCustomerId(res.customer.id);
          setRegStep('kyc');
        } else {
          setModalOpen(false);
        }
      }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save customer');
    } finally {
      setSaving(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    await saveCustomerRecord(false);
  };

  const columns: ColumnDef<CustomerRow>[] = [
    {
      key: 'code',
      header: 'Customer ID',
      sortValue: (r) => r.customer_code,
      render: (r) => (
        <span className="font-semibold text-[#14243A]">
          {r.customer_code} {r.is_demo ? <Badge tone="warning">DEMO</Badge> : null}
        </span>
      ),
    },
    {
      key: 'name',
      header: 'Full Name',
      sortValue: (r) => r.full_name,
      render: (r) => (
        <div>
          <div className="font-semibold text-[#182230]">{r.full_name}</div>
          {r.email && <div className="text-[11px] text-[#758195]">{r.email}</div>}
        </div>
      ),
    },
    {
      key: 'mobile',
      header: 'Mobile',
      render: (r) => <span className="tabular-nums">{r.mobile}</span>,
    },
    {
      key: 'memberships',
      header: 'Active Chits',
      align: 'center',
      sortValue: (r) => r.active_memberships,
      render: (r) => <Badge tone="info">{r.active_memberships}</Badge>,
    },
    {
      key: 'paid',
      header: 'Total Paid',
      align: 'right',
      sortValue: (r) => r.total_paid_paise,
      render: (r) => <CurrencyText paise={r.total_paid_paise} className="font-semibold text-[#16865C]" />,
    },
    {
      key: 'outstanding',
      header: 'Outstanding',
      align: 'right',
      sortValue: (r) => r.outstanding_paise,
      render: (r) => (
        <CurrencyText
          paise={r.outstanding_paise}
          className={`font-semibold ${r.outstanding_paise > 0 ? 'text-[#D94B4B]' : 'text-[#758195]'}`}
        />
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (r) => statusBadge(r.status),
    },
    {
      key: 'kyc',
      header: 'KYC Status',
      sortValue: (r) => r.kyc_status || 'NOT_SUBMITTED',
      render: (r) => kycStatusBadge(r.kyc_status || 'NOT_SUBMITTED'),
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (r) => (
        <div className="inline-flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
          <Button size="sm" variant="ghost" icon={<Eye className="w-3.5 h-3.5" />} onClick={() => setSelectedId(r.id)}>
            Profile
          </Button>
          {hasPermission('customers.manage') && (
            <Button size="sm" variant="ghost" icon={<Edit2 className="w-3.5 h-3.5" />} onClick={() => openEditModal(r)}>
              Edit
            </Button>
          )}
        </div>
      ),
    },
  ];

  // Profile View
  if (selectedId) {
    return (
      <div className="space-y-5">
        <div className="flex items-center justify-between gap-3">
          <Button
            variant="secondary"
            size="sm"
            icon={<ArrowLeft className="w-3.5 h-3.5" />}
            onClick={() => {
              setSelectedId(null);
              setProfile(null);
              onClearInitialCustomer?.();
            }}
          >
            Back to Customers
          </Button>
          {profile && hasPermission('customers.manage') && (
            <div className="flex items-center gap-2">
              {onNavigateToFixed && (
                <Button size="sm" variant="secondary" onClick={onNavigateToFixed}>
                  Enroll in Fixed Chit
                </Button>
              )}
              <Button
                size="sm"
                icon={<Edit2 className="w-3.5 h-3.5" />}
                onClick={() => openEditModal(profile.customer)}
              >
                Edit Customer
              </Button>
            </div>
          )}
        </div>

        {profileLoading || !profile ? (
          <LoadingState label="Loading customer profile..." />
        ) : (
          <>
            <Card>
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div className="flex items-start gap-3.5">
                  <div className="w-12 h-12 rounded-lg bg-[#14243A] text-white flex items-center justify-center font-bold text-base shrink-0">
                    {profile.customer.full_name.slice(0, 2).toUpperCase()}
                  </div>
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <h2 className="text-lg font-bold text-[#182230]">
                        {profile.customer.full_name}
                      </h2>
                      <Badge tone="navy">{profile.customer.customer_code}</Badge>
                      {statusBadge(profile.customer.status)}
                      {kycStatusBadge(profile.kycSummary?.evaluation.overallStatus || profile.customer.kyc_status)}
                    </div>
                    <p className="text-xs text-[#758195] mt-1">
                      Mobile: {profile.customer.mobile}
                      {profile.customer.email ? ` · ${profile.customer.email}` : ''} · Registered{' '}
                      {profile.customer.registration_date}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-6">
                  <div>
                    <div className="text-[11px] text-[#758195]">Total Paid</div>
                    <div className="text-base font-bold text-[#16865C]">
                      <CurrencyText
                        paise={profile.payments
                          .filter((p) => p.payment_status === 'COMPLETED')
                          .reduce((s, p) => s + p.amount_paise, 0)}
                      />
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-[#758195]">Outstanding Balance</div>
                    <div className="text-base font-bold text-[#D94B4B]">
                      <CurrencyText
                        paise={profile.outstandingDues.reduce((s, d) => s + d.balance_paise, 0)}
                      />
                    </div>
                  </div>
                </div>
              </div>
            </Card>

            <Card noPadding>
              <div className="px-4 pt-2">
                <Tabs
                  active={activeTab}
                  onChange={setActiveTab}
                  tabs={[
                    { id: 'overview', label: 'Overview' },
                    {
                      id: 'kyc',
                      label: 'KYC & Documents',
                      count: profile.kycSummary?.documents.length || 0,
                    },
                    {
                      id: 'memberships',
                      label: 'Chit Memberships',
                      count: profile.fixedMemberships.length + profile.bidMemberships.length,
                    },
                    { id: 'payments', label: 'Payments', count: profile.payments.length },
                    {
                      id: 'dues',
                      label: 'Outstanding Dues',
                      count: profile.outstandingDues.length,
                    },
                    { id: 'receipts', label: 'Receipts', count: profile.receipts.length },
                    {
                      id: 'activity',
                      label: 'Activity History',
                      count: profile.activityLogs.length,
                    },
                  ]}
                />
              </div>

              <div className="p-5">
                {activeTab === 'overview' && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-5 text-xs">
                    <div className="space-y-3">
                      <h4 className="font-semibold text-[#14243A] text-sm">Contact & Identity</h4>
                      <div className="grid grid-cols-3 gap-2 py-1.5 border-b border-[#F1F5F9]">
                        <span className="text-[#758195]">Full Name</span>
                        <span className="col-span-2 font-medium">{profile.customer.full_name}</span>
                      </div>
                      <div className="grid grid-cols-3 gap-2 py-1.5 border-b border-[#F1F5F9]">
                        <span className="text-[#758195]">Mobile</span>
                        <span className="col-span-2 font-medium">{profile.customer.mobile}</span>
                      </div>
                      <div className="grid grid-cols-3 gap-2 py-1.5 border-b border-[#F1F5F9]">
                        <span className="text-[#758195]">Email</span>
                        <span className="col-span-2">{profile.customer.email || '—'}</span>
                      </div>
                      <div className="grid grid-cols-3 gap-2 py-1.5 border-b border-[#F1F5F9]">
                        <span className="text-[#758195]">Date of Birth</span>
                        <span className="col-span-2">{profile.customer.date_of_birth || '—'}</span>
                      </div>
                      <div className="grid grid-cols-3 gap-2 py-1.5 border-b border-[#F1F5F9]">
                        <span className="text-[#758195]">Gov ID Ref</span>
                        <span className="col-span-2">
                          {profile.customer.government_id_ref || '—'}
                        </span>
                      </div>
                      <div className="grid grid-cols-3 gap-2 py-1.5 border-b border-[#F1F5F9]">
                        <span className="text-[#758195]">KYC Status</span>
                        <span className="col-span-2 flex items-center gap-2">
                          {kycStatusBadge(profile.kycSummary?.evaluation.overallStatus || profile.customer.kyc_status)}
                          <span className="text-[11px] text-[#758195]">
                            ({profile.kycSummary?.evaluation.completionPercentage ?? 0}% complete)
                          </span>
                        </span>
                      </div>
                    </div>
                    <div className="space-y-3">
                      <h4 className="font-semibold text-[#14243A] text-sm">Address & Notes</h4>
                      <div className="p-3 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0]">
                        <div className="text-[#758195] mb-1">Residential Address</div>
                        <div className="text-[#182230] leading-relaxed">
                          {profile.customer.address}
                        </div>
                      </div>
                      <div className="p-3 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0]">
                        <div className="text-[#758195] mb-1">Internal Notes</div>
                        <div className="text-[#182230]">
                          {profile.customer.notes || 'No notes recorded.'}
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {activeTab === 'kyc' && (
                  <CustomerKycSection
                    customerId={profile.customer.id}
                    onStatusChanged={() => {
                      void loadProfile(profile.customer.id);
                      void loadCustomers();
                    }}
                  />
                )}

                {activeTab === 'memberships' && (
                  <div className="space-y-5">
                    <div>
                      <h4 className="text-xs font-semibold uppercase tracking-wider text-[#758195] mb-2">
                        Fixed Chit Memberships
                      </h4>
                      {profile.fixedMemberships.length === 0 ? (
                        <p className="text-xs text-[#758195]">No Fixed Chit enrollments.</p>
                      ) : (
                        <div className="overflow-x-auto border border-[#E2E8F0] rounded-lg">
                          <table className="w-full text-xs text-left">
                            <thead className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[#758195]">
                              <tr>
                                <th className="px-3 py-2">Membership</th>
                                <th className="px-3 py-2">Group & Series</th>
                                <th className="px-3 py-2">Withdrawal Month</th>
                                <th className="px-3 py-2 text-right">Payout</th>
                                <th className="px-3 py-2 text-right">Paid / Payable</th>
                                <th className="px-3 py-2">Status</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#E2E8F0]">
                              {profile.fixedMemberships.map((fm) => (
                                <tr key={fm.id}>
                                  <td className="px-3 py-2.5 font-semibold">{fm.membership_code}</td>
                                  <td className="px-3 py-2.5">
                                    {fm.group_name} (Series {fm.series_code})
                                  </td>
                                  <td className="px-3 py-2.5">Month {fm.withdrawal_month}</td>
                                  <td className="px-3 py-2.5 text-right font-semibold">
                                    <CurrencyText paise={fm.payout_amount_paise} />
                                  </td>
                                  <td className="px-3 py-2.5 text-right tabular-nums">
                                    <CurrencyText paise={fm.total_paid_paise} /> /{' '}
                                    <CurrencyText paise={fm.total_payable_paise} />
                                  </td>
                                  <td className="px-3 py-2.5">{statusBadge(fm.payout_status)}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>

                    <div>
                      <h4 className="text-xs font-semibold uppercase tracking-wider text-[#758195] mb-2">
                        Bid Chit Memberships
                      </h4>
                      {profile.bidMemberships.length === 0 ? (
                        <p className="text-xs text-[#758195]">No Bid Chit enrollments.</p>
                      ) : (
                        <div className="overflow-x-auto border border-[#E2E8F0] rounded-lg">
                          <table className="w-full text-xs text-left">
                            <thead className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[#758195]">
                              <tr>
                                <th className="px-3 py-2">Code</th>
                                <th className="px-3 py-2">Group & Scheme</th>
                                <th className="px-3 py-2">Slot</th>
                                <th className="px-3 py-2">Won Month</th>
                                <th className="px-3 py-2 text-right">Paid</th>
                                <th className="px-3 py-2 text-right">Outstanding</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#E2E8F0]">
                              {profile.bidMemberships.map((bm) => (
                                <tr key={bm.id}>
                                  <td className="px-3 py-2.5 font-semibold">{bm.membership_code}</td>
                                  <td className="px-3 py-2.5">
                                    {bm.group_name} ({bm.scheme_name})
                                  </td>
                                  <td className="px-3 py-2.5">#{bm.slot_number}</td>
                                  <td className="px-3 py-2.5">
                                    {bm.has_won ? `Month ${bm.won_month}` : 'Not yet'}
                                  </td>
                                  <td className="px-3 py-2.5 text-right text-[#16865C] font-semibold">
                                    <CurrencyText paise={bm.total_paid_paise} />
                                  </td>
                                  <td className="px-3 py-2.5 text-right text-[#D94B4B] font-semibold">
                                    <CurrencyText paise={bm.outstanding_paise} />
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {activeTab === 'payments' && (
                  <DataTable
                    rows={profile.payments}
                    keyExtractor={(r) => r.id}
                    columns={[
                      { key: 'code', header: 'Payment ID', render: (r) => r.payment_code },
                      { key: 'date', header: 'Date', render: (r) => r.payment_date },
                      { key: 'cat', header: 'Chit', render: (r) => `${r.chit_category} M${r.month_number}` },
                      { key: 'method', header: 'Method', render: (r) => r.payment_method },
                      {
                        key: 'amount',
                        header: 'Amount',
                        align: 'right',
                        render: (r) => <CurrencyText paise={r.amount_paise} className="font-semibold" />,
                      },
                      { key: 'status', header: 'Status', render: (r) => statusBadge(r.payment_status) },
                    ]}
                    emptyTitle="No payments recorded"
                  />
                )}

                {activeTab === 'dues' && (
                  <DataTable
                    rows={profile.outstandingDues}
                    keyExtractor={(r) => `${r.chit_category}-${r.due_id}`}
                    columns={[
                      { key: 'group', header: 'Chit Group', render: (r) => `${r.group_name} (${r.chit_category})` },
                      { key: 'month', header: 'Month', render: (r) => `Month ${r.month_number}` },
                      { key: 'due', header: 'Due Date', render: (r) => r.due_date },
                      {
                        key: 'inst',
                        header: 'Installment',
                        align: 'right',
                        render: (r) => <CurrencyText paise={r.installment_paise} />,
                      },
                      {
                        key: 'bal',
                        header: 'Balance',
                        align: 'right',
                        render: (r) => (
                          <CurrencyText paise={r.balance_paise} className="font-bold text-[#D94B4B]" />
                        ),
                      },
                      { key: 'status', header: 'Status', render: (r) => statusBadge(r.status) },
                    ]}
                    emptyTitle="No outstanding dues"
                    emptyDescription="All scheduled installments for this customer are paid up."
                  />
                )}

                {activeTab === 'receipts' && (
                  <DataTable
                    rows={profile.receipts}
                    keyExtractor={(r) => r.id}
                    columns={[
                      { key: 'num', header: 'Receipt #', render: (r) => r.receipt_number },
                      { key: 'group', header: 'Group', render: (r) => `${r.group_name} (M${r.month_number})` },
                      { key: 'date', header: 'Issued Date', render: (r) => r.issued_date },
                      {
                        key: 'amount',
                        header: 'Amount',
                        align: 'right',
                        render: (r) => <CurrencyText paise={r.amount_paise} className="font-semibold" />,
                      },
                      { key: 'status', header: 'Status', render: (r) => statusBadge(r.payment_status) },
                    ]}
                    emptyTitle="No receipts issued"
                  />
                )}

                {activeTab === 'activity' && (
                  <div className="space-y-2">
                    {profile.activityLogs.length === 0 ? (
                      <p className="text-xs text-[#758195]">No recorded audit activities.</p>
                    ) : (
                      profile.activityLogs.map((log) => (
                        <div
                          key={log.id}
                          className="p-3 rounded-lg border border-[#E2E8F0] flex items-center justify-between text-xs"
                        >
                          <div>
                            <span className="font-semibold text-[#14243A]">
                              {log.action.replace(/_/g, ' ')}
                            </span>
                            <span className="text-[#758195] ml-2">by {log.username || 'SYSTEM'}</span>
                          </div>
                          <span className="text-[#758195]">{log.created_at}</span>
                        </div>
                      ))
                    )}
                  </div>
                )}
              </div>
            </Card>
          </>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-[#182230]">Customer Directory</h2>
          <p className="text-xs text-[#758195]">
            Manage customer profiles, chit memberships, outstanding balances, and transaction histories.
          </p>
        </div>
        {hasPermission('customers.manage') && (
          <Button icon={<Plus className="w-4 h-4" />} onClick={openCreateModal}>
            Add Customer
          </Button>
        )}
      </div>

      <DataTable
        rows={customers}
        columns={columns}
        keyExtractor={(r) => r.id}
        loading={loading}
        error={error}
        onRetry={loadCustomers}
        searchValue={search}
        onSearchChange={setSearch}
        searchPlaceholder="Search by name, mobile, or ID..."
        onRowClick={(r) => setSelectedId(r.id)}
        filterSlot={
          <>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs bg-white border border-[#CBD5E1] rounded-md text-[#182230]"
            >
              <option value="ALL">All Statuses</option>
              <option value="ACTIVE">Active</option>
              <option value="INACTIVE">Inactive</option>
              <option value="CLOSED">Closed</option>
              <option value="BLACKLISTED">Blacklisted</option>
            </select>
            <select
              value={kycFilter}
              onChange={(e) => setKycFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs bg-white border border-[#CBD5E1] rounded-md text-[#182230]"
            >
              <option value="ALL">All KYC Statuses</option>
              <option value="NOT_SUBMITTED">Not Submitted</option>
              <option value="INCOMPLETE">Incomplete</option>
              <option value="PENDING_VERIFICATION">Pending Verification</option>
              <option value="UNDER_REVIEW">Under Review</option>
              <option value="VERIFIED">Verified</option>
              <option value="REJECTED">Rejected</option>
            </select>
          </>
        }
        emptyTitle="No customers registered"
        emptyDescription="Add your first customer to enroll them into Fixed Chit or Bid Chit groups."
      />

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={
          editingCustomer
            ? `Edit Customer (${editingCustomer.customer_code})`
            : regStep === 'kyc'
              ? 'Optional Step 2: Upload KYC Documents'
              : 'Register New Customer'
        }
        subtitle={
          regStep === 'kyc'
            ? 'Upload identity documents now or finish and complete KYC later from the customer profile.'
            : 'Duplicate mobile numbers are automatically prevented.'
        }
        size={regStep === 'kyc' ? 'xl' : 'lg'}
      >
        {regStep === 'kyc' && newlyCreatedCustomerId ? (
          <div className="space-y-4">
            <div className="p-3 rounded-lg bg-[#16865C]/10 border border-[#16865C]/25 text-xs text-[#16865C] font-medium">
              Customer basic profile saved successfully. You may upload KYC documents below now, or click "Continue Later" to finish registration immediately.
            </div>
            <CustomerKycSection
              customerId={newlyCreatedCustomerId}
              compact
              onStatusChanged={() => void loadCustomers()}
            />
            <div className="flex justify-end gap-2.5 pt-2 border-t border-[#E2E8F0]">
              <Button
                variant="secondary"
                onClick={() => {
                  setModalOpen(false);
                  setSelectedId(newlyCreatedCustomerId);
                  setActiveTab('kyc');
                }}
              >
                Open Full Customer Profile
              </Button>
              <Button onClick={() => setModalOpen(false)}>Done / Continue Later</Button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSave} className="space-y-4">
            {formError && <ErrorBanner message={formError} />}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <InputField
                label="Full Name"
                required
                value={form.fullName}
                onChange={(e) => setForm({ ...form, fullName: e.target.value })}
                placeholder="e.g. Rajesh Kumar"
              />
              <InputField
                label="Mobile Number"
                required
                value={form.mobile}
                onChange={(e) => setForm({ ...form, mobile: e.target.value })}
                placeholder="10-digit mobile number"
              />
              <InputField
                label="Email Address"
                type="email"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                placeholder="optional@email.com"
              />
              <InputField
                label="Registration Date"
                type="date"
                required
                value={form.registrationDate}
                onChange={(e) => setForm({ ...form, registrationDate: e.target.value })}
              />
              <InputField
                label="Date of Birth (Optional)"
                type="date"
                value={form.dateOfBirth}
                onChange={(e) => setForm({ ...form, dateOfBirth: e.target.value })}
              />
              <InputField
                label="Government ID Reference (Optional)"
                value={form.governmentIdRef}
                onChange={(e) => setForm({ ...form, governmentIdRef: e.target.value })}
                placeholder="Auto-masked (e.g. Aadhaar / PAN)"
              />
              <SelectField
                label="Customer Status"
                value={form.status}
                onChange={(e) => setForm({ ...form, status: e.target.value as CustomerStatus })}
              >
                <option value="ACTIVE">Active</option>
                <option value="INACTIVE">Inactive</option>
                <option value="CLOSED">Closed</option>
                <option value="BLACKLISTED">Blacklisted</option>
              </SelectField>
            </div>
            <InputField
              label="Address"
              required
              value={form.address}
              onChange={(e) => setForm({ ...form, address: e.target.value })}
              placeholder="Full residential or business address"
            />
            <div>
              <label className="block text-xs font-semibold text-[#182230] mb-1.5">Notes</label>
              <textarea
                rows={2}
                value={form.notes}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
                className="w-full px-3 py-2 text-sm bg-white border border-[#CBD5E1] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#3676B8]/25 focus:border-[#3676B8]"
                placeholder="Optional reference notes"
              />
            </div>
            <div className="flex flex-wrap justify-end gap-2.5 pt-2">
              <Button type="button" variant="secondary" onClick={() => setModalOpen(false)}>
                Cancel
              </Button>
              {!editingCustomer && (
                <Button
                  type="button"
                  variant="secondary"
                  loading={saving}
                  onClick={() => void saveCustomerRecord(true)}
                >
                  Save & Upload KYC Now →
                </Button>
              )}
              <Button type="submit" loading={saving} icon={<UserCheck className="w-4 h-4" />}>
                {editingCustomer ? 'Save Changes' : 'Save Customer (KYC Later)'}
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
