import React, { useState } from 'react';
import { AuthProvider, useAuth } from '@/context/AuthContext';
import { AppShell, type NavRoute } from '@/components/layout/AppShell';
import { LoadingState } from '@/components/ui/Primitives';
import { AuthPage } from '@/pages/AuthPage';
import { DashboardPage } from '@/pages/DashboardPage';
import { CustomersPage } from '@/pages/CustomersPage';
import { FixedChitPage } from '@/pages/FixedChitPage';
import { BidChitPage } from '@/pages/BidChitPage';
import { PaymentsPage, ReceiptsPage } from '@/pages/PaymentsAndReceiptsPage';
import { ReportsPage } from '@/pages/ReportsPage';
import { NotificationsPage, SettingsPage, UsersPage } from '@/pages/AdminPages';

function MainApp() {
  const { user, loading } = useAuth();
  const [route, setRoute] = useState<NavRoute>('dashboard');
  const [selectedCustomerId, setSelectedCustomerId] = useState<number | null>(null);
  const [customerInitialTab, setCustomerInitialTab] = useState<'overview' | 'kyc'>('overview');
  const [selectedReceiptId, setSelectedReceiptId] = useState<number | null>(null);
  const [hasDemoData, setHasDemoData] = useState(false);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F4F6F9]">
        <LoadingState label="Verifying secure session..." />
      </div>
    );
  }

  if (!user) {
    return <AuthPage />;
  }

  const navigate = (next: NavRoute) => {
    setRoute(next);
    if (next !== 'customers') {
      setSelectedCustomerId(null);
      setCustomerInitialTab('overview');
    }
    if (next !== 'receipts') setSelectedReceiptId(null);
  };

  return (
    <AppShell
      activeRoute={route}
      onNavigate={navigate}
      hasDemoData={hasDemoData}
      onSelectCustomer={(id) => {
        setSelectedCustomerId(id);
        setRoute('customers');
      }}
    >
      {route === 'dashboard' && (
        <DashboardPage
          onNavigate={navigate}
          onOpenCustomerKyc={(customerId) => {
            setSelectedCustomerId(customerId);
            setCustomerInitialTab('kyc');
            setRoute('customers');
          }}
          onDemoStateChange={setHasDemoData}
        />
      )}
      {route === 'customers' && (
        <CustomersPage
          initialCustomerId={selectedCustomerId}
          initialTab={customerInitialTab}
          onClearInitialCustomer={() => {
            setSelectedCustomerId(null);
            setCustomerInitialTab('overview');
          }}
          onNavigateToFixed={() => navigate('fixed-chit')}
        />
      )}
      {route === 'fixed-chit' && <FixedChitPage />}
      {route === 'bid-chit' && <BidChitPage defaultFocus="groups" />}
      {route === 'auctions' && <BidChitPage defaultFocus="auctions" />}
      {route === 'payments' && (
        <PaymentsPage
          onViewReceipt={(receiptId) => {
            setSelectedReceiptId(receiptId);
            setRoute('receipts');
          }}
        />
      )}
      {route === 'receipts' && <ReceiptsPage initialReceiptId={selectedReceiptId} />}
      {route === 'reports' && <ReportsPage />}
      {route === 'notifications' && <NotificationsPage />}
      {route === 'users' && <UsersPage />}
      {route === 'settings' && <SettingsPage onDemoStateChange={setHasDemoData} />}
    </AppShell>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <MainApp />
    </AuthProvider>
  );
}
