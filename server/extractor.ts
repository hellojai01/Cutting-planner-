import { GoogleGenAI, Type } from '@google/genai';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import * as XLSX from 'xlsx';
import type { ExtractedPieceRow, StockBulkRowInput } from '../src/shared/types.ts';
import { UPLOADS_DIR, safeConfinedPath } from './db.ts';

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not configured in server secrets. Please add GEMINI_API_KEY in Settings > Secrets to extract PDF and image files.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export function saveUploadedFile(originalName: string, buffer: Buffer): {
  storedFilename: string;
  fileSize: number;
} {
  const ext = path.extname(originalName).toLowerCase().replace(/[^a-z0-9.]/g, '');
  const base = path
    .basename(originalName, path.extname(originalName))
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 48);
  const uniqueId = crypto.randomBytes(6).toString('hex');
  const storedFilename = `${Date.now()}_${uniqueId}_${base}${ext}`;
  const fullPath = safeConfinedPath(UPLOADS_DIR, storedFilename);
  fs.writeFileSync(fullPath, buffer);
  return {
    storedFilename,
    fileSize: buffer.length,
  };
}

function normalizeHeader(cell: unknown): string {
  return String(cell ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s_\-()[\]]+/g, ' ')
    .trim();
}

const MATERIAL_HEADERS = ['material', 'mat', 'material type', 'grade', 'alloy'];
const PROFILE_HEADERS = [
  'profile',
  'profile type',
  'section type',
  'product type',
  'product',
  'shape',
  'member type',
];
const DIMENSION_HEADERS = [
  'section dimensions',
  'profile dimensions',
  'dimensions',
  'dimension',
  'section size',
  'section',
  'spec',
  'specification',
  'size x thickness',
  'profile size',
];
const PANEL_HEADERS = [
  'panel',
  'panel code',
  'panel no',
  'panel name',
  'panel label',
  'panel code / label',
  'panel id',
  'profile label',
  'label',
  'mark',
  'part',
  'part no',
  'part code',
  'code',
  'item',
  'piece',
  'member',
];
const LENGTH_HEADERS = [
  'length',
  'length mm',
  'length (mm)',
  'required length',
  'required cutting length',
  'cutting length',
  'cut length',
  'cut length (mm)',
  'size',
  'size mm',
  'size (mm)',
  'cutting size',
  'cut size',
  'len',
  'mm',
];
const QTY_HEADERS = ['qty', 'quantity', 'pcs', 'nos', 'count', 'units', 'no of pcs', 'bars'];
const REMARK_HEADERS = ['remarks', 'remark', 'notes', 'note', 'comment', 'comments'];

function matchesAlias(header: string, aliases: string[]): boolean {
  if (!header) return false;
  if (aliases.includes(header)) return true;
  return aliases.some((a) => header === a || header.startsWith(a + ' ') || header.includes(`(${a})`));
}

function parseLengthCell(raw: unknown): {
  value: number | null;
  uncertain: boolean;
  reason?: string;
} {
  if (typeof raw === 'number') {
    if (Number.isFinite(raw) && raw > 0) {
      return { value: Math.round(raw * 1000) / 1000, uncertain: false };
    }
    return { value: null, uncertain: true, reason: 'Zero or negative length in spreadsheet' };
  }

  const text = String(raw ?? '').trim();
  if (!text) {
    return { value: null, uncertain: true, reason: 'Missing length value' };
  }

  if (text.includes('?') || text.includes('~')) {
    return { value: null, uncertain: true, reason: `Ambiguous length text: "${text}"` };
  }

  const mmMatch = text.match(/^(\d+(?:\.\d+)?)\s*(?:mm)?$/i);
  if (mmMatch) {
    const val = parseFloat(mmMatch[1]);
    if (val > 0) {
      return { value: Math.round(val * 1000) / 1000, uncertain: false };
    }
  }

  const cmMatch = text.match(/^(\d+(?:\.\d+)?)\s*cm$/i);
  if (cmMatch) {
    const val = parseFloat(cmMatch[1]) * 10;
    return {
      value: Math.round(val * 1000) / 1000,
      uncertain: true,
      reason: `Converted from "${text}" to mm — please verify`,
    };
  }

  const mMatch = text.match(/^(\d+(?:\.\d+)?)\s*m$/i);
  if (mMatch) {
    const val = parseFloat(mMatch[1]) * 1000;
    return {
      value: Math.round(val * 1000) / 1000,
      uncertain: true,
      reason: `Converted from "${text}" to mm — please verify`,
    };
  }

  return {
    value: null,
    uncertain: true,
    reason: `Unrecognized length format "${text}" — manual entry required`,
  };
}

