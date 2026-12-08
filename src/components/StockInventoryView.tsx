import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  ClipboardPaste,
  FileSpreadsheet,
  Minus,
  Package,
  Plus,
  Search,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import { api } from '../lib/api';
import type {
  EmployeeUser,
  StockBulkRowInput,
  StockInventoryItem,
  StockTransactionItem,
} from '../shared/types';

interface StockInventoryViewProps {
  user: EmployeeUser;
}

type EntryMode = 'manual' | 'paste' | 'upload';
type InventoryTab = 'batches' | 'transactions';

interface DraftStockRow extends StockBulkRowInput {
  id: string;
}

function makeEmptyRow(defaultMat = 'MS (Mild Steel)', defaultProfile = 'Square Tube'): DraftStockRow {
  return {
    id: `stk_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    material: defaultMat,
    profile: defaultProfile,
    sectionSize: '',
    stockLength: 6000,
    availableQuantity: 10,
    referenceNumber: '',
    supplier: '',
  };
}

function parsePastedStockText(
  text: string,
  fallbackMat: string,
  fallbackProfile: string
): DraftStockRow[] {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length === 0) return [];

  const parsed: DraftStockRow[] = [];
  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const parts = rawLine.includes('\t')
      ? rawLine.split('\t').map((s) => s.trim())
      : rawLine.split(/[,;|]/).map((s) => s.trim());

    // Skip obvious header line
    if (
      i === 0 &&
      parts.some((p) => /^(material|profile|section|dimensions?|length|qty|quantity)$/i.test(p))
    ) {
      continue;
    }

    if (parts.length < 3) continue;

    // Detect flexible column ordering:
    // Standard order: Material | Profile | Dimensions | Length | Qty | Ref | Supplier
    // Also support compact 5-col: Material | Profile | Dimensions | Length | Qty
    const material = parts[0] || fallbackMat;
    const profile = parts[1] || fallbackProfile;
    const sectionSize = parts[2] || '';
    const stockLength = Number(String(parts[3] ?? '').replace(/[^0-9.]/g, '')) || 6000;
    const availableQuantity = Math.max(
      0,
      Math.round(Number(String(parts[4] ?? '').replace(/[^0-9.]/g, '')) || 0)
    );
    const referenceNumber = parts[5] || '';
    const supplier = parts[6] || '';

    if (!sectionSize && stockLength <= 0) continue;

    parsed.push({
      id: `paste_${Date.now()}_${i}`,
      material,
      profile,
      sectionSize,
      stockLength,
      availableQuantity,
      referenceNumber,
      supplier,
    });
  }

  return parsed;
}

export function StockInventoryView({ user }: StockInventoryViewProps) {
  const [items, setItems] = useState<StockInventoryItem[]>([]);
  const [transactions, setTransactions] = useState<StockTransactionItem[]>([]);
  const [activeTab, setActiveTab] = useState<InventoryTab>('batches');
  const [materials, setMaterials] = useState<string[]>(['MS (Mild Steel)', 'Aluminium']);
  const [profiles, setProfiles] = useState<string[]>([
    'Square Tube',
    'Rectangular Tube',
    'Round Pipe',
    'Flat Bar',
    'Round Bar',
    'Angle',
    'Channel',
    'I Beam',
    'H Beam',
  ]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [search, setSearch] = useState('');

  // Direct Stock Entry State
  const [showEntry, setShowEntry] = useState(true);
  const [entryMode, setEntryMode] = useState<EntryMode>('manual');
  const [draftRows, setDraftRows] = useState<DraftStockRow[]>([
    {
      id: 'init_1',
      material: 'Aluminium',
      profile: 'Rectangular Tube',
      sectionSize: '40x20x2',
      stockLength: 6000,
      availableQuantity: 25,
      referenceNumber: '',
      supplier: '',
    },
  ]);
  const [pasteText, setPasteText] = useState('');
  const [importingFile, setImportingFile] = useState(false);
  const [savingBulk, setSavingBulk] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadStock = useCallback(async () => {
    setLoading(true);
    try {
      const [stockList, txList, cat] = await Promise.all([
        api.getStock(),
        api.getStockTransactions(),
        api.getCatalog(),
      ]);
      setItems(stockList);
      setTransactions(txList);
      if (cat.materials.length > 0) setMaterials(cat.materials);
      if (cat.profiles.length > 0) setProfiles(cat.profiles);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load stock inventory.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStock();
  }, [loadStock]);

  const updateDraftRow = (idx: number, patch: Partial<DraftStockRow>) => {
    setDraftRows((prev) => prev.map((r, i) => (i === idx ? { ...r, ...patch } : r)));
  };

  const addDraftRow = () => {
    const last = draftRows[draftRows.length - 1];
    setDraftRows((prev) => [
      ...prev,
      makeEmptyRow(last?.material || materials[0], last?.profile || profiles[0]),
    ]);
  };

  const removeDraftRow = (idx: number) => {
    setDraftRows((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleParsePaste = () => {
    setError(null);
    setSuccessMsg(null);
    const parsed = parsePastedStockText(pasteText, materials[0] || 'MS (Mild Steel)', profiles[0] || 'Square Tube');
    if (parsed.length === 0) {
      setError(
        'Could not parse stock rows. Paste columns: Material, Profile, Section Dimensions, Stock Length (mm), Qty, [Reference].'
      );
      return;
    }
    setDraftRows(parsed);
    setEntryMode('manual');
    setSuccessMsg(`Structured ${parsed.length} stock row(s). Review below and click Save All Stock.`);
  };

  const handleImportSpreadsheet = async (file: File) => {
    setError(null);
    setSuccessMsg(null);
    setImportingFile(true);
    try {
      const { items: imported } = await api.importStockFile(file);
      const mapped: DraftStockRow[] = imported.map((it, idx) => ({
        ...it,
        id: `imp_${Date.now()}_${idx}`,
      }));
      setDraftRows(mapped);
      setEntryMode('manual');
      setSuccessMsg(
        `Loaded ${mapped.length} stock row(s) from ${file.name}. Verify and click Save All Stock.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to import stock file.');
    } finally {
      setImportingFile(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleSaveBulkStock = async () => {
    setError(null);
    setSuccessMsg(null);
    if (draftRows.length === 0) {
      setError('Add at least one stock row to save.');
      return;
    }
    for (let i = 0; i < draftRows.length; i++) {
      const r = draftRows[i];
      if (!r.material.trim() || !r.profile.trim() || !r.sectionSize.trim()) {
        setError(`Row ${i + 1}: Material, Profile, and Section Dimensions are required.`);
        return;
      }
      if (!Number.isFinite(Number(r.stockLength)) || Number(r.stockLength) <= 0) {
        setError(`Row ${i + 1}: Stock Length must be greater than 0 mm.`);
        return;
      }
      if (!Number.isInteger(Number(r.availableQuantity)) || Number(r.availableQuantity) < 0) {
        setError(`Row ${i + 1}: Available Quantity must be a whole number (0 or more).`);
        return;
      }
    }

    setSavingBulk(true);
    try {
      const payload: StockBulkRowInput[] = draftRows.map((r) => ({
        material: r.material.trim(),
        profile: r.profile.trim(),
        sectionSize: r.sectionSize.trim(),
        stockLength: Number(r.stockLength),
        availableQuantity: Number(r.availableQuantity),
        referenceNumber: (r.referenceNumber ?? '').trim(),
        supplier: (r.supplier ?? '').trim(),
      }));
      const res = await api.bulkAddStock(payload);
      setSuccessMsg(`Added ${res.insertedCount} stock record(s) to inventory.`);
      setDraftRows([makeEmptyRow(materials[0], profiles[0])]);
      setPasteText('');
      await loadStock();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save stock entries.');
    } finally {
      setSavingBulk(false);
    }
  };

  const handleAdjustQty = async (item: StockInventoryItem, delta: number) => {
    const nextQty = Math.max(0, item.availableQuantity + delta);
    try {
      await api.updateStock(item.id, { availableQuantity: nextQty });
      setItems((prev) =>
        prev.map((row) => (row.id === item.id ? { ...row, availableQuantity: nextQty } : row))
      );
      const txList = await api.getStockTransactions();
      setTransactions(txList);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update stock.');
    }
  };

  const handleDelete = async (id: number) => {
    try {
      await api.deleteStock(id);
      setItems((prev) => prev.filter((i) => i.id !== id));
      const txList = await api.getStockTransactions();
      setTransactions(txList);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove stock item.');
    }
  };

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (i) =>
        i.material.toLowerCase().includes(q) ||
        i.profile.toLowerCase().includes(q) ||
        i.sectionSize.toLowerCase().includes(q) ||
        (i.referenceNumber || '').toLowerCase().includes(q) ||
        (i.supplier || '').toLowerCase().includes(q)
    );
  }, [items, search]);

  const totalAvailableBars = useMemo(
    () => items.reduce((sum, item) => sum + item.availableQuantity, 0),
    [items]
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-[#0B1F3A]">Stock Inventory</h2>
          <p className="text-sm text-slate-600 mt-0.5">
            Direct stock entry and live availability across materials, profiles, section dimensions, and mill lengths.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowEntry((prev) => !prev)}
          className="w-full sm:w-auto h-11 px-5 bg-[#0B1F3A] hover:bg-[#132f57] text-white text-sm font-semibold rounded-md inline-flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4 shrink-0" />
          <span>{showEntry ? 'HIDE DIRECT STOCK ENTRY' : 'DIRECT STOCK ENTRY'}</span>
        </button>
      </div>

      {error && (
        <div role="alert" className="p-3 rounded-md bg-red-50 border border-red-200 text-sm text-red-700">
          {error}
        </div>
      )}

      {successMsg && (
        <div className="p-3 rounded-md bg-teal-50 border border-teal-200 text-sm text-teal-800 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-teal-700 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {/* Direct Stock Entry Panel */}
      {showEntry && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 sm:px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-[#0B1F3A]">Direct Stock Entry</h3>
              <p className="text-xs text-slate-500">
                Add multiple stock batches via quick rows, pasted Excel/CSV text, or spreadsheet upload.
              </p>
            </div>

            <div className="inline-flex flex-wrap rounded-md border border-slate-300 bg-white p-0.5 self-start sm:self-auto">
              <button
                type="button"
                onClick={() => setEntryMode('manual')}
                className={`h-9 px-3 text-xs font-medium rounded cursor-pointer inline-flex items-center gap-1.5 whitespace-nowrap ${
                  entryMode === 'manual'
                    ? 'bg-[#0B1F3A] text-white'
                    : 'text-slate-700 hover:bg-slate-50'
                }`}
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Manual Grid</span>
              </button>
              <button
                type="button"
                onClick={() => setEntryMode('paste')}
                className={`h-9 px-3 text-xs font-medium rounded cursor-pointer inline-flex items-center gap-1.5 whitespace-nowrap ${
                  entryMode === 'paste'
                    ? 'bg-[#0B1F3A] text-white'
                    : 'text-slate-700 hover:bg-slate-50'
                }`}
              >
                <ClipboardPaste className="w-3.5 h-3.5" />
                <span>Paste Data</span>
              </button>
              <button
                type="button"
                onClick={() => setEntryMode('upload')}
                className={`h-9 px-3 text-xs font-medium rounded cursor-pointer inline-flex items-center gap-1.5 whitespace-nowrap ${
                  entryMode === 'upload'
                    ? 'bg-[#0B1F3A] text-white'
                    : 'text-slate-700 hover:bg-slate-50'
                }`}
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>Excel / CSV</span>
              </button>
            </div>
          </div>

          <div className="p-5">
            {entryMode === 'manual' && (
              <div className="space-y-4">
                <div className="overflow-x-auto border border-slate-200 rounded-md">
                  <table className="w-full text-sm text-left">
                    <thead>
                      <tr className="bg-[#0B1F3A] text-white text-xs font-semibold">
                        <th className="py-2.5 px-3 min-w-[150px]">Material *</th>
                        <th className="py-2.5 px-3 min-w-[160px]">Profile / Section Type *</th>
                        <th className="py-2.5 px-3 min-w-[150px]">Section Dimensions *</th>
                        <th className="py-2.5 px-3 w-32">Stock Length (mm) *</th>
                        <th className="py-2.5 px-3 w-28">Available Qty *</th>
                        <th className="py-2.5 px-3 min-w-[120px]">Stock Ref</th>
                        <th className="py-2.5 px-3 min-w-[120px]">Supplier</th>
                        <th className="py-2.5 px-2 w-12 text-center"></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {draftRows.map((row, idx) => (
                        <tr key={row.id} className="bg-white">
                          <td className="p-2">
                            <input
                              type="text"
                              list="stock-materials-list"
                              value={row.material}
                              onChange={(e) => updateDraftRow(idx, { material: e.target.value })}
                              placeholder="e.g. Aluminium"
                              className="w-full h-9 px-2.5 border border-slate-300 rounded text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
                            />
                          </td>
                          <td className="p-2">
                            <input
                              type="text"
                              list="stock-profiles-list"
                              value={row.profile}
                              onChange={(e) => updateDraftRow(idx, { profile: e.target.value })}
                              placeholder="e.g. Rectangular Tube"
                              className="w-full h-9 px-2.5 border border-slate-300 rounded text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
                            />
                          </td>
                          <td className="p-2">
                            <input
                              type="text"
                              value={row.sectionSize}
                              onChange={(e) => updateDraftRow(idx, { sectionSize: e.target.value })}
                              placeholder="e.g. 40x20x2"
                              className="w-full h-9 px-2.5 border border-slate-300 rounded text-sm font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
                            />
                          </td>
                          <td className="p-2">
                            <input
                              type="number"
                              min={1}
                              step="any"
                              value={row.stockLength || ''}
                              onChange={(e) =>
                                updateDraftRow(idx, { stockLength: Number(e.target.value) })
                              }
                              className="w-full h-9 px-2.5 border border-slate-300 rounded text-sm font-mono tabular-nums text-right"
                            />
                          </td>
                          <td className="p-2">
                            <input
                              type="number"
                              min={0}
                              step={1}
                              value={row.availableQuantity}
                              onChange={(e) =>
                                updateDraftRow(idx, {
                                  availableQuantity: Math.max(0, Math.round(Number(e.target.value) || 0)),
                                })
                              }
                              className="w-full h-9 px-2.5 border border-slate-300 rounded text-sm font-mono tabular-nums text-right"
                            />
                          </td>
                          <td className="p-2">
                            <input
                              type="text"
                              value={row.referenceNumber ?? ''}
                              onChange={(e) =>
                                updateDraftRow(idx, { referenceNumber: e.target.value })
                              }
                              placeholder="Optional"
                              className="w-full h-9 px-2.5 border border-slate-300 rounded text-sm font-mono text-slate-700"
                            />
                          </td>
                          <td className="p-2">
                            <input
                              type="text"
                              value={row.supplier ?? ''}
                              onChange={(e) => updateDraftRow(idx, { supplier: e.target.value })}
                              placeholder="Optional"
                              className="w-full h-9 px-2.5 border border-slate-300 rounded text-sm text-slate-700"
                            />
                          </td>
                          <td className="p-2 text-center">
                            {draftRows.length > 1 && (
                              <button
                                type="button"
                                onClick={() => removeDraftRow(idx)}
                                title="Remove row"
                                className="p-1.5 text-slate-400 hover:text-red-600 rounded cursor-pointer"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <datalist id="stock-materials-list">
                    {materials.map((m) => (
                      <option key={m} value={m} />
                    ))}
                  </datalist>
                  <datalist id="stock-profiles-list">
                    {profiles.map((p) => (
                      <option key={p} value={p} />
                    ))}
                  </datalist>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={addDraftRow}
                    className="h-10 px-4 border border-slate-300 hover:bg-slate-50 text-[#0B1F3A] text-sm font-medium rounded-md inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Add Another Stock Row</span>
                  </button>

                  <button
                    type="button"
                    disabled={savingBulk}
                    onClick={handleSaveBulkStock}
                    className="h-10 px-6 bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold rounded-md disabled:opacity-60 cursor-pointer whitespace-nowrap"
                  >
                    {savingBulk
                      ? 'Saving Stock...'
                      : `Save ${draftRows.length} Stock ${draftRows.length === 1 ? 'Record' : 'Records'}`}
                  </button>
                </div>
              </div>
            )}

            {entryMode === 'paste' && (
              <div className="space-y-3">
                <p className="text-xs text-slate-600">
                  Paste rows directly from Excel or CSV (tab or comma separated):{' '}
                  <span className="font-mono text-[#0B1F3A]">
                    Material, Profile, Section Dimensions, Stock Length (mm), Available Qty, [Reference]
                  </span>
                </p>
                <textarea
                  rows={6}
                  value={pasteText}
                  onChange={(e) => setPasteText(e.target.value)}
                  placeholder={`Aluminium\tRectangular Tube\t40x20x2\t6000\t50\tALU-BATCH-01\nAluminium\tRectangular Tube\t50x25x3\t6000\t30\tALU-BATCH-02\nMS (Mild Steel)\tSquare Tube\t50x50x3\t6000\t40\tMS-09`}
                  className="w-full p-3 border border-slate-300 rounded-md text-xs font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
                />
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={handleParsePaste}
                    className="h-10 px-5 bg-[#0B1F3A] hover:bg-[#132f57] text-white text-sm font-semibold rounded-md cursor-pointer"
                  >
                    Parse &amp; Review Rows
                  </button>
                </div>
              </div>
            )}

            {entryMode === 'upload' && (
              <div
                onClick={() => fileInputRef.current?.click()}
                className="border-2 border-dashed border-slate-300 hover:border-teal-600 rounded-lg p-8 text-center cursor-pointer bg-slate-50/70 transition-colors"
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleImportSpreadsheet(f);
                  }}
                  className="hidden"
                />
                <UploadCloud className="w-8 h-8 text-[#0B1F3A] mx-auto mb-2" />
                <div className="text-sm font-semibold text-[#0B1F3A]">
                  {importingFile
                    ? 'Reading stock spreadsheet...'
                    : 'Click to upload Excel (.xlsx/.xls) or CSV stock list'}
                </div>
                <p className="text-xs text-slate-500 mt-1">
                  Columns detected automatically: Material, Profile / Type, Section Dimensions, Stock Length (mm), Available Qty, Reference.
                </p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Inventory Filter, Tab Switch & Summary */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3 flex-1 min-w-0">
            <div className="inline-flex rounded-md border border-slate-300 bg-slate-50 p-0.5 shrink-0">
              <button
                type="button"
                onClick={() => setActiveTab('batches')}
                className={`h-9 px-3 text-xs font-semibold rounded cursor-pointer whitespace-nowrap ${
                  activeTab === 'batches'
                    ? 'bg-[#0B1F3A] text-white'
                    : 'text-slate-700 hover:bg-white'
                }`}
              >
                Stock Batches ({items.length})
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('transactions')}
                className={`h-9 px-3 text-xs font-semibold rounded cursor-pointer whitespace-nowrap ${
                  activeTab === 'transactions'
                    ? 'bg-[#0B1F3A] text-white'
                    : 'text-slate-700 hover:bg-white'
                }`}
              >
                Transactions ({transactions.length})
              </button>
            </div>

            {activeTab === 'batches' && (
              <div className="relative flex-1 min-w-[200px] max-w-md">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filter by material, profile, dimensions, or batch ref..."
                  className="w-full h-10 pl-9 pr-3 border border-slate-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
                />
              </div>
            )}
          </div>
          <div className="text-xs text-slate-600 font-mono tabular-nums shrink-0">
            {items.length} batch record(s) ·{' '}
            <span className="font-semibold text-[#0B1F3A]">
              {totalAvailableBars.toLocaleString()} total bars in stock
            </span>
          </div>
        </div>

        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">Loading stock inventory...</div>
        ) : activeTab === 'transactions' ? (
          transactions.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">
              No stock transactions recorded yet.
            </div>
          ) : (
            <>
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                      <th className="py-3 px-4">Timestamp</th>
                      <th className="py-3 px-4">Type</th>
                      <th className="py-3 px-4">Material &amp; Profile</th>
                      <th className="py-3 px-4 text-right">Length (mm)</th>
                      <th className="py-3 px-4 text-right">Qty Change</th>
                      <th className="py-3 px-4">Employee</th>
                      <th className="py-3 px-4">Note</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {transactions.map((tx) => (
                      <tr key={tx.id} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-4 font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap">
                          {tx.createdAt.slice(0, 16).replace('T', ' ')}
                        </td>
                        <td className="py-2.5 px-4 font-mono text-xs font-semibold text-[#0B1F3A]">
                          {tx.txType}
                        </td>
                        <td className="py-2.5 px-4 text-slate-800">
                          {[tx.material, tx.profile, tx.sectionSize].filter(Boolean).join(' · ')}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                          {tx.stockLength.toLocaleString()}
                        </td>
                        <td
                          className={`py-2.5 px-4 text-right font-mono tabular-nums font-semibold ${
                            tx.quantityDelta >= 0 ? 'text-teal-700' : 'text-red-700'
                          }`}
                        >
                          {tx.quantityDelta > 0 ? `+${tx.quantityDelta}` : tx.quantityDelta}
                        </td>
                        <td className="py-2.5 px-4 text-slate-700">{tx.employeeName}</td>
                        <td className="py-2.5 px-4 text-xs text-slate-600">{tx.note || '-'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="md:hidden divide-y divide-slate-200">
                {transactions.map((tx) => (
                  <div key={tx.id} className="p-4 space-y-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-xs font-mono font-semibold text-[#0B1F3A]">
                          {tx.txType} · {tx.createdAt.slice(0, 16).replace('T', ' ')}
                        </div>
                        <div className="text-sm font-medium text-slate-900 mt-0.5">
                          {[tx.material, tx.profile, tx.sectionSize].filter(Boolean).join(' · ')}
                        </div>
                      </div>
                      <span
                        className={`font-mono text-sm font-bold tabular-nums shrink-0 ${
                          tx.quantityDelta >= 0 ? 'text-teal-700' : 'text-red-700'
                        }`}
                      >
                        {tx.quantityDelta > 0 ? `+${tx.quantityDelta}` : tx.quantityDelta}
                      </span>
                    </div>
                    <div className="text-xs text-slate-600">
                      {tx.stockLength.toLocaleString()} mm · {tx.employeeName}
                      {tx.note ? ` · ${tx.note}` : ''}
                    </div>
                  </div>
                ))}
              </div>
            </>
          )
        ) : filteredItems.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <Package className="w-8 h-8 text-slate-400 mx-auto" />
            <div className="text-sm text-slate-600">
              {items.length === 0
                ? 'No stock bars recorded in inventory yet. Use Direct Stock Entry above to add bars.'
                : 'No stock items match your filter.'}
            </div>
          </div>
        ) : (
          <>
            {/* Desktop & Tablet Inventory Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                    <th className="py-3 px-4">Material</th>
                    <th className="py-3 px-4">Profile</th>
                    <th className="py-3 px-4">Section Dimensions</th>
                    <th className="py-3 px-4 text-right">Stock Length (mm)</th>
                    <th className="py-3 px-4 text-right">Available Qty</th>
                    <th className="py-3 px-4">Supplier</th>
                    <th className="py-3 px-4">Reference No.</th>
                    {user.role === 'ADMIN' && <th className="py-3 px-4 text-right">Actions</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredItems.map((item) => (
                    <tr key={item.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4 font-medium text-[#0B1F3A]">
                        <span>{item.material}</span>
                        {item.isRemnant && (
                          <span className="text-xs font-semibold text-teal-700 ml-1.5">
                            · Remnant
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-slate-700">{item.profile}</td>
                      <td className="py-3 px-4 font-mono text-xs text-slate-800">{item.sectionSize}</td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums">
                        {item.stockLength.toLocaleString()}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-teal-700">
                        {item.availableQuantity} bars
                      </td>
                      <td className="py-3 px-4 text-slate-600">{item.supplier || '-'}</td>
                      <td className="py-3 px-4 font-mono text-xs text-slate-600">
                        {item.referenceNumber || '-'}
                      </td>
                      {user.role === 'ADMIN' && (
                        <td className="py-3 px-4 text-right">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => void handleAdjustQty(item, -1)}
                              title="Decrease by 1"
                              className="p-1.5 border border-slate-200 rounded hover:bg-slate-100 cursor-pointer"
                            >
                              <Minus className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleAdjustQty(item, 1)}
                              title="Increase by 1"
                              className="p-1.5 border border-slate-200 rounded hover:bg-slate-100 cursor-pointer"
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDelete(item.id)}
                              title="Remove stock entry"
                              className="p-1.5 text-red-600 hover:bg-red-50 rounded cursor-pointer ml-1"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile Stock Card List */}
            <div className="md:hidden divide-y divide-slate-200">
              {filteredItems.map((item) => (
                <div key={item.id} className="p-4 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-semibold text-sm text-[#0B1F3A]">
                        {item.material}
                        {item.isRemnant && (
                          <span className="text-xs font-semibold text-teal-700 ml-1.5">
                            · Remnant
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-slate-600 mt-0.5">
                        {item.profile} · <span className="font-mono">{item.sectionSize}</span>
                      </div>
                    </div>
                    <div className="text-right shrink-0 font-mono tabular-nums">
                      <div className="text-sm font-semibold text-teal-700">
                        {item.availableQuantity} bars
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {item.stockLength.toLocaleString()} mm
                      </div>
                    </div>
                  </div>
                  {(item.supplier || item.referenceNumber) && (
                    <div className="text-xs text-slate-500">
                      {[item.supplier, item.referenceNumber ? `Ref: ${item.referenceNumber}` : '']
                        .filter(Boolean)
                        .join(' · ')}
                    </div>
                  )}
                  {user.role === 'ADMIN' && (
                    <div className="flex items-center justify-between pt-1">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void handleAdjustQty(item, -1)}
                          className="h-9 px-3 border border-slate-300 rounded text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Minus className="w-3.5 h-3.5" />
                          <span>1</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleAdjustQty(item, 1)}
                          className="h-9 px-3 border border-slate-300 rounded text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>1</span>
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleDelete(item.id)}
                        className="h-9 px-3 border border-red-200 text-red-700 rounded text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Remove</span>
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
