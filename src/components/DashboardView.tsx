import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  FileSpreadsheet,
  FileText,
  History,
  Package,
  PlusCircle,
  ShieldCheck,
} from 'lucide-react';
import { api, downloadAuthenticatedFile } from '../lib/api';
import type { CuttingPlanRecord, DashboardSummary, EmployeeUser } from '../shared/types';

export type NavSection = 'dashboard' | 'new-plan' | 'history' | 'stock' | 'contact' | 'settings';

interface DashboardViewProps {
  user: EmployeeUser;
  onNavigate: (section: NavSection) => void;
  onOpenPlan: (planId: number) => void;
}

export function DashboardView({ user, onNavigate, onOpenPlan }: DashboardViewProps) {
  const [data, setData] = useState<DashboardSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    api
      .getDashboard()
      .then((res) => {
        if (active) {
          setData(res);
          setError(null);
        }
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Failed to load dashboard.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleDownload = async (plan: CuttingPlanRecord, type: 'excel' | 'pdf' | 'template-pdf') => {
    try {
      const ext = type === 'excel' ? 'xlsx' : 'pdf';
      const safeNum = (plan.projectNumber?.trim() || plan.projectName?.trim() || `PLAN_${plan.id}`).replace(
        /[^a-zA-Z0-9_-]/g,
        '_'
      );
      const prefix =
        type === 'pdf'
          ? `CuttingPlan_Visual_${safeNum}`
          : `CuttingPlan_Template_${safeNum}`;
      await downloadAuthenticatedFile(
        `/api/plans/${plan.id}/${type}`,
        `${prefix}.${ext}`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Download failed');
    }
  };

  return (
    <div className="space-y-6 sm:space-y-8">
      {/* Header & Employee Identity */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-xl sm:text-2xl font-bold text-[#0B1F3A] tracking-tight">
            Welcome Back
          </h2>
          <p className="text-sm text-slate-600 mt-1">
            Manage cutting schedules, stock inventory, and exports cleanly across devices.
          </p>
        </div>
        <div className="text-xs sm:text-sm text-slate-600 flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="font-semibold text-slate-900">{user.name}</span>
          <span className="text-slate-300">·</span>
          <span>{user.role === 'ADMIN' ? 'Administrator' : 'Operator'}</span>
          <span className="text-slate-300">·</span>
          <span className="font-mono text-slate-500">{user.email}</span>
        </div>
      </div>

      {/* Admin Pending User ID Approvals Notice */}
      {user.role === 'ADMIN' && (data?.pendingApprovals ?? 0) > 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-lg p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start sm:items-center gap-3">
            <ShieldCheck className="w-5 h-5 text-amber-700 shrink-0 mt-0.5 sm:mt-0" />
            <div className="text-sm text-amber-950">
              <span className="font-semibold">
                {data?.pendingApprovals}{' '}
                {data?.pendingApprovals === 1 ? 'operator ID request' : 'operator ID requests'}
              </span>{' '}
              waiting for your approval before they can sign in.
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('settings')}
            className="h-10 px-4 bg-[#0B1F3A] hover:bg-[#132f57] text-white text-xs font-semibold rounded-md cursor-pointer whitespace-nowrap shrink-0 self-start sm:self-auto"
          >
            Review Approvals
          </button>
        </div>
      )}

      {error && (
        <div role="alert" className="p-3.5 rounded-md bg-red-50 border border-red-200 text-sm text-red-700">
          {error}
        </div>
      )}

      {/* Three Primary Action Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 sm:gap-5">
        <button
          type="button"
          onClick={() => onNavigate('new-plan')}
          className="text-left p-5 sm:p-6 bg-[#0B1F3A] text-white rounded-lg border border-[#0B1F3A] hover:bg-[#132f57] transition-colors cursor-pointer group flex flex-col justify-between min-h-[136px] sm:min-h-[144px]"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="w-10 h-10 rounded-md bg-teal-600 flex items-center justify-center shrink-0">
              <PlusCircle className="w-5 h-5 text-white" />
            </div>
            <ArrowRight className="w-4 h-4 text-slate-300 group-hover:translate-x-0.5 transition-transform shrink-0" />
          </div>
          <div className="mt-4">
            <h3 className="text-base font-semibold tracking-tight">New Cutting Plan</h3>
            <p className="text-sm text-slate-300 mt-1">
              Upload Excel/PDF/photo or paste sizes to optimize stock bars.
            </p>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('history')}
          className="text-left p-5 sm:p-6 bg-white text-slate-900 rounded-lg border border-slate-200 hover:border-teal-600 transition-colors cursor-pointer group flex flex-col justify-between min-h-[136px] sm:min-h-[144px]"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="w-10 h-10 rounded-md bg-sky-50 text-sky-700 flex items-center justify-center shrink-0">
              <History className="w-5 h-5" />
            </div>
            <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-teal-700 group-hover:translate-x-0.5 transition-transform shrink-0" />
          </div>
          <div className="mt-4">
            <h3 className="text-base font-semibold text-[#0B1F3A] tracking-tight">Project History</h3>
            <p className="text-sm text-slate-600 mt-1">
              Open saved cutting schedules and download Excel or Visual PDFs.
            </p>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('stock')}
          className="text-left p-5 sm:p-6 bg-white text-slate-900 rounded-lg border border-slate-200 hover:border-teal-600 transition-colors cursor-pointer group flex flex-col justify-between min-h-[136px] sm:min-h-[144px]"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="w-10 h-10 rounded-md bg-teal-50 text-teal-700 flex items-center justify-center shrink-0">
              <Package className="w-5 h-5" />
            </div>
            <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-teal-700 group-hover:translate-x-0.5 transition-transform shrink-0" />
          </div>
          <div className="mt-4">
            <h3 className="text-base font-semibold text-[#0B1F3A] tracking-tight">Stock Inventory</h3>
            <p className="text-sm text-slate-600 mt-1">
              Manage available bar lengths, profiles, and batch quantities.
            </p>
          </div>
        </button>
      </div>

      {/* Compact Statistics Strip */}
      <div className="bg-white border border-slate-200 rounded-lg grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 divide-x divide-slate-200">
        <div className="p-4 sm:p-5">
          <div className="text-xs font-medium text-slate-500">Total Projects</div>
          <div className="mt-1.5 text-xl sm:text-2xl font-bold text-[#0B1F3A] font-mono tabular-nums">
            {loading ? '—' : data?.totalProjects ?? 0}
          </div>
        </div>
        <div className="p-4 sm:p-5">
          <div className="text-xs font-medium text-slate-500">Total Bars Used</div>
          <div className="mt-1.5 text-xl sm:text-2xl font-bold text-[#0B1F3A] font-mono tabular-nums">
            {loading ? '—' : data?.totalBarsUsed ?? 0}
          </div>
        </div>
        <div className="p-4 sm:p-5">
          <div className="text-xs font-medium text-slate-500">Total Pieces Processed</div>
          <div className="mt-1.5 text-xl sm:text-2xl font-bold text-[#0B1F3A] font-mono tabular-nums">
            {loading ? '—' : data?.totalPiecesProcessed ?? 0}
          </div>
        </div>
        <div className="p-4 sm:p-5">
          <div className="text-xs font-medium text-slate-500">Material Utilisation</div>
          <div className="mt-1.5 text-xl sm:text-2xl font-bold text-teal-700 font-mono tabular-nums">
            {loading ? '—' : `${(data?.avgUtilisation ?? 0).toFixed(1)}%`}
          </div>
        </div>
      </div>

      {/* Recent Projects (Full Width) */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-4 sm:px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-2">
          <h3 className="text-base font-semibold text-[#0B1F3A]">Recent Projects</h3>
          <button
            type="button"
            onClick={() => onNavigate('history')}
            className="text-sm font-medium text-teal-700 hover:text-teal-800 cursor-pointer whitespace-nowrap"
          >
            View all
          </button>
        </div>

        {loading ? (
          <div className="p-6 text-sm text-slate-500">Loading recent projects...</div>
        ) : !data || data.recentProjects.length === 0 ? (
          <div className="p-8 text-center">
            <p className="text-sm text-slate-600">No cutting plans generated yet.</p>
            <button
              type="button"
              onClick={() => onNavigate('new-plan')}
              className="mt-3 h-10 px-4 bg-[#0B1F3A] text-white text-sm font-medium rounded-md hover:bg-[#132f57] cursor-pointer whitespace-nowrap"
            >
              Create First Cutting Plan
            </button>
          </div>
        ) : (
          <>
            {/* Desktop & Tablet Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                    <th className="py-3 px-4">Project</th>
                    <th className="py-3 px-4">Material</th>
                    <th className="py-3 px-4 text-right">Bars</th>
                    <th className="py-3 px-4 text-right">Util.</th>
                    <th className="py-3 px-4 text-right">Reports</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.recentProjects.map((plan) => (
                    <tr key={plan.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4">
                        <button
                          type="button"
                          onClick={() => onOpenPlan(plan.id)}
                          className="text-left font-medium text-[#0B1F3A] hover:text-teal-700 cursor-pointer block"
                        >
                          {plan.projectName || `Cutting Plan #${plan.id}`}
                        </button>
                        <div className="text-xs text-slate-500 mt-0.5">
                          {[
                            plan.projectNumber ? `#${plan.projectNumber}` : '',
                            plan.employeeName,
                            plan.projectDate,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-slate-700">
                        <div>{plan.material || '—'}</div>
                        <div className="text-xs text-slate-500">
                          {[plan.productType, plan.sectionSize].filter(Boolean).join(' · ')}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900">
                        {plan.totalBars}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums font-medium text-teal-700">
                        {plan.utilisationPercent.toFixed(1)}%
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleDownload(plan, 'pdf')}
                            title="Download Visual Cutting Plan PDF"
                            aria-label="Download Visual Cutting Plan PDF"
                            className="w-8 h-8 flex items-center justify-center rounded border border-slate-200 text-slate-700 hover:bg-slate-100 cursor-pointer"
                          >
                            <FileText className="w-4 h-4 text-[#0B1F3A]" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDownload(plan, 'excel')}
                            title="Download Excel Template Report"
                            aria-label="Download Excel Template Report"
                            className="w-8 h-8 flex items-center justify-center rounded border border-slate-200 text-slate-700 hover:bg-slate-100 cursor-pointer"
                          >
                            <FileSpreadsheet className="w-4 h-4 text-teal-700" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDownload(plan, 'template-pdf')}
                            title="Download Excel Template Report PDF"
                            aria-label="Download Excel Template Report PDF"
                            className="w-8 h-8 flex items-center justify-center rounded border border-slate-200 text-slate-700 hover:bg-slate-100 cursor-pointer"
                          >
                            <FileText className="w-4 h-4 text-[#1F7A8C]" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile Recent Projects Card List */}
            <div className="md:hidden divide-y divide-slate-200">
              {data.recentProjects.map((plan) => (
                <div key={plan.id} className="p-4 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <button
                        type="button"
                        onClick={() => onOpenPlan(plan.id)}
                        className="text-left font-semibold text-sm text-[#0B1F3A] hover:text-teal-700 cursor-pointer truncate block max-w-full"
                      >
                        {plan.projectName || `Cutting Plan #${plan.id}`}
                      </button>
                      <div className="text-xs text-slate-500 mt-0.5">
                        {[
                          plan.projectNumber ? `#${plan.projectNumber}` : '',
                          plan.employeeName,
                          plan.projectDate,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </div>
                    </div>
                    <div className="text-right shrink-0 font-mono tabular-nums">
                      <div className="text-xs font-semibold text-[#0B1F3A]">
                        {plan.totalBars} bars
                      </div>
                      <div className="text-[11px] font-medium text-teal-700">
                        {plan.utilisationPercent.toFixed(1)}%
                      </div>
                    </div>
                  </div>
                  {(plan.material || plan.productType || plan.sectionSize) && (
                    <div className="text-xs text-slate-600">
                      {[plan.material, plan.productType, plan.sectionSize]
                        .filter(Boolean)
                        .join(' · ')}
                    </div>
                  )}
                  <div className="flex flex-wrap gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => onOpenPlan(plan.id)}
                      className="h-9 px-3 bg-[#0B1F3A] text-white text-xs font-medium rounded cursor-pointer"
                    >
                      Open Plan
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDownload(plan, 'pdf')}
                      className="h-9 px-3 border border-slate-300 text-slate-700 text-xs font-medium rounded inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <FileText className="w-3.5 h-3.5 text-[#0B1F3A]" />
                      <span>Visual PDF</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDownload(plan, 'excel')}
                      className="h-9 px-3 border border-slate-300 text-slate-700 text-xs font-medium rounded inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5 text-teal-700" />
                      <span>Template Excel</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDownload(plan, 'template-pdf')}
                      className="h-9 px-3 border border-slate-300 text-slate-700 text-xs font-medium rounded inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <FileText className="w-3.5 h-3.5 text-[#1F7A8C]" />
                      <span>Template PDF</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