function parseQuantityCell(raw: unknown): number {
  if (raw === undefined || raw === null || String(raw).trim() === '') return 1;
  const num = Number(String(raw).replace(/[^0-9.]/g, ''));
  if (Number.isFinite(num) && num >= 1) {
    return Math.round(num);
  }
  return 1;
}

interface DetectedColMap {
  matCol: number;
  profCol: number;
  dimCol: number;
  panelCol: number;
  lengthCol: number;
  qtyCol: number;
  remarkCol: number;
  headers: Array<{ colIndex: number; name: string }>;
}

function detectHeaderRow(row: unknown[]): DetectedColMap | null {
  if (!Array.isArray(row)) return null;
  let matCol = -1;
  let profCol = -1;
  let dimCol = -1;
  let panelCol = -1;
  let lengthCol = -1;
  let qtyCol = -1;
  let remarkCol = -1;
  const headers: Array<{ colIndex: number; name: string }> = [];

  for (let c = 0; c < row.length; c++) {
    const rawHeader = String(row[c] ?? '').trim();
    const h = normalizeHeader(row[c]);
    if (!h) continue;
    headers.push({ colIndex: c, name: rawHeader });
    if (matCol === -1 && matchesAlias(h, MATERIAL_HEADERS)) matCol = c;
    else if (profCol === -1 && matchesAlias(h, PROFILE_HEADERS)) profCol = c;
    else if (dimCol === -1 && matchesAlias(h, DIMENSION_HEADERS)) dimCol = c;
    else if (panelCol === -1 && matchesAlias(h, PANEL_HEADERS)) panelCol = c;
    else if (lengthCol === -1 && matchesAlias(h, LENGTH_HEADERS)) lengthCol = c;
    else if (qtyCol === -1 && matchesAlias(h, QTY_HEADERS)) qtyCol = c;
    else if (remarkCol === -1 && matchesAlias(h, REMARK_HEADERS)) remarkCol = c;
  }

  if (panelCol !== -1 && lengthCol !== -1) {
    return { matCol, profCol, dimCol, panelCol, lengthCol, qtyCol, remarkCol, headers };
  }
  return null;
}

