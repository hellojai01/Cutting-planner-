import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  Lock,
  Mail,
  Scissors,
  ShieldCheck,
  User,
  UserPlus,
} from 'lucide-react';
import { api, persistAuthSession } from '../lib/api';
import type { EmployeeUser } from '../shared/types';
import { OfflineIndicator } from './OfflineIndicator';
import { PWAInstallButton } from './PWAInstallButton';

interface LoginViewProps {
  onAuthenticated: (user: EmployeeUser) => void;
  onOpenContact?: () => void;
}

type AuthTab = 'signin' | 'register';

export function LoginView({ onAuthenticated, onOpenContact }: LoginViewProps) {
  const [needsAdminSetup, setNeedsAdminSetup] = useState<boolean | null>(null);
  const [hasEnvAdminPasscode, setHasEnvAdminPasscode] = useState(false);
  const [authTab, setAuthTab] = useState<AuthTab>('signin');

  const [name, setName] = useState('');
  const [userId, setUserId] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingNotice, setPendingNotice] = useState<string | null>(null);

  useEffect(() => {
    api
      .getAuthStatus()
      .then((res) => {
        setNeedsAdminSetup(res.needsAdminSetup);
        setHasEnvAdminPasscode(res.hasEnvAdminPasscode);
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Unable to reach server');
        setNeedsAdminSetup(false);
      });
  }, []);

  const switchTab = (next: AuthTab) => {
    setAuthTab(next);
    setError(null);
    setPendingNotice(null);
    setPassword('');
    setConfirmPassword('');
    setShowPassword(false);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setPendingNotice(null);

    const cleanId = userId.trim();
    if (cleanId.length < 3 || /\s/.test(cleanId)) {
      setError('User ID must be at least 3 characters with no spaces.');
      return;
    }

    if (needsAdminSetup || authTab === 'register') {
      if (!name.trim()) {
        setError('Please enter your full name.');
        return;
      }
      if (password.length < 6) {
        setError('Password must be at least 6 characters.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match.');
        return;
      }
    }

    setLoading(true);
    try {
      if (needsAdminSetup) {
        const res = await api.setupAdmin({ name: name.trim(), email: cleanId, password });
        await persistAuthSession(res.token);
        onAuthenticated(res.user);
      } else if (authTab === 'register') {
        const res = await api.registerUser({ name: name.trim(), email: cleanId, password });
        setPendingNotice(
          res.message ||
            `Access request submitted for "${cleanId}". Sign in once the Administrator approves your ID.`
        );
        setPassword('');
        setConfirmPassword('');
        setName('');
      } else {
        const res = await api.login({ email: cleanId, password });
        await persistAuthSession(res.token);
        onAuthenticated(res.user);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setLoading(false);
    }
  };

  const isRegisterMode = !needsAdminSetup && authTab === 'register';

  return (
    <div className="min-h-screen bg-slate-100 flex flex-col justify-between overflow-x-clip">
      <OfflineIndicator />

      {/* Top Action Bar for Install App & Contact Us */}
      <div className="w-full max-w-4xl mx-auto px-4 pt-4 sm:px-6 lg:px-8 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-xs font-bold text-[#0B1F3A] tracking-wide">
          <Scissors className="w-4 h-4 text-teal-700" />
          <span>CUTTING PLANNER</span>
        </div>
        <div className="flex items-center gap-2">
          <PWAInstallButton compact />
          {onOpenContact && (
            <button
              type="button"
              onClick={onOpenContact}
              className="h-9 px-3 border border-slate-300 bg-white hover:bg-slate-50 text-[#0B1F3A] text-xs font-semibold rounded-md inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Mail className="w-3.5 h-3.5 text-teal-700 shrink-0" />
              <span>Contact Us</span>
            </button>
          )}
        </div>
      </div>

      <div className="flex-1 flex items-center justify-center px-4 py-6 sm:px-6 lg:px-8">
        <div className="w-full max-w-4xl bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden grid grid-cols-1 lg:grid-cols-12">
          {/* Left Industrial Context Panel */}
          <div className="lg:col-span-5 bg-[#0B1F3A] text-white p-6 sm:p-8 flex flex-col justify-between gap-6">
            <div>
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-md bg-teal-600 flex items-center justify-center shrink-0">
                  <Scissors className="w-5 h-5 text-white" />
                </div>
                <div className="min-w-0">
                  <h1 className="text-lg sm:text-xl font-bold tracking-tight truncate">
                    CUTTING PLANNER
                  </h1>
                  <p className="text-xs text-slate-300 truncate">
                    Stock Optimization &amp; Cutting Schedules
                  </p>
                </div>
              </div>

              <div className="mt-6 sm:mt-8 space-y-4">
                <h2 className="text-base sm:text-lg font-semibold leading-snug text-white">
                  Controlled Shop-Floor Access
                </h2>
                <p className="text-sm text-slate-300 leading-relaxed">
                  Operators sign in with an approved User ID and password to upload cutting lists,
                  pack stock bars with minimum waste, and export Excel &amp; Visual PDF plans.
                </p>
              </div>
            </div>

            <div className="border-t border-white/10 pt-4 space-y-2.5 text-xs text-slate-300">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-teal-400 shrink-0" />
                <span>Persistent sign-in across restarts</span>
              </div>
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-teal-400 shrink-0" />
                <span>New operator IDs require Administrator approval</span>
              </div>
              <div className="flex items-center gap-2">
                <Clock className="w-4 h-4 text-teal-400 shrink-0" />
                <span>Shared project history &amp; live inventory matching</span>
              </div>
            </div>
          </div>

          {/* Right Auth Form Panel */}
          <div className="lg:col-span-7 p-6 sm:p-8 flex flex-col justify-center">
            {needsAdminSetup === null ? (
              <div className="py-12 text-center text-sm text-slate-500">
                Checking workspace status...
              </div>
            ) : (
              <div className="w-full max-w-md mx-auto">
                {!needsAdminSetup && (
                  <div
                    role="tablist"
                    aria-label="Account access mode"
                    className="grid grid-cols-2 gap-1 p-1 bg-slate-100 border border-slate-200 rounded-lg mb-6"
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={authTab === 'signin'}
                      onClick={() => switchTab('signin')}
                      className={`h-10 px-3 rounded-md text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap flex items-center justify-center gap-2 ${
                        authTab === 'signin'
                          ? 'bg-[#0B1F3A] text-white'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <Lock className="w-4 h-4 shrink-0" />
                      <span>Sign In</span>
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={authTab === 'register'}
                      onClick={() => switchTab('register')}
                      className={`h-10 px-3 rounded-md text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap flex items-center justify-center gap-2 ${
                        authTab === 'register'
                          ? 'bg-[#0B1F3A] text-white'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <UserPlus className="w-4 h-4 shrink-0" />
                      <span>Request New ID</span>
                    </button>
                  </div>
                )}

                <div className="mb-5">
                  <h2 className="text-lg sm:text-xl font-bold text-[#0B1F3A]">
                    {needsAdminSetup
                      ? 'Create Administrator Account'
                      : isRegisterMode
                      ? 'Request New Operator ID'
                      : 'Operator & Admin Sign In'}
                  </h2>
                  <p className="text-sm text-slate-600 mt-1">
                    {needsAdminSetup
                      ? 'Set up the primary Administrator User ID and password to manage team approvals.'
                      : isRegisterMode
                      ? 'Create your User ID and password. The Administrator must approve your request before you can sign in.'
                      : hasEnvAdminPasscode
                      ? 'Enter your approved User ID and password, or administrator passcode.'
                      : 'Enter your approved User ID and password.'}
                  </p>
                </div>

                {error && (
                  <div
                    role="alert"
                    className="mb-4 p-3 rounded-md bg-red-50 border border-red-200 text-sm text-red-700"
                  >
                    {error}
                  </div>
                )}

                {pendingNotice && (
                  <div className="mb-4 p-4 rounded-md bg-teal-50 border border-teal-200 space-y-2">
                    <div className="flex items-start gap-2 text-sm font-semibold text-teal-900">
                      <CheckCircle2 className="w-4 h-4 text-teal-700 shrink-0 mt-0.5" />
                      <span>Approval Request Submitted</span>
                    </div>
                    <p className="text-xs text-teal-800 leading-relaxed">{pendingNotice}</p>
                    <button
                      type="button"
                      onClick={() => switchTab('signin')}
                      className="text-xs font-semibold text-[#0B1F3A] hover:underline cursor-pointer"
                    >
                      Return to Sign In
                    </button>
                  </div>
                )}

                <form onSubmit={handleSubmit} className="space-y-4">
                  {(needsAdminSetup || isRegisterMode) && (
                    <div>
                      <label
                        htmlFor="auth-full-name"
                        className="block text-xs font-semibold text-slate-700 mb-1.5"
                      >
                        {needsAdminSetup ? 'Administrator Name' : 'Full Name'}
                      </label>
                      <div className="relative">
                        <User className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          id="auth-full-name"
                          type="text"
                          required
                          value={name}
                          onChange={(e) => setName(e.target.value)}
                          placeholder={needsAdminSetup ? 'e.g. Rajesh Patel' : 'e.g. Rahul Sharma'}
                          className="w-full h-11 pl-9 pr-3 border border-slate-300 rounded-md text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600 focus:border-teal-600"
                        />
                      </div>
                    </div>
                  )}

                  <div>
                    <label
                      htmlFor="auth-user-id"
                      className="block text-xs font-semibold text-slate-700 mb-1.5"
                    >
                      User ID
                    </label>
                    <div className="relative">
                      <User className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        id="auth-user-id"
                        type="text"
                        required
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        value={userId}
                        onChange={(e) => setUserId(e.target.value)}
                        placeholder={
                          isRegisterMode
                            ? 'Choose a User ID (e.g. rahul01)'
                            : 'e.g. emp01 or name@company.com'
                        }
                        className="w-full h-11 pl-9 pr-3 border border-slate-300 rounded-md text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600 focus:border-teal-600"
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="auth-password"
                      className="block text-xs font-semibold text-slate-700 mb-1.5"
                    >
                      Password
                    </label>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        id="auth-password"
                        type={showPassword ? 'text' : 'password'}
                        required
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder={
                          needsAdminSetup || isRegisterMode
                            ? 'Minimum 6 characters'
                            : 'Enter your password'
                        }
                        className="w-full h-11 pl-9 pr-11 border border-slate-300 rounded-md text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600 focus:border-teal-600"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 flex items-center justify-center rounded text-slate-400 hover:text-slate-700 cursor-pointer"
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  {(needsAdminSetup || isRegisterMode) && (
                    <div>
                      <label
                        htmlFor="auth-confirm-password"
                        className="block text-xs font-semibold text-slate-700 mb-1.5"
                      >
                        Confirm Password
                      </label>
                      <div className="relative">
                        <ShieldCheck className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          id="auth-confirm-password"
                          type={showPassword ? 'text' : 'password'}
                          required
                          value={confirmPassword}
                          onChange={(e) => setConfirmPassword(e.target.value)}
                          placeholder="Re-enter password"
                          className="w-full h-11 pl-9 pr-3 border border-slate-300 rounded-md text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600 focus:border-teal-600"
                        />
                      </div>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full h-11 bg-[#0B1F3A] hover:bg-[#132f57] text-white text-sm font-semibold rounded-md flex items-center justify-center gap-2 transition-colors disabled:opacity-60 cursor-pointer whitespace-nowrap"
                  >
                    <span>
                      {loading
                        ? 'Please wait...'
                        : needsAdminSetup
                        ? 'Initialize Workspace'
                        : isRegisterMode
                        ? 'Submit Access Request'
                        : 'Sign In'}
                    </span>
                    <ArrowRight className="w-4 h-4 shrink-0" />
                  </button>
                </form>
              </div>
            )}
          </div>
        </div>
      </div>

      <footer className="text-center px-4 py-5 text-xs text-slate-500 flex flex-wrap items-center justify-center gap-3">
        <span>CUTTING PLANNER · Built by THE FOUNDER CIRCLE</span>
        {onOpenContact && (
          <>
            <span className="text-slate-300">·</span>
            <button
              type="button"
              onClick={onOpenContact}
              className="font-semibold text-[#0B1F3A] hover:text-teal-700 underline cursor-pointer"
            >
              Contact Us
            </button>
          </>
        )}
      </footer>
    </div>
  );
}
