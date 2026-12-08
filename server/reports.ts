import { execFile } from 'child_process';
import crypto from 'crypto';
import ExcelJS from 'exceljs';
import fs from 'fs';
import path from 'path';
import PDFDocument from 'pdfkit';
import { promisify } from 'util';
import type {
  CutBarResult,
  OptimizationSummary,
  ProfileGroupResult,
  ProjectDetailsInput,
  StockConfigInput,
} from '../src/shared/types.ts';
import { REPORTS_DIR, safeConfinedPath } from './db.ts';

const execFileAsync = promisify(execFile);

export interface ReportContext {
  planId: number;
  project: ProjectDetailsInput;
  stock: StockConfigInput;
  optimization: OptimizationSummary;
  createdAt: string;
}

function roundMm(val: number): number {
  return Math.round(val * 1000) / 1000;
}

function formatNum(val: number): string {
  return Number.isInteger(val) ? val.toLocaleString('en-US') : val.toFixed(2).replace(/\.00$/, '');
}

function formatRawNum(val: number): string {
  return Number.isInteger(val) ? String(val) : val.toFixed(2).replace(/\.00$/, '');
}

function formatProfileLabel(material?: string, productType?: string, sectionSize?: string): string {
  return [material?.trim(), productType?.trim(), sectionSize?.trim()].filter(Boolean).join(' · ');
}

function buildStockSizeDisplay(stockLength: number, sectionSize?: string): string {
  const sec = (sectionSize ?? '').trim();
  if (!sec) return '';
  if (stockLength > 0 && !sec.toLowerCase().includes(String(stockLength))) {
    return `${formatRawNum(stockLength)} mm x ${sec}`;
  }
  return sec;
}

function resolveGroups(ctx: ReportContext): ProfileGroupResult[] {
  if (ctx.optimization.profileGroups && ctx.optimization.profileGroups.length > 0) {
    return ctx.optimization.profileGroups;
  }
  return [
    {
      profileKey: 'default',
      material: ctx.stock.material,
      productType: ctx.stock.productType,
      sectionSize: ctx.stock.sectionSize,
      labels: Array.from(new Set(ctx.optimization.bars.flatMap((b) => b.pieces.map((p) => p.panelCode)))),
      totalPieces: ctx.optimization.totalPieces,
      totalPieceLength: ctx.optimization.totalPieceLength,
      totalBars: ctx.optimization.totalBars,
      totalStockLength: ctx.optimization.totalStockLength,
      totalKerf: ctx.optimization.totalKerf,
      totalOffcut: ctx.optimization.totalOffcut,
      utilisationPercent: ctx.optimization.utilisationPercent,
      bars: ctx.optimization.bars,
    },
  ];
}

interface TemplateBarRow {
  barNo: number;
  barLabel: string;
  usedLength: number;
  kerfTotal: number;
  pieces: Array<{
    srNo: number;
    lengthMm: number;
    panelCode: string;
  }>;
}

interface TemplateModel {
  title: string;
  subtitle: string;
  footerLabel: string;
  metaRows: Array<[string, string | number, string, string | number]>;
  bars: TemplateBarRow[];
  totalPieces: number;
  totalPieceLength: number;
  totalBars: number;
  totalUsedLength: number;
  totalKerf: number;
}

function buildTemplateModel(ctx: ReportContext): TemplateModel {
  const projectText = (ctx.project.projectName || ctx.project.projectNumber || '').trim();
  const dateText = (ctx.project.projectDate || '').trim();
  const panelSeriesText = (ctx.project.panelSeries || '').trim();
  const itemText = (ctx.project.itemName || '').trim();
  const materialText = [ctx.stock.material?.trim(), ctx.stock.productType?.trim()]
    .filter(Boolean)
    .join(' ');
  const stockSizeText = buildStockSizeDisplay(ctx.stock.stockLength, ctx.stock.sectionSize);
  const stockLengthText = ctx.stock.stockLength > 0 ? `${formatRawNum(ctx.stock.stockLength)} mm` : '';
  const sawKerfText = Number.isFinite(ctx.stock.sawKerf)
    ? `${formatRawNum(ctx.stock.sawKerf)} mm per cut`
    : '';

  const title = itemText ? `${itemText.toUpperCase()} CUTTING PLAN` : 'CUTTING PLAN';

  const matAndSize = [materialText, stockSizeText].filter(Boolean).join(' ');
  const subtitleParts = [projectText, panelSeriesText, matAndSize].filter(Boolean);
  const subtitle = subtitleParts.join('  |  ');

  const footerLabel = [projectText, 'Cutting Plan'].filter(Boolean).join(' ');

  const allBars: CutBarResult[] = ctx.optimization.bars;
  const totalPieces = allBars.reduce((s, b) => s + b.pieces.length, 0);
  const totalPieceLength = roundMm(
    allBars.reduce((s, b) => s + b.pieces.reduce((ps, p) => ps + p.lengthMm, 0), 0)
  );
  const totalBars = allBars.length;
  const totalCuts = allBars.reduce((s, b) => s + Math.max(0, b.pieces.length - 1), 0);
  const totalKerf = roundMm(allBars.reduce((s, b) => s + b.kerfTotal, 0));
  const totalUsedLength = roundMm(totalPieceLength + totalKerf);
  const totalStockLength = roundMm(ctx.optimization.totalStockLength);

  const utilText =
    totalStockLength > 0 ? `${((totalPieceLength / totalStockLength) * 100).toFixed(1)} %` : '';

  const metaRows: Array<[string, string | number, string, string | number]> = [
    ['Project', projectText, 'Date', dateText],
    ['Panel Series', panelSeriesText, 'Item', itemText],
    ['Material', materialText, 'Stock Size', stockSizeText],
    ['Stock Length', stockLengthText, 'Saw Kerf', sawKerfText],
    ['Total Pieces', totalPieces, 'Total Piece Length', `${formatNum(totalPieceLength)} mm`],
    ['Stock Bars Required', totalBars, 'Total Stock Length', `${formatNum(totalStockLength)} mm`],
    ['Total Cuts (kerf)', totalCuts, 'Utilisation', utilText],
  ];

  let continuousSrNo = 1;
  const templateBars: TemplateBarRow[] = allBars.map((bar) => {
    const sumLen = roundMm(bar.pieces.reduce((s, p) => s + p.lengthMm, 0));
    const barKerf = roundMm(Math.max(0, bar.pieces.length - 1) * ctx.stock.sawKerf);
    const barUsed = roundMm(sumLen + barKerf);
    return {
      barNo: bar.barNo,
      barLabel: `BAR ${bar.barNo}`,
      usedLength: barUsed,
      kerfTotal: barKerf,
      pieces: bar.pieces.map((p) => ({
        srNo: continuousSrNo++,
        lengthMm: roundMm(p.lengthMm),
        panelCode: p.panelCode,
      })),
    };
  });

  return {
    title,
    subtitle,
    footerLabel: projectText ? `${projectText} Cutting Plan` : 'Cutting Plan',
    metaRows,
    bars: templateBars,
    totalPieces,
    totalPieceLength,
    totalBars,
    totalUsedLength,
    totalKerf,
  };
}