export async function extractFromSpreadsheet(buffer: Buffer): Promise<{
  sourceType: 'SPREADSHEET' | 'AI_VISION';
  sourceColumns?: string[];
  rows: ExtractedPieceRow[];
  remarks: string[];
  extractionNotes: string;
}> {
  const workbook = XLSX.read(buffer, { type: 'buffer' });
  const extractedRows: ExtractedPieceRow[] = [];
  const remarksList: string[] = [];
  const seenColumns: string[] = [];
  let rowCounter = 1;

  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) continue;
    const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '' });
    if (!matrix.length) continue;

    let colMap: DetectedColMap | null = null;

    for (let r = 0; r < matrix.length; r++) {
      const row = matrix[r];
      if (!Array.isArray(row)) continue;

      // Support multiple sections/headers inside the same sheet
      const maybeHeader = detectHeaderRow(row);
      if (maybeHeader) {
        colMap = maybeHeader;
        for (const h of maybeHeader.headers) {
          if (!seenColumns.includes(h.name)) {
            seenColumns.push(h.name);
          }
        }
        continue;
      }

      if (!colMap) continue;

      const rawPanel = String(row[colMap.panelCol] ?? '').trim();
      const rawLen = row[colMap.lengthCol];
      const rawLenStr = String(rawLen ?? '').trim();
      const rawRemark = colMap.remarkCol !== -1 ? String(row[colMap.remarkCol] ?? '').trim() : '';

      const rowMat = colMap.matCol !== -1 ? String(row[colMap.matCol] ?? '').trim() : '';
      const rowProf = colMap.profCol !== -1 ? String(row[colMap.profCol] ?? '').trim() : '';
      const rowDim = colMap.dimCol !== -1 ? String(row[colMap.dimCol] ?? '').trim() : '';

      if (!rawPanel && !rawLenStr) {
        if (rawRemark) remarksList.push(`[${sheetName} row ${r + 1}] ${rawRemark}`);
        continue;
      }

      if (/^(total|grand total|subtotal)$/i.test(rawPanel)) {
        continue;
      }

      const parsedLen = parseLengthCell(rawLen);
      const qty = colMap.qtyCol !== -1 ? parseQuantityCell(row[colMap.qtyCol]) : 1;
      const uncertainPanel = !rawPanel || rawPanel.includes('?');

      const uncertain = parsedLen.uncertain || uncertainPanel;
      const reason = uncertainPanel
        ? 'Missing or ambiguous panel code'
        : parsedLen.reason;

      if (rawRemark) {
        remarksList.push(`${rawPanel || `Row ${rowCounter}`}: ${rawRemark}`);
      }

      const extraCells: Record<string, string> = {};
      for (const h of colMap.headers) {
        extraCells[h.name] = String(row[h.colIndex] ?? '').trim();
      }

      extractedRows.push({
        id: `row_${rowCounter++}`,
        material: rowMat || undefined,
        profileType: rowProf || undefined,
        sectionDimensions: rowDim || undefined,
        panelCode: rawPanel || `UNSPECIFIED_${rowCounter - 1}`,
        lengthMm: parsedLen.value,
        quantity: qty,
        remarks: rawRemark || undefined,
        extraCells,
        uncertain,
        uncertaintyReason: reason,
        confirmed: !uncertain,
      });
    }
  }

  if (extractedRows.length > 0) {
    const uncertainCount = extractedRows.filter((r) => r.uncertain).length;
    return {
      sourceType: 'SPREADSHEET',
      sourceColumns: seenColumns.length > 0 ? seenColumns : undefined,
      rows: extractedRows,
      remarks: remarksList,
      extractionNotes:
        uncertainCount > 0
          ? `Extracted ${extractedRows.length} rows across ${workbook.SheetNames.length} sheet(s). ${uncertainCount} row(s) require confirmation.`
          : `Successfully extracted all ${extractedRows.length} rows across ${workbook.SheetNames.length} sheet(s).`,
    };
  }

  // Fallback for non-standard spreadsheets: serialize all sheets and send to Gemini
  const combinedCsv = workbook.SheetNames.map((name) => {
    const sheet = workbook.Sheets[name];
    return sheet ? `--- SHEET: ${name} ---\n${XLSX.utils.sheet_to_csv(sheet)}` : '';
  })
    .filter(Boolean)
    .join('\n\n');

  if (!combinedCsv.trim()) {
    throw new Error('The uploaded spreadsheet appears to be empty.');
  }

  const aiResult = await extractTextWithGemini(combinedCsv);
  return {
    sourceType: 'AI_VISION',
    ...aiResult,
  };
}

const EXTRACTION_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    rows: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          material: {
            type: Type.STRING,
            description: 'Material name if present on the row or section (e.g. MS, Mild Steel, Aluminium). Empty string if not shown.',
          },
          profileType: {
            type: Type.STRING,
            description: 'Profile or section type if shown (e.g. Square Tube, Rectangular Tube, Angle, Channel). Empty string if not shown.',
          },
          sectionDimensions: {
            type: Type.STRING,
            description: 'Complete section dimensions and thickness if shown (e.g. 40x20x2, 50x50x3.0 mm). Empty string if not shown.',
          },
          panelCode: {
            type: Type.STRING,
            description: 'Panel code, label, or mark exactly as written. Empty string if unreadable.',
          },
          lengthMm: {
            type: Type.NUMBER,
            nullable: true,
            description: 'Required cutting length in millimeters (mm). Set to null if unreadable or ambiguous—never guess.',
          },
          quantity: {
            type: Type.INTEGER,
            description: 'Quantity of pieces if shown, otherwise 1.',
          },
          remarks: {
            type: Type.STRING,
            description: 'Any row-specific note or remark if present, otherwise empty string.',
          },
          uncertain: {
            type: Type.BOOLEAN,
            description: 'True if any digit, label, or dimension is blurry, incomplete, or needs employee confirmation.',
          },
          uncertaintyReason: {
            type: Type.STRING,
            description: 'Short explanation when uncertain is true.',
          },
        },
        required: ['panelCode', 'quantity', 'uncertain'],
      },
    },
    documentRemarks: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: 'General notes, tolerances, or fabrication instructions found outside row entries.',
    },
    extractionNotes: {
      type: Type.STRING,
      description: 'Brief summary of extraction completeness and any rows needing review.',
    },
  },
  required: ['rows', 'documentRemarks', 'extractionNotes'],
};

