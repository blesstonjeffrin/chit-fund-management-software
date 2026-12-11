import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import type { AuthUser, PermissionKey } from '@shared/types';

interface AuthContextValue {
  user: AuthUser | null;
  loading: boolean;
  needsInitialSetup: boolean;
  isDevPreview: boolean;
  refreshSession: () => Promise<void>;
  enterDevPreview: () => void;
  login: (identifier: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  hasPermission: (permission: PermissionKey) => boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const DEV_PREVIEW_ADMIN_USER: AuthUser = {
  id: 0,
  username: 'dev-preview',
  fullName: 'Development Preview Admin',
  email: 'preview@localhost.local',
  roleId: 0,
  roleName: 'SUPER_ADMIN',
  roleDisplayName: 'Super Admin (Preview)',
  permissions: [
    'customers.view',
    'customers.manage',
    'kyc.view',
    'kyc.verify',
    'fixed_chit.view',
    'fixed_chit.manage',
    'bid_chit.view',
    'bid_chit.manage',
    'bid_chit.auction',
    'payments.view',
    'payments.record',
    'payments.verify',
    'payments.reverse',
    'payouts.manage',
    'receipts.view',
    'reports.view',
    'reports.export',
    'notifications.view',
    'notifications.manage',
    'users.manage',
    'audit.view',
    'settings.manage',
  ],
  isActive: true,
  lastLoginAt: null,
  createdAt: '',
};

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(import.meta.env.DEV ? DEV_PREVIEW_ADMIN_USER : null);
  const [loading, setLoading] = useState(!import.meta.env.DEV);
  const [needsInitialSetup, setNeedsInitialSetup] = useState(false);
  const [isDevPreview, setIsDevPreview] = useState(import.meta.env.DEV);

  const enterDevPreview = useCallback(() => {
    if (!import.meta.env.DEV) return;
    setIsDevPreview(true);
    setUser(DEV_PREVIEW_ADMIN_USER);
    setNeedsInitialSetup(false);
    setLoading(false);
  }, []);

  const refreshSession = useCallback(async () => {
    setLoading(true);
    try {
      const status = await api.get<{ needsInitialSetup: boolean }>('/api/auth/status');
      setNeedsInitialSetup(status.needsInitialSetup);
      if (status.needsInitialSetup) {
        setUser(null);
        return;
      }
      const me = await api.get<{ user: AuthUser }>('/api/auth/me');
      setIsDevPreview(false);
      setUser(me.user);
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (import.meta.env.DEV) {
      // Temporary local-dev-only bypass: open Admin Dashboard directly without login.
      enterDevPreview();
      return;
    }
    void refreshSession();
  }, [enterDevPreview, refreshSession]);

  const login = async (identifier: string, password: string) => {
    const res = await api.post<{ user: AuthUser }>('/api/auth/login', { identifier, password });
    setIsDevPreview(false);
    setUser(res.user);
    setNeedsInitialSetup(false);
  };

  const logout = async () => {
    try {
      if (!isDevPreview) {
        await api.post('/api/auth/logout');
      }
    } finally {
      setIsDevPreview(false);
      setUser(null);
    }
  };

  const hasPermission = (permission: PermissionKey) => {
    return Boolean(user?.permissions.includes(permission));
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        needsInitialSetup,
        isDevPreview,
        refreshSession,
        enterDevPreview,
        login,
        logout,
        hasPermission,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
