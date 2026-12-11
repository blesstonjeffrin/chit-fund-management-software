import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Inbox,
  Loader2,
  Search,
  X,
} from 'lucide-react';
import { formatINR } from '@shared/money';

// --- Button ---
type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'ghost';
type ButtonSize = 'sm' | 'md' | 'lg';

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  icon?: React.ReactNode;
}

export function Button({
  variant = 'primary',
  size = 'md',
  loading = false,
  icon,
  children,
  className = '',
  disabled,
  ...rest
}: ButtonProps) {
  const base =
    'inline-flex items-center justify-center gap-2 font-medium rounded-lg transition-all duration-150 focus:outline-none focus:ring-2 focus:ring-offset-1 disabled:opacity-55 disabled:cursor-not-allowed cursor-pointer';
  const variants: Record<ButtonVariant, string> = {
    primary: 'bg-[#14243A] text-white hover:bg-[#1C3352] focus:ring-[#3676B8] shadow-xs',
    secondary:
      'bg-white text-[#182230] border border-[#CBD5E1] hover:bg-[#F8FAFC] hover:border-[#94A3B8] focus:ring-[#3676B8]',
    danger: 'bg-[#D94B4B] text-white hover:bg-[#C03D3D] focus:ring-[#D94B4B]',
    ghost: 'bg-transparent text-[#244A73] hover:bg-[#EEF2F7] focus:ring-[#3676B8]',
  };
  const sizes: Record<ButtonSize, string> = {
    sm: 'text-xs px-2.5 py-1.5',
    md: 'text-sm px-3.5 py-2',
    lg: 'text-sm px-5 py-2.5',
  };

  return (
    <button
      className={`${base} ${variants[variant]} ${sizes[size]} ${className}`}
      disabled={disabled || loading}
      {...rest}
    >
      {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : icon}
      {children}
    </button>
  );
}

// --- Card ---
export function Card({
  children,
  className = '',
  title,
  subtitle,
  action,
  noPadding = false,
}: {
  children: React.ReactNode;
  className?: string;
  title?: string;
  subtitle?: string;
  action?: React.ReactNode;
  noPadding?: boolean;
}) {
  return (
    <div
      className={`bg-white border border-[#E2E8F0] rounded-lg shadow-card transition-shadow duration-150 ${className}`}
    >
      {(title || action) && (
        <div className="px-5 py-3.5 border-b border-[#E2E8F0] flex items-center justify-between gap-4">
          <div>
            {title && <h3 className="text-sm font-semibold text-[#182230]">{title}</h3>}
            {subtitle && <p className="text-xs text-[#758195] mt-0.5">{subtitle}</p>}
          </div>
          {action && <div className="shrink-0">{action}</div>}
        </div>
      )}
      <div className={noPadding ? '' : 'p-5'}>{children}</div>
    </div>
  );
}

// --- Badge ---
export type BadgeTone = 'neutral' | 'navy' | 'info' | 'success' | 'warning' | 'danger';