const EXTRACTION_SYSTEM_INSTRUCTION = `You are a precision industrial cutting-list extraction assistant for structural fabrication.
Read the COMPLETE document from start to finish across ALL pages, tables, sections, and panel labels.
There may be dozens or hundreds of rows and many different labels and profiles — NEVER stop after the first label or first section.
For EVERY cutting item, extract:
1. material (e.g. MS (Mild Steel), Aluminium — if specified at row or section level)
2. profileType (e.g. Rectangular Tube, Square Tube, Angle, Channel — if specified)
3. sectionDimensions (exact width x height x thickness, e.g. 40x20x2 — if specified)
4. panelCode (exact label/code/mark)
5. lengthMm (required cutting length in millimeters; null if unreadable)
6. quantity (integer >= 1, default 1 if omitted)
7. remarks (kept separate from cutting dimensions)

CRITICAL RULES:
- NEVER guess or invent unreadable numbers, dimensions, or labels.
- NEVER mix or merge different section dimensions into one generic value.
- If a number, unit, or dimension is blurred, cut off, or ambiguous, set uncertain=true and explain why in uncertaintyReason.`;

function mapGeminiExtraction(jsonText: string): {
  rows: ExtractedPieceRow[];
  remarks: string[];
  extractionNotes: string;
} {
  const cleanedJson = jsonText
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  const parsed = JSON.parse(cleanedJson) as {
    rows?: Array<{
      material?: string;
      profileType?: string;
      sectionDimensions?: string;
      panelCode?: string;
      lengthMm?: number | null;
      quantity?: number;
      remarks?: string;
      uncertain?: boolean;
      uncertaintyReason?: string;
    }>;
    documentRemarks?: string[];
    extractionNotes?: string;
  };

  const rawRows = Array.isArray(parsed.rows) ? parsed.rows : [];
  const docRemarks = Array.isArray(parsed.documentRemarks)
    ? parsed.documentRemarks.filter((s) => typeof s === 'string' && s.trim().length > 0)
    : [];

  const rows: ExtractedPieceRow[] = rawRows.map((item, index) => {
    const cleanPanel = String(item.panelCode ?? '').trim();
    const len =
      typeof item.lengthMm === 'number' && Number.isFinite(item.lengthMm) && item.lengthMm > 0
        ? Math.round(item.lengthMm * 1000) / 1000
        : null;
    const qty =
      typeof item.quantity === 'number' && Number.isFinite(item.quantity) && item.quantity >= 1
        ? Math.round(item.quantity)
        : 1;
    const rowRemark = String(item.remarks ?? '').trim();
    if (rowRemark) {
      docRemarks.push(`${cleanPanel || `Row ${index + 1}`}: ${rowRemark}`);
    }
    const uncertain = Boolean(item.uncertain) || len === null || cleanPanel.length === 0;
    const reason =
      item.uncertaintyReason?.trim() ||
      (len === null ? 'Length could not be reliably read — enter manually' : undefined) ||
      (!cleanPanel ? 'Panel code unclear — verify manually' : undefined);

    return {
      id: `row_${index + 1}`,
      material: item.material?.trim() || undefined,
      profileType: item.profileType?.trim() || undefined,
      sectionDimensions: item.sectionDimensions?.trim() || undefined,
      panelCode: cleanPanel || `CHECK_${index + 1}`,
      lengthMm: len,
      quantity: qty,
      remarks: rowRemark || undefined,
      uncertain,
      uncertaintyReason: reason,
      confirmed: !uncertain,
    };
  });

  return {
    rows,
    remarks: Array.from(new Set(docRemarks)),
    extractionNotes:
      parsed.extractionNotes?.trim() ||
      `Extracted ${rows.length} rows across the document.`,
  };
}

async function extractTextWithGemini(csvText: string): Promise<{
  rows: ExtractedPieceRow[];
  remarks: string[];
  extractionNotes: string;
}> {
  const ai = getGeminiClient();
  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: `Extract ALL cutting schedule rows (material, profileType, sectionDimensions, panelCode, lengthMm, quantity, remarks) from this complete spreadsheet text:\n\n${csvText.slice(0, 80000)}`,
    config: {
      systemInstruction: EXTRACTION_SYSTEM_INSTRUCTION,
      responseMimeType: 'application/json',
      responseSchema: EXTRACTION_RESPONSE_SCHEMA,
    },
  });
  return mapGeminiExtraction((response.text ?? '{}').trim());
}

