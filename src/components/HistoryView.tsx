import React, { useCallback, useEffect, useState } from 'react';
import {
  Copy,
  Edit3,
  Eye,
  FileSpreadsheet,
  FileText,
  Lock,
  Search,
  Trash2,
  Users,
} from 'lucide-react';
import { api, downloadAuthenticatedFile } from '../lib/api';
import type { CuttingPlanRecord, EmployeeUser } from '../shared/types';
import { PlanResultView } from './PlanResultView';

interface HistoryViewProps {
  user: EmployeeUser;
  selectedPlanId: number | null;
  onSelectPlanId: (id: number | null) => void;
  onDuplicate: (plan: CuttingPlanRecord) => void;
  onEdit: (plan: CuttingPlanRecord) => void;
}

export function HistoryView({
  user,
  selectedPlanId,
  onSelectPlanId,
  onDuplicate,
  onEdit,
}: HistoryViewProps) {
  const [plans, setPlans] = useState<CuttingPlanRecord[]>([]);
  const [materials, setMaterials] = useState<string[]>([]);
  const [employees, setEmployees] = useState<EmployeeUser[]>([]);

  const [search, setSearch] = useState('');
  const [materialFilter, setMaterialFilter] = useState('ALL');
  const [employeeFilter, setEmployeeFilter] = useState('ALL');
  const [dateFilter, setDateFilter] = useState('');

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activePlan, setActivePlan] = useState<CuttingPlanRecord | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<CuttingPlanRecord | null>(null);

  const loadPlans = useCallback(async () => {
    setLoading(true);
    try {
      const list = await api.getPlans({
        search,
        material: materialFilter,
        employeeId: employeeFilter,
        date: dateFilter,
      });
      setPlans(list);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load history.');
    } finally {
      setLoading(false);
    }
  }, [search, materialFilter, employeeFilter, dateFilter]);

  useEffect(() => {
    void loadPlans();
  }, [loadPlans]);

  useEffect(() => {
    api
      .getCatalog()
      .then((c) => setMaterials(c.materials))
      .catch(() => {});
    if (user.role === 'ADMIN') {
      api
        .getEmployees()
        .then(setEmployees)
        .catch(() => {});
    }
  }, [user.role]);

  useEffect(() => {
    if (!selectedPlanId) {
      setActivePlan(null);
      return;
    }
    api
      .getPlan(selectedPlanId)
      .then(setActivePlan)
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Failed to open cutting plan.');
        onSelectPlanId(null);
      });
  }, [selectedPlanId, onSelectPlanId]);

  const handleOpenPlan = async (id: number) => {
    onSelectPlanId(id);
  };

  const handleActionOnDetails = async (plan: CuttingPlanRecord, action: 'duplicate' | 'edit') => {
    const full = plan.bars ? plan : await api.getPlan(plan.id);
    if (action === 'duplicate') onDuplicate(full);
    else onEdit(full);
  };

  const handleDownload = async (plan: CuttingPlanRecord, kind: 'excel' | 'pdf' | 'template-pdf') => {
    try {
      const ext = kind === 'excel' ? 'xlsx' : 'pdf';
      const safeNum = (plan.projectNumber?.trim() || plan.projectName?.trim() || `PLAN_${plan.id}`).replace(
        /[^a-zA-Z0-9_-]/g,
        '_'
      );
      const prefix =
        kind === 'pdf'
          ? `CuttingPlan_Visual_${safeNum}`
          : `CuttingPlan_Template_${safeNum}`;
      await downloadAuthenticatedFile(
        `/api/plans/${plan.id}/${kind}`,
        `${prefix}.${ext}`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Download failed.');
    }
  };

  const handleToggleVisibility = async (plan: CuttingPlanRecord) => {
    const next = plan.visibility === 'PRIVATE' ? 'SHARED' : 'PRIVATE';
    try {
      await api.setPlanVisibility(plan.id, next);
      await loadPlans();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update visibility.');
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      await api.deletePlan(deleteTarget.id);
      setDeleteTarget(null);
      await loadPlans();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete plan.');
      setDeleteTarget(null);
    }
  };

  if (activePlan) {
    return (
      <PlanResultView
        plan={activePlan}
        user={user}
        onDuplicate={(p) => void handleActionOnDetails(p, 'duplicate')}
        onEdit={(p) => void handleActionOnDetails(p, 'edit')}
        onBack={() => onSelectPlanId(null)}
        onPlanUpdated={(updated) => {
          setActivePlan(updated);
          void loadPlans();
        }}
      />
    );
  }

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-bold text-[#0B1F3A]">Project History</h2>
        <p className="text-sm text-slate-600 mt-0.5">
          Search, reopen, duplicate, or download previously generated cutting plans.
        </p>
      </div>

      {/* Filters */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search project name or number..."
            className="w-full h-10 pl-9 pr-3 border border-slate-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
          />
        </div>

        <select
          value={materialFilter}
          onChange={(e) => setMaterialFilter(e.target.value)}
          className="h-10 px-3 border border-slate-300 rounded-md text-sm bg-white focus:outline-none focus:ring-2 focus:ring-teal-600"
        >
          <option value="ALL">All Materials</option>
          {materials.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>

        <input
          type="date"
          value={dateFilter}
          onChange={(e) => setDateFilter(e.target.value)}
          className="h-10 px-3 border border-slate-300 rounded-md text-sm font-mono focus:outline-none focus:ring-2 focus:ring-teal-600"
        />

        {user.role === 'ADMIN' ? (
          <select
            value={employeeFilter}
            onChange={(e) => setEmployeeFilter(e.target.value)}
            className="h-10 px-3 border border-slate-300 rounded-md text-sm bg-white focus:outline-none focus:ring-2 focus:ring-teal-600"
          >
            <option value="ALL">All Employees</option>
            {employees.map((emp) => (
              <option key={emp.id} value={String(emp.id)}>
                {emp.name}
              </option>
            ))}
          </select>
        ) : (
          <button
            type="button"
            onClick={() => {
              setSearch('');
              setMaterialFilter('ALL');
              setDateFilter('');
            }}
            className="h-10 px-3 border border-slate-300 rounded-md text-sm text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            Reset Filters
          </button>
        )}
      </div>

      {error && (
        <div role="alert" className="p-3 rounded-md bg-red-50 border border-red-200 text-sm text-red-700">
          {error}
        </div>
      )}

      {/* Desktop Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        {loading ? (
          <div className="p-8 text-sm text-slate-500 text-center">Loading project history...</div>
        ) : plans.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            No matching cutting plans found.
          </div>
        ) : (
          <>
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                    <th className="py-3 px-4">Project</th>
                    <th className="py-3 px-4">Material &amp; Profile</th>
                    <th className="py-3 px-4">Employee</th>
                    <th className="py-3 px-4">Date</th>
                    <th className="py-3 px-4 text-right">Bars</th>
                    <th className="py-3 px-4 text-right">Util.</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {plans.map((plan) => {
                    const canModify = user.role === 'ADMIN' || plan.employeeId === user.id;
                    return (
                      <tr key={plan.id} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4">
                          <button
                            type="button"
                            onClick={() => void handleOpenPlan(plan.id)}
                            className="font-semibold text-[#0B1F3A] hover:text-teal-700 text-left cursor-pointer"
                          >
                            {plan.projectName || `Cutting Plan #${plan.id}`}
                          </button>
                          {plan.projectNumber && (
                            <div className="text-xs text-slate-500 font-mono">
                              #{plan.projectNumber}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4">
                          <div className="text-slate-900">{plan.material}</div>
                          <div className="text-xs text-slate-500">
                            {[plan.productType, plan.sectionSize].filter(Boolean).join(' · ')}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-slate-700">{plan.employeeName}</td>
                        <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-600">
                          {plan.projectDate}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums font-medium">
                          {plan.totalBars}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-teal-700 font-medium">
                          {plan.utilisationPercent.toFixed(1)}%
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-700">
                          {plan.status}
                          {plan.visibility === 'PRIVATE' ? ' · Private' : ''}
                        </td>
                        <td className="py-3 px-4 text-right">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => void handleOpenPlan(plan.id)}
                              title="Open Plan"
                              className="p-1.5 rounded hover:bg-slate-100 text-slate-700 cursor-pointer"
                            >
                              <Eye className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDownload(plan, 'pdf')}
                              title="Download Visual Cutting Plan PDF"
                              className="p-1.5 rounded hover:bg-slate-100 text-[#0B1F3A] cursor-pointer"
                            >
                              <FileText className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDownload(plan, 'excel')}
                              title="Download Excel Template Report"
                              className="p-1.5 rounded hover:bg-slate-100 text-teal-700 cursor-pointer"
                            >
                              <FileSpreadsheet className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDownload(plan, 'template-pdf')}
                              title="Download Excel Template Report PDF"
                              className="p-1.5 rounded hover:bg-slate-100 text-[#1F7A8C] cursor-pointer"
                            >
                              <FileText className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleActionOnDetails(plan, 'duplicate')}
                              title="Duplicate Plan"
                              className="p-1.5 rounded hover:bg-slate-100 text-slate-600 cursor-pointer"
                            >
                              <Copy className="w-4 h-4" />
                            </button>
                            {canModify && (
                              <button
                                type="button"
                                onClick={() => void handleActionOnDetails(plan, 'edit')}
                                title="Edit & Regenerate"
                                className="p-1.5 rounded hover:bg-slate-100 text-slate-600 cursor-pointer"
                              >
                                <Edit3 className="w-4 h-4" />
                              </button>
                            )}
                            {user.role === 'ADMIN' && (
                              <button
                                type="button"
                                onClick={() => void handleToggleVisibility(plan)}
                                title={
                                  plan.visibility === 'PRIVATE'
                                    ? 'Make Shared'
                                    : 'Make Private'
                                }
                                className="p-1.5 rounded hover:bg-slate-100 text-slate-600 cursor-pointer"
                              >
                                {plan.visibility === 'PRIVATE' ? (
                                  <Lock className="w-4 h-4 text-amber-700" />
                                ) : (
                                  <Users className="w-4 h-4" />
                                )}
                              </button>
                            )}
                            {canModify && (
                              <button
                                type="button"
                                onClick={() => setDeleteTarget(plan)}
                                title="Delete Plan"
                                className="p-1.5 rounded hover:bg-red-50 text-red-600 cursor-pointer"
                              >
                                <Trash2 className="w-4 h-4" />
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

            {/* Mobile Card List */}
            <div className="md:hidden divide-y divide-slate-200">
              {plans.map((plan) => {
                const canModify = user.role === 'ADMIN' || plan.employeeId === user.id;
                return (
                  <div key={plan.id} className="p-4 space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <button
                          type="button"
                          onClick={() => void handleOpenPlan(plan.id)}
                          className="font-semibold text-sm text-[#0B1F3A] text-left cursor-pointer"
                        >
                          {plan.projectName || `Cutting Plan #${plan.id}`}
                        </button>
                        <div className="text-xs text-slate-500 mt-0.5">
                          {[
                            plan.projectNumber ? `#${plan.projectNumber}` : '',
                            plan.projectDate,
                            plan.employeeName,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </div>
                      </div>
                      <span className="text-xs font-mono font-semibold text-teal-700 tabular-nums shrink-0">
                        {plan.totalBars} bars
                      </span>
                    </div>
                    <div className="text-xs text-slate-600">
                      {[
                        plan.material,
                        plan.productType,
                        `${plan.utilisationPercent.toFixed(1)}% utilisation`,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </div>
                    <div className="flex flex-wrap gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => void handleOpenPlan(plan.id)}
                        className="h-9 px-3 text-xs font-medium bg-[#0B1F3A] text-white rounded cursor-pointer"
                      >
                        Open
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDownload(plan, 'pdf')}
                        className="h-9 px-3 text-xs font-medium border border-slate-300 rounded text-slate-700 cursor-pointer"
                      >
                        Visual PDF
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDownload(plan, 'excel')}
                        className="h-9 px-3 text-xs font-medium border border-slate-300 rounded text-slate-700 cursor-pointer"
                      >
                        Template Excel
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDownload(plan, 'template-pdf')}
                        className="h-9 px-3 text-xs font-medium border border-slate-300 rounded text-slate-700 cursor-pointer"
                      >
                        Template PDF
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleActionOnDetails(plan, 'duplicate')}
                        className="h-9 px-3 text-xs font-medium border border-slate-300 rounded text-slate-700 cursor-pointer"
                      >
                        Duplicate
                      </button>
                      {canModify && (
                        <button
                          type="button"
                          onClick={() => void handleActionOnDetails(plan, 'edit')}
                          className="h-9 px-3 text-xs font-medium border border-slate-300 rounded text-slate-700 cursor-pointer"
                        >
                          Edit
                        </button>
                      )}
                      {canModify && (
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(plan)}
                          className="h-9 px-3 text-xs font-medium border border-red-200 rounded text-red-700 cursor-pointer"
                        >
                          Delete
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>

      {/* Delete Confirmation Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-lg border border-slate-200 max-w-md w-full p-6 space-y-4">
            <h3 className="text-base font-semibold text-[#0B1F3A]">Delete Cutting Plan?</h3>
            <p className="text-sm text-slate-600">
              Permanently delete <span className="font-semibold">{deleteTarget.projectName}</span> (
              #{deleteTarget.projectNumber}) and its generated Excel/PDF reports? This action cannot
              be undone.
            </p>
            <div className="flex justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="h-10 px-4 border border-slate-300 rounded-md text-sm text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void confirmDelete()}
                className="h-10 px-4 bg-red-600 hover:bg-red-700 text-white rounded-md text-sm font-medium cursor-pointer"
              >
                Delete Plan
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
