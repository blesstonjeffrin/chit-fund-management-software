import React, { useEffect, useState } from 'react';
import {
  BarChart3,
  Bell,
  Calendar,
  ChevronRight,
  CreditCard,
  FileText,
  Gavel,
  Layers,
  LayoutDashboard,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Receipt,
  Search,
  Settings,
  ShieldCheck,
  TrendingUp,
  UserCog,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { api } from '@/lib/api';
import { formatINR } from '@shared/money';

export type NavRoute =
  | 'dashboard'
  | 'customers'
  | 'fixed-chit'
  | 'bid-chit'
  | 'payments'
  | 'auctions'
  | 'receipts'
  | 'reports'
  | 'notifications'
  | 'users'
  | 'settings';

export const NAV_ITEMS: Array<{
  id: NavRoute;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'customers', label: 'Customers', icon: Users },
  { id: 'fixed-chit', label: 'Fixed Chit', icon: Layers },
  { id: 'bid-chit', label: 'Bid Chit', icon: TrendingUp },
  { id: 'payments', label: 'Payments', icon: CreditCard },
  { id: 'auctions', label: 'Auctions', icon: Gavel },
  { id: 'receipts', label: 'Receipts', icon: Receipt },
  { id: 'reports', label: 'Reports', icon: BarChart3 },
  { id: 'notifications', label: 'Notifications', icon: Bell },
  { id: 'users', label: 'User Management', icon: UserCog },
  { id: 'settings', label: 'Settings', icon: Settings },
];

interface SearchResults {
  customers: Array<{ id: number; customer_code: string; full_name: string; mobile: string }>;
  groups: Array<{ id: number; group_code: string; group_name: string; category: string }>;
  receipts: Array<{ id: number; receipt_number: string; amount_paise: number; customer_name: string }>;
}

