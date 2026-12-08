import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardPaste,
  Plus,
  Scissors,
  Sparkles,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import { api } from '../lib/api';
import type {
  CuttingPlanRecord,
  EmployeeUser,
  ExtractedPieceRow,
  MaterialDefault,
  ProjectDetailsInput,
  StockConfigInput,
} from '../shared/types';
import { PlanResultView } from './PlanResultView';

export interface PlanDraftInit {
  editingPlanId?: number;
  project: ProjectDetailsInput;
  stock: StockConfigInput;
  rows: ExtractedPieceRow[];
  sourceColumns?: string[];
  uploadedFileId?: number | null;
  originalFilename?: string | null;
}

interface NewPlanWorkflowProps {
  user: EmployeeUser;
  draftInit: PlanDraftInit | null;
  onClearDraft: () => void;
  onDuplicateFromResult: (plan: CuttingPlanRecord) => void;
  onEditFromResult: (plan: CuttingPlanRecord) => void;
}

function parseQuickCutPaste(
  raw: string,
  defaultMaterial: string,
  defaultProfile: string,
  defaultSection: string,
  startIndex: number
): ExtractedPieceRow[] {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const parsed: ExtractedPieceRow[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    let parts: string[];
    if (line.includes('\t')) {
      parts = line.split('\t').map((s) => s.trim());
    } else if (/[,;|]/.test(line)) {
      parts = line.split(/[,;|]/).map((s) => s.trim());
    } else if (/\s*[×*x]\s*/i.test(line) && /^\d/.test(line)) {
      parts = line.split(/\s*[×*x]\s*/i).map((s) => s.trim());
    } else {
      parts = line.split(/\s+/).map((s) => s.trim());
    }

    if (
      i === 0 &&
      parts.some((p) => /^(code|panel|label|size|length|qty|quantity|material|profile)$/i.test(p))
    ) {
      continue;
    }

    const cleanNum = (val: string) => {
      const n = Number(String(val || '').replace(/mm$/i, '').replace(/[^0-9.]/g, ''));
      return Number.isFinite(n) ? n : NaN;
    };

    let material = defaultMaterial;
    let profileType = defaultProfile;
    let sectionDimensions = defaultSection;
    let panelCode = '';
    let lengthMm = NaN;
    let quantity = 1;

    if (parts.length >= 6) {
      material = parts[0] || defaultMaterial;
      profileType = parts[1] || defaultProfile;
      sectionDimensions = parts[2] || defaultSection;
      panelCode = parts[3] || `C-${startIndex + parsed.length + 1}`;
      lengthMm = cleanNum(parts[4]);
      quantity = Math.max(1, Math.round(cleanNum(parts[5]) || 1));
    } else if (parts.length === 5) {
      if (/^\d+$/.test(parts[0]) && cleanNum(parts[3]) > 0) {
        // SrNo | Material | Code | Length | Qty
        material = parts[1] || defaultMaterial;
        panelCode = parts[2] || `C-${startIndex + parsed.length + 1}`;
        lengthMm = cleanNum(parts[3]);
        quantity = Math.max(1, Math.round(cleanNum(parts[4]) || 1));
      } else if (/\d+\s*[x×*]\s*\d+/i.test(parts[1]) && cleanNum(parts[3]) > 0) {
        // Material | Section | Code | Length | Qty
        material = parts[0] || defaultMaterial;
        sectionDimensions = parts[1] || defaultSection;
        panelCode = parts[2] || `C-${startIndex + parsed.length + 1}`;
        lengthMm = cleanNum(parts[3]);
        quantity = Math.max(1, Math.round(cleanNum(parts[4]) || 1));
      } else if (cleanNum(parts[3]) > 0) {
        // Material | Profile | Code | Length | Qty
        material = parts[0] || defaultMaterial;
        profileType = parts[1] || defaultProfile;
        panelCode = parts[2] || `C-${startIndex + parsed.length + 1}`;
        lengthMm = cleanNum(parts[3]);
        quantity = Math.max(1, Math.round(cleanNum(parts[4]) || 1));
      } else {
        panelCode = parts[0] || `C-${startIndex + parsed.length + 1}`;
        lengthMm = cleanNum(parts[1]);
        quantity = Math.max(1, Math.round(cleanNum(parts[2]) || 1));
      }
    } else if (parts.length === 4) {
      if (/^\d+$/.test(parts[0]) && cleanNum(parts[2]) > 0) {
        // SrNo | Code | Length | Qty
        panelCode = parts[1] || `C-${startIndex + parsed.length + 1}`;
        lengthMm = cleanNum(parts[2]);
        quantity = Math.max(1, Math.round(cleanNum(parts[3]) || 1));
      } else if (cleanNum(parts[2]) > 0) {
        // Material | Code | Length | Qty
        material = parts[0] || defaultMaterial;
        panelCode = parts[1] || `C-${startIndex + parsed.length + 1}`;
        lengthMm = cleanNum(parts[2]);
        quantity = Math.max(1, Math.round(cleanNum(parts[3]) || 1));
      } else {
        panelCode = parts[0] || `C-${startIndex + parsed.length + 1}`;
        lengthMm = cleanNum(parts[1]);
        quantity = Math.max(1, Math.round(cleanNum(parts[2]) || 1));
      }
    } else if (parts.length === 1) {
      lengthMm = cleanNum(parts[0]);
      panelCode = `C-${startIndex + parsed.length + 1}`;
    } else if (parts.length === 2) {
      const firstNum = cleanNum(parts[0]);
      const secondNum = cleanNum(parts[1]);
      if (Number.isFinite(firstNum) && firstNum > 0 && /^\d+(\.\d+)?(mm)?$/i.test(parts[0])) {
        panelCode = `C-${startIndex + parsed.length + 1}`;
        lengthMm = firstNum;
        quantity = Math.max(1, Math.round(secondNum || 1));
      } else {
        panelCode = parts[0] || `C-${startIndex + parsed.length + 1}`;
        lengthMm = secondNum;
      }
    } else {
      panelCode = parts[0] || `C-${startIndex + parsed.length + 1}`;
      lengthMm = cleanNum(parts[1]);
      quantity = Math.max(1, Math.round(cleanNum(parts[2]) || 1));
    }

    if (!Number.isFinite(lengthMm) || lengthMm <= 0) continue;

    parsed.push({
      id: `qp_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 6)}`,
      material,
      profileType,
      sectionDimensions,
      panelCode,
      lengthMm,
      quantity,
      uncertain: false,
      confirmed: true,
    });
  }
  return parsed;
}