// ==================== REPORT OPTION 2A: EXACT EXCEL TEMPLATE (.xlsx) ====================
export async function generateExcelReport(ctx: ReportContext): Promise<string> {
  if (!ctx.optimization.allValid) {
    throw new Error('Cannot generate Excel report: optimization validation did not pass.');
  }

  const tpl = buildTemplateModel(ctx);
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'CUTTING PLANNER';
  workbook.created = new Date();

  // Exact template palette extracted from CANOPY-09-PART-3-Cutting-Plan
  const NAVY_FILL: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF12394D' } };
  const TEAL_FILL: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F7A8C' } };
  const META_LABEL_FILL: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDCEEF2' } };
  const WHITE_FILL: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFFFF' } };
  const BAR_NO_FILL: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFBFE0E8' } };
  const ALT_ROW_FILL: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F8FA' } };

  const THIN_GRID: ExcelJS.Border = { style: 'thin', color: { argb: 'FF9DB8C0' } };
  const TEAL_MED: ExcelJS.Border = { style: 'medium', color: { argb: 'FF1F7A8C' } };
  const NAVY_MED: ExcelJS.Border = { style: 'medium', color: { argb: 'FF12394D' } };

  const sheet = workbook.addWorksheet('Cutting Plan', {
    pageSetup: {
      paperSize: 9, // A4
      orientation: 'portrait',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      printTitlesRow: '12:12',
      margins: {
        left: 0.5,
        right: 0.5,
        top: 0.5,
        bottom: 0.55,
        header: 0.25,
        footer: 0.28,
      },
    },
    headerFooter: {
      oddFooter: `&C&8${tpl.footerLabel}  |  Page &P of &N`,
    },
  });

  // Exact 6 columns matching CANOPY-09-PART-3-Cutting-Plan
  sheet.columns = [
    { key: 'barNo', width: 11.5 },
    { key: 'srNo', width: 8.2 },
    { key: 'length', width: 14.5 },
    { key: 'label', width: 36.5 },
    { key: 'barUsed', width: 17.5 },
    { key: 'kerf', width: 16.0 },
  ];

  // Row 1: Title Banner (A1:F1)
  sheet.mergeCells('A1:F1');
  const titleCell = sheet.getCell('A1');
  titleCell.value = tpl.title;
  titleCell.font = { name: 'Arial', size: 14, bold: true, color: { argb: 'FFFFFFFF' } };
  titleCell.fill = NAVY_FILL;
  titleCell.alignment = { vertical: 'middle', horizontal: 'center' };
  sheet.getRow(1).height = 30;

  // Row 2: Subtitle Banner (A2:F2)
  sheet.mergeCells('A2:F2');
  const subCell = sheet.getCell('A2');
  subCell.value = tpl.subtitle;
  subCell.font = { name: 'Arial', size: 9.5, bold: false, color: { argb: 'FFFFFFFF' } };
  subCell.fill = TEAL_FILL;
  subCell.alignment = { vertical: 'middle', horizontal: 'center' };
  sheet.getRow(2).height = 19;

  // Row 3: Spacer
  sheet.getRow(3).height = 8;

  // Rows 4..10: 7-row Metadata Block (A:B label, C:D value, E label, F value)
  tpl.metaRows.forEach(([l1, v1, l2, v2], idx) => {
    const rNum = 4 + idx;
    const r = sheet.getRow(rNum);
    r.height = 18;

    sheet.mergeCells(rNum, 1, rNum, 2);
    r.getCell(1).value = l1;
    r.getCell(1).font = { name: 'Arial', size: 9, bold: true, color: { argb: 'FF12394D' } };
    r.getCell(1).fill = META_LABEL_FILL;
    r.getCell(1).alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };

    sheet.mergeCells(rNum, 3, rNum, 4);
    r.getCell(3).value = v1;
    r.getCell(3).font = { name: 'Arial', size: 9, bold: false, color: { argb: 'FF12394D' } };
    r.getCell(3).fill = WHITE_FILL;
    r.getCell(3).alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };

    r.getCell(5).value = l2;
    r.getCell(5).font = { name: 'Arial', size: 9, bold: true, color: { argb: 'FF12394D' } };
    r.getCell(5).fill = META_LABEL_FILL;
    r.getCell(5).alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };

    r.getCell(6).value = v2;
    r.getCell(6).font = { name: 'Arial', size: 9, bold: false, color: { argb: 'FF12394D' } };
    r.getCell(6).fill = WHITE_FILL;
    r.getCell(6).alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };

    for (let c = 1; c <= 6; c++) {
      r.getCell(c).border = {
        top: idx === 0 ? TEAL_MED : THIN_GRID,
        bottom: idx === tpl.metaRows.length - 1 ? TEAL_MED : THIN_GRID,
        left: c === 1 ? THIN_GRID : THIN_GRID,
        right: c === 6 ? THIN_GRID : THIN_GRID,
      };
    }
  });

  // Row 11: Spacer
  sheet.getRow(11).height = 8;

  // Row 12: Table Header
  const headerRow = sheet.getRow(12);
  headerRow.height = 22;
  const headers = ['BAR NO', 'SR NO', 'LENGTH (mm)', 'PANEL CODE / LABEL', 'BAR USED (mm)', 'KERF (mm)'];
  headers.forEach((h, i) => {
    const c = headerRow.getCell(i + 1);
    c.value = h;
    c.font = { name: 'Arial', size: 9.5, bold: true, color: { argb: 'FFFFFFFF' } };
    c.fill = NAVY_FILL;
    c.alignment = { vertical: 'middle', horizontal: 'center' };
    c.border = {
      top: NAVY_MED,
      bottom: TEAL_MED,
      left: i === 0 ? NAVY_MED : THIN_GRID,
      right: i === 5 ? NAVY_MED : THIN_GRID,
    };
  });

  sheet.views = [{ state: 'frozen', ySplit: 12 }];

  // Data Rows starting at Row 13
  let rowIdx = 13;
  const firstDataRow = rowIdx;

  tpl.bars.forEach((bar, bIdx) => {
    const startRow = rowIdx;
    const endRow = rowIdx + bar.pieces.length - 1;
    const rowFill = bIdx % 2 === 0 ? WHITE_FILL : ALT_ROW_FILL;

    bar.pieces.forEach((piece, pIdx) => {
      const isFirst = pIdx === 0;
      const isLast = pIdx === bar.pieces.length - 1;
      const r = sheet.getRow(rowIdx);
      r.height = 17.5;

      r.getCell(1).value = isFirst ? bar.barLabel : '';
      r.getCell(2).value = piece.srNo;
      r.getCell(3).value = piece.lengthMm;
      r.getCell(4).value = piece.panelCode;
      r.getCell(5).value = isFirst ? bar.usedLength : '';
      r.getCell(6).value = isFirst ? bar.kerfTotal : '';

      // Column A styling (#BFE0E8)
      const cA = r.getCell(1);
      cA.font = { name: 'Arial', size: 9.5, bold: true, color: { argb: 'FF12394D' } };
      cA.fill = BAR_NO_FILL;
      cA.alignment = { vertical: 'middle', horizontal: 'center' };

      // Column B: SR NO
      const cB = r.getCell(2);
      cB.font = { name: 'Arial', size: 9, bold: false, color: { argb: 'FF1E293B' } };
      cB.fill = rowFill;
      cB.alignment = { vertical: 'middle', horizontal: 'center' };

      // Column C: LENGTH (mm) - bold
      const cC = r.getCell(3);
      cC.font = { name: 'Arial', size: 9.5, bold: true, color: { argb: 'FF000000' } };
      cC.fill = rowFill;
      cC.alignment = { vertical: 'middle', horizontal: 'center' };
      cC.numFmt = '0.##';

      // Column D: PANEL CODE / LABEL
      const cD = r.getCell(4);
      cD.font = { name: 'Arial', size: 9, bold: false, color: { argb: 'FF000000' } };
      cD.fill = rowFill;
      cD.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };

      // Column E: BAR USED (mm)
      const cE = r.getCell(5);
      cE.font = { name: 'Arial', size: 9.5, bold: false, color: { argb: 'FF1E293B' } };
      cE.fill = rowFill;
      cE.alignment = { vertical: 'middle', horizontal: 'center' };
      if (isFirst) cE.numFmt = '0.##';

      // Column F: KERF (mm)
      const cF = r.getCell(6);
      cF.font = { name: 'Arial', size: 9.5, bold: false, color: { argb: 'FF1E293B' } };
      cF.fill = rowFill;
      cF.alignment = { vertical: 'middle', horizontal: 'center' };
      if (isFirst) cF.numFmt = '0.##';

      for (let col = 1; col <= 6; col++) {
        r.getCell(col).border = {
          top: isFirst && bIdx > 0 ? TEAL_MED : THIN_GRID,
          bottom: isLast ? TEAL_MED : THIN_GRID,
          left: col === 1 ? TEAL_MED : THIN_GRID,
          right: col === 6 ? TEAL_MED : THIN_GRID,
        };
      }

      rowIdx++;
    });

    // Vertically merge A (BAR NO), E (BAR USED), F (KERF) per bar
    if (endRow > startRow) {
      sheet.mergeCells(startRow, 1, endRow, 1);
      sheet.mergeCells(startRow, 5, endRow, 5);
      sheet.mergeCells(startRow, 6, endRow, 6);
    }
  });

  const lastDataRow = Math.max(firstDataRow, rowIdx - 1);

  // TOTAL Row
  const totalRow = sheet.getRow(rowIdx);
  totalRow.height = 22;
  totalRow.getCell(1).value = 'TOTAL';
  totalRow.getCell(2).value =
    tpl.totalPieces > 0
      ? { formula: `MAX(B${firstDataRow}:B${lastDataRow})`, result: tpl.totalPieces }
      : 0;
  totalRow.getCell(3).value =
    tpl.totalPieces > 0
      ? { formula: `SUM(C${firstDataRow}:C${lastDataRow})`, result: tpl.totalPieceLength }
      : 0;
  totalRow.getCell(4).value = `${tpl.totalBars} ${tpl.totalBars === 1 ? 'bar' : 'bars'}`;
  totalRow.getCell(5).value =
    tpl.totalPieces > 0
      ? { formula: `SUM(E${firstDataRow}:E${lastDataRow})`, result: tpl.totalUsedLength }
      : 0;
  totalRow.getCell(6).value =
    tpl.totalPieces > 0
      ? { formula: `SUM(F${firstDataRow}:F${lastDataRow})`, result: tpl.totalKerf }
      : 0;

  for (let col = 1; col <= 6; col++) {
    const cell = totalRow.getCell(col);
    cell.font = { name: 'Arial', size: 9.5, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = NAVY_FILL;
    cell.alignment = { vertical: 'middle', horizontal: 'center' };
    if (col === 2 || col === 3 || col === 5 || col === 6) {
      cell.numFmt = '0.##';
    }
    cell.border = {
      top: TEAL_MED,
      bottom: NAVY_MED,
      left: col === 1 ? NAVY_MED : THIN_GRID,
      right: col === 6 ? NAVY_MED : THIN_GRID,
    };
  }

  const safeNum = (ctx.project.projectNumber || ctx.project.projectName || `PLAN_${ctx.planId}`).replace(
    /[^a-zA-Z0-9_-]/g,
    '_'
  );
  const excelFilename = `CuttingPlan_Template_${safeNum}_${ctx.planId}_${crypto.randomBytes(4).toString('hex')}.xlsx`;
  const fullPath = safeConfinedPath(REPORTS_DIR, excelFilename);
  await workbook.xlsx.writeFile(fullPath);

  return excelFilename;
}