export function AppShell({
  activeRoute,
  breadcrumbExtra,
  onNavigate,
  onSelectCustomer,
  hasDemoData,
  children,
}: {
  activeRoute: NavRoute;
  breadcrumbExtra?: string;
  onNavigate: (route: NavRoute) => void;
  onSelectCustomer?: (customerId: number) => void;
  hasDemoData?: boolean;
  children: React.ReactNode;
}) {
  const { user, isDevPreview, logout } = useAuth();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [searchResults, setSearchResults] = useState<SearchResults | null>(null);

  useEffect(() => {
    api
      .get<{ unreadCount: number }>('/api/admin/notifications')
      .then((res) => setUnreadCount(res.unreadCount))
      .catch(() => {});
  }, [activeRoute]);

  useEffect(() => {
    if (searchTerm.trim().length < 2) {
      setSearchResults(null);
      return;
    }
    const timer = setTimeout(() => {
      api
        .get<SearchResults>(`/api/search?q=${encodeURIComponent(searchTerm.trim())}`)
        .then(setSearchResults)
        .catch(() => setSearchResults(null));
    }, 200);
    return () => clearTimeout(timer);
  }, [searchTerm]);

  const activeNav = NAV_ITEMS.find((n) => n.id === activeRoute) || NAV_ITEMS[0];
  const todayFormatted = new Date().toLocaleDateString('en-IN', {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });

  const SidebarContent = ({ isMobile = false }: { isMobile?: boolean }) => (
    <div className="flex flex-col h-full bg-[#14243A] text-white select-none">
      {/* Brand */}
      <div className="h-16 px-4 border-b border-white/10 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2.5 overflow-hidden">
          <div className="w-8 h-8 rounded-lg bg-[#3676B8] flex items-center justify-center shrink-0 font-bold text-sm">
            CF
          </div>
          {(!collapsed || isMobile) && (
            <div className="truncate">
              <div className="text-sm font-bold tracking-tight">ChitFlow Pro</div>
              <div className="text-[10px] text-white/60">Financial Suite</div>
            </div>
          )}
        </div>
        {isMobile ? (
          <button
            onClick={() => setMobileOpen(false)}
            className="p-1 text-white/70 hover:text-white cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        ) : (
          <button
            onClick={() => setCollapsed((c) => !c)}
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="p-1.5 rounded-md text-white/70 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
          >
            {collapsed ? (
              <PanelLeftOpen className="w-4 h-4" />
            ) : (
              <PanelLeftClose className="w-4 h-4" />
            )}
          </button>
        )}
      </div>

      {/* Nav Links */}
      <nav className="flex-1 py-3 px-2.5 space-y-1 overflow-y-auto">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = item.id === activeRoute;
          return (
            <button
              key={item.id}
              onClick={() => {
                onNavigate(item.id);
                if (isMobile) setMobileOpen(false);
              }}
              title={collapsed && !isMobile ? item.label : undefined}
              className={`group relative w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-xs font-medium transition-all duration-150 cursor-pointer ${
                isActive
                  ? 'bg-[#244A73] text-white shadow-xs'
                  : 'text-white/75 hover:bg-white/8 hover:text-white'
              }`}
            >
              <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-[#7AB8FF]' : ''}`} />
              {(!collapsed || isMobile) && <span className="truncate">{item.label}</span>}
              {item.id === 'notifications' && unreadCount > 0 && (
                <span
                  className={`${
                    collapsed && !isMobile ? 'absolute top-1.5 right-1.5' : 'ml-auto'
                  } px-1.5 py-0.2 bg-[#D94B4B] text-white text-[10px] font-bold rounded-full`}
                >
                  {unreadCount}
                </span>
              )}
              {collapsed && !isMobile && (
                <span className="pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity absolute left-full ml-2 px-2 py-1 rounded bg-[#0F1B2C] text-white text-[11px] whitespace-nowrap z-50 shadow-lg border border-white/10">
                  {item.label}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Role Footer */}
      {(!collapsed || isMobile) && user && (
        <div className="p-3 border-t border-white/10 text-[11px] text-white/70 flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-[#7AB8FF] shrink-0" />
          <div className="truncate">
            <div className="font-semibold text-white truncate">{user.fullName}</div>
            <div className="text-[10px] text-white/60">{user.roleDisplayName}</div>
          </div>
        </div>
      )}
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[#F4F6F9]">
      {/* Desktop Sidebar */}
      <aside
        className={`hidden lg:block shrink-0 transition-all duration-200 no-print ${
          collapsed ? 'w-[68px]' : 'w-60'
        }`}
      >
        <div className="sticky top-0 h-screen">
          <SidebarContent />
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex no-print">
          <div className="w-64 h-full">
            <SidebarContent isMobile />
          </div>
          <div className="flex-1 bg-black/40" onClick={() => setMobileOpen(false)} />
        </div>
      )}

      {/* Main Column */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Header */}
        <header className="h-16 bg-white border-b border-[#E2E8F0] px-4 lg:px-6 flex items-center justify-between gap-4 sticky top-0 z-30 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-2 rounded-lg text-[#182230] hover:bg-[#F1F5F9] cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[11px] text-[#758195]">
                <span>ChitFlow Pro</span>
                <ChevronRight className="w-3 h-3" />
                <span className="text-[#244A73] font-medium">{activeNav.label}</span>
                {breadcrumbExtra && (
                  <>
                    <ChevronRight className="w-3 h-3" />
                    <span className="truncate max-w-[160px]">{breadcrumbExtra}</span>
                  </>
                )}
              </div>
              <div className="flex items-center gap-2">
                <h1 className="text-base font-bold text-[#182230] truncate">{activeNav.label}</h1>
                {isDevPreview && (
                  <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold tracking-wide uppercase bg-[#FEF3C7] text-[#92400E] border border-[#F59E0B]/40 shrink-0">
                    DEVELOPMENT PREVIEW MODE
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3">
            {/* Admin Dashboard Quick Button */}
            <button
              type="button"
              onClick={() => onNavigate('dashboard')}
              title="Open Admin Dashboard"
              className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg bg-[#14243A] hover:bg-[#244A73] text-white text-xs font-semibold transition-colors cursor-pointer shrink-0"
            >
              <LayoutDashboard className="w-3.5 h-3.5 text-[#7AB8FF] shrink-0" />
              <span>Admin</span>
            </button>

            {/* Global Search */}
            <div className="relative hidden md:block w-64 lg:w-72">
              <Search className="w-3.5 h-3.5 text-[#758195] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search customer, group, receipt..."
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg focus:outline-none focus:bg-white focus:border-[#3676B8]"
              />
              {searchResults && (
                <div className="absolute right-0 left-0 mt-1.5 bg-white border border-[#E2E8F0] rounded-lg shadow-lg z-50 max-h-80 overflow-y-auto p-2 space-y-2">
                  {searchResults.customers.length === 0 &&
                  searchResults.groups.length === 0 &&
                  searchResults.receipts.length === 0 ? (
                    <div className="text-xs text-[#758195] p-2 text-center">No matches found</div>
                  ) : (
                    <>
                      {searchResults.customers.map((c) => (
                        <button
                          key={`c-${c.id}`}
                          onClick={() => {
                            setSearchTerm('');
                            setSearchResults(null);
                            if (onSelectCustomer) onSelectCustomer(c.id);
                            else onNavigate('customers');
                          }}
                          className="w-full text-left px-2.5 py-1.5 rounded hover:bg-[#F1F5F9] flex items-center justify-between text-xs cursor-pointer"
                        >
                          <span className="font-medium text-[#182230]">{c.full_name}</span>
                          <span className="text-[#758195]">{c.customer_code}</span>
                        </button>
                      ))}
                      {searchResults.groups.map((g) => (
                        <button
                          key={`g-${g.category}-${g.id}`}
                          onClick={() => {
                            setSearchTerm('');
                            setSearchResults(null);
                            onNavigate(g.category === 'FIXED' ? 'fixed-chit' : 'bid-chit');
                          }}
                          className="w-full text-left px-2.5 py-1.5 rounded hover:bg-[#F1F5F9] flex items-center justify-between text-xs cursor-pointer"
                        >
                          <span className="font-medium text-[#182230]">{g.group_name}</span>
                          <span className="text-[#758195]">{g.category}</span>
                        </button>
                      ))}
                      {searchResults.receipts.map((r) => (
                        <button
                          key={`r-${r.id}`}
                          onClick={() => {
                            setSearchTerm('');
                            setSearchResults(null);
                            onNavigate('receipts');
                          }}
                          className="w-full text-left px-2.5 py-1.5 rounded hover:bg-[#F1F5F9] flex items-center justify-between text-xs cursor-pointer"
                        >
                          <span className="font-medium text-[#182230]">
                            <FileText className="w-3 h-3 inline mr-1" />
                            {r.receipt_number}
                          </span>
                          <span className="text-[#16865C] font-semibold">
                            {formatINR(r.amount_paise)}
                          </span>
                        </button>
                      ))}
                    </>
                  )}
                </div>
              )}
            </div>

            {/* Date Display */}
            <div className="hidden xl:flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-xs text-[#475569]">
              <Calendar className="w-3.5 h-3.5 text-[#758195]" />
              <span>{todayFormatted}</span>
            </div>

            {/* Notifications */}
            <button
              onClick={() => onNavigate('notifications')}
              className="relative p-2 rounded-lg border border-[#E2E8F0] bg-white hover:bg-[#F8FAFC] text-[#475569] cursor-pointer"
              title="Notifications"
            >
              <Bell className="w-4 h-4" />
              {unreadCount > 0 && (
                <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-[#D94B4B] text-white text-[10px] font-bold flex items-center justify-center">
                  {unreadCount > 9 ? '9+' : unreadCount}
                </span>
              )}
            </button>

            {/* Profile Dropdown */}
            <div className="relative">
              <button
                onClick={() => setProfileMenuOpen((o) => !o)}
                className="flex items-center gap-2 pl-2 pr-2.5 py-1 rounded-lg border border-[#E2E8F0] hover:bg-[#F8FAFC] cursor-pointer"
              >
                <div className="w-7 h-7 rounded-full bg-[#14243A] text-white text-xs font-bold flex items-center justify-center">
                  {user?.fullName?.slice(0, 2).toUpperCase() || 'AD'}
                </div>
                <div className="hidden sm:block text-left">
                  <div className="text-xs font-semibold text-[#182230] leading-tight">
                    {user?.fullName}
                  </div>
                  <div className="text-[10px] text-[#758195]">{user?.roleDisplayName}</div>
                </div>
              </button>

              {profileMenuOpen && (
                <div className="absolute right-0 mt-1.5 w-48 bg-white border border-[#E2E8F0] rounded-lg shadow-lg py-1 z-50">
                  <button
                    onClick={() => {
                      setProfileMenuOpen(false);
                      onNavigate('settings');
                    }}
                    className="w-full px-3.5 py-2 text-left text-xs text-[#182230] hover:bg-[#F8FAFC] flex items-center gap-2 cursor-pointer"
                  >
                    <Settings className="w-3.5 h-3.5 text-[#758195]" />
                    Company & Account Settings
                  </button>
                  <button
                    onClick={() => {
                      setProfileMenuOpen(false);
                      void logout();
                    }}
                    className="w-full px-3.5 py-2 text-left text-xs text-[#D94B4B] hover:bg-[#FEF2F2] flex items-center gap-2 cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    {isDevPreview ? 'Exit Preview / Sign In' : 'Sign Out'}
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Preview Mode Notice */}
        {isDevPreview && (
          <div className="bg-[#FEF3C7]/70 border-b border-[#F59E0B]/30 px-4 lg:px-6 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-[#92400E] no-print">
            <span>
              <strong>DEVELOPMENT PREVIEW MODE:</strong>{' '}
              {import.meta.env.DEV
                ? 'Direct local preview active without sign-in.'
                : 'Read-only sample data preview. Real customer records, transactions, and database writes are protected.'}
            </span>
            <button
              onClick={() => void logout()}
              className="underline font-semibold hover:text-[#14243A] cursor-pointer"
            >
              Administrator Sign In
            </button>
          </div>
        )}

        {/* Demo Data Notice */}
        {hasDemoData && (
          <div className="bg-[#D99A28]/12 border-b border-[#D99A28]/30 px-4 lg:px-6 py-2 flex items-center justify-between text-xs text-[#7C4D00] no-print">
            <span>
              <strong>Demo Dataset Active:</strong> Sample records marked as demo are currently loaded in the database for evaluation. Manage or clear demo data in Settings.
            </span>
            <button
              onClick={() => onNavigate('settings')}
              className="underline font-semibold hover:text-[#14243A] cursor-pointer"
            >
              Manage in Settings
            </button>
          </div>
        )}

        {/* Content */}
        <main className="flex-1 p-4 lg:p-6 max-w-[1440px] w-full mx-auto">{children}</main>
      </div>
    </div>
  );
}