export function NewPlanWorkflow({
  user,
  draftInit,
  onClearDraft,
  onDuplicateFromResult,
  onEditFromResult,
}: NewPlanWorkflowProps) {
  const [editingPlanId, setEditingPlanId] = useState<number | undefined>(draftInit?.editingPlanId);

  const [project, setProject] = useState<ProjectDetailsInput>(
    draftInit?.project ?? {
      projectName: '',
      projectNumber: '',
      panelSeries: '',
      itemName: '',
      clientName: '',
      drawingNumber: '',
      drawingRevision: '',
      projectDate: '',
      employeeName: user.name,
      visibility: 'SHARED',
    }
  );

  const [materials, setMaterials] = useState<string[]>(['MS (Mild Steel)', 'Aluminium']);
  const [profiles, setProfiles] = useState<string[]>(['Square Tube']);
  const [defaults, setDefaults] = useState<MaterialDefault[]>([]);

  const [stock, setStock] = useState<StockConfigInput>(
    draftInit?.stock ?? {
      material: '',
      productType: '',
      sectionSize: '',
      stockLength: 6000,
      sawKerf: 3,
      quantityPerRow: 1,
      optimizationMode: 'ADVANCED',
    }
  );
  const [stockLengthInput, setStockLengthInput] = useState<string>(
    String(draftInit?.stock?.stockLength ?? 6000)
  );
  const [sawKerfInput, setSawKerfInput] = useState<string>(
    String(draftInit?.stock?.sawKerf ?? 3)
  );
  const [rowPage, setRowPage] = useState(1);

  const [uploadedFileId, setUploadedFileId] = useState<number | null>(
    draftInit?.uploadedFileId ?? null
  );
  const [uploadedMeta, setUploadedMeta] = useState<{
    filename: string;
    size: number;
    status: string;
  } | null>(
    draftInit?.originalFilename
      ? { filename: draftInit.originalFilename, size: 0, status: 'Attached from source plan' }
      : null
  );

  const [sourceColumns, setSourceColumns] = useState<string[]>(draftInit?.sourceColumns ?? []);
  const [rows, setRows] = useState<ExtractedPieceRow[]>(draftInit?.rows ?? []);
  const [remarks, setRemarks] = useState<string[]>([]);
  const [extracting, setExtracting] = useState(false);
  const [dragActive, setDragActive] = useState(false);

  const [generating, setGenerating] = useState(false);
  const [quickPasteText, setQuickPasteText] = useState('');
  const [showProfileCols, setShowProfileCols] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [generatedPlan, setGeneratedPlan] = useState<CuttingPlanRecord | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    api
      .getCatalog()
      .then((cat) => {
        if (cat.materials.length > 0) setMaterials(cat.materials);
        if (cat.profiles.length > 0) setProfiles(cat.profiles);
        setDefaults(cat.defaults);
      })
      .catch(() => {
        // non-blocking
      });
  }, []);

  useEffect(() => {
    if (!draftInit) return;
    setEditingPlanId(draftInit.editingPlanId);
    setProject(draftInit.project);
    setStock(draftInit.stock);
    setStockLengthInput(String(draftInit.stock.stockLength));
    setSawKerfInput(String(draftInit.stock.sawKerf));
    setRows(draftInit.rows);
    setRowPage(1);
    setSourceColumns(draftInit.sourceColumns ?? []);
    setUploadedFileId(draftInit.uploadedFileId ?? null);
    setUploadedMeta(
      draftInit.originalFilename
        ? { filename: draftInit.originalFilename, size: 0, status: 'Loaded from plan' }
        : null
    );
    setGeneratedPlan(null);
  }, [draftInit]);

  const handleMaterialOrProfileSelect = (nextMat: string, nextProfile: string) => {
    if (!nextMat || !nextProfile) {
      setStock((prev) => ({ ...prev, material: nextMat, productType: nextProfile }));
      return;
    }
    const match = defaults.find(
      (d) =>
        d.material.toLowerCase() === nextMat.toLowerCase() &&
        d.productType.toLowerCase() === nextProfile.toLowerCase()
    );
    if (match) {
      setStock((prev) => ({
        ...prev,
        material: nextMat,
        productType: nextProfile,
        sectionSize: prev.sectionSize || match.sectionSize,
      }));
    } else {
      setStock((prev) => ({ ...prev, material: nextMat, productType: nextProfile }));
    }
  };

  const handleFileUpload = async (file: File) => {
    setError(null);
    setExtracting(true);
    setUploadedMeta({
      filename: file.name,
      size: file.size,
      status: 'Extracting cutting requirements...',
    });

    try {
      const result = await api.extractFile(file);
      setUploadedFileId(result.uploadedFileId);
      setRows(result.rows);
      setSourceColumns(result.sourceColumns ?? []);
      setRemarks(result.remarks);
      setUploadedMeta({
        filename: result.originalFilename,
        size: result.fileSize,
        status: `Extracted ${result.rows.length} rows (${result.sourceType === 'AI_VISION' ? 'OCR & Vision' : 'Spreadsheet'})`,
      });
      if (!result.sourceColumns?.length && result.rows.some((r) => r.material || r.profileType || r.sectionDimensions)) {
        setShowProfileCols(true);
      }
    } catch (err) {
      setUploadedMeta({
        filename: file.name,
        size: file.size,
        status: 'Extraction failed',
      });
      setError(err instanceof Error ? err.message : 'Unable to extract file.');
    } finally {
      setExtracting(false);
    }
  };

  const handleQuickAddPasted = () => {
    setError(null);
    const parsed = parseQuickCutPaste(
      quickPasteText,
      stock.material,
      stock.productType,
      stock.sectionSize,
      rows.length
    );
    if (parsed.length === 0) {
      setError(
        'No valid sizes found. Enter lines like: C1, 2450, 4  or  2450 x 4  (Code, Size in mm, Qty).'
      );
      return;
    }
    setRows((prev) => [...prev, ...parsed]);
    setQuickPasteText('');
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragActive(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void handleFileUpload(file);
  };

  const addManualRow = () => {
    setRows((prev) => {
      const emptyExtra: Record<string, string> | undefined =
        sourceColumns.length > 0
          ? Object.fromEntries(sourceColumns.map((c) => [c, '']))
          : undefined;
      const next = [
        ...prev,
        {
          id: `row_${Date.now()}_${prev.length + 1}`,
          material: stock.material,
          profileType: stock.productType,
          sectionDimensions: stock.sectionSize,
          panelCode: `P-${prev.length + 1}`,
          lengthMm: 1000,
          quantity: 1,
          extraCells: emptyExtra,
          uncertain: false,
          confirmed: true,
        },
      ];
      setRowPage(Math.max(1, Math.ceil(next.length / 100)));
      return next;
    });
  };

  const updateRow = (idx: number, patch: Partial<ExtractedPieceRow>) => {
    setRows((prev) =>
      prev.map((r, i) => {
        if (i !== idx) return r;
        const updated = { ...r, ...patch };
        if (patch.lengthMm !== undefined || patch.panelCode !== undefined || patch.confirmed === true) {
          if (updated.lengthMm && updated.lengthMm > 0 && updated.panelCode.trim()) {
            updated.confirmed = patch.confirmed ?? updated.confirmed;
          }
        }
        return updated;
      })
    );
  };

  const updateExtraCell = (idx: number, colName: string, val: string) => {
    setRows((prev) =>
      prev.map((r, i) => {
        if (i !== idx) return r;
        return {
          ...r,
          extraCells: {
            ...(r.extraCells ?? {}),
            [colName]: val,
          },
        };
      })
    );
  };

  const deleteRow = (idx: number) => {
    setRows((prev) => prev.filter((_, i) => i !== idx));
  };

  const uncertainRows = useMemo(() => rows.filter((r) => r.uncertain && !r.confirmed), [rows]);

  const confirmAllUncertain = () => {
    setRows((prev) => prev.map((r) => (r.uncertain && !r.confirmed ? { ...r, confirmed: true } : r)));
    setError(null);
  };

  const totalPieceCount = useMemo(
    () =>
      rows.reduce(
        (sum, r) => sum + (Number.isFinite(r.quantity) && r.quantity >= 1 ? r.quantity : 1),
        0
      ),
    [rows]
  );

  const totalPieceLength = useMemo(
    () =>
      rows.reduce(
        (sum, r) =>
          sum + (r.lengthMm ?? 0) * (Number.isFinite(r.quantity) && r.quantity >= 1 ? r.quantity : 1),
        0
      ),
    [rows]
  );

  const PAGE_SIZE = 100;
  const totalRowPages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const safeRowPage = Math.min(rowPage, totalRowPages);
  const pageStartIdx = (safeRowPage - 1) * PAGE_SIZE;
  const visibleRows = useMemo(
    () => rows.slice(pageStartIdx, pageStartIdx + PAGE_SIZE),
    [rows, pageStartIdx]
  );

  const executeQuickOptimize = async (targetRows: ExtractedPieceRow[]) => {
    if (targetRows.length === 0) {
      setError('Add, paste, or upload at least one size (Code, Length mm, Qty) to optimize.');
      return;
    }
    if (stockLengthInput.trim() === '' || !Number.isFinite(stock.stockLength) || stock.stockLength <= 0) {
      setError('Enter a valid Stock Bar Length greater than 0 mm.');
      return;
    }
    if (sawKerfInput.trim() === '' || !Number.isFinite(stock.sawKerf) || stock.sawKerf < 0) {
      setError('Enter a valid Saw Kerf (0 mm or greater).');
      return;
    }
    if (targetRows.some((r) => r.uncertain && !r.confirmed)) {
      setError('Confirm uncertain highlighted rows before optimizing.');
      return;
    }

    const preparedRows = targetRows.map((r) => ({
      ...r,
      material: (r.material ?? '').trim() || stock.material.trim(),
      profileType: (r.profileType ?? '').trim() || stock.productType.trim(),
      sectionDimensions: (r.sectionDimensions ?? '').trim() || stock.sectionSize.trim(),
      confirmed: true,
      uncertain: false,
    }));

    const bad = preparedRows.find((r) => !r.panelCode.trim() || !r.lengthMm || r.lengthMm <= 0);
    if (bad) {
      setError('Every row must have a Code/Label and Size (mm) > 0.');
      return;
    }

    const cleanProject: ProjectDetailsInput = {
      projectName: project.projectName.trim(),
      projectNumber: project.projectNumber.trim(),
      panelSeries: (project.panelSeries ?? '').trim(),
      itemName: (project.itemName ?? '').trim(),
      clientName: project.clientName.trim(),
      drawingNumber: project.drawingNumber.trim(),
      drawingRevision: project.drawingRevision.trim(),
      projectDate: project.projectDate.trim(),
      employeeName: (project.employeeName || user.name).trim(),
      visibility: project.visibility ?? 'SHARED',
    };

    const quickStock: StockConfigInput = {
      ...stock,
      optimizationMode: 'ADVANCED',
    };

    setGenerating(true);
    try {
      const result = editingPlanId
        ? await api.updatePlan(editingPlanId, {
            project: cleanProject,
            stock: quickStock,
            rows: preparedRows,
            sourceColumns: sourceColumns.length > 0 ? sourceColumns : undefined,
          })
        : await api.generatePlan({
            project: cleanProject,
            stock: quickStock,
            rows: preparedRows,
            uploadedFileId,
            sourceColumns: sourceColumns.length > 0 ? sourceColumns : undefined,
          });
      setGeneratedPlan(result);
      onClearDraft();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to optimize cutting plan.');
    } finally {
      setGenerating(false);
    }
  };

  const handleQuickOptimize = async () => {
    setError(null);
    if (rows.length === 0 && quickPasteText.trim()) {
      const autoParsed = parseQuickCutPaste(
        quickPasteText,
        stock.material,
        stock.productType,
        stock.sectionSize,
        0
      );
      if (autoParsed.length > 0) {
        setRows(autoParsed);
        setQuickPasteText('');
        await executeQuickOptimize(autoParsed);
        return;
      }
    }
    await executeQuickOptimize(rows);
  };

  if (generatedPlan) {
    return (
      <div className="space-y-4">
        <div className="p-3.5 rounded-md bg-teal-50 border border-teal-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-sm text-teal-900 font-medium">
            <CheckCircle2 className="w-4 h-4 text-teal-700 shrink-0" />
            <span>
              Cutting plan optimized! Download your Visual Cutting Plan PDF or Excel Template Report (Excel &amp; PDF) below.
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              setGeneratedPlan(null);
              setEditingPlanId(undefined);
              setRows([]);
              setSourceColumns([]);
              setRemarks([]);
              setUploadedFileId(null);
              setUploadedMeta(null);
            }}
            className="text-sm font-semibold text-teal-800 hover:underline cursor-pointer whitespace-nowrap"
          >
            Start New Optimization
          </button>
        </div>

        <PlanResultView
          plan={generatedPlan}
          user={user}
          onDuplicate={onDuplicateFromResult}
          onEdit={onEditFromResult}
          onPlanUpdated={setGeneratedPlan}
        />
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto space-y-5">
      {/* Header Strip */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-md bg-[#0B1F3A] text-white flex items-center justify-center shrink-0">
            <Scissors className="w-4 h-4 text-teal-400" />
          </div>
          <div>
            <h2 className="text-base font-bold text-[#0B1F3A]">
              {editingPlanId ? 'Edit & Re-Optimize Cutting Plan' : 'Quick Cutting Plan Optimizer'}
            </h2>
            <p className="text-xs text-slate-500">
              Upload your Excel, CSV, PDF, or photo — or paste sizes directly. Output preserves your Excel format with blank missing fields, plus Visual PDF &amp; Excel downloads.
            </p>
          </div>
        </div>
      </div>

      {error && (
        <div role="alert" className="p-3.5 rounded-md bg-red-50 border border-red-200 text-sm text-red-700">
          {error}
        </div>
      )}

      {/* Bar & Optional Spec Configuration */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 sm:p-5 space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3.5">
          <div className="sm:col-span-2 lg:col-span-2 min-w-0">
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Stock Bar Length (mm)
            </label>
            <div className="flex flex-wrap sm:flex-nowrap items-center gap-1.5">
              <input
                type="number"
                min={1}
                step="any"
                value={stockLengthInput}
                onChange={(e) => {
                  const val = e.target.value;
                  setStockLengthInput(val);
                  setStock((prev) => ({
                    ...prev,
                    stockLength: val.trim() === '' ? NaN : Number(val),
                  }));
                }}
                className="flex-1 min-w-[96px] h-11 sm:h-10 px-2.5 border border-slate-300 rounded-md text-sm font-mono font-semibold text-[#0B1F3A] tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
              <div className="flex items-center gap-1 shrink-0">
                {[6000, 4500, 3000].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => {
                      setStock((prev) => ({ ...prev, stockLength: preset }));
                      setStockLengthInput(String(preset));
                    }}
                    className={`h-11 sm:h-10 px-2.5 text-xs font-mono tabular-nums rounded border cursor-pointer shrink-0 whitespace-nowrap ${
                      stock.stockLength === preset
                        ? 'bg-[#0B1F3A] text-white border-[#0B1F3A]'
                        : 'border-slate-300 text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="min-w-0">
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Saw Kerf (mm)
            </label>
            <input
              type="number"
              min={0}
              step="any"
              value={sawKerfInput}
              onChange={(e) => {
                const val = e.target.value;
                setSawKerfInput(val);
                setStock((prev) => ({
                  ...prev,
                  sawKerf: val.trim() === '' ? NaN : Number(val),
                }));
              }}
              placeholder="e.g. 3"
              className="w-full h-11 sm:h-10 px-2.5 border border-slate-300 rounded-md text-sm font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
          </div>

          <div className="min-w-0">
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Material (Optional)
            </label>
            <select
              value={stock.material}
              onChange={(e) => handleMaterialOrProfileSelect(e.target.value, stock.productType)}
              className="w-full h-11 sm:h-10 px-2.5 border border-slate-300 rounded-md text-sm bg-white focus:outline-none focus:ring-2 focus:ring-teal-600"
            >
              <option value="">Leave blank</option>
              {materials.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </div>

          <div className="min-w-0">
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Profile / Section (Optional)
            </label>
            <div className="flex gap-1.5">
              <select
                value={stock.productType}
                onChange={(e) => handleMaterialOrProfileSelect(stock.material, e.target.value)}
                className="w-1/2 min-w-0 h-11 sm:h-10 px-2 border border-slate-300 rounded-md text-xs bg-white"
              >
                <option value="">Blank</option>
                {profiles.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
              <input
                type="text"
                value={stock.sectionSize}
                onChange={(e) => setStock({ ...stock, sectionSize: e.target.value })}
                placeholder="Section"
                className="w-1/2 min-w-0 h-11 sm:h-10 px-2 border border-slate-300 rounded-md text-xs font-mono"
              />
            </div>
          </div>

          <div className="min-w-0">
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Project Name (Optional)
            </label>
            <input
              type="text"
              value={project.projectName}
              onChange={(e) => setProject({ ...project, projectName: e.target.value })}
              placeholder="Leave blank if none"
              className="w-full h-11 sm:h-10 px-2.5 border border-slate-300 rounded-md text-sm"
            />
          </div>
        </div>

        {/* Optional Template Metadata Row (stays blank if omitted) */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 pt-2 border-t border-slate-100">
          <div className="min-w-0">
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Panel Series (Optional)
            </label>
            <input
              type="text"
              value={project.panelSeries ?? ''}
              onChange={(e) => setProject({ ...project, panelSeries: e.target.value })}
              placeholder="Leave blank if none"
              className="w-full h-10 px-2.5 border border-slate-300 rounded-md text-sm"
            />
          </div>
          <div className="min-w-0">
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Item / Component (Optional)
            </label>
            <input
              type="text"
              value={project.itemName ?? ''}
              onChange={(e) => setProject({ ...project, itemName: e.target.value })}
              placeholder="e.g. Stiffener (or leave blank)"
              className="w-full h-10 px-2.5 border border-slate-300 rounded-md text-sm"
            />
          </div>
          <div className="min-w-0">
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Date (Optional)
            </label>
            <input
              type="text"
              value={project.projectDate}
              onChange={(e) => setProject({ ...project, projectDate: e.target.value })}
              placeholder="Leave blank if none"
              className="w-full h-10 px-2.5 border border-slate-300 rounded-md text-sm"
            />
          </div>
        </div>
      </div>

      {/* Paste + Upload Row */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="lg:col-span-2 bg-white border border-slate-200 rounded-lg p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ClipboardPaste className="w-4 h-4 text-teal-700" />
              <h3 className="text-sm font-semibold text-[#0B1F3A]">
                Paste Codes, Sizes &amp; Quantities
              </h3>
            </div>
            <span className="text-xs text-slate-500">
              Format: <span className="font-mono">Code, Size(mm), Qty</span>
            </span>
          </div>
          <textarea
            rows={4}
            value={quickPasteText}
            onChange={(e) => setQuickPasteText(e.target.value)}
            placeholder={`Paste directly from Excel or type lines:\nA101\t2450\t4\nA102\t1800\t6\nA103\t1740\t4\nB201\t1150\t8`}
            className="w-full p-3 border border-slate-300 rounded-md text-xs font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() =>
                setQuickPasteText(
                  `C-101\t2450\t4\nC-102\t1820\t6\nC-103\t1710\t4\nC-104\t1200\t5\nC-105\t950\t6`
                )
              }
              className="text-xs text-teal-700 hover:underline font-medium cursor-pointer"
            >
              Try Sample Data
            </button>
            <button
              type="button"
              onClick={handleQuickAddPasted}
              className="h-9 px-4 bg-[#0B1F3A] hover:bg-[#132f57] text-white text-xs font-semibold rounded-md cursor-pointer"
            >
              + Add Pasted Sizes to List
            </button>
          </div>
        </div>

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={handleDrop}
          onClick={() => fileInputRef.current?.click()}
          className={`border-2 border-dashed rounded-lg p-5 flex flex-col items-center justify-center text-center cursor-pointer transition-colors ${
            dragActive
              ? 'border-teal-600 bg-teal-50/50'
              : 'border-slate-300 hover:border-teal-600 bg-white'
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept=".xlsx,.xls,.csv,.pdf,.jpg,.jpeg,.png"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleFileUpload(f);
            }}
            className="hidden"
          />
          <UploadCloud className="w-8 h-8 text-[#0B1F3A] mb-2" />
          <div className="text-sm font-semibold text-[#0B1F3A]">
            {extracting ? 'Reading file...' : 'Upload Excel / CSV / PDF / Photo'}
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Preserves your Excel columns &amp; leaves blank fields empty.
          </p>
          {uploadedMeta && (
            <div className="mt-2 text-xs text-teal-700 font-medium truncate max-w-full">
              {uploadedMeta.filename} · {uploadedMeta.status}
            </div>
          )}
        </div>
      </div>

      {/* Uncertain OCR Confirmation Banner */}
      {uncertainRows.length > 0 && (
        <div className="p-4 rounded-md bg-amber-50 border border-amber-300 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-sm text-amber-900">
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <span>
              {uncertainRows.length} uncertain row(s) highlighted below require review before optimization.
            </span>
          </div>
          <button
            type="button"
            onClick={confirmAllUncertain}
            className="h-9 px-3.5 bg-amber-700 hover:bg-amber-800 text-white text-xs font-semibold rounded cursor-pointer"
          >
            Confirm All Highlighted Rows
          </button>
        </div>
      )}

      {/* Editable Table (Mirrors Uploaded Excel Columns if Present) */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-sm font-semibold text-[#0B1F3A]">
              Cutting Sizes List ({rows.length} rows · {totalPieceCount} pieces ·{' '}
              <span className="font-mono">{totalPieceLength.toLocaleString()} mm</span>)
            </div>
            {sourceColumns.length > 0 && (
              <div className="text-xs text-teal-700 mt-0.5">
                Excel columns preserved: {sourceColumns.join(' | ')}
              </div>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {sourceColumns.length === 0 && (
              <button
                type="button"
                onClick={() => setShowProfileCols((s) => !s)}
                className="h-9 px-3 border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-medium rounded-md cursor-pointer"
              >
                {showProfileCols ? 'Hide Profile Columns' : 'Mixed Profiles? Show Columns'}
              </button>
            )}
            {rows.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setRows([]);
                  setSourceColumns([]);
                }}
                className="h-9 px-3 border border-slate-300 hover:bg-red-50 text-red-700 text-xs font-medium rounded-md cursor-pointer"
              >
                Clear All
              </button>
            )}
            <button
              type="button"
              onClick={addManualRow}
              className="h-9 px-3.5 bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold rounded-md inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Size Row</span>
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead>
              <tr className="bg-[#0B1F3A] text-white text-xs font-semibold">
                <th className="py-2.5 px-3 w-12 text-center">#</th>
                {sourceColumns.length > 0 ? (
                  <>
                    {sourceColumns.map((col) => (
                      <th key={col} className="py-2.5 px-3 whitespace-nowrap">
                        {col}
                      </th>
                    ))}
                    <th className="py-2.5 px-3 w-28">Cut Code</th>
                    <th className="py-2.5 px-3 w-28">Length (mm)</th>
                    <th className="py-2.5 px-3 w-20">Qty</th>
                  </>
                ) : (
                  <>
                    {showProfileCols && (
                      <>
                        <th className="py-2.5 px-3">Material</th>
                        <th className="py-2.5 px-3">Profile</th>
                        <th className="py-2.5 px-3">Section</th>
                      </>
                    )}
                    <th className="py-2.5 px-3">Code / Panel Label</th>
                    <th className="py-2.5 px-3 w-40">Size / Length (mm)</th>
                    <th className="py-2.5 px-3 w-28">Qty</th>
                  </>
                )}
                <th className="py-2.5 px-3 w-16 text-right">Del</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {rows.length === 0 ? (
                <tr>
                  <td
                    colSpan={
                      sourceColumns.length > 0
                        ? sourceColumns.length + 5
                        : showProfileCols
                        ? 8
                        : 5
                    }
                    className="py-8 text-center text-sm text-slate-500"
                  >
                    Paste your sizes above, upload an Excel/PDF/photo, or click &ldquo;Add Size Row&rdquo;.
                  </td>
                </tr>
              ) : (
                visibleRows.map((row, localIdx) => {
                  const idx = pageStartIdx + localIdx;
                  const isUncertain = Boolean(row.uncertain && !row.confirmed);
                  return (
                    <tr
                      key={row.id}
                      className={isUncertain ? 'bg-amber-50/70' : 'bg-white'}
                    >
                      <td className="py-2 px-3 text-center font-mono text-xs text-slate-500">
                        {idx + 1}
                      </td>
                      {sourceColumns.length > 0 ? (
                        <>
                          {sourceColumns.map((col) => (
                            <td key={col} className="py-1.5 px-2 min-w-[110px]">
                              <input
                                type="text"
                                value={row.extraCells?.[col] ?? ''}
                                onChange={(e) => updateExtraCell(idx, col, e.target.value)}
                                className="w-full h-9 px-2 border border-slate-200 rounded text-xs text-slate-800"
                              />
                            </td>
                          ))}
                          <td className="py-1.5 px-2">
                            <input
                              type="text"
                              value={row.panelCode}
                              onChange={(e) => updateRow(idx, { panelCode: e.target.value })}
                              className="w-full h-9 px-2 border border-slate-300 rounded text-xs font-medium text-slate-900"
                            />
                          </td>
                          <td className="py-1.5 px-2">
                            <input
                              type="number"
                              min={1}
                              step="any"
                              value={row.lengthMm ?? ''}
                              onChange={(e) =>
                                updateRow(idx, {
                                  lengthMm: e.target.value === '' ? null : Number(e.target.value),
                                })
                              }
                              className="w-full h-9 px-2 border border-slate-300 rounded text-xs font-mono tabular-nums"
                            />
                          </td>
                          <td className="py-1.5 px-2">
                            <input
                              type="number"
                              min={1}
                              step={1}
                              value={row.quantity}
                              onChange={(e) =>
                                updateRow(idx, {
                                  quantity: Math.max(1, Number(e.target.value) || 1),
                                })
                              }
                              className="w-full h-9 px-2 border border-slate-300 rounded text-xs font-mono tabular-nums"
                            />
                          </td>
                        </>
                      ) : (
                        <>
                          {showProfileCols && (
                            <>
                              <td className="py-1.5 px-2">
                                <input
                                  type="text"
                                  value={row.material ?? ''}
                                  onChange={(e) => updateRow(idx, { material: e.target.value })}
                                  className="w-full h-9 px-2 border border-slate-300 rounded text-xs"
                                />
                              </td>
                              <td className="py-1.5 px-2">
                                <input
                                  type="text"
                                  value={row.profileType ?? ''}
                                  onChange={(e) => updateRow(idx, { profileType: e.target.value })}
                                  className="w-full h-9 px-2 border border-slate-300 rounded text-xs"
                                />
                              </td>
                              <td className="py-1.5 px-2">
                                <input
                                  type="text"
                                  value={row.sectionDimensions ?? ''}
                                  onChange={(e) =>
                                    updateRow(idx, { sectionDimensions: e.target.value })
                                  }
                                  className="w-full h-9 px-2 border border-slate-300 rounded text-xs font-mono"
                                />
                              </td>
                            </>
                          )}
                          <td className="py-1.5 px-3">
                            <input
                              type="text"
                              value={row.panelCode}
                              onChange={(e) => updateRow(idx, { panelCode: e.target.value })}
                              className="w-full h-9 px-2.5 border border-slate-300 rounded text-sm font-medium text-slate-900"
                            />
                          </td>
                          <td className="py-1.5 px-3">
                            <input
                              type="number"
                              min={1}
                              step="any"
                              value={row.lengthMm ?? ''}
                              onChange={(e) =>
                                updateRow(idx, {
                                  lengthMm: e.target.value === '' ? null : Number(e.target.value),
                                })
                              }
                              className="w-full h-9 px-2.5 border border-slate-300 rounded text-sm font-mono tabular-nums"
                            />
                          </td>
                          <td className="py-1.5 px-3">
                            <input
                              type="number"
                              min={1}
                              step={1}
                              value={row.quantity}
                              onChange={(e) =>
                                updateRow(idx, {
                                  quantity: Math.max(1, Number(e.target.value) || 1),
                                })
                              }
                              className="w-full h-9 px-2.5 border border-slate-300 rounded text-sm font-mono tabular-nums"
                            />
                          </td>
                        </>
                      )}
                      <td className="py-1.5 px-3 text-right">
                        <button
                          type="button"
                          onClick={() => deleteRow(idx)}
                          className="p-1.5 text-slate-400 hover:text-red-600 rounded cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {totalRowPages > 1 && (
          <div className="px-5 py-3 border-t border-slate-200 bg-white flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="text-slate-600 font-mono tabular-nums">
              Showing rows {pageStartIdx + 1}–{Math.min(pageStartIdx + PAGE_SIZE, rows.length)} of{' '}
              {rows.length} (Page {safeRowPage} / {totalRowPages})
            </div>
            <div className="flex items-center gap-2">
              {uncertainRows.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    const firstUncertainIdx = rows.findIndex((r) => r.uncertain && !r.confirmed);
                    if (firstUncertainIdx >= 0) {
                      setRowPage(Math.floor(firstUncertainIdx / PAGE_SIZE) + 1);
                    }
                  }}
                  className="h-8 px-3 border border-amber-300 bg-amber-50 text-amber-800 rounded font-medium cursor-pointer"
                >
                  Jump to Uncertain
                </button>
              )}
              <button
                type="button"
                disabled={safeRowPage <= 1}
                onClick={() => setRowPage((p) => Math.max(1, p - 1))}
                className="h-8 px-3 border border-slate-300 rounded font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={safeRowPage >= totalRowPages}
                onClick={() => setRowPage((p) => Math.min(totalRowPages, p + 1))}
                className="h-8 px-3 border border-slate-300 rounded font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
              >
                Next
              </button>
            </div>
          </div>
        )}

        <div className="p-4 sm:p-5 bg-slate-50 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="text-xs text-slate-600">
            Packs maximum pieces into{' '}
            {Number.isFinite(stock.stockLength) && stock.stockLength > 0
              ? stock.stockLength.toLocaleString()
              : '—'}{' '}
            mm stock bars ({Number.isFinite(stock.sawKerf) ? stock.sawKerf : '—'} mm kerf × (N − 1) cuts) and builds all 3 report downloads.
          </div>
          <button
            type="button"
            disabled={generating}
            onClick={() => void handleQuickOptimize()}
            className="w-full sm:w-auto h-12 px-7 bg-[#0B1F3A] hover:bg-[#132f57] text-white text-sm font-semibold rounded-md inline-flex items-center justify-center gap-2.5 disabled:opacity-60 cursor-pointer whitespace-nowrap shrink-0"
          >
            <Sparkles className="w-4 h-4 text-teal-400 shrink-0" />
            <span>
              {generating
                ? 'Optimizing & Building Reports...'
                : editingPlanId
                ? `SAVE & OPTIMIZE ${Number.isFinite(stock.stockLength) && stock.stockLength > 0 ? stock.stockLength : ''}mm PLAN`
                : `OPTIMIZE ${Number.isFinite(stock.stockLength) && stock.stockLength > 0 ? stock.stockLength : ''}mm CUTTING PLAN`}
            </span>
          </button>
        </div>
      </div>

      {remarks.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs font-semibold text-[#0B1F3A] mb-1.5">Extracted Remarks</div>
          <ul className="text-xs text-slate-600 space-y-1 list-disc list-inside">
            {remarks.map((rm, i) => (
              <li key={i}>{rm}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