export function Badge({
  children,
  tone = 'neutral',
  className = '',
}: {
  children: React.ReactNode;
  tone?: BadgeTone;
  className?: string;
}) {
  const tones: Record<BadgeTone, string> = {
    neutral: 'bg-[#F1F5F9] text-[#475569] border-[#E2E8F0]',
    navy: 'bg-[#14243A]/10 text-[#14243A] border-[#14243A]/20',
    info: 'bg-[#3676B8]/10 text-[#244A73] border-[#3676B8]/25',
    success: 'bg-[#16865C]/10 text-[#16865C] border-[#16865C]/25',
    warning: 'bg-[#D99A28]/12 text-[#9A6700] border-[#D99A28]/30',
    danger: 'bg-[#D94B4B]/10 text-[#C03D3D] border-[#D94B4B]/25',
  };
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 text-[11px] font-semibold rounded border ${tones[tone]} ${className}`}
    >
      {children}
    </span>
  );
}

export function statusBadge(status: string) {
  const s = (status || '').toUpperCase();
  if (['ACTIVE', 'PAID', 'COMPLETED', 'FINALIZED', 'PAYOUT_COMPLETED'].includes(s)) {
    return <Badge tone="success">{s.replace(/_/g, ' ')}</Badge>;
  }
  if (['PENDING', 'PARTIALLY_PAID', 'PENDING_VERIFICATION', 'INACTIVE'].includes(s)) {
    return <Badge tone="warning">{s.replace(/_/g, ' ')}</Badge>;
  }
  if (['COMPANY_RESERVED', 'RESERVED'].includes(s)) {
    return <Badge tone="navy">{s.replace(/_/g, ' ')}</Badge>;
  }
  if (['OVERDUE', 'FAILED', 'REVERSED', 'BLACKLISTED', 'CANCELLED'].includes(s)) {
    return <Badge tone="danger">{s.replace(/_/g, ' ')}</Badge>;
  }
  return <Badge tone="neutral">{s.replace(/_/g, ' ')}</Badge>;
}

// --- CurrencyText ---
export function CurrencyText({
  paise,
  showSign = false,
  className = '',
}: {
  paise: number;
  showSign?: boolean;
  className?: string;
}) {
  return <span className={`tabular-nums ${className}`}>{formatINR(paise ?? 0, { showSign })}</span>;
}

// --- Form Fields ---
export function InputField({
  label,
  required,
  error,
  hint,
  className = '',
  ...props
}: React.InputHTMLAttributes<HTMLInputElement> & {
  label: string;
  required?: boolean;
  error?: string;
  hint?: string;
}) {
  return (
    <div className={className}>
      <label className="block text-xs font-semibold text-[#182230] mb-1.5">
        {label}
        {required && <span className="text-[#D94B4B] ml-0.5">*</span>}
      </label>
      <input
        {...props}
        className={`w-full px-3 py-2 text-sm bg-white border rounded-lg text-[#182230] placeholder:text-[#94A3B8] focus:outline-none focus:ring-2 focus:ring-[#3676B8]/25 focus:border-[#3676B8] transition-colors ${
          error ? 'border-[#D94B4B]' : 'border-[#CBD5E1]'
        }`}
      />
      {hint && !error && <p className="text-[11px] text-[#758195] mt-1">{hint}</p>}
      {error && <p className="text-[11px] text-[#D94B4B] mt-1">{error}</p>}
    </div>
  );
}

export function SelectField({
  label,
  required,
  error,
  children,
  className = '',
  ...props
}: React.SelectHTMLAttributes<HTMLSelectElement> & {
  label: string;
  required?: boolean;
  error?: string;
  children: React.ReactNode;
}) {
  return (
    <div className={className}>
      <label className="block text-xs font-semibold text-[#182230] mb-1.5">
        {label}
        {required && <span className="text-[#D94B4B] ml-0.5">*</span>}
      </label>
      <select
        {...props}
        className={`w-full px-3 py-2 text-sm bg-white border rounded-lg text-[#182230] focus:outline-none focus:ring-2 focus:ring-[#3676B8]/25 focus:border-[#3676B8] transition-colors ${
          error ? 'border-[#D94B4B]' : 'border-[#CBD5E1]'
        }`}
      >
        {children}
      </select>
      {error && <p className="text-[11px] text-[#D94B4B] mt-1">{error}</p>}
    </div>
  );
}

// --- Modal ---
export function Modal({
  open,
  onClose,
  title,
  subtitle,
  children,
  size = 'md',
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  size?: 'sm' | 'md' | 'lg' | 'xl';
}) {
  if (!open) return null;
  const widths = {
    sm: 'max-w-md',
    md: 'max-w-xl',
    lg: 'max-w-3xl',
    xl: 'max-w-5xl',
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#14243A]/45 backdrop-blur-[1px] animate-fadeIn">
      <div
        className={`bg-white w-full ${widths[size]} rounded-lg shadow-xl border border-[#E2E8F0] max-h-[90vh] flex flex-col overflow-hidden`}
      >
        <div className="px-5 py-4 border-b border-[#E2E8F0] flex items-start justify-between gap-4">
          <div>
            <h3 className="text-base font-semibold text-[#182230]">{title}</h3>
            {subtitle && <p className="text-xs text-[#758195] mt-0.5">{subtitle}</p>}
          </div>
          <button
            onClick={onClose}
            className="p-1 text-[#758195] hover:text-[#182230] rounded-md hover:bg-[#F1F5F9] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-5 overflow-y-auto">{children}</div>
      </div>
    </div>
  );
}

