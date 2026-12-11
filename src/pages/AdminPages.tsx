import React, { useCallback, useEffect, useState } from 'react';
import {
  Bell,
  Check,
  CheckCheck,
  Database,
  KeyRound,
  Plus,
  RefreshCw,
  Shield,
  Trash2,
} from 'lucide-react';
import { api } from '@/lib/api';
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  DataTable,
  ErrorBanner,
  InputField,
  LoadingState,
  Modal,
  SelectField,
  Tabs,
  statusBadge,
} from '@/components/ui/Primitives';
import { useAuth } from '@/context/AuthContext';
import type { KycDocumentCategory, PermissionKey } from '@shared/types';

// ==========================================
// 1. NOTIFICATIONS PAGE
// ==========================================
interface NotificationRow {
  id: number;
  type: string;
  title: string;
  message: string;
  severity: 'INFO' | 'WARNING' | 'SUCCESS' | 'DANGER';
  is_read: number;
  created_at: string;
}

export function NotificationsPage() {
  const { hasPermission } = useAuth();
  const [items, setItems] = useState<NotificationRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);

  const loadNotifications = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<{ notifications: NotificationRow[] }>('/api/admin/notifications');
      setItems(res.notifications);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load notifications');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadNotifications();
  }, [loadNotifications]);

  const handleScanOverdue = async () => {
    setScanning(true);
    try {
      await api.post('/api/admin/notifications/generate-reminders');
      await loadNotifications();
    } finally {
      setScanning(false);
    }
  };

  const markRead = async (id: number) => {
    await api.patch(`/api/admin/notifications/${id}/read`);
    await loadNotifications();
  };

  const markAllRead = async () => {
    await api.post('/api/admin/notifications/read-all');
    await loadNotifications();
  };

  if (loading) return <LoadingState label="Loading notifications..." />;
  if (error) return <ErrorBanner message={error} onRetry={loadNotifications} />;

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-[#182230]">Notifications & Reminders</h2>
          <p className="text-xs text-[#758195]">
            In-app reminders for upcoming dues, overdue alerts, payment confirmations, auctions, and payouts.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {hasPermission('notifications.manage') && (
            <Button
              size="sm"
              variant="secondary"
              icon={<RefreshCw className="w-3.5 h-3.5" />}
              loading={scanning}
              onClick={handleScanOverdue}
            >
              Scan Overdue Dues
            </Button>
          )}
          <Button
            size="sm"
            variant="secondary"
            icon={<CheckCheck className="w-3.5 h-3.5" />}
            onClick={markAllRead}
          >
            Mark All Read
          </Button>
        </div>
      </div>

      <Card noPadding>
        {items.length === 0 ? (
          <div className="p-10 text-center text-xs text-[#758195]">
            No notifications right now.
          </div>
        ) : (
          <div className="divide-y divide-[#E2E8F0]">
            {items.map((n) => (
              <div
                key={n.id}
                className={`p-4 flex items-start justify-between gap-4 ${
                  n.is_read ? 'bg-white' : 'bg-[#3676B8]/5'
                }`}
              >
                <div className="flex items-start gap-3">
                  <div
                    className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                      n.severity === 'WARNING'
                        ? 'bg-[#D99A28]/15 text-[#9A6700]'
                        : n.severity === 'SUCCESS'
                          ? 'bg-[#16865C]/15 text-[#16865C]'
                          : 'bg-[#3676B8]/12 text-[#244A73]'
                    }`}
                  >
                    <Bell className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-[#182230]">{n.title}</span>
                      <Badge tone="neutral">{n.type.replace(/_/g, ' ')}</Badge>
                      {!n.is_read && <Badge tone="info">New</Badge>}
                    </div>
                    <p className="text-xs text-[#475569] mt-1">{n.message}</p>
                    <p className="text-[10px] text-[#758195] mt-1">{n.created_at}</p>
                  </div>
                </div>
                {!n.is_read && (
                  <Button
                    size="sm"
                    variant="ghost"
                    icon={<Check className="w-3.5 h-3.5" />}
                    onClick={() => markRead(n.id)}
                  >
                    Read
                  </Button>
                )}
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}

// ==========================================
// 2. USER MANAGEMENT PAGE
// ==========================================
interface AdminUserRow {
  id: number;
  username: string;
  full_name: string;
  email: string;
  role_id: number;
  role_name: string;
  role_display_name: string;
  is_active: number;
  last_login_at: string | null;
}

interface RoleRow {
  id: number;
  name: string;
  display_name: string;
  description: string;
  permissions: PermissionKey[];
}

const ALL_PERMISSION_LABELS: Array<{ key: PermissionKey; label: string }> = [
  { key: 'customers.view', label: 'View Customers' },
  { key: 'customers.manage', label: 'Create / Edit Customers & Upload KYC' },
  { key: 'kyc.view', label: 'Preview Customer KYC Documents' },
  { key: 'kyc.verify', label: 'Approve / Reject KYC Documents' },
  { key: 'fixed_chit.view', label: 'View Fixed Chit' },
  { key: 'fixed_chit.manage', label: 'Manage Fixed Chit' },
  { key: 'bid_chit.view', label: 'View Bid Chit' },
  { key: 'bid_chit.manage', label: 'Manage Bid Groups & Members' },
  { key: 'bid_chit.auction', label: 'Finalize Monthly Auctions' },
  { key: 'payments.view', label: 'View Payments & Dues' },
  { key: 'payments.record', label: 'Record Payments' },
  { key: 'payments.verify', label: 'Verify Pending Payments' },
  { key: 'payments.reverse', label: 'Reverse Payments / Auctions' },
  { key: 'payouts.manage', label: 'Disburse Payouts' },
  { key: 'receipts.view', label: 'View & Print Receipts' },
  { key: 'reports.view', label: 'View Reports' },
  { key: 'reports.export', label: 'Export PDF/CSV Reports' },
  { key: 'notifications.view', label: 'View Notifications' },
  { key: 'notifications.manage', label: 'Manage Reminders' },
  { key: 'users.manage', label: 'Manage Users & Roles' },
  { key: 'audit.view', label: 'View Audit Logs' },
  { key: 'settings.manage', label: 'Modify System Settings' },
];

export function UsersPage() {
  const { hasPermission, user: currentUser } = useAuth();
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [roles, setRoles] = useState<RoleRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [createForm, setCreateForm] = useState({
    fullName: '',
    username: '',
    email: '',
    password: '',
    roleId: '',
  });
  const [createErr, setCreateErr] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const [resetUserId, setResetUserId] = useState<number | null>(null);
  const [newPass, setNewPass] = useState('');
  const [resetErr, setResetErr] = useState<string | null>(null);

  const [adminPermissions, setAdminPermissions] = useState<PermissionKey[]>([]);
  const [savingPerms, setSavingPerms] = useState(false);

  const canManage = hasPermission('users.manage');

  const loadData = useCallback(async () => {
    if (!canManage) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<{ users: AdminUserRow[]; roles: RoleRow[] }>('/api/admin/users');
      setUsers(res.users);
      setRoles(res.roles);
      const adminRole = res.roles.find((r) => r.name === 'ADMIN');
      if (adminRole) setAdminPermissions(adminRole.permissions);
      if (res.roles.length > 0 && !createForm.roleId) {
        setCreateForm((prev) => ({
          ...prev,
          roleId: String(adminRole?.id || res.roles[0].id),
        }));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load users');
    } finally {
      setLoading(false);
    }
  }, [canManage, createForm.roleId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  if (!canManage) {
    return (
      <Card title="Access Restricted">
        <p className="text-xs text-[#758195]">
          Only Super Admin accounts with the <code>users.manage</code> permission can manage administrator accounts and role permissions.
        </p>
      </Card>
    );
  }

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateErr(null);
    setCreating(true);
    try {
      await api.post('/api/admin/users', {
        ...createForm,
        roleId: Number(createForm.roleId),
      });
      setCreateOpen(false);
      await loadData();
    } catch (err) {
      setCreateErr(err instanceof Error ? err.message : 'Failed to create user');
    } finally {
      setCreating(false);
    }
  };

  const toggleUserStatus = async (u: AdminUserRow) => {
    await api.patch(`/api/admin/users/${u.id}/status`, { isActive: !u.is_active });
    await loadData();
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetUserId) return;
    setResetErr(null);
    try {
      await api.post('/api/auth/reset-user-password', {
        userId: resetUserId,
        newPassword: newPass,
      });
      setResetUserId(null);
      setNewPass('');
    } catch (err) {
      setResetErr(err instanceof Error ? err.message : 'Failed to reset password');
    }
  };

  const saveAdminRolePerms = async () => {
    const adminRole = roles.find((r) => r.name === 'ADMIN');
    if (!adminRole) return;
    setSavingPerms(true);
    try {
      await api.put(`/api/admin/roles/${adminRole.id}/permissions`, {
        permissions: adminPermissions,
      });
      await loadData();
    } finally {
      setSavingPerms(false);
    }
  };

  if (loading) return <LoadingState label="Loading administrator accounts..." />;
  if (error) return <ErrorBanner message={error} onRetry={loadData} />;

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-[#182230]">User & Access Management</h2>
          <p className="text-xs text-[#758195]">
            Manage Super Admin & Admin accounts, password resets, and configurable role permissions.
          </p>
        </div>
        <Button size="sm" icon={<Plus className="w-4 h-4" />} onClick={() => setCreateOpen(true)}>
          Add Admin User
        </Button>
      </div>

      <DataTable
        rows={users}
        keyExtractor={(r) => r.id}
        columns={[
          { key: 'name', header: 'Administrator', render: (r) => <span className="font-semibold">{r.full_name}</span> },
          { key: 'user', header: 'Username', render: (r) => r.username },
          { key: 'email', header: 'Email', render: (r) => r.email },
          {
            key: 'role',
            header: 'Role',
            render: (r) => <Badge tone={r.role_name === 'SUPER_ADMIN' ? 'navy' : 'info'}>{r.role_display_name}</Badge>,
          },
          { key: 'login', header: 'Last Login', render: (r) => r.last_login_at || 'Never' },
          {
            key: 'status',
            header: 'Status',
            render: (r) => statusBadge(r.is_active ? 'ACTIVE' : 'INACTIVE'),
          },
          {
            key: 'actions',
            header: 'Actions',
            align: 'right',
            render: (r) => (
              <div className="inline-flex items-center gap-1.5">
                <Button
                  size="sm"
                  variant="ghost"
                  icon={<KeyRound className="w-3.5 h-3.5" />}
                  onClick={() => {
                    setResetUserId(r.id);
                    setNewPass('');
                    setResetErr(null);
                  }}
                >
                  Reset PW
                </Button>
                {r.id !== currentUser?.id && (
                  <Button size="sm" variant="secondary" onClick={() => toggleUserStatus(r)}>
                    {r.is_active ? 'Deactivate' : 'Activate'}
                  </Button>
                )}
              </div>
            ),
          },
        ]}
      />

      {/* Configurable Admin Role Permissions */}
      <Card
        title="Configurable Admin Role Permissions"
        subtitle="Customize permissions for the operational Admin role (Super Admin always retains full access)."
        action={
          <Button size="sm" loading={savingPerms} icon={<Shield className="w-3.5 h-3.5" />} onClick={saveAdminRolePerms}>
            Save Role Permissions
          </Button>
        }
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          {ALL_PERMISSION_LABELS.map((perm) => {
            const checked = adminPermissions.includes(perm.key);
            return (
              <label
                key={perm.key}
                className="flex items-center gap-2 p-2.5 rounded-lg border border-[#E2E8F0] hover:bg-[#F8FAFC] cursor-pointer"
              >
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={(e) => {
                    if (e.target.checked) {
                      setAdminPermissions((prev) => [...prev, perm.key]);
                    } else {
                      setAdminPermissions((prev) => prev.filter((p) => p !== perm.key));
                    }
                  }}
                />
                <span className="font-medium text-[#182230]">{perm.label}</span>
              </label>
            );
          })}
        </div>
      </Card>

      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Create Admin User" size="sm">
        <form onSubmit={handleCreateUser} className="space-y-3.5">
          {createErr && <ErrorBanner message={createErr} />}
          <InputField label="Full Name" required value={createForm.fullName} onChange={(e) => setCreateForm({ ...createForm, fullName: e.target.value })} />
          <InputField label="Username" required value={createForm.username} onChange={(e) => setCreateForm({ ...createForm, username: e.target.value })} />
          <InputField label="Email" type="email" required value={createForm.email} onChange={(e) => setCreateForm({ ...createForm, email: e.target.value })} />
          <InputField label="Password" type="password" minLength={8} required value={createForm.password} onChange={(e) => setCreateForm({ ...createForm, password: e.target.value })} />
          <SelectField label="Role" value={createForm.roleId} onChange={(e) => setCreateForm({ ...createForm, roleId: e.target.value })}>
            {roles.map((r) => (
              <option key={r.id} value={r.id}>{r.display_name}</option>
            ))}
          </SelectField>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button type="submit" loading={creating}>Create User</Button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(resetUserId)} onClose={() => setResetUserId(null)} title="Reset Administrator Password" size="sm">
        <form onSubmit={handleResetPassword} className="space-y-3.5">
          {resetErr && <ErrorBanner message={resetErr} />}
          <InputField label="New Password" type="password" minLength={8} required value={newPass} onChange={(e) => setNewPass(e.target.value)} />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setResetUserId(null)}>Cancel</Button>
            <Button type="submit">Update Password</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

// ==========================================
// 3. SETTINGS, CLIENT CONFIRMATIONS & AUDIT LOGS
// ==========================================
interface SettingsPayload {
  company_name: string;
  company_logo_url: string | null;
  address: string;
  phone: string;
  email: string;
  date_format: 'DD/MM/YYYY' | 'YYYY-MM-DD' | 'DD-MMM-YYYY';
  receipt_prefix: string;
  receipt_footer_note: string;
  default_member_count: number;
  default_rounding_policy: 'FLOOR' | 'ROUND_HALF_UP' | 'CEIL';
  default_commission_bps: number;
  default_max_bid_bps: number;
  enforce_unique_fixed_withdrawal_month: number;
  winner_receives_dividend: number;
  allow_duplicate_bid_winners: number;
  allow_withdrawal_month_changes: number;
  gst_enabled: number;
  gst_rate_bps: number;
  late_fee_enabled: number;
  late_fee_description: string;
  kyc_require_before_chit_enrollment?: number;
  kyc_require_before_payout?: number;
  kyc_max_file_size_bytes?: number;
  client_confirmations_json: string;
}

interface AuditLogRow {
  id: number;
  username: string | null;
  action: string;
  entity_type: string;
  entity_id: string | null;
  details_json: string;
  created_at: string;
}

export function SettingsPage({ onDemoStateChange }: { onDemoStateChange?: (hasDemo: boolean) => void }) {
  const { hasPermission } = useAuth();
  const [tab, setTab] = useState<'company' | 'financial' | 'confirmations' | 'audit'>('company');
  const [settings, setSettings] = useState<SettingsPayload | null>(null);
  const [confirmations, setConfirmations] = useState<Record<string, { confirmed: boolean; note: string }>>({});
  const [auditLogs, setAuditLogs] = useState<AuditLogRow[]>([]);
  const [kycCategories, setKycCategories] = useState<KycDocumentCategory[]>([]);
  const [newCatCode, setNewCatCode] = useState('');
  const [newCatLabel, setNewCatLabel] = useState('');
  const [newCatRequired, setNewCatRequired] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const sRes = await api.get<{ settings: SettingsPayload }>('/api/admin/settings');
      setSettings(sRes.settings);
      setConfirmations(JSON.parse(sRes.settings.client_confirmations_json || '{}'));
      if (hasPermission('kyc.view')) {
        const kRes = await api.get<{ categories: KycDocumentCategory[] }>('/api/kyc/categories');
        setKycCategories(kRes.categories);
      }
      if (hasPermission('audit.view')) {
        const aRes = await api.get<{ logs: AuditLogRow[] }>('/api/admin/audit-logs');
        setAuditLogs(aRes.logs);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load settings');
    } finally {
      setLoading(false);
    }
  }, [hasPermission]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings) return;
    setSaving(true);
    setSavedNotice(null);
    setError(null);
    try {
      await api.put('/api/admin/settings', {
        companyName: settings.company_name,
        companyLogoUrl: settings.company_logo_url,
        address: settings.address,
        phone: settings.phone,
        email: settings.email,
        dateFormat: settings.date_format,
        receiptPrefix: settings.receipt_prefix,
        receiptFooterNote: settings.receipt_footer_note,
        defaultMemberCount: Number(settings.default_member_count),
        defaultRoundingPolicy: settings.default_rounding_policy,
        defaultCommissionBps: Number(settings.default_commission_bps),
        defaultMaxBidBps: Number(settings.default_max_bid_bps),
        enforceUniqueFixedWithdrawalMonth: Boolean(settings.enforce_unique_fixed_withdrawal_month),
        winnerReceivesDividend: Boolean(settings.winner_receives_dividend),
        allowDuplicateBidWinners: Boolean(settings.allow_duplicate_bid_winners),
        allowWithdrawalMonthChanges: Boolean(settings.allow_withdrawal_month_changes),
        gstEnabled: Boolean(settings.gst_enabled),
        gstRateBps: Number(settings.gst_rate_bps),
        lateFeeEnabled: Boolean(settings.late_fee_enabled),
        lateFeeDescription: settings.late_fee_description,
        kycRequireBeforeChitEnrollment: Boolean(settings.kyc_require_before_chit_enrollment),
        kycRequireBeforePayout: Boolean(settings.kyc_require_before_payout),
        kycMaxFileSizeBytes: Number(settings.kyc_max_file_size_bytes || 5242880),
        clientConfirmationsJson: JSON.stringify(confirmations),
      });
      setSavedNotice('Configuration saved. Historical financial snapshots remain locked and unaffected.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save settings');
    } finally {
      setSaving(false);
    }
  };

  const handleSeedDemo = async () => {
    const res = await api.post<{ created: boolean; message: string }>('/api/admin/demo-data/seed');
    setSavedNotice(res.message);
    onDemoStateChange?.(true);
  };

  const handleClearDemo = async () => {
    await api.post('/api/admin/demo-data/clear');
    setClearConfirmOpen(false);
    setSavedNotice('All demo records removed. Live database records remain untouched.');
    onDemoStateChange?.(false);
  };

  if (loading || !settings) return <LoadingState label="Loading system configuration..." />;

  const canEdit = hasPermission('settings.manage');

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-[#182230]">Settings & Governance</h2>
          <p className="text-xs text-[#758195]">
            Configure company profile, receipt layout, financial defaults, client confirmations, and audit logs.
          </p>
        </div>
        {canEdit && (
          <div className="flex items-center gap-2">
            <Button size="sm" variant="secondary" icon={<Database className="w-3.5 h-3.5" />} onClick={handleSeedDemo}>
              Load Demo Data
            </Button>
            <Button size="sm" variant="ghost" icon={<Trash2 className="w-3.5 h-3.5 text-[#D94B4B]" />} onClick={() => setClearConfirmOpen(true)}>
              Clear Demo Data
            </Button>
          </div>
        )}
      </div>

      {error && <ErrorBanner message={error} />}
      {savedNotice && (
        <div className="p-3 rounded-lg bg-[#16865C]/10 border border-[#16865C]/25 text-xs text-[#16865C] font-medium">
          {savedNotice}
        </div>
      )}

      <Card noPadding>
        <div className="px-4 pt-2">
          <Tabs
            active={tab}
            onChange={setTab}
            tabs={[
              { id: 'company', label: 'Company & Receipts' },
              { id: 'financial', label: 'Financial & Chit Rules' },
              { id: 'confirmations', label: 'Client Confirmations (10)' },
              ...(hasPermission('audit.view')
                ? [{ id: 'audit' as const, label: 'Audit Logs', count: auditLogs.length }]
                : []),
            ]}
          />
        </div>

        <form onSubmit={handleSave} className="p-5 space-y-5">
          {tab === 'company' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <InputField
                label="Company Name"
                required
                disabled={!canEdit}
                value={settings.company_name}
                onChange={(e) => setSettings({ ...settings, company_name: e.target.value })}
              />
              <InputField
                label="Company Logo URL (Optional)"
                disabled={!canEdit}
                value={settings.company_logo_url || ''}
                onChange={(e) => setSettings({ ...settings, company_logo_url: e.target.value })}
                placeholder="https://... or data:image/..."
              />
              <InputField
                label="Phone"
                required
                disabled={!canEdit}
                value={settings.phone}
                onChange={(e) => setSettings({ ...settings, phone: e.target.value })}
              />
              <InputField
                label="Email"
                type="email"
                required
                disabled={!canEdit}
                value={settings.email}
                onChange={(e) => setSettings({ ...settings, email: e.target.value })}
              />
              <InputField
                label="Address"
                required
                disabled={!canEdit}
                className="md:col-span-2"
                value={settings.address}
                onChange={(e) => setSettings({ ...settings, address: e.target.value })}
              />
              <SelectField
                label="Date Format"
                disabled={!canEdit}
                value={settings.date_format}
                onChange={(e) => setSettings({ ...settings, date_format: e.target.value as SettingsPayload['date_format'] })}
              >
                <option value="DD/MM/YYYY">DD/MM/YYYY</option>
                <option value="YYYY-MM-DD">YYYY-MM-DD</option>
                <option value="DD-MMM-YYYY">DD-MMM-YYYY</option>
              </SelectField>
              <InputField
                label="Receipt Prefix"
                required
                disabled={!canEdit}
                value={settings.receipt_prefix}
                onChange={(e) => setSettings({ ...settings, receipt_prefix: e.target.value })}
              />
              <InputField
                label="Receipt Footer Note"
                disabled={!canEdit}
                className="md:col-span-2"
                value={settings.receipt_footer_note}
                onChange={(e) => setSettings({ ...settings, receipt_footer_note: e.target.value })}
              />
            </div>
          )}

          {tab === 'financial' && (
            <div className="space-y-4">
              <div className="p-3 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-xs text-[#475569]">
                <strong>Snapshot Protection:</strong> Changes made here apply only to newly created groups and future calculations. Historical finalized auctions and fixed schedules remain immutable.
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <InputField
                  label="Default Bid Group Member Count"
                  type="number"
                  min="2"
                  max="100"
                  disabled={!canEdit}
                  value={settings.default_member_count}
                  onChange={(e) => setSettings({ ...settings, default_member_count: Number(e.target.value) })}
                />
                <SelectField
                  label="Default Dividend Rounding Policy"
                  disabled={!canEdit}
                  value={settings.default_rounding_policy}
                  onChange={(e) => setSettings({ ...settings, default_rounding_policy: e.target.value as SettingsPayload['default_rounding_policy'] })}
                >
                  <option value="FLOOR">Floor (Truncate fractional paise)</option>
                  <option value="ROUND_HALF_UP">Round Half Up</option>
                  <option value="CEIL">Ceiling</option>
                </SelectField>
                <InputField
                  label="Default Commission (Basis Points: 300 = 3%)"
                  type="number"
                  disabled={!canEdit}
                  value={settings.default_commission_bps}
                  onChange={(e) => setSettings({ ...settings, default_commission_bps: Number(e.target.value) })}
                />
                <InputField
                  label="Default Max Bid Limit (Basis Points: 4500 = 45%)"
                  type="number"
                  disabled={!canEdit}
                  value={settings.default_max_bid_bps}
                  onChange={(e) => setSettings({ ...settings, default_max_bid_bps: Number(e.target.value) })}
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs pt-2">
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    disabled={!canEdit}
                    checked={Boolean(settings.enforce_unique_fixed_withdrawal_month)}
                    onChange={(e) => setSettings({ ...settings, enforce_unique_fixed_withdrawal_month: e.target.checked ? 1 : 0 })}
                  />
                  Enforce unique Fixed Chit withdrawal slot per group
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    disabled={!canEdit}
                    checked={Boolean(settings.winner_receives_dividend)}
                    onChange={(e) => setSettings({ ...settings, winner_receives_dividend: e.target.checked ? 1 : 0 })}
                  />
                  Auction winners receive monthly dividend reduction
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    disabled={!canEdit}
                    checked={Boolean(settings.gst_enabled)}
                    onChange={(e) => setSettings({ ...settings, gst_enabled: e.target.checked ? 1 : 0 })}
                  />
                  Enable GST on commission (Pending CA/client confirmation)
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    disabled={!canEdit}
                    checked={Boolean(settings.late_fee_enabled)}
                    onChange={(e) => setSettings({ ...settings, late_fee_enabled: e.target.checked ? 1 : 0 })}
                  />
                  Enable late payment fees (Pending client confirmation)
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    disabled={!canEdit}
                    checked={Boolean(settings.kyc_require_before_chit_enrollment)}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        kyc_require_before_chit_enrollment: e.target.checked ? 1 : 0,
                      })
                    }
                  />
                  Require Verified KYC before Chit Enrollment (Client configurable)
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    disabled={!canEdit}
                    checked={Boolean(settings.kyc_require_before_payout)}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        kyc_require_before_payout: e.target.checked ? 1 : 0,
                      })
                    }
                  />
                  Require Verified KYC before Payout Disbursement (Client configurable)
                </label>
              </div>

              {/* Configurable KYC Document Categories */}
              {kycCategories.length > 0 && (
                <div className="pt-4 border-t border-[#E2E8F0] space-y-3">
                  <div>
                    <h4 className="text-xs font-bold text-[#14243A] uppercase tracking-wider">
                      Configurable KYC Document Categories
                    </h4>
                    <p className="text-[11px] text-[#758195]">
                      Enable, disable, or add additional KYC document categories beyond Aadhaar & PAN.
                    </p>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                    {kycCategories.map((cat) => (
                      <div
                        key={cat.id}
                        className="p-2.5 rounded-lg border border-[#E2E8F0] flex items-center justify-between gap-2 bg-[#F8FAFC]"
                      >
                        <div>
                          <div className="font-semibold text-[#182230]">{cat.label}</div>
                          <div className="text-[10px] text-[#758195]">{cat.code}</div>
                        </div>
                        <div className="flex items-center gap-2">
                          <label className="inline-flex items-center gap-1 cursor-pointer">
                            <input
                              type="checkbox"
                              disabled={!canEdit}
                              checked={cat.isMandatoryByDefault}
                              onChange={async (e) => {
                                const res = await api.patch<{ categories: KycDocumentCategory[] }>(
                                  `/api/kyc/categories/${cat.id}`,
                                  { isMandatoryByDefault: e.target.checked },
                                );
                                setKycCategories(res.categories);
                              }}
                            />
                            <span>Req</span>
                          </label>
                          <label className="inline-flex items-center gap-1 cursor-pointer">
                            <input
                              type="checkbox"
                              disabled={!canEdit}
                              checked={cat.isActive}
                              onChange={async (e) => {
                                const res = await api.patch<{ categories: KycDocumentCategory[] }>(
                                  `/api/kyc/categories/${cat.id}`,
                                  { isActive: e.target.checked },
                                );
                                setKycCategories(res.categories);
                              }}
                            />
                            <span>Active</span>
                          </label>
                        </div>
                      </div>
                    ))}
                  </div>
                  {canEdit && (
                    <div className="flex flex-wrap items-end gap-2 pt-1">
                      <InputField
                        label="New Category Code"
                        value={newCatCode}
                        onChange={(e) => setNewCatCode(e.target.value.toUpperCase())}
                        placeholder="e.g. RATION_CARD"
                        className="w-44"
                      />
                      <InputField
                        label="Display Label"
                        value={newCatLabel}
                        onChange={(e) => setNewCatLabel(e.target.value)}
                        placeholder="e.g. Ration Card"
                        className="w-56"
                      />
                      <label className="flex items-center gap-1.5 text-xs pb-2.5">
                        <input
                          type="checkbox"
                          checked={newCatRequired}
                          onChange={(e) => setNewCatRequired(e.target.checked)}
                        />
                        Mandatory
                      </label>
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        className="mb-0.5"
                        disabled={!newCatCode.trim() || !newCatLabel.trim()}
                        onClick={async () => {
                          try {
                            const res = await api.post<{ categories: KycDocumentCategory[] }>(
                              '/api/kyc/categories',
                              {
                                code: newCatCode.trim().toUpperCase(),
                                label: newCatLabel.trim(),
                                isMandatoryByDefault: newCatRequired,
                              },
                            );
                            setKycCategories(res.categories);
                            setNewCatCode('');
                            setNewCatLabel('');
                            setNewCatRequired(false);
                          } catch (err) {
                            setError(err instanceof Error ? err.message : 'Failed to add category');
                          }
                        }}
                      >
                        Add Category
                      </Button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {tab === 'confirmations' && (
            <div className="space-y-3">
              <p className="text-xs text-[#758195]">
                Track all 10 pending business/statutory rules requiring explicit client sign-off.
              </p>
              <div className="space-y-2.5">
                {Object.entries(confirmations).map(([key, item]) => (
                  <div key={key} className="p-3 rounded-lg border border-[#E2E8F0] flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                    <div>
                      <div className="font-semibold text-[#182230]">
                        {key.replace(/([A-Z])/g, ' $1').replace(/^./, (s) => s.toUpperCase())}
                      </div>
                      <div className="text-[#758195] mt-0.5">{item.note}</div>
                    </div>
                    <label className="inline-flex items-center gap-2 shrink-0 cursor-pointer">
                      <input
                        type="checkbox"
                        disabled={!canEdit}
                        checked={item.confirmed}
                        onChange={(e) =>
                          setConfirmations((prev) => ({
                            ...prev,
                            [key]: { ...prev[key], confirmed: e.target.checked },
                          }))
                        }
                      />
                      <Badge tone={item.confirmed ? 'success' : 'warning'}>
                        {item.confirmed ? 'Client Confirmed' : 'Awaiting Client'}
                      </Badge>
                    </label>
                  </div>
                ))}
              </div>
            </div>
          )}

          {tab === 'audit' && (
            <DataTable
              rows={auditLogs}
              keyExtractor={(r) => r.id}
              columns={[
                { key: 'time', header: 'Timestamp', render: (r) => r.created_at },
                { key: 'user', header: 'User', render: (r) => r.username || 'SYSTEM' },
                { key: 'action', header: 'Action', render: (r) => <Badge tone="navy">{r.action}</Badge> },
                { key: 'entity', header: 'Entity', render: (r) => `${r.entity_type}${r.entity_id ? ` #${r.entity_id}` : ''}` },
                {
                  key: 'details',
                  header: 'Details',
                  render: (r) => (
                    <span className="text-[11px] text-[#758195] max-w-xs truncate block">
                      {r.details_json}
                    </span>
                  ),
                },
              ]}
            />
          )}

          {tab !== 'audit' && canEdit && (
            <div className="flex justify-end pt-2 border-t border-[#E2E8F0]">
              <Button type="submit" loading={saving}>
                Save Configuration
              </Button>
            </div>
          )}
        </form>
      </Card>

      <ConfirmDialog
        open={clearConfirmOpen}
        onClose={() => setClearConfirmOpen(false)}
        onConfirm={handleClearDemo}
        title="Clear Demo Records"
        message="This removes only records marked as demo data (is_demo = 1). Real customer and transaction records are preserved."
        confirmLabel="Clear Demo Data"
        tone="danger"
      />
    </div>
  );
}
