import React, { useState } from 'react';
import { LayoutDashboard, Lock, ShieldCheck, UserPlus } from 'lucide-react';
import { Button, Card, ErrorBanner, InputField } from '@/components/ui/Primitives';
import { useAuth } from '@/context/AuthContext';
import { api } from '@/lib/api';

export function AuthPage() {
  const { needsInitialSetup, login, refreshSession, enterDevPreview } = useAuth();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Initial setup form state
  const [saName, setSaName] = useState('');
  const [saUser, setSaUser] = useState('');
  const [saEmail, setSaEmail] = useState('');
  const [saPass, setSaPass] = useState('');
  const [includeSecondAdmin, setIncludeSecondAdmin] = useState(true);
  const [adName, setAdName] = useState('');
  const [adUser, setAdUser] = useState('');
  const [adEmail, setAdEmail] = useState('');
  const [adPass, setAdPass] = useState('');

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await login(identifier, password);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await api.post('/api/auth/setup', {
        superAdmin: {
          fullName: saName,
          username: saUser,
          email: saEmail,
          password: saPass,
        },
        ...(includeSecondAdmin
          ? {
              secondAdmin: {
                fullName: adName,
                username: adUser,
                email: adEmail,
                password: adPass,
              },
            }
          : {}),
      });
      await refreshSession();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Initial setup failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F4F6F9] flex flex-col">
      {/* Website Navigation Header */}
      <header className="h-16 bg-white border-b border-[#E2E8F0] px-4 lg:px-6 flex items-center justify-between gap-4 sticky top-0 z-30">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-lg bg-[#14243A] text-white flex items-center justify-center font-bold text-sm shrink-0 shadow-xs">
            CF
          </div>
          <div className="min-w-0">
            <div className="text-sm font-bold text-[#182230] truncate">ChitFlow Pro</div>
            <div className="text-[10px] text-[#758195] truncate">
              Commercial Chit Fund Management
            </div>
          </div>
        </div>

        <nav className="flex items-center gap-2 sm:gap-3 shrink-0">
          <button
            type="button"
            onClick={enterDevPreview}
            className="inline-flex items-center gap-1.5 px-3 sm:px-3.5 py-2 rounded-lg bg-[#14243A] hover:bg-[#244A73] text-white text-xs font-semibold shadow-xs transition-colors cursor-pointer"
          >
            <LayoutDashboard className="w-3.5 h-3.5 text-[#7AB8FF] shrink-0" />
            <span>Admin</span>
          </button>
        </nav>
      </header>

      <div className="flex-1 flex flex-col justify-center items-center p-4">
        <div className="w-full max-w-lg">
          <div className="text-center mb-6">
            <div className="inline-flex items-center justify-center w-12 h-12 rounded-xl bg-[#14243A] text-white font-bold text-lg shadow-sm mb-3">
              CF
            </div>
            <h1 className="text-xl font-bold text-[#182230]">ChitFlow Pro</h1>
            <p className="text-xs text-[#758195] mt-1">
              Commercial Chit Fund Management & Accounting Platform
            </p>
          </div>

        {needsInitialSetup ? (
          <Card
            title="Initial Administrator Setup"
            subtitle="Configure your Super Admin and operational Admin accounts to secure the platform."
          >
            <form onSubmit={handleSetup} className="space-y-4">
              {error && <ErrorBanner message={error} />}

              <div className="p-3 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] space-y-3">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#14243A]">
                  <ShieldCheck className="w-4 h-4 text-[#3676B8]" />
                  Primary Super Admin Account
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <InputField
                    label="Full Name"
                    required
                    value={saName}
                    onChange={(e) => setSaName(e.target.value)}
                    placeholder="e.g. Rajesh Sharma"
                  />
                  <InputField
                    label="Username"
                    required
                    value={saUser}
                    onChange={(e) => setSaUser(e.target.value)}
                    placeholder="superadmin"
                  />
                  <InputField
                    label="Email"
                    type="email"
                    required
                    value={saEmail}
                    onChange={(e) => setSaEmail(e.target.value)}
                    placeholder="owner@company.in"
                  />
                  <InputField
                    label="Password"
                    type="password"
                    required
                    minLength={8}
                    value={saPass}
                    onChange={(e) => setSaPass(e.target.value)}
                    placeholder="Min. 8 characters"
                  />
                </div>
              </div>

              <div className="p-3 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] space-y-3">
                <label className="flex items-center justify-between cursor-pointer">
                  <span className="flex items-center gap-2 text-xs font-semibold text-[#14243A]">
                    <UserPlus className="w-4 h-4 text-[#16865C]" />
                    Create Second Admin Account (Recommended)
                  </span>
                  <input
                    type="checkbox"
                    checked={includeSecondAdmin}
                    onChange={(e) => setIncludeSecondAdmin(e.target.checked)}
                    className="rounded border-[#CBD5E1]"
                  />
                </label>

                {includeSecondAdmin && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                    <InputField
                      label="Full Name"
                      required
                      value={adName}
                      onChange={(e) => setAdName(e.target.value)}
                      placeholder="e.g. Anita Menon"
                    />
                    <InputField
                      label="Username"
                      required
                      value={adUser}
                      onChange={(e) => setAdUser(e.target.value)}
                      placeholder="admin2"
                    />
                    <InputField
                      label="Email"
                      type="email"
                      required
                      value={adEmail}
                      onChange={(e) => setAdEmail(e.target.value)}
                      placeholder="ops@company.in"
                    />
                    <InputField
                      label="Password"
                      type="password"
                      required
                      minLength={8}
                      value={adPass}
                      onChange={(e) => setAdPass(e.target.value)}
                      placeholder="Min. 8 characters"
                    />
                  </div>
                )}
              </div>

              <Button type="submit" loading={submitting} className="w-full" size="lg">
                Initialize Secure Workspace
              </Button>
            </form>
          </Card>
        ) : (
          <Card
            title="Administrator Sign In"
            subtitle="Sign in with your authorized Super Admin or Admin credentials."
          >
            <form onSubmit={handleLogin} className="space-y-4">
              {error && <ErrorBanner message={error} />}
              <InputField
                label="Username or Email"
                required
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder="Enter username or email"
                autoFocus
              />
              <InputField
                label="Password"
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter password"
              />
              <Button
                type="submit"
                loading={submitting}
                icon={<Lock className="w-4 h-4" />}
                className="w-full"
                size="lg"
              >
                Sign In to Dashboard
              </Button>
            </form>
          </Card>
        )}

        <p className="text-center text-[11px] text-[#758195] mt-4">
          All financial transactions use integer paise arithmetic and full audit logging.
        </p>
        </div>
      </div>
    </div>
  );
}