// --- ConfirmDialog ---
export function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title,
  message,
  confirmLabel = 'Confirm',
  tone = 'primary',
  loading = false,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  message: string;
  confirmLabel?: string;
  tone?: 'primary' | 'danger';
  loading?: boolean;
}) {
  return (
    <Modal open={open} onClose={onClose} title={title} size="sm">
      <p className="text-sm text-[#475569] leading-relaxed">{message}</p>
      <div className="mt-5 flex justify-end gap-2.5">
        <Button variant="secondary" onClick={onClose} disabled={loading}>
          Cancel
        </Button>
        <Button
          variant={tone === 'danger' ? 'danger' : 'primary'}
          onClick={onConfirm}
          loading={loading}
        >
          {confirmLabel}
        </Button>
      </div>
    </Modal>
  );
}

// --- Tabs ---
export function Tabs<T extends string>({
  tabs,
  active,
  onChange,
}: {
  tabs: Array<{ id: T; label: string; count?: number }>;
  active: T;
  onChange: (id: T) => void;
}) {
  return (
    <div className="border-b border-[#E2E8F0] flex items-center gap-1 overflow-x-auto">
      {tabs.map((tab) => {
        const isActive = tab.id === active;
        return (
          <button
            key={tab.id}
            onClick={() => onChange(tab.id)}
            className={`px-3.5 py-2.5 text-xs font-semibold border-b-2 whitespace-nowrap transition-colors cursor-pointer ${
              isActive
                ? 'border-[#14243A] text-[#14243A]'
                : 'border-transparent text-[#758195] hover:text-[#182230]'
            }`}
          >
            {tab.label}
            {tab.count !== undefined && (
              <span
                className={`ml-1.5 px-1.5 py-0.5 text-[10px] rounded-full ${
                  isActive ? 'bg-[#14243A] text-white' : 'bg-[#F1F5F9] text-[#475569]'
                }`}
              >
                {tab.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

// --- States ---
export function LoadingState({ label = 'Loading records...' }: { label?: string }) {
  return (
    <div className="flex flex-col items-center justify-center py-14 text-[#758195]">
      <Loader2 className="w-6 h-6 animate-spin text-[#3676B8] mb-2.5" />
      <p className="text-xs font-medium">{label}</p>
    </div>
  );
}

export function EmptyState({
  title = 'No records found',
  description = 'Try adjusting your filters or create a new record.',
  action,
}: {
  title?: string;
  description?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center py-12 px-4 text-center">
      <div className="w-10 h-10 rounded-full bg-[#F1F5F9] flex items-center justify-center text-[#758195] mb-3">
        <Inbox className="w-5 h-5" />
      </div>
      <p className="text-sm font-semibold text-[#182230]">{title}</p>
      <p className="text-xs text-[#758195] mt-1 max-w-sm">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ErrorBanner({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="p-3.5 rounded-lg bg-[#D94B4B]/8 border border-[#D94B4B]/25 flex items-center justify-between gap-3 text-sm text-[#B91C1C]">
      <div className="flex items-center gap-2.5">
        <AlertCircle className="w-4 h-4 shrink-0" />
        <span className="text-xs font-medium">{message}</span>
      </div>
      {onRetry && (
        <Button size="sm" variant="secondary" onClick={onRetry}>
          Retry
        </Button>
      )}
    </div>
  );
}

// --- DataTable ---
export interface ColumnDef<T> {
  key: string;
  header: string;
  align?: 'left' | 'right' | 'center';
  sortValue?: (row: T) => string | number;
  render: (row: T) => React.ReactNode;
}

export function DataTable<T>({
  rows,
  columns,
  keyExtractor,
  loading = false,
  error = null,
  onRetry,
  searchPlaceholder = 'Search...',
  searchValue,
  onSearchChange,
  filterSlot,
  pageSize = 10,
  emptyTitle,
  emptyDescription,
  onRowClick,
}: {
  rows: T[];
  columns: ColumnDef<T>[];
  keyExtractor: (row: T) => string | number;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  searchPlaceholder?: string;
  searchValue?: string;
  onSearchChange?: (val: string) => void;
  filterSlot?: React.ReactNode;
  pageSize?: number;
  emptyTitle?: string;
  emptyDescription?: string;
  onRowClick?: (row: T) => void;
}) {
  const [localSearch, setLocalSearch] = useState('');
  const [sortKey, setSortKey] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [page, setPage] = useState(1);

  const effectiveSearch = searchValue !== undefined ? searchValue : localSearch;

  const sortedRows = useMemo(() => {
    let list = [...rows];
    if (searchValue === undefined && localSearch.trim()) {
      const q = localSearch.toLowerCase();
      list = list.filter((r) => JSON.stringify(r).toLowerCase().includes(q));
    }
    if (sortKey) {
      const col = columns.find((c) => c.key === sortKey);
      if (col?.sortValue) {
        const getter = col.sortValue;
        list.sort((a, b) => {
          const va = getter(a);
          const vb = getter(b);
          if (va < vb) return sortDir === 'asc' ? -1 : 1;
          if (va > vb) return sortDir === 'asc' ? 1 : -1;
          return 0;
        });
      }
    }
    return list;
  }, [rows, columns, sortKey, sortDir, searchValue, localSearch]);

  const totalPages = Math.max(1, Math.ceil(sortedRows.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pagedRows = sortedRows.slice((safePage - 1) * pageSize, safePage * pageSize);

  const toggleSort = (key: string) => {
    if (sortKey === key) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir('asc');
    }
  };

  return (
    <div className="bg-white border border-[#E2E8F0] rounded-lg shadow-card overflow-hidden">
      {(onSearchChange || searchValue === undefined || filterSlot) && (
        <div className="px-4 py-3 border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-3 bg-[#F8FAFC]">
          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 text-[#758195] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={effectiveSearch}
              onChange={(e) => {
                setPage(1);
                if (onSearchChange) onSearchChange(e.target.value);
                else setLocalSearch(e.target.value);
              }}
              placeholder={searchPlaceholder}
              className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-[#CBD5E1] rounded-md text-[#182230] placeholder:text-[#94A3B8] focus:outline-none focus:ring-2 focus:ring-[#3676B8]/25 focus:border-[#3676B8]"
            />
          </div>
          {filterSlot && <div className="flex flex-wrap items-center gap-2">{filterSlot}</div>}
        </div>
      )}

      {error ? (
        <div className="p-4">
          <ErrorBanner message={error} onRetry={onRetry} />
        </div>
      ) : loading ? (
        <LoadingState />
      ) : pagedRows.length === 0 ? (
        <EmptyState title={emptyTitle} description={emptyDescription} />
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC]">
                  {columns.map((col) => {
                    const alignCls =
                      col.align === 'right'
                        ? 'text-right'
                        : col.align === 'center'
                          ? 'text-center'
                          : 'text-left';
                    return (
                      <th
                        key={col.key}
                        className={`px-4 py-2.5 text-[11px] font-semibold uppercase tracking-wider text-[#758195] whitespace-nowrap ${alignCls}`}
                      >
                        {col.sortValue ? (
                          <button
                            onClick={() => toggleSort(col.key)}
                            className="inline-flex items-center gap-1 hover:text-[#182230] cursor-pointer"
                          >
                            {col.header}
                            {sortKey === col.key ? (
                              sortDir === 'asc' ? (
                                <ArrowUp className="w-3 h-3" />
                              ) : (
                                <ArrowDown className="w-3 h-3" />
                              )
                            ) : (
                              <ArrowUpDown className="w-3 h-3 opacity-40" />
                            )}
                          </button>
                        ) : (
                          col.header
                        )}
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] text-sm">
                {pagedRows.map((row) => (
                  <tr
                    key={keyExtractor(row)}
                    onClick={onRowClick ? () => onRowClick(row) : undefined}
                    className={`transition-colors hover:bg-[#F8FAFC] ${
                      onRowClick ? 'cursor-pointer' : ''
                    }`}
                  >
                    {columns.map((col) => {
                      const alignCls =
                        col.align === 'right'
                          ? 'text-right'
                          : col.align === 'center'
                            ? 'text-center'
                            : 'text-left';
                      return (
                        <td
                          key={col.key}
                          className={`px-4 py-3 text-xs text-[#182230] whitespace-nowrap ${alignCls}`}
                        >
                          {col.render(row)}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="px-4 py-2.5 border-t border-[#E2E8F0] bg-[#F8FAFC] flex items-center justify-between text-xs text-[#758195]">
            <span>
              Showing {(safePage - 1) * pageSize + 1}–
              {Math.min(safePage * pageSize, sortedRows.length)} of {sortedRows.length} records
            </span>
            <div className="flex items-center gap-1.5">
              <button
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={safePage === 1}
                className="p-1 rounded border border-[#CBD5E1] bg-white disabled:opacity-40 hover:bg-[#F1F5F9] cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <span className="px-2 font-medium text-[#182230]">
                {safePage} / {totalPages}
              </span>
              <button
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                disabled={safePage === totalPages}
                className="p-1 rounded border border-[#CBD5E1] bg-white disabled:opacity-40 hover:bg-[#F1F5F9] cursor-pointer"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