// ==================== REPORT OPTION 2B: EXCEL TEMPLATE REPORT PDF ====================
async function tryLibreOfficeConvert(excelPath: string, outDir: string): Promise<string | null> {
  const candidates = ['soffice', 'libreoffice'];
  for (const bin of candidates) {
    try {
      await execFileAsync(bin, ['--headless', '--convert-to', 'pdf', '--outdir', outDir, excelPath], {
        timeout: 20000,
      });
      const expected = path.join(outDir, `${path.basename(excelPath, path.extname(excelPath))}.pdf`);
      if (fs.existsSync(expected) && fs.statSync(expected).size > 0) {
        return expected;
      }
    } catch {
      // Binary unavailable or conversion failed; fall back to exact PDFKit template mirror
    }
  }
  return null;
}

export async function generateTemplatePdfReport(
  ctx: ReportContext,
  existingExcelFilename?: string
): Promise<string> {
  if (!ctx.optimization.allValid) {
    throw new Error('Cannot generate Excel Template PDF: optimization validation did not pass.');
  }

  const safeNum = (ctx.project.projectNumber || ctx.project.projectName || `PLAN_${ctx.planId}`).replace(
    /[^a-zA-Z0-9_-]/g,
    '_'
  );
  const targetFilename = `CuttingPlan_Template_${safeNum}_${ctx.planId}_${crypto.randomBytes(4).toString('hex')}.pdf`;
  const targetPath = safeConfinedPath(REPORTS_DIR, targetFilename);

  if (existingExcelFilename) {
    try {
      const excelFullPath = safeConfinedPath(REPORTS_DIR, existingExcelFilename);
      if (fs.existsSync(excelFullPath)) {
        const converted = await tryLibreOfficeConvert(excelFullPath, REPORTS_DIR);
        if (converted) {
          fs.renameSync(converted, targetPath);
          return targetFilename;
        }
      }
    } catch {
      // Fall back smoothly to deterministic PDFKit template mirror
    }
  }

  const tpl = buildTemplateModel(ctx);

  await new Promise<void>((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      layout: 'portrait',
      margin: 0,
      bufferPages: true,
    });

    const stream = fs.createWriteStream(targetPath);
    doc.pipe(stream);

    // Exact page geometry matching CANOPY-09-PART-3-Cutting-Plan (2).pdf
    const pageW = doc.page.width; // 595.28
    const pageH = doc.page.height; // 841.89
    const marginX = 37.85;
    const topMargin = 36;
    const maxY = pageH - 48; // Leave room for centered page footer

    // Exact proportional column widths summing to 519.58 pt
    const colWidths = [56.25, 38.96, 69.25, 181.81, 90.9, 82.41];
    const tableW = colWidths.reduce((a, b) => a + b, 0);
    const colX: number[] = [];
    let accX = marginX;
    for (const w of colWidths) {
      colX.push(accX);
      accX += w;
    }

    const NAVY = '#12394D';
    const TEAL = '#1F7A8C';
    const META_LABEL_BG = '#DCEEF2';
    const BAR_NO_BG = '#BFE0E8';
    const ALT_ROW_BG = '#F1F8FA';
    const GRID_BORDER = '#9DB8C0';

    let y = topMargin;

    // 1. Title Banner
    doc.rect(marginX, y, tableW, 30).fill(NAVY);
    doc
      .font('Helvetica-Bold')
      .fontSize(13.5)
      .fillColor('#FFFFFF')
      .text(tpl.title, marginX, y + 9, { width: tableW, align: 'center', lineBreak: false });
    y += 30;

    // 2. Subtitle Banner
    doc.rect(marginX, y, tableW, 18).fill(TEAL);
    if (tpl.subtitle) {
      doc
        .font('Helvetica')
        .fontSize(8.5)
        .fillColor('#FFFFFF')
        .text(tpl.subtitle, marginX + 6, y + 5, {
          width: tableW - 12,
          align: 'center',
          ellipsis: true,
          lineBreak: false,
        });
    }
    y += 18 + 8;

    // 3. 7-Row Metadata Grid (A:B label, C:D val, E label, F val)
    const metaRowH = 16.5;
    const leftLabelW = colWidths[0] + colWidths[1]; // 95.21
    const leftValW = colWidths[2] + colWidths[3]; // 251.06
    const rightLabelW = colWidths[4]; // 90.90
    const rightValW = colWidths[5]; // 82.41
    const rightLabelX = colX[4];
    const rightValX = colX[5];

    const metaStartY = y;
    tpl.metaRows.forEach(([l1, v1, l2, v2]) => {
      // Backgrounds
      doc.rect(marginX, y, leftLabelW, metaRowH).fill(META_LABEL_BG);
      doc.rect(marginX + leftLabelW, y, leftValW, metaRowH).fill('#FFFFFF');
      doc.rect(rightLabelX, y, rightLabelW, metaRowH).fill(META_LABEL_BG);
      doc.rect(rightValX, y, rightValW, metaRowH).fill('#FFFFFF');

      // Text
      doc
        .font('Helvetica-Bold')
        .fontSize(7.8)
        .fillColor(NAVY)
        .text(l1, marginX + 5, y + 4.5, { width: leftLabelW - 8, ellipsis: true, lineBreak: false });
      doc
        .font('Helvetica')
        .fontSize(7.8)
        .fillColor(NAVY)
        .text(String(v1 ?? ''), marginX + leftLabelW + 5, y + 4.5, {
          width: leftValW - 8,
          ellipsis: true,
          lineBreak: false,
        });
      doc
        .font('Helvetica-Bold')
        .fontSize(7.8)
        .fillColor(NAVY)
        .text(l2, rightLabelX + 5, y + 4.5, { width: rightLabelW - 8, ellipsis: true, lineBreak: false });
      doc
        .font('Helvetica')
        .fontSize(7.8)
        .fillColor(NAVY)
        .text(String(v2 ?? ''), rightValX + 5, y + 4.5, {
          width: rightValW - 8,
          ellipsis: true,
          lineBreak: false,
        });

      y += metaRowH;
    });

    // Metadata grid borders
    const metaEndY = y;
    for (let r = 1; r < tpl.metaRows.length; r++) {
      const ly = metaStartY + r * metaRowH;
      doc.moveTo(marginX, ly).lineTo(marginX + tableW, ly).strokeColor(GRID_BORDER).lineWidth(0.55).stroke();
    }
    [marginX + leftLabelW, rightLabelX, rightValX].forEach((vx) => {
      doc.moveTo(vx, metaStartY).lineTo(vx, metaEndY).strokeColor(GRID_BORDER).lineWidth(0.55).stroke();
    });
    doc
      .moveTo(marginX, metaStartY)
      .lineTo(marginX + tableW, metaStartY)
      .strokeColor(TEAL)
      .lineWidth(1.2)
      .stroke();
    doc
      .moveTo(marginX, metaEndY)
      .lineTo(marginX + tableW, metaEndY)
      .strokeColor(TEAL)
      .lineWidth(1.2)
      .stroke();
    doc.moveTo(marginX, metaStartY).lineTo(marginX, metaEndY).strokeColor(GRID_BORDER).lineWidth(0.6).stroke();
    doc
      .moveTo(marginX + tableW, metaStartY)
      .lineTo(marginX + tableW, metaEndY)
      .strokeColor(GRID_BORDER)
      .lineWidth(0.6)
      .stroke();

    y += 9;

    // 4. Cutting Schedule Table
    const headerH = 22;
    const rowH = 16;
    const headers = ['BAR NO', 'SR NO', 'LENGTH (mm)', 'PANEL CODE / LABEL', 'BAR USED (mm)', 'KERF (mm)'];

    let pageTableStartY = y;
    const drawTableHeader = () => {
      pageTableStartY = y;
      doc.rect(marginX, y, tableW, headerH).fill(NAVY);
      headers.forEach((h, i) => {
        doc
          .font('Helvetica-Bold')
          .fontSize(7.8)
          .fillColor('#FFFFFF')
          .text(h, colX[i] + 3, y + 7, { width: colWidths[i] - 6, align: 'center', lineBreak: false });
      });
      y += headerH;
      doc.moveTo(marginX, y).lineTo(marginX + tableW, y).strokeColor(TEAL).lineWidth(1.2).stroke();
    };

    const drawPageVerticalRules = (topY: number, bottomY: number) => {
      // Inner column separators
      for (let c = 1; c < colWidths.length; c++) {
        doc.moveTo(colX[c], topY).lineTo(colX[c], bottomY).strokeColor(GRID_BORDER).lineWidth(0.55).stroke();
      }
      // Outer side borders
      doc.moveTo(marginX, topY).lineTo(marginX, bottomY).strokeColor(TEAL).lineWidth(1.2).stroke();
      doc.moveTo(marginX + tableW, topY).lineTo(marginX + tableW, bottomY).strokeColor(TEAL).lineWidth(1.2).stroke();
    };

    const startContinuationPage = () => {
      drawPageVerticalRules(pageTableStartY + headerH, y);
      doc.addPage();
      y = topMargin;
      drawTableHeader();
    };

    drawTableHeader();

    tpl.bars.forEach((bar, bIdx) => {
      const maxRowsPerFreshPage = Math.floor((maxY - (topMargin + headerH + 22)) / rowH);
      const barBlockH = bar.pieces.length * rowH;

      // Keep bar unbroken if it fits on a fresh page
      if (y + barBlockH > maxY && bar.pieces.length <= maxRowsPerFreshPage && y > pageTableStartY + headerH + 2) {
        startContinuationPage();
      }

      const bg = bIdx % 2 === 0 ? '#FFFFFF' : ALT_ROW_BG;
      let chunkStartY = y;
      let chunkRowsCount = 0;

      const finishChunkMergedCells = (
        cStartY: number,
        cRows: number,
        isEndOfBar: boolean
      ) => {
        if (cRows <= 0) return;
        const cH = cRows * rowH;
        const midY = cStartY + cH / 2 - 4;

        // BAR NO vertically centered across chunk
        doc
          .font('Helvetica-Bold')
          .fontSize(8)
          .fillColor(NAVY)
          .text(bar.barLabel, colX[0] + 2, midY, {
            width: colWidths[0] - 4,
            align: 'center',
            lineBreak: false,
          });

        // BAR USED (mm) vertically centered
        doc
          .font('Helvetica')
          .fontSize(8)
          .fillColor('#1E293B')
          .text(formatRawNum(bar.usedLength), colX[4] + 2, midY, {
            width: colWidths[4] - 4,
            align: 'center',
            lineBreak: false,
          });

        // KERF (mm) vertically centered
        doc
          .font('Helvetica')
          .fontSize(8)
          .fillColor('#1E293B')
          .text(formatRawNum(bar.kerfTotal), colX[5] + 2, midY, {
            width: colWidths[5] - 4,
            align: 'center',
            lineBreak: false,
          });

        if (isEndOfBar) {
          doc
            .moveTo(marginX, cStartY + cH)
            .lineTo(marginX + tableW, cStartY + cH)
            .strokeColor(TEAL)
            .lineWidth(1.3)
            .stroke();
        }
      };

      bar.pieces.forEach((piece, pIdx) => {
        if (y + rowH > maxY) {
          finishChunkMergedCells(chunkStartY, chunkRowsCount, false);
          startContinuationPage();
          chunkStartY = y;
          chunkRowsCount = 0;
        }

        // Fill A (#BFE0E8) and B..F (alternating white/#F1F8FA)
        doc.rect(colX[0], y, colWidths[0], rowH).fill(BAR_NO_BG);
        doc.rect(colX[1], y, tableW - colWidths[0], rowH).fill(bg);

        // Cell text for B, C, D
        doc
          .font('Helvetica')
          .fontSize(7.8)
          .fillColor('#1E293B')
          .text(String(piece.srNo), colX[1] + 2, y + 4.5, {
            width: colWidths[1] - 4,
            align: 'center',
            lineBreak: false,
          });
        doc
          .font('Helvetica-Bold')
          .fontSize(8)
          .fillColor('#000000')
          .text(formatRawNum(piece.lengthMm), colX[2] + 2, y + 4.5, {
            width: colWidths[2] - 4,
            align: 'center',
            lineBreak: false,
          });
        doc
          .font('Helvetica')
          .fontSize(7.8)
          .fillColor('#000000')
          .text(piece.panelCode, colX[3] + 6, y + 4.5, {
            width: colWidths[3] - 10,
            align: 'left',
            ellipsis: true,
            lineBreak: false,
          });

        // Thin horizontal divider across B..D only (leaving A, E, F clean for merged appearance!)
        if (pIdx < bar.pieces.length - 1) {
          doc
            .moveTo(colX[1], y + rowH)
            .lineTo(colX[4], y + rowH)
            .strokeColor(GRID_BORDER)
            .lineWidth(0.5)
            .stroke();
        }

        y += rowH;
        chunkRowsCount++;
      });

      finishChunkMergedCells(chunkStartY, chunkRowsCount, true);
    });

    // Final TOTAL Row
    const totalRowH = 20;
    if (y + totalRowH > maxY) {
      startContinuationPage();
    }

    drawPageVerticalRules(pageTableStartY + headerH, y);

    doc.rect(marginX, y, tableW, totalRowH).fill(NAVY);
    const totalCells = [
      'TOTAL',
      String(tpl.totalPieces),
      formatRawNum(tpl.totalPieceLength),
      `${tpl.totalBars} ${tpl.totalBars === 1 ? 'bar' : 'bars'}`,
      formatRawNum(tpl.totalUsedLength),
      formatRawNum(tpl.totalKerf),
    ];
    totalCells.forEach((val, idx) => {
      doc
        .font('Helvetica-Bold')
        .fontSize(8)
        .fillColor('#FFFFFF')
        .text(val, colX[idx] + 2, y + 6, { width: colWidths[idx] - 4, align: 'center', lineBreak: false });
    });

    // Centered Footers matching CANOPY-09-PART-3-Cutting-Plan (2).pdf
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
      doc.switchToPage(i);
      const footerY = pageH - 26;
      doc
        .font('Helvetica')
        .fontSize(7.5)
        .fillColor('#334155')
        .text(`${tpl.footerLabel}  |  Page ${i + 1} of ${range.count}`, marginX, footerY, {
          width: tableW,
          align: 'center',
          lineBreak: false,
        });
    }

    doc.end();
    stream.on('finish', () => resolve());
    stream.on('error', (err) => reject(err));
  });

  return targetFilename;
}

