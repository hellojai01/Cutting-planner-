import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  Clock,
  KeyRound,
  Plus,
  Shield,
  UserCheck,
  UserX,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import type {
  ApprovalStatus,
  AuditLogItem,
  EmployeeUser,
  MaterialDefault,
  UserRole,
} from '../shared/types';

interface SettingsViewProps {
  user: EmployeeUser;
}

function getUserStatusMeta(emp: EmployeeUser): { label: string; className: string } {
  const status: ApprovalStatus = emp.approvalStatus ?? (emp.active ? 'APPROVED' : 'PENDING');
  if (status === 'PENDING') {
    return { label: 'Pending Approval', className: 'text-amber-700 font-semibold' };
  }
  if (status === 'REJECTED') {
    return { label: 'Declined', className: 'text-red-700 font-semibold' };
  }
  if (!emp.active) {
    return { label: 'Disabled', className: 'text-slate-500 font-medium' };
  }
  return { label: 'Active', className: 'text-teal-700 font-semibold' };
}

export function SettingsView({ user }: SettingsViewProps) {
  const [materials, setMaterials] = useState<string[]>([]);
  const [profiles, setProfiles] = useState<string[]>([]);
  const [defaults, setDefaults] = useState<MaterialDefault[]>([]);
  const [stockConsumptionEnabled, setStockConsumptionEnabled] = useState(false);

  const [newMaterial, setNewMaterial] = useState('');
  const [newProfile, setNewProfile] = useState('');

  const [selectedMat, setSelectedMat] = useState('MS (Mild Steel)');
  const [selectedProf, setSelectedProf] = useState('Square Tube');
  const [defSection, setDefSection] = useState('50 x 50 x 3.0 mm');
  const [defStockLen, setDefStockLen] = useState(6000);
  const [defKerf, setDefKerf] = useState(3);
  const [defAllowance, setDefAllowance] = useState(0);

  const [employees, setEmployees] = useState<EmployeeUser[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>([]);
  const [empForm, setEmpForm] = useState({
    name: '',
    email: '',
    password: '',
    role: 'EMPLOYEE' as UserRole,
  });
  const [resetTarget, setResetTarget] = useState<{ id: number; name: string } | null>(null);
  const [resetPassword, setResetPassword] = useState('');

  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const cat = await api.getCatalog();
      setMaterials(cat.materials);
      setProfiles(cat.profiles);
      setDefaults(cat.defaults);
      setStockConsumptionEnabled(cat.stockConsumptionEnabled);

      if (user.role === 'ADMIN') {
        const [emps, logs] = await Promise.all([api.getEmployees(), api.getAuditLogs()]);
        setEmployees(emps);
        setAuditLogs(logs);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load settings.');
    }
  }, [user.role]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    const match = defaults.find(
      (d) => d.material === selectedMat && d.productType === selectedProf
    );
    if (match) {
      setDefSection(match.sectionSize);
      setDefStockLen(match.stockLength);
      setDefKerf(match.sawKerf);
      setDefAllowance(match.cuttingAllowance);
    }
  }, [selectedMat, selectedProf, defaults]);

  const pendingEmployees = useMemo(
    () => employees.filter((e) => e.approvalStatus === 'PENDING'),
    [employees]
  );

  const handleAddMaterial = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newMaterial.trim()) return;
    setError(null);
    setStatusMsg(null);
    try {
      await api.addCustomMaterial(newMaterial.trim());
      setNewMaterial('');
      setStatusMsg('Custom material added.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add material.');
    }
  };

  const handleAddProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newProfile.trim()) return;
    setError(null);
    setStatusMsg(null);
    try {
      await api.addCustomProfile(newProfile.trim());
      setNewProfile('');
      setStatusMsg('Custom product profile added.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add profile.');
    }
  };

  const handleSaveDefaults = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setStatusMsg(null);
    try {
      await api.saveMaterialDefault({
        material: selectedMat,
        productType: selectedProf,
        sectionSize: defSection,
        stockLength: Number(defStockLen),
        sawKerf: Number(defKerf),
        cuttingAllowance: Number(defAllowance),
      });
      setStatusMsg(`Saved defaults for ${selectedMat} · ${selectedProf}.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save defaults.');
    }
  };

  const handleToggleStockPolicy = async () => {
    setError(null);
    setStatusMsg(null);
    try {
      const res = await api.setStockConsumption(!stockConsumptionEnabled);
      setStockConsumptionEnabled(res.stockConsumptionEnabled);
      setStatusMsg(
        res.stockConsumptionEnabled
          ? 'Confirmed stock deduction enabled for cutting plans.'
          : 'Stock deduction disabled.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update setting.');
    }
  };

  const handleCreateEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setStatusMsg(null);
    try {
      await api.createEmployee({
        ...empForm,
        name: empForm.name.trim(),
        email: empForm.email.trim(),
      });
      setEmpForm({ name: '', email: '', password: '', role: 'EMPLOYEE' });
      setStatusMsg('User account created and approved.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create user.');
    }
  };

  const handleApproval = async (emp: EmployeeUser, status: 'APPROVED' | 'REJECTED') => {
    setError(null);
    setStatusMsg(null);
    try {
      await api.setEmployeeApproval(emp.id, status);
      setStatusMsg(
        status === 'APPROVED'
          ? `Approved access for ${emp.name} (${emp.email}).`
          : `Declined access request for ${emp.name} (${emp.email}).`
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update approval status.');
    }
  };

  const handleToggleEmployee = async (emp: EmployeeUser) => {
    setError(null);
    setStatusMsg(null);
    try {
      await api.setEmployeeStatus(emp.id, !emp.active);
      setStatusMsg(`${emp.name} is now ${!emp.active ? 'active' : 'disabled'}.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update user status.');
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget) return;
    setError(null);
    setStatusMsg(null);
    try {
      await api.resetEmployeePassword(resetTarget.id, resetPassword);
      setStatusMsg(`Password reset for ${resetTarget.name}.`);
      setResetTarget(null);
      setResetPassword('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reset password.');
    }
  };

  return (
    <div className="max-w-5xl space-y-6">
      <div>
        <h2 className="text-xl font-bold text-[#0B1F3A]">Settings</h2>
        <p className="text-sm text-slate-600 mt-0.5">
          Manage user access approvals, accounts, custom materials, profiles, and stock defaults.
        </p>
      </div>

      {error && (
        <div role="alert" className="p-3.5 rounded-md bg-red-50 border border-red-200 text-sm text-red-700">
          {error}
        </div>
      )}
      {statusMsg && (
        <div className="p-3.5 rounded-md bg-teal-50 border border-teal-200 text-sm text-teal-800">
          {statusMsg}
        </div>
      )}

      {/* Admin: Pending User ID Approvals & Team Access */}
      {user.role === 'ADMIN' && (
        <div className="bg-white border border-slate-200 rounded-lg p-5 sm:p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <Shield className="w-5 h-5 text-[#0B1F3A] shrink-0" />
              <div>
                <h3 className="text-base font-semibold text-[#0B1F3A]">
                  User ID Access &amp; Approvals
                </h3>
                <p className="text-xs text-slate-600">
                  Approve or decline operator ID requests and manage active accounts.
                </p>
              </div>
            </div>
            <div className="text-xs font-mono tabular-nums text-slate-600">
              {pendingEmployees.length} pending · {employees.filter((e) => e.active).length} active
            </div>
          </div>

          {/* Pending Requests Queue */}
          {pendingEmployees.length > 0 ? (
            <div className="border border-amber-200 bg-amber-50/70 rounded-lg p-4 space-y-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-amber-900">
                <Clock className="w-4 h-4 text-amber-700 shrink-0" />
                <span>Pending Approval Requests ({pendingEmployees.length})</span>
              </div>
              <div className="divide-y divide-amber-200/70 bg-white border border-amber-200 rounded-md">
                {pendingEmployees.map((emp) => (
                  <div
                    key={emp.id}
                    className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-sm text-[#0B1F3A] truncate">{emp.name}</div>
                      <div className="text-xs text-slate-600 mt-0.5 flex flex-wrap items-center gap-x-2">
                        <span className="font-mono text-slate-900">{emp.email}</span>
                        <span className="text-slate-300">·</span>
                        <span>Requested {emp.createdAt.slice(0, 10)}</span>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleApproval(emp, 'APPROVED')}
                        className="h-10 px-3.5 bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold rounded-md inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>Approve</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleApproval(emp, 'REJECTED')}
                        className="h-10 px-3.5 border border-red-200 bg-white hover:bg-red-50 text-red-700 text-xs font-semibold rounded-md inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                      >
                        <X className="w-3.5 h-3.5" />
                        <span>Decline</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="p-3.5 rounded-md bg-slate-50 border border-slate-200 text-xs text-slate-600">
              No pending User ID requests right now. New operator sign-ups will appear here for your approval.
            </div>
          )}

          {/* Create Approved User Form */}
          <form onSubmit={handleCreateEmployee} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <input
              type="text"
              required
              value={empForm.name}
              onChange={(e) => setEmpForm({ ...empForm, name: e.target.value })}
              placeholder="Full Name"
              className="h-11 sm:h-10 px-3 border border-slate-300 rounded-md text-sm min-w-0"
            />
            <input
              type="text"
              required
              autoCapitalize="none"
              autoCorrect="off"
              value={empForm.email}
              onChange={(e) => setEmpForm({ ...empForm, email: e.target.value })}
              placeholder="User ID (e.g. emp01)"
              className="h-11 sm:h-10 px-3 border border-slate-300 rounded-md text-sm min-w-0"
            />
            <input
              type="password"
              required
              minLength={6}
              value={empForm.password}
              onChange={(e) => setEmpForm({ ...empForm, password: e.target.value })}
              placeholder="Password (min 6)"
              className="h-11 sm:h-10 px-3 border border-slate-300 rounded-md text-sm min-w-0"
            />
            <select
              value={empForm.role}
              onChange={(e) =>
                setEmpForm({
                  ...empForm,
                  role: e.target.value === 'ADMIN' ? 'ADMIN' : 'EMPLOYEE',
                })
              }
              className="h-11 sm:h-10 px-3 border border-slate-300 rounded-md text-sm bg-white min-w-0"
            >
              <option value="EMPLOYEE">Employee</option>
              <option value="ADMIN">Admin</option>
            </select>
            <button
              type="submit"
              className="h-11 sm:h-10 px-4 bg-[#0B1F3A] hover:bg-[#132f57] text-white text-sm font-semibold rounded-md cursor-pointer whitespace-nowrap"
            >
              Add Approved User
            </button>
          </form>

          {/* Desktop Team Table */}
          <div className="hidden md:block overflow-x-auto border border-slate-200 rounded-md">
            <table className="w-full text-sm text-left">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                  <th className="py-2.5 px-4">Name</th>
                  <th className="py-2.5 px-4">User ID</th>
                  <th className="py-2.5 px-4">Role</th>
                  <th className="py-2.5 px-4">Status</th>
                  <th className="py-2.5 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {employees.map((emp) => {
                  const statusMeta = getUserStatusMeta(emp);
                  const isPending = emp.approvalStatus === 'PENDING';
                  const isRejected = emp.approvalStatus === 'REJECTED';
                  return (
                    <tr key={emp.id}>
                      <td className="py-2.5 px-4 font-medium text-[#0B1F3A]">{emp.name}</td>
                      <td className="py-2.5 px-4 font-mono text-xs text-slate-700">{emp.email}</td>
                      <td className="py-2.5 px-4 text-slate-700">{emp.role}</td>
                      <td className="py-2.5 px-4">
                        <span className={statusMeta.className}>{statusMeta.label}</span>
                      </td>
                      <td className="py-2.5 px-4 text-right">
                        <div className="inline-flex items-center gap-2">
                          {isPending && (
                            <>
                              <button
                                type="button"
                                onClick={() => void handleApproval(emp, 'APPROVED')}
                                className="h-8 px-2.5 bg-teal-700 hover:bg-teal-800 text-white rounded text-xs font-medium inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                              >
                                <Check className="w-3.5 h-3.5" />
                                <span>Approve</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleApproval(emp, 'REJECTED')}
                                className="h-8 px-2.5 border border-red-200 text-red-700 hover:bg-red-50 rounded text-xs font-medium inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                              >
                                <X className="w-3.5 h-3.5" />
                                <span>Decline</span>
                              </button>
                            </>
                          )}
                          {isRejected && (
                            <button
                              type="button"
                              onClick={() => void handleApproval(emp, 'APPROVED')}
                              className="h-8 px-2.5 bg-teal-700 hover:bg-teal-800 text-white rounded text-xs font-medium inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                            >
                              <Check className="w-3.5 h-3.5" />
                              <span>Approve</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setResetTarget({ id: emp.id, name: emp.name })}
                            className="h-8 px-2.5 border border-slate-300 rounded text-xs text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                          >
                            <KeyRound className="w-3.5 h-3.5" />
                            <span>Reset Password</span>
                          </button>
                          {emp.id !== user.id && !isPending && !isRejected && (
                            <button
                              type="button"
                              onClick={() => void handleToggleEmployee(emp)}
                              className="h-8 px-2.5 border border-slate-300 rounded text-xs text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                            >
                              {emp.active ? (
                                <>
                                  <UserX className="w-3.5 h-3.5 text-red-600" />
                                  <span>Disable</span>
                                </>
                              ) : (
                                <>
                                  <UserCheck className="w-3.5 h-3.5 text-teal-700" />
                                  <span>Enable</span>
                                </>
                              )}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile Team Cards */}
          <div className="md:hidden divide-y divide-slate-200 border border-slate-200 rounded-md">
            {employees.map((emp) => {
              const statusMeta = getUserStatusMeta(emp);
              const isPending = emp.approvalStatus === 'PENDING';
              const isRejected = emp.approvalStatus === 'REJECTED';
              return (
                <div key={emp.id} className="p-4 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-semibold text-sm text-[#0B1F3A] truncate">{emp.name}</div>
                      <div className="text-xs font-mono text-slate-600 truncate mt-0.5">{emp.email}</div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className={`text-xs ${statusMeta.className}`}>{statusMeta.label}</div>
                      <div className="text-[11px] text-slate-500 mt-0.5">{emp.role}</div>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {(isPending || isRejected) && (
                      <button
                        type="button"
                        onClick={() => void handleApproval(emp, 'APPROVED')}
                        className="h-10 px-3 bg-teal-700 text-white rounded text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>Approve</span>
                      </button>
                    )}
                    {isPending && (
                      <button
                        type="button"
                        onClick={() => void handleApproval(emp, 'REJECTED')}
                        className="h-10 px-3 border border-red-200 text-red-700 rounded text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                        <span>Decline</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setResetTarget({ id: emp.id, name: emp.name })}
                      className="h-10 px-3 border border-slate-300 rounded text-xs font-medium text-slate-700 inline-flex items-center gap-1 cursor-pointer"
                    >
                      <KeyRound className="w-3.5 h-3.5" />
                      <span>Reset Password</span>
                    </button>
                    {emp.id !== user.id && !isPending && !isRejected && (
                      <button
                        type="button"
                        onClick={() => void handleToggleEmployee(emp)}
                        className="h-10 px-3 border border-slate-300 rounded text-xs font-medium text-slate-700 inline-flex items-center gap-1 cursor-pointer"
                      >
                        {emp.active ? 'Disable' : 'Enable'}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Custom Materials & Product Profiles */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <h3 className="text-base font-semibold text-[#0B1F3A]">Material Settings</h3>
          <form onSubmit={handleAddMaterial} className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={newMaterial}
              onChange={(e) => setNewMaterial(e.target.value)}
              placeholder="Add custom material (e.g. Stainless Steel 304)"
              className="flex-1 h-11 sm:h-10 px-3 border border-slate-300 rounded-md text-sm min-w-0"
            />
            <button
              type="submit"
              className="h-11 sm:h-10 px-4 bg-[#0B1F3A] text-white text-sm font-medium rounded-md inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span>Add</span>
            </button>
          </form>
          <div className="text-xs text-slate-600 leading-relaxed">
            Available: {materials.join(' · ')}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <h3 className="text-base font-semibold text-[#0B1F3A]">Product / Profile Settings</h3>
          <form onSubmit={handleAddProfile} className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={newProfile}
              onChange={(e) => setNewProfile(e.target.value)}
              placeholder="Add custom profile (e.g. Z-Purlin)"
              className="flex-1 h-11 sm:h-10 px-3 border border-slate-300 rounded-md text-sm min-w-0"
            />
            <button
              type="submit"
              className="h-11 sm:h-10 px-4 bg-[#0B1F3A] text-white text-sm font-medium rounded-md inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span>Add</span>
            </button>
          </form>
          <div className="text-xs text-slate-600 leading-relaxed">
            Available: {profiles.join(' · ')}
          </div>
        </div>
      </div>

      {/* Remaining Admin Settings */}
      {user.role === 'ADMIN' && (
        <>
          {/* Default Stock Length & Kerf */}
          <div className="bg-white border border-slate-200 rounded-lg p-5 sm:p-6 space-y-4">
            <div>
              <h3 className="text-base font-semibold text-[#0B1F3A]">
                Default Stock Length &amp; Saw Kerf
              </h3>
              <p className="text-xs text-slate-600 mt-0.5">
                Configure automatic defaults loaded when an employee selects a material and profile.
              </p>
            </div>

            <form onSubmit={handleSaveDefaults} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Material</label>
                <select
                  value={selectedMat}
                  onChange={(e) => setSelectedMat(e.target.value)}
                  className="w-full h-10 px-3 border border-slate-300 rounded-md text-sm bg-white"
                >
                  {materials.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Product / Profile
                </label>
                <select
                  value={selectedProf}
                  onChange={(e) => setSelectedProf(e.target.value)}
                  className="w-full h-10 px-3 border border-slate-300 rounded-md text-sm bg-white"
                >
                  {profiles.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Default Section Size
                </label>
                <input
                  type="text"
                  required
                  value={defSection}
                  onChange={(e) => setDefSection(e.target.value)}
                  className="w-full h-10 px-3 border border-slate-300 rounded-md text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Default Stock Length (mm)
                </label>
                <input
                  type="number"
                  required
                  min={1}
                  value={defStockLen}
                  onChange={(e) => setDefStockLen(Number(e.target.value))}
                  className="w-full h-10 px-3 border border-slate-300 rounded-md text-sm font-mono tabular-nums"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Default Saw Kerf (mm)
                </label>
                <input
                  type="number"
                  required
                  min={0}
                  step="any"
                  value={defKerf}
                  onChange={(e) => setDefKerf(Number(e.target.value))}
                  className="w-full h-10 px-3 border border-slate-300 rounded-md text-sm font-mono tabular-nums"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Cutting Allowance (mm)
                </label>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={defAllowance}
                  onChange={(e) => setDefAllowance(Number(e.target.value))}
                  className="w-full h-10 px-3 border border-slate-300 rounded-md text-sm font-mono tabular-nums"
                />
              </div>

              <div className="sm:col-span-2 lg:col-span-3 flex justify-end">
                <button
                  type="submit"
                  className="w-full sm:w-auto h-10 px-5 bg-[#0B1F3A] hover:bg-[#132f57] text-white text-sm font-semibold rounded-md cursor-pointer whitespace-nowrap"
                >
                  Save Material Defaults
                </button>
              </div>
            </form>
          </div>

          {/* Stock Consumption Policy */}
          <div className="bg-white border border-slate-200 rounded-lg p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h3 className="text-base font-semibold text-[#0B1F3A]">Stock Consumption Policy</h3>
              <p className="text-xs text-slate-600 mt-0.5">
                Stock is never deducted automatically. Enable this option to allow confirmed
                deductions from generated cutting plans.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleToggleStockPolicy()}
              className={`h-10 px-4 rounded-md text-sm font-medium cursor-pointer whitespace-nowrap shrink-0 self-start sm:self-auto ${
                stockConsumptionEnabled
                  ? 'bg-teal-700 text-white'
                  : 'bg-slate-100 text-slate-700 border border-slate-300'
              }`}
            >
              {stockConsumptionEnabled ? 'Enabled (Confirmation Required)' : 'Disabled'}
            </button>
          </div>

          {/* Employee Activity / Audit Log */}
          <div className="bg-white border border-slate-200 rounded-lg p-5 sm:p-6 space-y-3">
            <h3 className="text-base font-semibold text-[#0B1F3A]">User Activity Log</h3>
            <div className="max-h-64 overflow-y-auto border border-slate-200 rounded-md divide-y divide-slate-100 text-xs">
              {auditLogs.map((log) => (
                <div
                  key={log.id}
                  className="px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1 sm:gap-3"
                >
                  <div className="min-w-0">
                    <span className="font-semibold text-slate-900">{log.employeeName}</span>
                    <span className="mx-2 text-slate-300">·</span>
                    <span className="text-slate-700">{log.action}</span>
                    <span className="mx-2 text-slate-300">·</span>
                    <span className="text-slate-500">
                      {log.entityType} #{log.entityId}
                    </span>
                  </div>
                  <span className="font-mono text-slate-500 shrink-0 tabular-nums">
                    {log.createdAt.slice(0, 16).replace('T', ' ')}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </>
      )}

      {/* Password Reset Modal */}
      {resetTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleResetPassword}
            className="bg-white rounded-lg border border-slate-200 max-w-sm w-full p-6 space-y-4"
          >
            <h3 className="text-base font-semibold text-[#0B1F3A]">
              Reset Password for {resetTarget.name}
            </h3>
            <input
              type="password"
              required
              minLength={6}
              value={resetPassword}
              onChange={(e) => setResetPassword(e.target.value)}
              placeholder="New password (min 6 characters)"
              className="w-full h-10 px-3 border border-slate-300 rounded-md text-sm"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setResetTarget(null);
                  setResetPassword('');
                }}
                className="h-10 px-3.5 border border-slate-300 rounded text-sm text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="h-10 px-4 bg-[#0B1F3A] text-white rounded text-sm font-medium cursor-pointer"
              >
                Update Password
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