export async function extractWithGeminiVision(
  buffer: Buffer,
  mimeType: string,
  originalFilename: string
): Promise<{
  sourceType: 'AI_VISION';
  rows: ExtractedPieceRow[];
  remarks: string[];
  extractionNotes: string;
}> {
  const ai = getGeminiClient();
  const base64Data = buffer.toString('base64');

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: {
      parts: [
        {
          inlineData: {
            mimeType,
            data: base64Data,
          },
        },
        {
          text: `Read the COMPLETE uploaded file "${originalFilename}" and extract EVERY cutting requirement row (material, profileType, sectionDimensions, panelCode, lengthMm, quantity, and remarks separately). Never stop early and never guess unclear values.`,
        },
      ],
    },
    config: {
      systemInstruction: EXTRACTION_SYSTEM_INSTRUCTION,
      responseMimeType: 'application/json',
      responseSchema: EXTRACTION_RESPONSE_SCHEMA,
    },
  });

  const mapped = mapGeminiExtraction((response.text ?? '{}').trim());
  return {
    sourceType: 'AI_VISION',
    ...mapped,
  };
}

// ---------------- STOCK INVENTORY IMPORT / PASTE PARSING ----------------
export function extractStockFromSpreadsheet(buffer: Buffer): StockBulkRowInput[] {
  const workbook = XLSX.read(buffer, { type: 'buffer' });
  const results: StockBulkRowInput[] = [];

  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) continue;
    const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '' });
    if (!matrix.length) continue;

    let matCol = -1;
    let profCol = -1;
    let dimCol = -1;
    let lenCol = -1;
    let qtyCol = -1;
    let supCol = -1;
    let refCol = -1;
    let startRow = 0;

    for (let r = 0; r < Math.min(matrix.length, 10); r++) {
      const row = matrix[r];
      if (!Array.isArray(row)) continue;
      let m = -1, p = -1, d = -1, l = -1, q = -1, s = -1, rf = -1;
      for (let c = 0; c < row.length; c++) {
        const h = normalizeHeader(row[c]);
        if (!h) continue;
        if (m === -1 && matchesAlias(h, MATERIAL_HEADERS)) m = c;
        else if (p === -1 && matchesAlias(h, PROFILE_HEADERS)) p = c;
        else if (d === -1 && matchesAlias(h, DIMENSION_HEADERS)) d = c;
        else if (l === -1 && (h.includes('stock length') || matchesAlias(h, LENGTH_HEADERS))) l = c;
        else if (q === -1 && (h.includes('available') || matchesAlias(h, QTY_HEADERS))) q = c;
        else if (s === -1 && h.includes('supplier')) s = c;
        else if (rf === -1 && (h.includes('ref') || h.includes('batch'))) rf = c;
      }
      if (l !== -1 && q !== -1) {
        matCol = m;
        profCol = p;
        dimCol = d;
        lenCol = l;
        qtyCol = q;
        supCol = s;
        refCol = rf;
        startRow = r + 1;
        break;
      }
    }

    // Positional fallback if no header row matched: Material | Profile | Dimensions | Stock Length | Qty | Reference
    if (lenCol === -1) {
      matCol = 0;
      profCol = 1;
      dimCol = 2;
      lenCol = 3;
      qtyCol = 4;
      refCol = 5;
      startRow = 0;
    }

    for (let r = startRow; r < matrix.length; r++) {
      const row = matrix[r];
      if (!Array.isArray(row)) continue;
      const mat = matCol !== -1 ? String(row[matCol] ?? '').trim() : '';
      const prof = profCol !== -1 ? String(row[profCol] ?? '').trim() : '';
      const dim = dimCol !== -1 ? String(row[dimCol] ?? '').trim() : '';
      const lenNum = parseLengthCell(row[lenCol]).value;
      const qtyNum = Number(String(row[qtyCol] ?? '').replace(/[^0-9]/g, ''));
      const sup = supCol !== -1 ? String(row[supCol] ?? '').trim() : '';
      const ref = refCol !== -1 ? String(row[refCol] ?? '').trim() : '';

      if (!mat && !dim && !lenNum) continue;
      if (!lenNum || !Number.isFinite(qtyNum) || qtyNum < 0) continue;

      results.push({
        material: mat || 'MS (Mild Steel)',
        profile: prof || 'Custom Profile',
        sectionSize: dim || 'Standard',
        stockLength: lenNum,
        availableQuantity: Math.round(qtyNum),
        supplier: sup,
        referenceNumber: ref,
      });
    }
  }

  return results;
}