// ==================== REPORT OPTION 1: VISUAL CUTTING PLAN PDF ====================
export async function generatePdfReport(ctx: ReportContext): Promise<string> {
  if (!ctx.optimization.allValid) {
    throw new Error('Cannot generate Visual PDF report: optimization validation did not pass.');
  }

  const groups = resolveGroups(ctx);
  const safeNum = (ctx.project.projectNumber || ctx.project.projectName || `PLAN_${ctx.planId}`).replace(
    /[^a-zA-Z0-9_-]/g,
    '_'
  );
  const pdfFilename = `CuttingPlan_Visual_${safeNum}_${ctx.planId}_${crypto.randomBytes(4).toString('hex')}.pdf`;
  const fullPath = safeConfinedPath(REPORTS_DIR, pdfFilename);

  await new Promise<void>((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      layout: 'portrait',
      margin: 36,
      bufferPages: true,
    });

    const stream = fs.createWriteStream(fullPath);
    doc.pipe(stream);

    const pageWidth = doc.page.width;
    const margin = 36;
    const contentWidth = pageWidth - margin * 2;
    const maxContentY = doc.page.height - 48;

    const NAVY = '#0B1F3A';
    const GROUP_NAVY = '#1E3A5F';
    const TEAL = '#0D9488';
    const LIGHT_BLUE = '#F0F9FF';
    const LIGHT_TEAL = '#E6F7F5';
    const BORDER_COLOR = '#CBD5E1';
    const TEXT_DARK = '#0F172A';
    const TEXT_MUTED = '#475569';
    const SEGMENT_HEX = ['#0B1F3A', '#0D9488', '#0369A1', '#334155', '#0F766E', '#0284C7'];

    let cursorY = margin;

    // Header Banner
    doc.rect(margin, cursorY, contentWidth, 44).fill(NAVY);
    doc
      .font('Helvetica-Bold')
      .fontSize(14.5)
      .fillColor('#FFFFFF')
      .text('VISUAL CUTTING PLAN', margin + 12, cursorY + 8);
    doc
      .font('Helvetica')
      .fontSize(7.8)
      .fillColor('#99F6E4')
      .text('BAR-WISE CUTTING LAYOUT & OPTIMIZATION SUMMARY', margin + 12, cursorY + 26);

    const rightTag = ctx.project.projectNumber
      ? `PROJECT #${ctx.project.projectNumber}`
      : ctx.project.itemName
      ? ctx.project.itemName.toUpperCase()
      : '';
    if (rightTag) {
      doc
        .font('Helvetica-Bold')
        .fontSize(9.5)
        .fillColor('#FFFFFF')
        .text(rightTag, margin, cursorY + 16, {
          width: contentWidth - 12,
          align: 'right',
        });
    }

    cursorY += 52;

    // Blank-safe Project & Stock Summary Box (never '-' or 'N/A')
    const boxHeight = 64;
    doc
      .rect(margin, cursorY, contentWidth, boxHeight)
      .fill('#F8FAFC')
      .strokeColor(BORDER_COLOR)
      .lineWidth(0.75)
      .stroke();
    const leftX = margin + 10;
    const rightX = margin + contentWidth / 2 + 8;

    const drawField = (x: number, y: number, label: string, value: string) => {
      doc.font('Helvetica-Bold').fontSize(7.6).fillColor(TEXT_MUTED).text(label, x, y, { width: 88 });
      doc
        .font('Helvetica')
        .fontSize(8)
        .fillColor(TEXT_DARK)
        .text(value || '', x + 90, y, { width: 152, ellipsis: true, lineBreak: false });
    };

    const profileLabel = formatProfileLabel(ctx.stock.material, ctx.stock.productType, ctx.stock.sectionSize);
    const totalUsedLen = roundMm(ctx.optimization.totalPieceLength + ctx.optimization.totalKerf);
    const totalCuts = ctx.optimization.bars.reduce((s, b) => s + Math.max(0, b.pieces.length - 1), 0);

    drawField(leftX, cursorY + 7, 'Project:', ctx.project.projectName || ctx.project.projectNumber || '');
    drawField(leftX, cursorY + 21, 'Panel Series:', ctx.project.panelSeries || '');
    drawField(leftX, cursorY + 35, 'Item:', ctx.project.itemName || '');
    drawField(leftX, cursorY + 49, 'Date:', ctx.project.projectDate || '');

    drawField(rightX, cursorY + 7, 'Material / Profile:', profileLabel);
    drawField(
      rightX,
      cursorY + 21,
      'Stock / Kerf:',
      `${formatNum(ctx.stock.stockLength)} mm  /  ${formatNum(ctx.stock.sawKerf)} mm`
    );
    drawField(rightX, cursorY + 35, 'Client:', ctx.project.clientName || '');
    drawField(rightX, cursorY + 49, 'Algorithm:', ctx.optimization.selectedAlgorithm);

    cursorY += boxHeight + 8;

    // 6-Card Summary Strip
    const stats = [
      { k: 'TOTAL PIECES', v: String(ctx.optimization.totalPieces) },
      { k: 'STOCK BARS', v: String(ctx.optimization.totalBars) },
      { k: 'TOTAL USED', v: `${formatNum(totalUsedLen)} mm` },
      { k: 'KERF (' + totalCuts + ' CUTS)', v: `${formatNum(ctx.optimization.totalKerf)} mm` },
      { k: 'REMAINING', v: `${formatNum(ctx.optimization.totalOffcut)} mm` },
      { k: 'UTILISATION', v: `${ctx.optimization.utilisationPercent.toFixed(1)}%` },
    ];
    const statW = contentWidth / stats.length;
    doc
      .rect(margin, cursorY, contentWidth, 32)
      .fill(LIGHT_TEAL)
      .strokeColor('#99F6E4')
      .lineWidth(0.75)
      .stroke();
    stats.forEach((s, idx) => {
      const sx = margin + idx * statW;
      if (idx > 0) {
        doc.moveTo(sx, cursorY + 4).lineTo(sx, cursorY + 28).strokeColor('#99F6E4').lineWidth(0.5).stroke();
      }
      doc
        .font('Helvetica-Bold')
        .fontSize(6.3)
        .fillColor(TEAL)
        .text(s.k, sx + 3, cursorY + 5, { width: statW - 6, align: 'center' });
      doc
        .font('Helvetica-Bold')
        .fontSize(8.6)
        .fillColor(NAVY)
        .text(s.v, sx + 3, cursorY + 16, { width: statW - 6, align: 'center' });
    });

    cursorY += 42;

    const addContinuationHeader = (titleText: string) => {
      doc.addPage();
      cursorY = margin;
      doc.font('Helvetica-Bold').fontSize(9.5).fillColor(NAVY).text(titleText, margin, cursorY);
      cursorY += 16;
    };

    // Visual Bar-Wise Cutting Diagram Section Header + Legend
    doc.font('Helvetica-Bold').fontSize(10.5).fillColor(NAVY).text('VISUAL BAR-WISE CUTTING DIAGRAM', margin, cursorY);
    const legendX = margin + contentWidth - 210;
    doc.rect(legendX, cursorY + 2, 8, 8).fill('#0B1F3A');
    doc.font('Helvetica').fontSize(7.2).fillColor(TEXT_MUTED).text('Cut Piece', legendX + 11, cursorY + 2);
    doc.rect(legendX + 60, cursorY + 2, 8, 8).fill('#FBBF24');
    doc.font('Helvetica').fontSize(7.2).fillColor(TEXT_MUTED).text('Saw Kerf', legendX + 71, cursorY + 2);
    doc
      .rect(legendX + 122, cursorY + 2, 8, 8)
      .fill('#E2E8F0')
      .strokeColor('#94A3B8')
      .lineWidth(0.5)
      .stroke();
    doc.font('Helvetica').fontSize(7.2).fillColor(TEXT_MUTED).text('Remaining Offcut', legendX + 133, cursorY + 2);

    cursorY += 18;

    let continuousSrNo = 1;

    for (let gIdx = 0; gIdx < groups.length; gIdx++) {
      const group = groups[gIdx];
      const gLabel = formatProfileLabel(group.material, group.productType, group.sectionSize);

      if (groups.length > 1 || gLabel) {
        if (cursorY + 76 > maxContentY) {
          addContinuationHeader(
            `VISUAL BAR CUTTING DIAGRAM${ctx.project.projectName ? ` · ${ctx.project.projectName}` : ''}`
          );
        }
        doc.rect(margin, cursorY, contentWidth, 18).fill(GROUP_NAVY);
        doc
          .font('Helvetica-Bold')
          .fontSize(7.8)
          .fillColor('#FFFFFF')
          .text(
            gLabel
              ? `PROFILE GROUP ${gIdx + 1}: ${gLabel}   (${group.totalBars} bars · ${group.totalPieces} pcs · ${group.utilisationPercent.toFixed(1)}% util.)`
              : `GROUP ${gIdx + 1}: ${group.totalBars} bars · ${group.totalPieces} pcs · ${group.utilisationPercent.toFixed(1)}% util.`,
            margin + 6,
            cursorY + 5,
            { width: contentWidth - 12, ellipsis: true }
          );
        cursorY += 22;
      }

      for (const bar of group.bars) {
        const barStockLen = bar.stockLength || ctx.stock.stockLength;
        const sumPieceLen = roundMm(bar.pieces.reduce((s, p) => s + p.lengthMm, 0));
        const utilPct = barStockLen > 0 ? (sumPieceLen / barStockLen) * 100 : 0;

        const barDisplayPieces = bar.pieces.map((p) => ({
          ...p,
          displaySr: continuousSrNo++,
        }));

        const legendText = barDisplayPieces
          .map((p) => `#${p.displaySr} ${p.panelCode}: ${formatNum(p.lengthMm)}mm`)
          .join('   ·   ');
        doc.font('Helvetica').fontSize(7);
        const legendH = Math.max(11, doc.heightOfString(legendText, { width: contentWidth - 12 }));
        const cardH = 16 + 24 + 4 + legendH + 8;

        if (cursorY + cardH > maxContentY) {
          addContinuationHeader(
            `VISUAL BAR CUTTING DIAGRAM${ctx.project.projectName ? ` · ${ctx.project.projectName}` : ''}`
          );
        }

        doc
          .rect(margin, cursorY, contentWidth, cardH)
          .fill('#F8FAFC')
          .strokeColor(BORDER_COLOR)
          .lineWidth(0.6)
          .stroke();

        doc.font('Helvetica-Bold').fontSize(8).fillColor(NAVY).text(`BAR ${bar.barNo}`, margin + 6, cursorY + 5);
        doc
          .font('Helvetica')
          .fontSize(7.5)
          .fillColor(TEXT_MUTED)
          .text(`Stock: ${formatNum(barStockLen)} mm · ${bar.pieceCount} pcs`, margin + 52, cursorY + 5.5);
        doc
          .font('Helvetica-Bold')
          .fontSize(7.4)
          .fillColor(TEXT_DARK)
          .text(
            `Used: ${formatNum(bar.usedLength)} mm  |  Kerf: ${formatNum(bar.kerfTotal)} mm  |  Offcut: ${formatNum(bar.offcutLength)} mm  (${utilPct.toFixed(1)}%)`,
            margin + 6,
            cursorY + 5.5,
            { width: contentWidth - 12, align: 'right' }
          );

        const barX = margin + 6;
        const barY = cursorY + 17;
        const barW = contentWidth - 12;
        const barH = 22;

        doc.rect(barX, barY, barW, barH).fill('#E2E8F0');

        const barRightX = barX + barW;
        let drawX = barX;
        barDisplayPieces.forEach((p, idx) => {
          const availW = Math.max(0, barRightX - drawX);
          if (availW <= 0) return;
          const rawSegW = Math.max(2, (p.lengthMm / barStockLen) * barW);
          const segW = Math.min(availW, rawSegW);
          const color = SEGMENT_HEX[idx % SEGMENT_HEX.length];
          doc.rect(drawX, barY, segW, barH).fill(color);

          if (segW >= 38) {
            doc
              .font('Helvetica-Bold')
              .fontSize(6.4)
              .fillColor('#FFFFFF')
              .text(p.panelCode, drawX + 2, barY + 3, {
                width: segW - 4,
                align: 'center',
                ellipsis: true,
                lineBreak: false,
              });
            doc
              .font('Helvetica')
              .fontSize(6.2)
              .fillColor('#E2E8F0')
              .text(`${formatNum(p.lengthMm)}`, drawX + 2, barY + 12, {
                width: segW - 4,
                align: 'center',
                lineBreak: false,
              });
          } else if (segW >= 20) {
            doc
              .font('Helvetica-Bold')
              .fontSize(6.2)
              .fillColor('#FFFFFF')
              .text(`${formatNum(p.lengthMm)}`, drawX + 1, barY + 7, {
                width: segW - 2,
                align: 'center',
                lineBreak: false,
              });
          }

          drawX += segW;

          // Kerf occurs only between cuts: (N - 1) cuts
          const isLastPiece = idx === barDisplayPieces.length - 1;
          if (!isLastPiece && ctx.stock.sawKerf > 0) {
            const availKerfW = Math.max(0, barRightX - drawX);
            const kerfW = Math.min(availKerfW, Math.max(1.2, (ctx.stock.sawKerf / barStockLen) * barW));
            if (kerfW > 0) {
              doc.rect(drawX, barY, kerfW, barH).fill('#FBBF24');
              drawX += kerfW;
            }
          }
        });

        const remW = barX + barW - drawX;
        if (remW >= 34 && bar.offcutLength > 0) {
          doc
            .font('Helvetica-Bold')
            .fontSize(6.5)
            .fillColor(TEXT_MUTED)
            .text(`${formatNum(bar.offcutLength)} mm`, drawX + 2, barY + 7.5, {
              width: remW - 4,
              align: 'center',
              lineBreak: false,
            });
        }

        doc.rect(barX, barY, barW, barH).strokeColor('#94A3B8').lineWidth(0.6).stroke();

        doc
          .font('Helvetica')
          .fontSize(7)
          .fillColor(TEXT_DARK)
          .text(legendText, margin + 6, barY + barH + 4, { width: contentWidth - 12 });

        cursorY += cardH + 6;
      }
    }

    // Grouped Cutting Combinations Summary
    if (ctx.optimization.patterns && ctx.optimization.patterns.length > 0) {
      if (cursorY + 60 > maxContentY) {
        addContinuationHeader(
          `GROUPED CUTTING COMBINATIONS${ctx.project.projectName ? ` · ${ctx.project.projectName}` : ''}`
        );
      } else {
        cursorY += 8;
      }

      doc.font('Helvetica-Bold').fontSize(10).fillColor(NAVY).text('GROUPED CUTTING COMBINATIONS', margin, cursorY);
      cursorY += 14;

      const patCols = [
        { label: 'PATTERN', width: 50, align: 'center' as const },
        { label: 'BARS', width: 34, align: 'center' as const },
        { label: 'STOCK', width: 46, align: 'right' as const },
        { label: 'COMBINATION PER BAR', width: 255.28, align: 'left' as const },
        { label: 'USED', width: 50, align: 'right' as const },
        { label: 'OFFCUT', width: 48, align: 'right' as const },
        { label: 'UTIL %', width: 40, align: 'right' as const },
      ];

      const drawPatHead = () => {
        doc.rect(margin, cursorY, contentWidth, 19).fill(NAVY);
        let px = margin;
        patCols.forEach((c) => {
          doc
            .font('Helvetica-Bold')
            .fontSize(6.8)
            .fillColor('#FFFFFF')
            .text(c.label, px + 3, cursorY + 6, { width: c.width - 6, align: c.align });
          px += c.width;
        });
        cursorY += 19;
      };

      drawPatHead();
      ctx.optimization.patterns.forEach((pat, idx) => {
        const comboText = pat.piecesSummary
          .map((s) => `${s.panelCode}: ${formatNum(s.lengthMm)}mm × ${s.qty}`)
          .join('  +  ');
        doc.font('Helvetica').fontSize(7.2);
        const rowH = Math.max(17, doc.heightOfString(comboText, { width: patCols[3].width - 6 }) + 8);
        if (cursorY + rowH > maxContentY) {
          addContinuationHeader('GROUPED CUTTING COMBINATIONS (CONT.)');
          drawPatHead();
        }
        doc.rect(margin, cursorY, contentWidth, rowH).fill(idx % 2 === 0 ? LIGHT_BLUE : LIGHT_TEAL);
        const vals = [
          `P-${pat.patternNo}`,
          `×${pat.repeatCount}`,
          formatNum(pat.stockLength),
          comboText,
          formatNum(pat.usedLength),
          formatNum(pat.offcutLength),
          `${pat.utilisationPercent.toFixed(1)}%`,
        ];
        let px = margin;
        patCols.forEach((c, ci) => {
          doc
            .font(ci === 0 || ci === 1 || ci === 4 ? 'Helvetica-Bold' : 'Helvetica')
            .fontSize(7.2)
            .fillColor(TEXT_DARK)
            .text(vals[ci], px + 3, cursorY + 5, { width: c.width - 6, align: c.align });
          px += c.width;
        });
        doc
          .moveTo(margin, cursorY + rowH)
          .lineTo(margin + contentWidth, cursorY + rowH)
          .strokeColor(BORDER_COLOR)
          .lineWidth(0.4)
          .stroke();
        cursorY += rowH;
      });
    }

    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
      doc.switchToPage(i);
      const footerY = doc.page.height - 28;
      doc
        .moveTo(margin, footerY - 6)
        .lineTo(margin + contentWidth, footerY - 6)
        .strokeColor(BORDER_COLOR)
        .lineWidth(0.5)
        .stroke();
      doc
        .font('Helvetica')
        .fontSize(7.5)
        .fillColor(TEXT_MUTED)
        .text('CUTTING PLANNER  ·  Built by THE FOUNDER CIRCLE', margin, footerY, { lineBreak: false });
      doc
        .font('Helvetica-Bold')
        .fontSize(7.5)
        .fillColor(NAVY)
        .text(`Page ${i + 1} of ${range.count}`, margin, footerY, {
          width: contentWidth,
          align: 'right',
          lineBreak: false,
        });
    }

    doc.end();
    stream.on('finish', () => resolve());
    stream.on('error', (err) => reject(err));
  });

  return pdfFilename;
}
