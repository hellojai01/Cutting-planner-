import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Download,
  Edit3,
  FileSpreadsheet,
  FileText,
  Layers,
  PackageCheck,
  Scissors,
  Search,
} from 'lucide-react';
import { api, downloadAuthenticatedFile } from '../lib/api';
import type {
  CutPatternSummary,
  CuttingPlanRecord,
  EmployeeUser,
  ProfileGroupResult,
  StockInventoryItem,
} from '../shared/types';

interface PlanResultViewProps {
  plan: CuttingPlanRecord;
  user: EmployeeUser;
  onDuplicate?: (plan: CuttingPlanRecord) => void;
  onEdit?: (plan: CuttingPlanRecord) => void;
  onBack?: () => void;
  onPlanUpdated?: (plan: CuttingPlanRecord) => void;
}

const SEGMENT_COLORS = [
  'bg-[#0B1F3A] text-white',
  'bg-teal-700 text-white',
  'bg-sky-700 text-white',
  'bg-slate-700 text-white',
  'bg-teal-600 text-white',
  'bg-sky-600 text-white',
];

export function PlanResultView({
  plan,
  user,
  onDuplicate,
  onEdit,
  onBack,
  onPlanUpdated,
}: PlanResultViewProps) {
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [stockConsumptionEnabled, setStockConsumptionEnabled] = useState(false);
  const [matchingStock, setMatchingStock] = useState<StockInventoryItem[]>([]);
  const [selectedStockId, setSelectedStockId] = useState<'AUTO' | number | ''>('AUTO');
  const [deducting, setDeducting] = useState(false);
  const [minRemnantMm, setMinRemnantMm] = useState<number>(300);
  const [savingRemnants, setSavingRemnants] = useState(false);
  const [showAllBars, setShowAllBars] = useState(false);
  const [codeFilter, setCodeFilter] = useState('');

  useEffect(() => {
    setShowAllBars(false);
  }, [plan.id]);

  useEffect(() => {
    if (user.role !== 'ADMIN') return;
    Promise.all([api.getCatalog(), api.getStock()])
      .then(([cat, stock]) => {
        setStockConsumptionEnabled(cat.stockConsumptionEnabled);
        const matches = stock.filter(
          (s) =>
            s.material.toLowerCase() === plan.material.toLowerCase() &&
            s.stockLength === plan.stockLength
        );
        setMatchingStock(matches.length > 0 ? matches : stock);
        setSelectedStockId('AUTO');
      })
      .catch(() => {
        // ignore optional admin stock check error
      });
  }, [plan.material, plan.stockLength, user.role]);

  const formatProfileParts = (mat?: string, prod?: string, sec?: string) =>
    [mat?.trim(), prod?.trim(), sec?.trim()].filter(Boolean).join(' · ');

  const sourceColumns = useMemo(
    () => (plan.sourceColumns ?? []).filter((c) => c.trim().length > 0),
    [plan.sourceColumns]
  );
  const hasSourceCols = sourceColumns.length > 0;

  const handleDownload = async (kind: 'excel' | 'pdf' | 'template-pdf' | 'original') => {
    setError(null);
    try {
      if (kind === 'original' && plan.uploadedFileId) {
        await downloadAuthenticatedFile(
          `/api/uploads/${plan.uploadedFileId}/download`,
          plan.originalFilename || 'source_file'
        );
      } else {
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
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Download failed.');
    }
  };

  const handleConfirmStockDeduction = async () => {
    if (!selectedStockId) return;
    setDeducting(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const res =
        selectedStockId === 'AUTO'
          ? await api.deductStock(plan.id)
          : await api.deductStock(plan.id, Number(selectedStockId));
      setSuccessMsg(
        `Deducted ${res.deductedCount ?? plan.totalBars} stock bar(s) from compatible inventory.`
      );
      const refreshed = await api.getPlan(plan.id);
      onPlanUpdated?.(refreshed);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to deduct stock.');
    } finally {
      setDeducting(false);
    }
  };

  const handleSaveRemnants = async () => {
    setSavingRemnants(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const threshold = Math.max(50, Number(minRemnantMm) || 300);
      const res = await api.savePlanRemnants(plan.id, threshold);
      setSuccessMsg(
        `Saved ${res.savedCount} reusable offcut bar(s) (>= ${threshold} mm) to stock inventory.`
      );
      const refreshed = await api.getPlan(plan.id);
      onPlanUpdated?.(refreshed);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save reusable offcuts.');
    } finally {
      setSavingRemnants(false);
    }
  };

  const bars = plan.bars ?? [];
  const validations = plan.validations ?? [];
  const comparison = plan.comparison ?? [];
  const stockMatching = plan.stockMatching ?? [];

  const profileGroups: ProfileGroupResult[] = useMemo(() => {
    if (plan.profileGroups && plan.profileGroups.length > 0) {
      return plan.profileGroups;
    }
    if (bars.length === 0) return [];
    return [
      {
        profileKey: 'default',
        material: plan.material,
        productType: plan.productType,
        sectionSize: plan.sectionSize,
        labels: Array.from(new Set(bars.flatMap((b) => b.pieces.map((p) => p.panelCode)))),
        totalPieces: plan.totalPieces,
        totalPieceLength: plan.totalPieceLength,
        totalBars: plan.totalBars,
        totalStockLength: plan.totalStockLength,
        totalKerf: plan.totalKerf,
        totalOffcut: plan.totalOffcut,
        utilisationPercent: plan.utilisationPercent,
        bars: bars.map((b) => ({
          ...b,
          stockLength: b.stockLength || plan.stockLength,
          sumPieceLength:
            b.sumPieceLength || b.pieces.reduce((s, p) => s + p.lengthMm, 0),
        })),
      },
    ];
  }, [plan, bars]);

  const patterns: CutPatternSummary[] = useMemo(() => {
    if (plan.patterns && plan.patterns.length > 0) return plan.patterns;
    const map = new Map<string, CutPatternSummary>();
    for (const bar of bars) {
      const counts = new Map<string, { panelCode: string; lengthMm: number; qty: number }>();
      for (const p of bar.pieces) {
        const k = `${p.panelCode}::${p.lengthMm}`;
        const cur = counts.get(k);
        if (cur) cur.qty += 1;
        else counts.set(k, { panelCode: p.panelCode, lengthMm: p.lengthMm, qty: 1 });
      }
      const piecesSummary = Array.from(counts.values()).sort((a, b) => b.lengthMm - a.lengthMm);
      const stockLen = bar.stockLength || plan.stockLength;
      const sig = `${bar.profileKey || 'default'}::${stockLen}::${piecesSummary
        .map((s) => `${s.panelCode}@${s.lengthMm}x${s.qty}`)
        .join('|')}`;
      const existing = map.get(sig);
      if (existing) {
        existing.repeatCount += 1;
        existing.barNumbers.push(bar.barNo);
      } else {
        map.set(sig, {
          patternNo: map.size + 1,
          profileKey: bar.profileKey || 'default',
          material: bar.material || plan.material,
          productType: bar.productType || plan.productType,
          sectionSize: bar.sectionSize || plan.sectionSize,
          stockLength: stockLen,
          repeatCount: 1,
          barNumbers: [bar.barNo],
          piecesSummary,
          totalPiecesPerBar: bar.pieceCount,
          usedLength: bar.usedLength,
          kerfTotal: bar.kerfTotal,
          offcutLength: bar.offcutLength,
          utilisationPercent: stockLen > 0 ? Math.round((bar.usedLength / stockLen) * 10000) / 100 : 0,
        });
      }
    }
    return Array.from(map.values()).map((p, idx) => ({ ...p, patternNo: idx + 1 }));
  }, [plan, bars]);

  const normalizedFilter = codeFilter.trim().toLowerCase();

  const filteredPatterns = useMemo(() => {
    if (!normalizedFilter) return patterns;
    return patterns.filter((pat) =>
      pat.piecesSummary.some(
        (s) =>
          s.panelCode.toLowerCase().includes(normalizedFilter) ||
          String(s.lengthMm).includes(normalizedFilter)
      )
    );
  }, [patterns, normalizedFilter]);

  return (
    <div className="space-y-6">
      {/* Header & Action Bar */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500">
            {plan.projectNumber && (
              <>
                <span>Project #{plan.projectNumber}</span>
                <span>·</span>
              </>
            )}
            <span>{plan.projectDate}</span>
            {plan.employeeName && (
              <>
                <span>·</span>
                <span>{plan.employeeName}</span>
              </>
            )}
            <span>·</span>
            <span>{plan.visibility === 'PRIVATE' ? 'Private' : 'Shared'}</span>
          </div>
          <h2 className="text-lg sm:text-xl font-bold text-[#0B1F3A] mt-1 break-words">
            {plan.projectName || `Cutting Plan #${plan.id}`}
          </h2>
          <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
            {(() => {
              const pLabel = formatProfileParts(plan.material, plan.productType, plan.sectionSize);
              if (profileGroups.length > 1) {
                return `${profileGroups.length} compatible profile groups · Stock ${plan.stockLength.toLocaleString()} mm · Kerf ${plan.sawKerf} mm`;
              }
              return [pLabel, `Stock ${plan.stockLength.toLocaleString()} mm`, `Kerf ${plan.sawKerf} mm`]
                .filter(Boolean)
                .join(' · ');
            })()}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 sm:gap-2.5 shrink-0">
          {plan.uploadedFileId && (
            <button
              type="button"
              onClick={() => handleDownload('original')}
              className="h-10 px-3.5 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-sm font-medium rounded-md inline-flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Download className="w-4 h-4" />
              <span>Source File</span>
            </button>
          )}
          {onDuplicate && (
            <button
              type="button"
              onClick={() => onDuplicate(plan)}
              className="h-10 px-3.5 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-sm font-medium rounded-md inline-flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Copy className="w-4 h-4" />
              <span>Duplicate</span>
            </button>
          )}
          {onEdit && (user.role === 'ADMIN' || plan.employeeId === user.id) && (
            <button
              type="button"
              onClick={() => onEdit(plan)}
              className="h-10 px-3.5 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-sm font-medium rounded-md inline-flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Edit3 className="w-4 h-4" />
              <span>Edit Plan</span>
            </button>
          )}
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className="h-10 px-3.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-sm font-medium rounded-md cursor-pointer whitespace-nowrap shrink-0"
            >
              Back
            </button>
          )}
        </div>
      </div>

      {/* Reports / Downloads Section */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-[#0B1F3A]">Reports / Downloads</h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Download the visual bar-wise diagram PDF or the exact company Excel Template format (`.xlsx` and `.pdf`) from this saved result.
          </p>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 w-full lg:w-auto shrink-0">
          <button
            type="button"
            onClick={() => void handleDownload('pdf')}
            className="min-h-11 py-2 px-3.5 bg-[#0B1F3A] hover:bg-[#132f57] text-white text-xs sm:text-sm font-semibold rounded-md inline-flex items-center justify-center gap-2 cursor-pointer whitespace-normal text-center leading-snug"
          >
            <FileText className="w-4 h-4 text-teal-300 shrink-0" />
            <span>Download Visual Cutting Plan PDF</span>
          </button>
          <button
            type="button"
            onClick={() => void handleDownload('excel')}
            className="min-h-11 py-2 px-3.5 bg-teal-700 hover:bg-teal-800 text-white text-xs sm:text-sm font-semibold rounded-md inline-flex items-center justify-center gap-2 cursor-pointer whitespace-normal text-center leading-snug"
          >
            <FileSpreadsheet className="w-4 h-4 shrink-0" />
            <span>Download Excel Template Report</span>
          </button>
          <button
            type="button"
            onClick={() => void handleDownload('template-pdf')}
            className="min-h-11 py-2 px-3.5 bg-[#1F7A8C] hover:bg-[#176170] text-white text-xs sm:text-sm font-semibold rounded-md inline-flex items-center justify-center gap-2 cursor-pointer whitespace-normal text-center leading-snug"
          >
            <FileText className="w-4 h-4 shrink-0" />
            <span>Download Excel Template Report PDF</span>
          </button>
        </div>
      </div>

      {error && (
        <div role="alert" className="p-3 rounded-md bg-red-50 border border-red-200 text-sm text-red-700">
          {error}
        </div>
      )}
      {successMsg && (
        <div className="p-3 rounded-md bg-teal-50 border border-teal-200 text-sm text-teal-800">
          {successMsg}
        </div>
      )}

      {/* Key Metrics */}
      <div className="bg-white border border-slate-200 rounded-lg grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
        <div className="p-4">
          <div className="text-xs text-slate-500">Total Pieces</div>
          <div className="mt-1 text-xl font-bold text-[#0B1F3A] font-mono tabular-nums">
            {plan.totalPieces}
          </div>
        </div>
        <div className="p-4">
          <div className="text-xs text-slate-500">Total Piece Length</div>
          <div className="mt-1 text-xl font-bold text-[#0B1F3A] font-mono tabular-nums">
            {plan.totalPieceLength.toLocaleString()} mm
          </div>
        </div>
        <div className="p-4">
          <div className="text-xs text-slate-500">Total Bars</div>
          <div className="mt-1 text-xl font-bold text-[#0B1F3A] font-mono tabular-nums">
            {plan.totalBars}
          </div>
        </div>
        <div className="p-4">
          <div className="text-xs text-slate-500">
            Total Kerf ({plan.totalCuts ?? Math.max(0, plan.totalPieces - plan.totalBars)} cuts)
          </div>
          <div className="mt-1 text-xl font-bold text-[#0B1F3A] font-mono tabular-nums">
            {plan.totalKerf.toLocaleString()} mm
          </div>
        </div>
        <div className="p-4">
          <div className="text-xs text-slate-500">Total Offcut / Waste</div>
          <div className="mt-1 text-xl font-bold text-[#0B1F3A] font-mono tabular-nums">
            {plan.totalOffcut.toLocaleString()} mm
          </div>
        </div>
        <div className="p-4">
          <div className="text-xs text-slate-500">Material Utilisation</div>
          <div className="mt-1 text-xl font-bold text-teal-700 font-mono tabular-nums">
            {plan.utilisationPercent.toFixed(2)}%
          </div>
        </div>
      </div>

      {/* Grouped Bar Cutting Combinations (Filterable by Code or Size) */}
      {patterns.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <Scissors className="w-4 h-4 text-teal-700 mt-0.5 shrink-0" />
              <div>
                <h3 className="text-sm font-semibold text-[#0B1F3A]">
                  Grouped Cutting Combinations ({patterns.length} Unique Bar{' '}
                  {patterns.length === 1 ? 'Pattern' : 'Patterns'} for {plan.totalBars} Bars)
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Sizes that pack together into each stock bar for maximum yield and minimal waste.
                </p>
              </div>
            </div>

            <div className="relative w-full sm:w-64">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={codeFilter}
                onChange={(e) => setCodeFilter(e.target.value)}
                placeholder="Filter by Code or Size (mm)..."
                className="w-full h-9 pl-9 pr-3 border border-slate-300 rounded-md text-xs focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
            </div>
          </div>

          {/* Desktop & Tablet Table */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                  <th className="py-2.5 px-4">Pattern</th>
                  <th className="py-2.5 px-4 text-center">Bars</th>
                  <th className="py-2.5 px-4 text-right">Stock (mm)</th>
                  <th className="py-2.5 px-4">Combined Sizes per Bar</th>
                  <th className="py-2.5 px-4 text-right">Used (mm)</th>
                  <th className="py-2.5 px-4 text-right">Offcut (mm)</th>
                  <th className="py-2.5 px-4 text-right">Util.</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredPatterns.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-6 text-center text-xs text-slate-500">
                      No cutting combinations match &ldquo;{codeFilter}&rdquo;.
                    </td>
                  </tr>
                ) : (
                  filteredPatterns.map((pat) => (
                    <tr key={pat.patternNo} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4">
                        <div className="font-semibold text-[#0B1F3A] text-xs">
                          Pattern {pat.patternNo}
                        </div>
                        {formatProfileParts(pat.material, pat.productType, pat.sectionSize) && (
                          <div className="text-[11px] text-slate-500">
                            {formatProfileParts(pat.material, pat.productType, pat.sectionSize)}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-center">
                        <span className="font-mono font-bold text-[#0B1F3A] tabular-nums">
                          × {pat.repeatCount}
                        </span>
                        <div className="text-[11px] text-slate-500 font-mono">
                          Bar {pat.barNumbers.join(', ')}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-xs">
                        {pat.stockLength.toLocaleString()}
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex flex-wrap gap-1.5">
                          {pat.piecesSummary.map((s, idx) => {
                            const isMatch =
                              Boolean(normalizedFilter) &&
                              (s.panelCode.toLowerCase().includes(normalizedFilter) ||
                                String(s.lengthMm).includes(normalizedFilter));
                            return (
                              <span
                                key={`${s.panelCode}-${s.lengthMm}-${idx}`}
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-mono border ${
                                  isMatch
                                    ? 'bg-teal-700 text-white border-teal-700 font-semibold'
                                    : 'bg-sky-50 text-[#0B1F3A] border-sky-200'
                                }`}
                              >
                                <span className="font-sans font-semibold">{s.panelCode}:</span>
                                <span>{s.lengthMm}mm</span>
                                {s.qty > 1 && <span className="text-teal-700 font-bold">×{s.qty}</span>}
                              </span>
                            );
                          })}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-xs font-semibold text-[#0B1F3A]">
                        {pat.usedLength.toLocaleString()}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-xs font-semibold text-teal-700">
                        {pat.offcutLength.toLocaleString()}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-xs font-semibold text-teal-700">
                        {pat.utilisationPercent.toFixed(1)}%
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Mobile Pattern Cards */}
          <div className="md:hidden divide-y divide-slate-200">
            {filteredPatterns.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                No cutting combinations match &ldquo;{codeFilter}&rdquo;.
              </div>
            ) : (
              filteredPatterns.map((pat) => (
                <div key={pat.patternNo} className="p-4 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-semibold text-sm text-[#0B1F3A]">
                        Pattern {pat.patternNo}{' '}
                        <span className="font-mono text-xs text-teal-700 ml-1">
                          × {pat.repeatCount} bars
                        </span>
                      </div>
                      <div className="text-[11px] font-mono text-slate-500">
                        Bar {pat.barNumbers.join(', ')} · Stock {pat.stockLength.toLocaleString()} mm
                      </div>
                    </div>
                    <div className="text-right font-mono tabular-nums text-xs shrink-0">
                      <div className="font-semibold text-teal-700">
                        {pat.utilisationPercent.toFixed(1)}%
                      </div>
                      <div className="text-[11px] text-slate-500">
                        Offcut {pat.offcutLength} mm
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {pat.piecesSummary.map((s, idx) => (
                      <span
                        key={`${s.panelCode}-${s.lengthMm}-${idx}`}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-mono border bg-sky-50 text-[#0B1F3A] border-sky-200"
                      >
                        <span className="font-sans font-semibold">{s.panelCode}:</span>
                        <span>{s.lengthMm}mm</span>
                        {s.qty > 1 && <span className="text-teal-700 font-bold">×{s.qty}</span>}
                      </span>
                    ))}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* Stock Availability Matching */}
      {stockMatching.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center gap-2">
            <PackageCheck className="w-4 h-4 text-teal-700" />
            <h3 className="text-sm font-semibold text-[#0B1F3A]">
              Stock Availability Matching by Physical Profile
            </h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600 font-semibold">
                  <th className="py-2.5 px-4">Physical Profile</th>
                  <th className="py-2.5 px-4 text-right">Matching Available</th>
                  <th className="py-2.5 px-4 text-right">Required Bars</th>
                  <th className="py-2.5 px-4 text-right">Remaining Stock</th>
                  <th className="py-2.5 px-4 text-right">Insufficient</th>
                  <th className="py-2.5 px-4">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {stockMatching.map((m) => (
                  <tr key={m.profileKey}>
                    <td className="py-2.5 px-4 font-medium text-[#0B1F3A]">
                      {m.material} · {m.productType} ·{' '}
                      <span className="font-mono text-xs">{m.sectionSize}</span>
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                      {m.matchingAvailableBars} bars
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold">
                      {m.requiredBars} bars
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-teal-700">
                      {m.remainingStock} bars
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-red-700 font-semibold">
                      {m.insufficientBars > 0 ? `${m.insufficientBars} bars` : '0'}
                    </td>
                    <td className="py-2.5 px-4 text-xs font-semibold">
                      {m.status === 'SUFFICIENT' ? (
                        <span className="text-teal-700">Sufficient Stock</span>
                      ) : m.status === 'INSUFFICIENT' ? (
                        <span className="text-amber-700 inline-flex items-center gap-1">
                          <AlertTriangle className="w-3.5 h-3.5" /> Insufficient Stock
                        </span>
                      ) : (
                        <span className="text-red-700 inline-flex items-center gap-1">
                          <AlertTriangle className="w-3.5 h-3.5" /> Unavailable Profile
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Advanced Mode Comparison */}
      {comparison.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="flex items-center gap-2 mb-3">
            <Layers className="w-4 h-4 text-teal-700" />
            <h3 className="text-sm font-semibold text-[#0B1F3A]">
              Advanced Optimization Comparison
            </h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                  <th className="py-2 px-3">Algorithm</th>
                  <th className="py-2 px-3 text-right">Bars Required</th>
                  <th className="py-2 px-3 text-right">Total Offcut (mm)</th>
                  <th className="py-2 px-3 text-right">Utilisation</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {comparison.map((c) => (
                  <tr key={c.mode}>
                    <td className="py-2 px-3 font-medium text-slate-800">{c.label}</td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums">{c.totalBars}</td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums">
                      {c.totalOffcut.toLocaleString()} mm
                    </td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums text-teal-700 font-medium">
                      {c.utilisationPercent.toFixed(2)}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Validation Checks */}
      {validations.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <h3 className="text-sm font-semibold text-[#0B1F3A] mb-3">
            Verified Calculation Checks
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {validations.map((v) => (
              <div
                key={v.name}
                className="p-3 rounded-md bg-slate-50 border border-slate-200 flex items-start gap-2.5"
              >
                <CheckCircle2 className="w-4 h-4 text-teal-700 shrink-0 mt-0.5" />
                <div>
                  <div className="text-xs font-semibold text-slate-900">{v.name}</div>
                  <div className="text-xs text-slate-600 mt-0.5">{v.detail}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Admin Confirmed Stock Deduction */}
      {user.role === 'ADMIN' && stockConsumptionEnabled && (
        <div className="bg-white border border-slate-200 rounded-lg p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <PackageCheck className="w-5 h-5 text-teal-700 shrink-0 mt-0.5" />
            <div>
              <h3 className="text-sm font-semibold text-[#0B1F3A]">Stock Inventory Deduction</h3>
              <p className="text-xs text-slate-600 mt-0.5">
                {plan.stockDeducted
                  ? 'Stock has been deducted and logged in the stock transaction ledger.'
                  : `Confirm deduction of ${plan.totalBars} stock bar(s) across compatible inventory batches.`}
              </p>
            </div>
          </div>
          {!plan.stockDeducted && (
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={selectedStockId}
                onChange={(e) =>
                  setSelectedStockId(e.target.value === 'AUTO' ? 'AUTO' : Number(e.target.value))
                }
                className="h-10 px-3 border border-slate-300 rounded-md text-sm text-slate-900 bg-white max-w-full"
              >
                <option value="AUTO">Auto-Match Compatible Stock (Recommended)</option>
                {matchingStock.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.material} · {s.profile} · {s.sectionSize} · {s.stockLength}mm ({s.availableQuantity} avail)
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={deducting || !selectedStockId}
                onClick={() => void handleConfirmStockDeduction()}
                className="h-10 px-4 bg-[#0B1F3A] text-white text-sm font-medium rounded-md hover:bg-[#132f57] disabled:opacity-60 cursor-pointer whitespace-nowrap"
              >
                {deducting ? 'Deducting...' : 'Confirm Deduction'}
              </button>
            </div>
          )}
        </div>
      )}

      {/* Save Reusable Offcuts / Remnants to Stock */}
      {bars.some((b) => b.offcutLength >= 50) && (
        <div className="bg-white border border-slate-200 rounded-lg p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <Scissors className="w-5 h-5 text-teal-700 shrink-0 mt-0.5" />
            <div>
              <h3 className="text-sm font-semibold text-[#0B1F3A]">Save Reusable Offcuts to Stock</h3>
              <p className="text-xs text-slate-600 mt-0.5">
                {plan.remnantsSaved
                  ? 'Reusable offcuts from this plan have already been added as remnant batches in Stock Inventory.'
                  : `${bars.filter((b) => b.offcutLength >= Math.max(50, Number(minRemnantMm) || 300)).length} bar(s) have offcuts >= ${Math.max(50, Number(minRemnantMm) || 300)} mm ready to save back into inventory.`}
              </p>
            </div>
          </div>
          {!plan.remnantsSaved && (
            <div className="flex flex-wrap items-center gap-2">
              <label className="text-xs text-slate-600 inline-flex items-center gap-1.5">
                <span>Min offcut (mm):</span>
                <input
                  type="number"
                  min={50}
                  step={10}
                  value={minRemnantMm}
                  onChange={(e) => setMinRemnantMm(Math.max(50, Number(e.target.value) || 300))}
                  className="w-20 h-10 px-2 border border-slate-300 rounded-md text-sm font-mono tabular-nums"
                />
              </label>
              <button
                type="button"
                disabled={
                  savingRemnants ||
                  bars.filter((b) => b.offcutLength >= Math.max(50, Number(minRemnantMm) || 300))
                    .length === 0
                }
                onClick={() => void handleSaveRemnants()}
                className="h-10 px-4 bg-teal-700 hover:bg-teal-800 text-white text-sm font-medium rounded-md disabled:opacity-60 cursor-pointer whitespace-nowrap"
              >
                {savingRemnants ? 'Saving Offcuts...' : 'Save Remnants to Stock'}
              </button>
            </div>
          )}
        </div>
      )}

      {/* Visual Bar-Wise Cutting Diagram (Grouped by Compatible Physical Profile) */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-semibold text-[#0B1F3A]">
              Visual Bar-Wise Cutting Diagram
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Compatible labels share stock bars within the same physical profile specification. Saw kerf: {plan.sawKerf} mm per cut.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-3 bg-[#0B1F3A] inline-block rounded-xs" />
              Cut Piece
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-3 bg-amber-400 inline-block rounded-xs" />
              Saw Kerf
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-3 bg-slate-200 inline-block rounded-xs" />
              Remaining Offcut
            </span>
            {bars.length > 50 && (
              <button
                type="button"
                onClick={() => setShowAllBars((v) => !v)}
                className="h-8 px-3 border border-slate-300 bg-white hover:bg-slate-50 text-[#0B1F3A] font-semibold rounded cursor-pointer"
              >
                {showAllBars ? 'Show First 50 Bars' : `Show All ${bars.length} Bars`}
              </button>
            )}
          </div>
        </div>

        <div className="space-y-6">
          {profileGroups.map((group, gIdx) => {
            const gLabel = formatProfileParts(group.material, group.productType, group.sectionSize);
            return (
            <div key={group.profileKey} className="space-y-3">
              {(profileGroups.length > 1 || gLabel) && (
                <div className="px-4 py-2.5 rounded-md bg-[#0B1F3A] text-white flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="font-semibold">
                    {gLabel ? `Profile Group ${gIdx + 1}: ${gLabel}` : `Group ${gIdx + 1}`}
                    <span className="font-normal text-slate-300 ml-2">
                      Labels: {group.labels.join(', ')}
                    </span>
                  </div>
                  <div className="font-mono tabular-nums text-teal-300">
                    {group.totalBars} bars · {group.totalPieces} pcs · {group.utilisationPercent.toFixed(2)}% util.
                  </div>
                </div>
              )}

              <div className="space-y-3">
                {group.bars
                  .filter(
                    (bar) =>
                      !normalizedFilter ||
                      bar.pieces.some(
                        (p) =>
                          p.panelCode.toLowerCase().includes(normalizedFilter) ||
                          String(p.lengthMm).includes(normalizedFilter)
                      )
                  )
                  .slice(0, showAllBars || normalizedFilter ? undefined : 50)
                  .map((bar) => {
                  const barStockLen = bar.stockLength || plan.stockLength;
                  const sumPieces =
                    bar.sumPieceLength || bar.pieces.reduce((s, p) => s + p.lengthMm, 0);
                  const offcutPct = Math.max(0, (bar.offcutLength / barStockLen) * 100);

                  return (
                    <div
                      key={bar.barNo}
                      className="border border-slate-200 rounded-md p-3.5 bg-slate-50/50"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 text-xs mb-2.5">
                        <div className="font-semibold text-[#0B1F3A] flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span>BAR {bar.barNo}</span>
                          <span className="font-mono font-normal text-slate-600">
                            Stock: {barStockLen.toLocaleString()} mm
                          </span>
                          <span className="font-normal text-slate-500">
                            · {bar.pieceCount} {bar.pieceCount === 1 ? 'piece' : 'pieces'}
                          </span>
                          {bar.stockShortfall && (
                            <span className="text-amber-700 font-semibold">
                              (Stock Shortfall — Purchase Required)
                            </span>
                          )}
                        </div>
                        <div className="text-slate-600 font-mono tabular-nums flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                          <span>
                            Pieces: <span className="font-semibold text-slate-900">{sumPieces} mm</span>
                          </span>
                          <span className="text-slate-300">|</span>
                          <span>Kerf: {bar.kerfTotal} mm</span>
                          <span className="text-slate-300">|</span>
                          <span>
                            Used: <span className="font-semibold text-[#0B1F3A]">{bar.usedLength} mm</span>
                          </span>
                          <span className="text-slate-300">|</span>
                          <span>
                            Offcut: <span className="font-semibold text-teal-700">{bar.offcutLength} mm</span>
                          </span>
                        </div>
                      </div>

                      {/* Proportional Visual Bar */}
                      <div className="w-full h-12 bg-slate-200 rounded overflow-hidden flex border border-slate-300">
                        {bar.pieces.map((p, idx) => {
                          const piecePct = (p.lengthMm / barStockLen) * 100;
                          const kerfPct = (plan.sawKerf / barStockLen) * 100;
                          const colorClass = SEGMENT_COLORS[idx % SEGMENT_COLORS.length];
                          return (
                            <React.Fragment key={`${bar.barNo}-${p.srNo}`}>
                              <div
                                style={{ width: `${piecePct}%` }}
                                title={`Seq #${p.srNo} · ${p.panelCode}: ${p.lengthMm} mm`}
                                className={`${colorClass} h-full flex flex-col items-center justify-center px-1 overflow-hidden border-r border-white/25`}
                              >
                                {piecePct >= 6 && (
                                  <span className="text-[10px] font-semibold leading-tight truncate max-w-full">
                                    #{p.srNo} {p.panelCode}
                                  </span>
                                )}
                                {piecePct >= 5 && (
                                  <span className="text-[10px] font-mono tabular-nums opacity-90 leading-tight">
                                    {p.lengthMm} mm
                                  </span>
                                )}
                              </div>
                              {kerfPct > 0 && idx < bar.pieces.length - 1 && (
                                <div
                                  style={{ width: `${Math.max(kerfPct, 0.35)}%` }}
                                  title={`Kerf: ${plan.sawKerf} mm`}
                                  className="bg-amber-400 h-full shrink-0"
                                />
                              )}
                            </React.Fragment>
                          );
                        })}
                        {offcutPct > 0.5 && (
                          <div
                            style={{ width: `${offcutPct}%` }}
                            title={`Remaining Offcut: ${bar.offcutLength} mm`}
                            className="h-full flex items-center justify-center text-[10px] font-mono text-slate-600 px-1 truncate"
                          >
                            {offcutPct >= 8 ? `${bar.offcutLength} mm` : ''}
                          </div>
                        )}
                      </div>

                      {/* Cutting Sequence Chip Strip */}
                      <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-600">
                        {bar.pieces.map((p) => (
                          <span key={p.srNo} className="font-mono tabular-nums">
                            <span className="text-slate-400">Seq #{p.srNo}</span>{' '}
                            <span className="font-sans font-medium text-slate-800">{p.panelCode}</span>:{' '}
                            {p.lengthMm} mm
                          </span>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
            );
          })}
        </div>
      </div>

      {/* Complete Cutting Table (Mirrors Uploaded Excel Format when present) */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-base font-semibold text-[#0B1F3A]">Complete Cutting Schedule</h3>
            {hasSourceCols && (
              <span className="text-xs text-teal-700 font-medium">
                Matching uploaded Excel columns ({sourceColumns.join(', ')})
              </span>
            )}
          </div>
          {bars.length > 50 && (
            <button
              type="button"
              onClick={() => setShowAllBars((v) => !v)}
              className="h-8 px-3 border border-slate-300 bg-white hover:bg-slate-50 text-xs text-[#0B1F3A] font-semibold rounded cursor-pointer"
            >
              {showAllBars
                ? `Showing all ${bars.length} bars · Switch to First 50`
                : `Showing first 50 of ${bars.length} bars · Show All`}
            </button>
          )}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead>
              <tr className="bg-[#0B1F3A] text-white text-xs font-semibold">
                <th className="py-3 px-3 text-center">BAR NO</th>
                <th className="py-3 px-3 text-center">SEQ</th>
                {hasSourceCols ? (
                  sourceColumns.map((col) => (
                    <th key={col} className="py-3 px-3 whitespace-nowrap">
                      {col}
                    </th>
                  ))
                ) : (
                  <>
                    <th className="py-3 px-3">PANEL CODE / LABEL</th>
                    <th className="py-3 px-3 text-right">LENGTH (mm)</th>
                    <th className="py-3 px-3 text-center">QTY</th>
                  </>
                )}
                <th className="py-3 px-3 text-right">STOCK (mm)</th>
                <th className="py-3 px-3 text-right">BAR USED (mm)</th>
                <th className="py-3 px-3 text-right">KERF (mm)</th>
                <th className="py-3 px-3 text-right">OFFCUT (mm)</th>
              </tr>
            </thead>
            <tbody>
              {profileGroups.map((group, gIdx) => {
                const gLabel = formatProfileParts(group.material, group.productType, group.sectionSize);
                const totalTableCols = hasSourceCols ? sourceColumns.length + 6 : 9;
                const displayBars = showAllBars ? group.bars : group.bars.slice(0, 50);
                return (
                  <React.Fragment key={group.profileKey}>
                    {(profileGroups.length > 1 || gLabel) && (
                      <tr className="bg-[#1E3A5F] text-white text-xs font-semibold">
                        <td colSpan={totalTableCols} className="py-2 px-4">
                          {gLabel
                            ? `PROFILE GROUP ${gIdx + 1}: ${gLabel}`
                            : `GROUP ${gIdx + 1}`}{' '}
                          ({group.totalBars} bars · {group.totalPieces} pcs ·{' '}
                          {group.utilisationPercent.toFixed(2)}% util.)
                        </td>
                      </tr>
                    )}
                    {displayBars.map((bar, bIdx) => {
                      const bg = bIdx % 2 === 0 ? 'bg-sky-50/50' : 'bg-teal-50/40';
                      const barStockLen = bar.stockLength || plan.stockLength;
                      return bar.pieces.map((piece, pIdx) => {
                        const isFirst = pIdx === 0;
                        const isLast = pIdx === bar.pieces.length - 1;
                        return (
                          <tr
                            key={`${bar.barNo}-${piece.srNo}`}
                            className={`${bg} ${isLast ? 'border-b-2 border-slate-300' : 'border-b border-slate-200'}`}
                          >
                            <td className="py-2.5 px-3 text-center font-semibold text-[#0B1F3A]">
                              {isFirst ? `BAR ${bar.barNo}` : ''}
                            </td>
                            <td className="py-2.5 px-3 text-center font-mono tabular-nums text-slate-600">
                              {piece.srNo}
                            </td>
                            {hasSourceCols ? (
                              sourceColumns.map((col) => (
                                <td key={col} className="py-2.5 px-3 text-slate-900 whitespace-nowrap">
                                  {piece.extraCells?.[col] ?? ''}
                                </td>
                              ))
                            ) : (
                              <>
                                <td className="py-2.5 px-3 font-medium text-slate-900">
                                  {piece.panelCode}
                                </td>
                                <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-900">
                                  {piece.lengthMm}
                                </td>
                                <td className="py-2.5 px-3 text-center font-mono tabular-nums text-slate-600">
                                  1
                                </td>
                              </>
                            )}
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                              {isFirst ? barStockLen.toLocaleString() : ''}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-[#0B1F3A]">
                              {isFirst ? bar.usedLength : ''}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600">
                              {isFirst ? bar.kerfTotal : ''}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-teal-700">
                              {isFirst ? bar.offcutLength : ''}
                            </td>
                          </tr>
                        );
                      });
                    })}
                  </React.Fragment>
                );
              })}
              <tr className="bg-[#0B1F3A] text-white font-semibold">
                <td className="py-3 px-3 text-center">TOTAL</td>
                <td className="py-3 px-3 text-center font-mono tabular-nums">{plan.totalBars} Bars</td>
                {hasSourceCols ? (
                  <>
                    <td className="py-3 px-3">
                      {plan.totalPieces} Pieces · {plan.utilisationPercent.toFixed(2)}% Utilisation
                    </td>
                    {sourceColumns.slice(1).map((col) => (
                      <td key={col} className="py-3 px-3" />
                    ))}
                  </>
                ) : (
                  <>
                    <td className="py-3 px-3">
                      {plan.totalPieces} Pieces · {plan.utilisationPercent.toFixed(2)}% Utilisation
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums">
                      {plan.totalPieceLength.toLocaleString()}
                    </td>
                    <td className="py-3 px-3 text-center font-mono tabular-nums">{plan.totalPieces}</td>
                  </>
                )}
                <td className="py-3 px-3 text-right font-mono tabular-nums">
                  {plan.totalStockLength.toLocaleString()}
                </td>
                <td className="py-3 px-3 text-right font-mono tabular-nums">
                  {(plan.totalPieceLength + plan.totalKerf).toLocaleString()}
                </td>
                <td className="py-3 px-3 text-right font-mono tabular-nums">
                  {plan.totalKerf.toLocaleString()}
                </td>
                <td className="py-3 px-3 text-right font-mono tabular-nums">
                  {plan.totalOffcut.toLocaleString()}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
