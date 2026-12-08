import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import multer from 'multer';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import type {
  ApprovalStatus,
  CutBarResult,
  CuttingPlanRecord,
  DashboardSummary,
  ExtractedPieceRow,
  MaterialDefault,
  ProjectDetailsInput,
  StockBulkRowInput,
  StockConfigInput,
  StockInventoryItem,
  StockTransactionItem,
  UserRole,
} from './src/shared/types.ts';
import {
  authenticateEmployee,
  claimFirstAdmin,
  clearSessionCookie,
  getAuthBootstrapStatus,
  hashPassword,
  registerPendingEmployee,
  requireAdmin,
  requireAuth,
  revokeSessionFromRequest,
  setSessionCookie,
  toEmployeeUser,
  type AuthenticatedRequest,
} from './server/auth.ts';
import {
  ContactConfigError,
  ContactValidationError,
  handleContactSubmission,
} from './server/contact.ts';
import {
  REPORTS_DIR,
  UPLOADS_DIR,
  db,
  initDatabase,
  logAudit,
  recordStockTransaction,
  safeConfinedPath,
} from './server/db.ts';
import {
  extractFromSpreadsheet,
  extractStockFromSpreadsheet,
  extractWithGeminiVision,
  saveUploadedFile,
} from './server/extractor.ts';
import {
  buildCutPatterns,
  buildProfileKey,
  optimizeCuttingPlan,
  type InputCutRow,
} from './server/optimizer.ts';
import {
  generateExcelReport,
  generatePdfReport,
  generateTemplatePdfReport,
} from './server/reports.ts';

initDatabase();

const app = express();
const PORT = Number(process.env.PORT) || 3000;
app.set('trust proxy', 1);

function getAllowedCorsOrigins(): Set<string> {
  const origins = new Set<string>([
    'http://localhost:3000',
    'http://127.0.0.1:3000',
    'http://localhost:5173',
    'http://localhost',
    'https://localhost',
    'capacitor://localhost',
    'https://cutting-planner.ai.studio',
  ]);
  const appUrl = process.env.APP_URL?.trim();
  if (appUrl && /^https?:\/\//i.test(appUrl)) {
    try {
      origins.add(new URL(appUrl).origin);
    } catch {
      // ignore invalid APP_URL
    }
  }
  return origins;
}

const allowedCorsOrigins = getAllowedCorsOrigins();

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');

  const origin = req.headers.origin;
  if (origin && (allowedCorsOrigins.has(origin) || origin.endsWith('.ai.studio') || origin.endsWith('.run.app'))) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  }
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  next();
});

function createRateLimiter(maxRequests: number, windowMs: number) {
  const hits = new Map<string, number[]>();
  return (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const ip = String(req.ip || req.socket.remoteAddress || 'unknown');
    const now = Date.now();
    const recent = (hits.get(ip) ?? []).filter((ts) => now - ts < windowMs);
    if (recent.length >= maxRequests) {
      res.status(429).json({ error: 'Too many requests. Please wait a few minutes before trying again.' });
      return;
    }
    recent.push(now);
    hits.set(ip, recent);
    if (hits.size > 2000) {
      for (const [k, list] of hits.entries()) {
        if (list.every((ts) => now - ts >= windowMs)) hits.delete(k);
      }
    }
    next();
  };
}

const authRateLimit = createRateLimiter(30, 15 * 60 * 1000);
const contactRateLimit = createRateLimiter(10, 15 * 60 * 1000);

app.use(express.json({ limit: '10mb' }));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 20 * 1024 * 1024, // 20 MB
  },
});

const ALLOWED_EXTENSIONS = new Set(['.xlsx', '.xls', '.csv', '.pdf', '.jpg', '.jpeg', '.png']);

function mimeFromExt(ext: string, fallback: string): string {
  switch (ext) {
    case '.pdf':
      return 'application/pdf';
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg';
    case '.png':
      return 'image/png';
    case '.csv':
      return 'text/csv';
    case '.xls':
      return 'application/vnd.ms-excel';
    case '.xlsx':
      return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    default:
      return fallback || 'application/octet-stream';
  }
}

function loadStockInventoryList(): StockInventoryItem[] {
  const rows = db
    .prepare(`SELECT * FROM stock_inventory ORDER BY material ASC, profile ASC, is_remnant ASC, stock_length DESC`)
    .all() as Array<{
    id: number;
    material: string;
    profile: string;
    section_size: string;
    stock_length: number;
    available_quantity: number;
    supplier: string;
    reference_number: string;
    is_remnant?: number;
    updated_at: string;
  }>;

  return rows.map((r) => ({
    id: r.id,
    material: r.material,
    profile: r.profile,
    sectionSize: r.section_size,
    stockLength: r.stock_length,
    availableQuantity: r.available_quantity,
    supplier: r.supplier,
    referenceNumber: r.reference_number,
    isRemnant: Number(r.is_remnant ?? 0) === 1,
    updatedAt: r.updated_at,
  }));
}

function hydratePlanRow(row: Record<string, unknown>, includeDetails = false): CuttingPlanRecord {
  const totalPieces = Number(row.total_pieces);
  const totalBars = Number(row.total_bars);
  const storedCuts = row.total_cuts !== undefined && row.total_cuts !== null ? Number(row.total_cuts) : NaN;
  const plan: CuttingPlanRecord = {
    id: Number(row.id),
    projectId: Number(row.project_id),
    projectName: String(row.project_name ?? ''),
    projectNumber: String(row.project_number ?? ''),
    panelSeries: String(row.panel_series ?? ''),
    itemName: String(row.item_name ?? ''),
    clientName: String(row.client_name ?? ''),
    drawingNumber: String(row.drawing_number ?? ''),
    drawingRevision: String(row.drawing_revision ?? ''),
    projectDate: String(row.project_date ?? ''),
    employeeId: Number(row.employee_id),
    employeeName: String(row.employee_name),
    visibility: (String(row.visibility) === 'PRIVATE' ? 'PRIVATE' : 'SHARED'),
    uploadedFileId: row.uploaded_file_id ? Number(row.uploaded_file_id) : null,
    originalFilename: row.original_filename ? String(row.original_filename) : null,
    material: String(row.material ?? ''),
    productType: String(row.product_type ?? ''),
    sectionSize: String(row.section_size ?? ''),
    stockLength: Number(row.stock_length),
    sawKerf: Number(row.saw_kerf),
    quantityPerRow: Number(row.quantity_per_row),
    optimizationMode: String(row.optimization_mode) === 'ADVANCED' ? 'ADVANCED' : 'BFD',
    totalPieces,
    totalPieceLength: Number(row.total_piece_length),
    totalBars,
    totalStockLength: Number(row.total_stock_length),
    totalCuts: Number.isFinite(storedCuts) && storedCuts >= 0 ? storedCuts : Math.max(0, totalPieces - totalBars),
    totalKerf: Number(row.total_kerf),
    totalOffcut: Number(row.total_offcut ?? 0),
    utilisationPercent: Number(row.utilisation_percent),
    status: String(row.status),
    stockDeducted: Number(row.stock_deducted) === 1,
    remnantsSaved: Number(row.remnants_saved ?? 0) === 1,
    createdAt: String(row.created_at),
  };

  if (includeDetails) {
    let parsedExtractedRows: ExtractedPieceRow[] = [];
    try {
      parsedExtractedRows = JSON.parse(String(row.extracted_rows_json || '[]'));
    } catch {
      parsedExtractedRows = [];
    }
    plan.extractedRows = parsedExtractedRows;

    try {
      const parsedCols = JSON.parse(String(row.source_columns_json || '[]'));
      plan.sourceColumns = Array.isArray(parsedCols) ? parsedCols : [];
    } catch {
      plan.sourceColumns = [];
    }

    const barRows = db
      .prepare(`SELECT * FROM cutting_bars WHERE cutting_plan_id = ? ORDER BY bar_no ASC`)
      .all(plan.id) as Array<{
      id: number;
      bar_no: number;
      stock_length: number;
      profile_group_key: string;
      material: string;
      product_type: string;
      section_size: string;
      used_length: number;
      kerf_total: number;
      offcut_length: number;
      piece_count: number;
      stock_shortfall: number;
    }>;

    const pieceStmt = db.prepare(
      `SELECT sr_no, panel_code, length_mm, source_row_index, material, product_type, section_size FROM cutting_pieces WHERE cutting_bar_id = ? ORDER BY sr_no ASC`
    );

    const bars: CutBarResult[] = barRows.map((b) => {
      const pRows = pieceStmt.all(b.id) as Array<{
        sr_no: number;
        panel_code: string;
        length_mm: number;
        source_row_index: number;
        material: string;
        product_type: string;
        section_size: string;
      }>;
      const pieces = pRows.map((p) => ({
        srNo: p.sr_no,
        panelCode: p.panel_code,
        lengthMm: p.length_mm,
        sourceRowIndex: p.source_row_index,
        material: p.material || b.material || plan.material,
        productType: p.product_type || b.product_type || plan.productType,
        sectionSize: p.section_size || b.section_size || plan.sectionSize,
        extraCells: parsedExtractedRows[p.source_row_index]?.extraCells,
      }));
      return {
        barNo: b.bar_no,
        stockLength: b.stock_length || plan.stockLength,
        profileKey: b.profile_group_key || 'default',
        material: b.material || plan.material,
        productType: b.product_type || plan.productType,
        sectionSize: b.section_size || plan.sectionSize,
        pieces,
        pieceCount: b.piece_count,
        sumPieceLength: Math.round(pieces.reduce((s, p) => s + p.lengthMm, 0) * 1000) / 1000,
        kerfTotal: b.kerf_total,
        usedLength: b.used_length,
        offcutLength: b.offcut_length,
        stockShortfall: Number(b.stock_shortfall) === 1,
      };
    });

    plan.bars = bars;
    try {
      plan.validations = JSON.parse(String(row.validation_summary_json || '[]'));
    } catch {
      plan.validations = [];
    }
    try {
      plan.comparison = JSON.parse(String(row.comparison_json || '[]'));
    } catch {
      plan.comparison = [];
    }
    try {
      plan.profileGroups = JSON.parse(String(row.profile_groups_json || '[]'));
    } catch {
      plan.profileGroups = [];
    }
    try {
      plan.stockMatching = JSON.parse(String(row.stock_matching_json || '[]'));
    } catch {
      plan.stockMatching = [];
    }
    try {
      const parsedPatterns = JSON.parse(String(row.patterns_json || '[]'));
      plan.patterns = Array.isArray(parsedPatterns) && parsedPatterns.length > 0 ? parsedPatterns : buildCutPatterns(bars);
    } catch {
      plan.patterns = buildCutPatterns(bars);
    }
  }

  return plan;
}

function canAccessPlan(user: { id: number; role: UserRole }, planRow: { employee_id: number; visibility: string }): boolean {
  if (user.role === 'ADMIN') return true;
  if (planRow.employee_id === user.id) return true;
  return planRow.visibility === 'SHARED';
}

// ---------------- AUTH & CONTACT ROUTES ----------------
app.get('/api/auth/status', (_req, res) => {
  res.json(getAuthBootstrapStatus());
});

app.post('/api/auth/setup-admin', authRateLimit, async (req, res) => {
  try {
    const { name, email, password } = req.body as {
      name?: string;
      email?: string;
      password?: string;
    };
    const user = await claimFirstAdmin(name ?? '', email ?? '', password ?? '');
    const auth = await authenticateEmployee(user.email, password ?? '', String(req.headers['user-agent'] ?? ''));
    setSessionCookie(res, req, auth.token);
    logAudit(user.id, user.name, 'SETUP_ADMIN', 'employee', user.id, { email: user.email });
    res.json(auth);
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : 'Admin setup failed.' });
  }
});

app.post('/api/auth/login', authRateLimit, async (req, res) => {
  try {
    const { email, password } = req.body as { email?: string; password?: string };
    const result = await authenticateEmployee(email ?? '', password ?? '', String(req.headers['user-agent'] ?? ''));
    setSessionCookie(res, req, result.token);
    logAudit(result.user.id, result.user.name, 'LOGIN', 'employee', result.user.id);
    res.json(result);
  } catch (error) {
    res.status(401).json({ error: error instanceof Error ? error.message : 'Login failed.' });
  }
});

app.post('/api/auth/register', authRateLimit, async (req, res) => {
  try {
    const { name, email, password } = req.body as {
      name?: string;
      email?: string;
      password?: string;
    };
    const pendingUser = await registerPendingEmployee(name ?? '', email ?? '', password ?? '');
    logAudit(pendingUser.id, pendingUser.name, 'REGISTER_REQUEST', 'employee', pendingUser.id, {
      loginId: pendingUser.email,
    });
    res.status(201).json({
      pendingApproval: true,
      message: 'Access request submitted. Wait for the Administrator to approve your ID before signing in.',
      user: pendingUser,
    });
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : 'Registration request failed.' });
  }
});

app.post('/api/auth/logout', (req, res) => {
  revokeSessionFromRequest(req);
  clearSessionCookie(res, req);
  res.json({ ok: true });
});

app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res) => {
  res.json({ user: req.user });
});

app.post('/api/contact', contactRateLimit, async (req, res) => {
  try {
    const result = await handleContactSubmission(req.body ?? {});
    res.json({
      ok: true,
      submittedAt: result.submittedAt,
      message: 'Thank you! Your message has been submitted successfully. We will contact you soon.',
    });
  } catch (error) {
    if (error instanceof ContactValidationError) {
      res.status(400).json({ error: error.message });
      return;
    }
    if (error instanceof ContactConfigError) {
      res.status(503).json({ error: error.message });
      return;
    }
    res.status(502).json({
      error: error instanceof Error ? error.message : 'Unable to send your message right now. Please try again.',
    });
  }
});

// ---------------- DASHBOARD ----------------
app.get('/api/dashboard', requireAuth, (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const whereClause =
    user.role === 'ADMIN'
      ? '1=1'
      : `(cp.employee_id = ? OR p.visibility = 'SHARED')`;
  const params = user.role === 'ADMIN' ? [] : [user.id];

  const agg = db
    .prepare(
      `
      SELECT
        COUNT(*) as total_projects,
        COALESCE(SUM(cp.total_bars), 0) as total_bars_used,
        COALESCE(SUM(cp.total_pieces), 0) as total_pieces_processed,
        COALESCE(AVG(cp.utilisation_percent), 0) as avg_utilisation
      FROM cutting_plans cp
      JOIN projects p ON p.id = cp.project_id
      WHERE ${whereClause}
    `
    )
    .get(...params) as {
    total_projects: number;
    total_bars_used: number;
    total_pieces_processed: number;
    avg_utilisation: number;
  };

  const recentRows = db
    .prepare(
      `
      SELECT cp.*, p.project_name, p.project_number, p.panel_series, p.item_name, p.client_name, p.drawing_number, p.drawing_revision,
             p.project_date, p.employee_name, p.visibility, uf.original_filename
      FROM cutting_plans cp
      JOIN projects p ON p.id = cp.project_id
      LEFT JOIN uploaded_files uf ON uf.id = cp.uploaded_file_id
      WHERE ${whereClause}
      ORDER BY cp.created_at DESC, cp.id DESC
      LIMIT 6
    `
    )
    .all(...params) as Array<Record<string, unknown>>;

  const pendingApprovals =
    user.role === 'ADMIN'
      ? (
          db
            .prepare(`SELECT COUNT(*) as c FROM employees WHERE approval_status = 'PENDING'`)
            .get() as { c: number }
        ).c
      : 0;

  const payload: DashboardSummary = {
    totalProjects: agg.total_projects,
    totalBarsUsed: agg.total_bars_used,
    totalPiecesProcessed: agg.total_pieces_processed,
    avgUtilisation: Math.round(agg.avg_utilisation * 100) / 100,
    pendingApprovals,
    recentProjects: recentRows.map((r) => hydratePlanRow(r, false)),
  };

  res.json(payload);
});

// ---------------- CATALOG & MATERIAL DEFAULTS ----------------
app.get('/api/catalog', requireAuth, (_req, res) => {
  const materials = db
    .prepare(`SELECT name FROM material_catalog ORDER BY is_custom ASC, id ASC`)
    .all() as Array<{ name: string }>;
  const profiles = db
    .prepare(`SELECT name FROM profile_catalog ORDER BY is_custom ASC, id ASC`)
    .all() as Array<{ name: string }>;
  const defaultsRows = db
    .prepare(`SELECT * FROM material_defaults ORDER BY material ASC, id ASC`)
    .all() as Array<{
    id: number;
    material: string;
    product_type: string;
    section_size: string;
    stock_length: number;
    saw_kerf: number;
    cutting_allowance: number;
  }>;
  const stockSetting = db
    .prepare(`SELECT value FROM app_settings WHERE key = 'stock_consumption_enabled'`)
    .get() as { value: string } | undefined;

  const defaults: MaterialDefault[] = defaultsRows.map((d) => ({
    id: d.id,
    material: d.material,
    productType: d.product_type,
    sectionSize: d.section_size,
    stockLength: d.stock_length,
    sawKerf: d.saw_kerf,
    cuttingAllowance: d.cutting_allowance,
  }));

  res.json({
    materials: materials.map((m) => m.name),
    profiles: profiles.map((p) => p.name),
    defaults,
    stockConsumptionEnabled: stockSetting?.value === 'true',
  });
});

app.post('/api/catalog/materials', requireAuth, (req: AuthenticatedRequest, res) => {
  const { name } = req.body as { name?: string };
  const clean = (name ?? '').trim();
  if (!clean) {
    res.status(400).json({ error: 'Material name is required.' });
    return;
  }
  db.prepare(`INSERT OR IGNORE INTO material_catalog (name, is_custom) VALUES (?, 1)`).run(clean);
  logAudit(req.user!.id, req.user!.name, 'ADD_MATERIAL', 'catalog', clean);
  res.json({ ok: true, name: clean });
});

app.post('/api/catalog/profiles', requireAuth, (req: AuthenticatedRequest, res) => {
  const { name } = req.body as { name?: string };
  const clean = (name ?? '').trim();
  if (!clean) {
    res.status(400).json({ error: 'Profile name is required.' });
    return;
  }
  db.prepare(`INSERT OR IGNORE INTO profile_catalog (name, is_custom) VALUES (?, 1)`).run(clean);
  logAudit(req.user!.id, req.user!.name, 'ADD_PROFILE', 'catalog', clean);
  res.json({ ok: true, name: clean });
});

app.put('/api/catalog/defaults', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
  const { material, productType, sectionSize, stockLength, sawKerf, cuttingAllowance } =
    req.body as Partial<MaterialDefault>;

  if (
    !material?.trim() ||
    !productType?.trim() ||
    !sectionSize?.trim() ||
    !Number.isFinite(Number(stockLength)) ||
    Number(stockLength) <= 0 ||
    !Number.isFinite(Number(sawKerf)) ||
    Number(sawKerf) < 0
  ) {
    res.status(400).json({ error: 'Valid material, product type, section size, stock length, and saw kerf are required.' });
    return;
  }

  db.prepare(`INSERT OR IGNORE INTO material_catalog (name, is_custom) VALUES (?, 1)`).run(material.trim());
  db.prepare(`INSERT OR IGNORE INTO profile_catalog (name, is_custom) VALUES (?, 1)`).run(productType.trim());

  db.prepare(`
    INSERT INTO material_defaults (material, product_type, section_size, stock_length, saw_kerf, cutting_allowance, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
    ON CONFLICT(material, product_type) DO UPDATE SET
      section_size = excluded.section_size,
      stock_length = excluded.stock_length,
      saw_kerf = excluded.saw_kerf,
      cutting_allowance = excluded.cutting_allowance,
      updated_at = datetime('now')
  `).run(
    material.trim(),
    productType.trim(),
    sectionSize.trim(),
    Number(stockLength),
    Number(sawKerf),
    Number(cuttingAllowance ?? 0)
  );

  logAudit(req.user!.id, req.user!.name, 'UPDATE_DEFAULTS', 'material_defaults', `${material}:${productType}`);
  res.json({ ok: true });
});

app.put('/api/settings/stock-consumption', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
  const { enabled } = req.body as { enabled?: boolean };
  const val = enabled ? 'true' : 'false';
  db.prepare(`
    INSERT INTO app_settings (key, value) VALUES ('stock_consumption_enabled', ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `).run(val);
  logAudit(req.user!.id, req.user!.name, 'TOGGLE_STOCK_CONSUMPTION', 'settings', 'stock_consumption_enabled', { enabled: Boolean(enabled) });
  res.json({ stockConsumptionEnabled: Boolean(enabled) });
});

// ---------------- EMPLOYEE MANAGEMENT & APPROVALS (ADMIN ONLY) ----------------
app.get('/api/employees', requireAuth, requireAdmin, (_req, res) => {
  const rows = db
    .prepare(
      `SELECT id, name, email, password_hash, role, active, approval_status, created_at
       FROM employees
       ORDER BY CASE approval_status WHEN 'PENDING' THEN 0 WHEN 'APPROVED' THEN 1 ELSE 2 END, id ASC`
    )
    .all() as Array<{
    id: number;
    name: string;
    email: string;
    password_hash: string;
    role: UserRole;
    active: number;
    approval_status?: ApprovalStatus;
    created_at: string;
  }>;
  res.json(rows.map(toEmployeeUser));
});

app.post('/api/employees', requireAuth, requireAdmin, async (req: AuthenticatedRequest, res) => {
  try {
    const { name, email, password, role } = req.body as {
      name?: string;
      email?: string;
      password?: string;
      role?: UserRole;
    };
    const cleanName = (name ?? '').trim();
    const cleanId = (email ?? '').trim().toLowerCase();
    const cleanRole: UserRole = role === 'ADMIN' ? 'ADMIN' : 'EMPLOYEE';

    if (!cleanName || cleanId.length < 3 || /\s/.test(cleanId) || !password || password.length < 6) {
      res.status(400).json({ error: 'Name, valid User ID (min 3 chars, no spaces), and password (min 6 chars) are required.' });
      return;
    }

    const exists = db.prepare(`SELECT id FROM employees WHERE email = ?`).get(cleanId);
    if (exists) {
      res.status(409).json({ error: 'A user with this ID already exists.' });
      return;
    }

    const passwordHash = await hashPassword(password);
    const info = db
      .prepare(`INSERT INTO employees (name, email, password_hash, role, active, approval_status) VALUES (?, ?, ?, ?, 1, 'APPROVED')`)
      .run(cleanName, cleanId, passwordHash, cleanRole);

    const created = db
      .prepare(`SELECT id, name, email, password_hash, role, active, approval_status, created_at FROM employees WHERE id = ?`)
      .get(info.lastInsertRowid) as {
      id: number;
      name: string;
      email: string;
      password_hash: string;
      role: UserRole;
      active: number;
      approval_status?: ApprovalStatus;
      created_at: string;
    };

    logAudit(req.user!.id, req.user!.name, 'CREATE_EMPLOYEE', 'employee', created.id, {
      loginId: cleanId,
      role: cleanRole,
    });
    res.status(201).json(toEmployeeUser(created));
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to create user.' });
  }
});

app.patch('/api/employees/:id/approval', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
  const targetId = Number(req.params.id);
  const { status } = req.body as { status?: 'APPROVED' | 'REJECTED' };
  if (!Number.isInteger(targetId) || (status !== 'APPROVED' && status !== 'REJECTED')) {
    res.status(400).json({ error: 'Valid user ID and approval status (APPROVED or REJECTED) are required.' });
    return;
  }
  if (targetId === req.user!.id && status === 'REJECTED') {
    res.status(400).json({ error: 'You cannot decline your own administrator account.' });
    return;
  }

  const nextActive = status === 'APPROVED' ? 1 : 0;
  db.prepare(`UPDATE employees SET approval_status = ?, active = ?, updated_at = datetime('now') WHERE id = ?`).run(
    status,
    nextActive,
    targetId
  );
  logAudit(req.user!.id, req.user!.name, status === 'APPROVED' ? 'APPROVE_USER' : 'REJECT_USER', 'employee', targetId);
  res.json({ ok: true, status });
});

app.patch('/api/employees/:id/status', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
  const targetId = Number(req.params.id);
  const { active } = req.body as { active?: boolean };
  if (!Number.isInteger(targetId)) {
    res.status(400).json({ error: 'Invalid user ID.' });
    return;
  }
  if (targetId === req.user!.id && !active) {
    res.status(400).json({ error: 'You cannot disable your own administrator account.' });
    return;
  }

  db.prepare(`UPDATE employees SET active = ?, approval_status = CASE WHEN ? = 1 THEN 'APPROVED' ELSE approval_status END, updated_at = datetime('now') WHERE id = ?`).run(
    active ? 1 : 0,
    active ? 1 : 0,
    targetId
  );
  logAudit(req.user!.id, req.user!.name, active ? 'ENABLE_EMPLOYEE' : 'DISABLE_EMPLOYEE', 'employee', targetId);
  res.json({ ok: true });
});

app.patch('/api/employees/:id/password', requireAuth, requireAdmin, async (req: AuthenticatedRequest, res) => {
  const targetId = Number(req.params.id);
  const { password } = req.body as { password?: string };
  if (!Number.isInteger(targetId) || !password || password.length < 6) {
    res.status(400).json({ error: 'Valid employee ID and password (min 6 chars) required.' });
    return;
  }
  const hash = await hashPassword(password);
  db.prepare(`UPDATE employees SET password_hash = ?, updated_at = datetime('now') WHERE id = ?`).run(hash, targetId);
  logAudit(req.user!.id, req.user!.name, 'RESET_PASSWORD', 'employee', targetId);
  res.json({ ok: true });
});

app.get('/api/audit-logs', requireAuth, requireAdmin, (_req, res) => {
  const rows = db
    .prepare(`SELECT * FROM audit_logs ORDER BY id DESC LIMIT 100`)
    .all() as Array<{
    id: number;
    employee_id: number | null;
    employee_name: string;
    action: string;
    entity_type: string;
    entity_id: string;
    details_json: string;
    created_at: string;
  }>;
  res.json(
    rows.map((a) => ({
      id: a.id,
      employeeId: a.employee_id,
      employeeName: a.employee_name,
      action: a.action,
      entityType: a.entity_type,
      entityId: a.entity_id,
      details: a.details_json,
      createdAt: a.created_at,
    }))
  );
});

// ---------------- FILE UPLOAD & AI EXTRACTION ----------------
app.post('/api/extract', requireAuth, upload.single('file'), async (req: AuthenticatedRequest, res) => {
  try {
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: 'No file uploaded.' });
      return;
    }

    const ext = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(ext)) {
      res.status(400).json({
        error: 'Unsupported file format. Upload XLSX, XLS, CSV, PDF, JPG, JPEG, or PNG.',
      });
      return;
    }

    const saved = saveUploadedFile(file.originalname, file.buffer);
    const mimeType = mimeFromExt(ext, file.mimetype);

    let extracted: {
      sourceType: 'SPREADSHEET' | 'AI_VISION';
      sourceColumns?: string[];
      rows: ExtractedPieceRow[];
      remarks: string[];
      extractionNotes: string;
    };

    if (ext === '.xlsx' || ext === '.xls' || ext === '.csv') {
      extracted = await extractFromSpreadsheet(file.buffer);
    } else {
      extracted = await extractWithGeminiVision(file.buffer, mimeType, file.originalname);
    }

    const info = db
      .prepare(`
        INSERT INTO uploaded_files (employee_id, original_filename, stored_filename, mime_type, file_size, extracted_rows_json, remarks_json)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        req.user!.id,
        file.originalname,
        saved.storedFilename,
        mimeType,
        saved.fileSize,
        JSON.stringify(extracted.rows),
        JSON.stringify(extracted.remarks)
      );

    logAudit(req.user!.id, req.user!.name, 'UPLOAD_EXTRACT', 'uploaded_file', Number(info.lastInsertRowid), {
      filename: file.originalname,
      rows: extracted.rows.length,
    });

    res.json({
      uploadedFileId: Number(info.lastInsertRowid),
      originalFilename: file.originalname,
      fileSize: saved.fileSize,
      mimeType,
      sourceType: extracted.sourceType,
      sourceColumns: extracted.sourceColumns,
      rows: extracted.rows,
      remarks: extracted.remarks,
      extractionNotes: extracted.extractionNotes,
    });
  } catch (error) {
    console.error('Extraction failed:', error);
    res.status(422).json({
      error: error instanceof Error ? error.message : 'Failed to extract cutting data from file.',
    });
  }
});

app.get('/api/uploads/:id/download', requireAuth, (req: AuthenticatedRequest, res) => {
  const fileId = Number(req.params.id);
  const row = db
    .prepare(`SELECT * FROM uploaded_files WHERE id = ?`)
    .get(fileId) as
    | {
        id: number;
        employee_id: number;
        original_filename: string;
        stored_filename: string;
        mime_type: string;
      }
    | undefined;

  if (!row) {
    res.status(404).json({ error: 'Uploaded file not found.' });
    return;
  }

  if (req.user!.role !== 'ADMIN' && row.employee_id !== req.user!.id) {
    // Allow if linked to a SHARED cutting plan
    const sharedPlan = db
      .prepare(
        `SELECT cp.id FROM cutting_plans cp JOIN projects p ON p.id = cp.project_id WHERE cp.uploaded_file_id = ? AND p.visibility = 'SHARED' LIMIT 1`
      )
      .get(fileId);
    if (!sharedPlan) {
      res.status(403).json({ error: 'Access denied to this source file.' });
      return;
    }
  }

  const fullPath = safeConfinedPath(UPLOADS_DIR, row.stored_filename);
  if (!fs.existsSync(fullPath)) {
    res.status(404).json({ error: 'Source file is missing from storage.' });
    return;
  }
  res.download(fullPath, row.original_filename);
});

// ---------------- OPTIMIZATION & PLAN GENERATION ----------------
function parseAndValidateRows(rawRows: ExtractedPieceRow[]): InputCutRow[] {
  if (!Array.isArray(rawRows) || rawRows.length === 0) {
    throw new Error('At least one cutting row is required.');
  }

  return rawRows.map((r, idx) => {
    if (r.uncertain && !r.confirmed) {
      throw new Error(
        `Row ${idx + 1} (${r.panelCode}) is marked uncertain. Please review and confirm it before optimizing.`
      );
    }
    const panelCode = String(r.panelCode ?? '').trim();
    const lengthMm = Number(r.lengthMm);
    const quantity = Number.isInteger(Number(r.quantity)) && Number(r.quantity) >= 1 ? Number(r.quantity) : 1;
    const material = String(r.material ?? '').trim();
    const productType = String(r.profileType ?? '').trim();
    const sectionSize = String(r.sectionDimensions ?? '').trim();

    if (!panelCode) {
      throw new Error(`Row ${idx + 1}: Panel code/label is required.`);
    }
    if (!Number.isFinite(lengthMm) || lengthMm <= 0) {
      throw new Error(`Row ${idx + 1} (${panelCode}): Valid length in mm (> 0) is required.`);
    }
    return {
      panelCode,
      lengthMm,
      quantity,
      sourceRowIndex: idx,
      material,
      productType,
      sectionSize,
      extraCells: r.extraCells,
    };
  });
}

app.post('/api/plans/preview', requireAuth, (req: AuthenticatedRequest, res) => {
  try {
    const { stock, rows, sourceColumns } = req.body as {
      stock: StockConfigInput;
      rows: ExtractedPieceRow[];
      sourceColumns?: string[];
    };
    const inputRows = parseAndValidateRows(rows);
    const inventory = loadStockInventoryList();
    const summary = optimizeCuttingPlan(
      inputRows,
      Number(stock.stockLength),
      Number(stock.sawKerf),
      Number(stock.quantityPerRow || 1),
      stock.optimizationMode === 'ADVANCED' ? 'ADVANCED' : 'BFD',
      inventory
    );
    if (Array.isArray(sourceColumns) && sourceColumns.length > 0) {
      summary.sourceColumns = sourceColumns;
    }
    res.json(summary);
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : 'Optimization preview failed.' });
  }
});

app.post('/api/plans/generate', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const user = req.user!;
    const { project, stock, rows, uploadedFileId, sourceColumns } = req.body as {
      project: ProjectDetailsInput;
      stock: StockConfigInput;
      rows: ExtractedPieceRow[];
      uploadedFileId?: number | null;
      sourceColumns?: string[];
    };

    const inputRows = parseAndValidateRows(rows);
    const inventory = loadStockInventoryList();
    const optimization = optimizeCuttingPlan(
      inputRows,
      Number(stock.stockLength),
      Number(stock.sawKerf),
      Number(stock.quantityPerRow || 1),
      stock.optimizationMode === 'ADVANCED' ? 'ADVANCED' : 'BFD',
      inventory
    );

    if (!optimization.allValid) {
      res.status(422).json({ error: 'Cutting plan failed mathematical validation checks.' });
      return;
    }

    const cleanSourceColumns = Array.isArray(sourceColumns)
      ? sourceColumns.map((c) => String(c ?? '').trim()).filter(Boolean)
      : [];
    if (cleanSourceColumns.length > 0) {
      optimization.sourceColumns = cleanSourceColumns;
    }

    const nowStr = new Date().toISOString().replace('T', ' ').slice(0, 19);
    const tempId = Date.now();
    const cleanProject: ProjectDetailsInput = {
      projectName: (project?.projectName ?? '').trim(),
      projectNumber: (project?.projectNumber ?? '').trim(),
      panelSeries: (project?.panelSeries ?? '').trim(),
      itemName: (project?.itemName ?? '').trim(),
      clientName: (project?.clientName ?? '').trim(),
      drawingNumber: (project?.drawingNumber ?? '').trim(),
      drawingRevision: (project?.drawingRevision ?? '').trim(),
      projectDate: (project?.projectDate ?? '').trim(),
      employeeName: (project?.employeeName || user.name).trim(),
      visibility: user.role === 'ADMIN' && project?.visibility === 'PRIVATE' ? 'PRIVATE' : 'SHARED',
    };

    const cleanStock: StockConfigInput = {
      material: (stock?.material ?? '').trim(),
      productType: (stock?.productType ?? '').trim(),
      sectionSize: (stock?.sectionSize ?? '').trim(),
      stockLength: Number(stock.stockLength),
      sawKerf: Number(stock.sawKerf),
      quantityPerRow: Number(stock.quantityPerRow || 1),
      optimizationMode: stock.optimizationMode === 'ADVANCED' ? 'ADVANCED' : 'BFD',
    };

    const reportCtx = {
      planId: tempId,
      project: cleanProject,
      stock: cleanStock,
      optimization,
      createdAt: nowStr,
    };

    const excelFilename = await generateExcelReport(reportCtx);
    const templatePdfFilename = await generateTemplatePdfReport(reportCtx, excelFilename);
    const pdfFilename = await generatePdfReport(reportCtx);

    const insertTx = db.transaction(() => {
      const projInfo = db
        .prepare(`
          INSERT INTO projects (project_name, project_number, panel_series, item_name, client_name, drawing_number, drawing_revision, project_date, employee_id, employee_name, visibility)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          cleanProject.projectName,
          cleanProject.projectNumber,
          cleanProject.panelSeries ?? '',
          cleanProject.itemName ?? '',
          cleanProject.clientName,
          cleanProject.drawingNumber,
          cleanProject.drawingRevision,
          cleanProject.projectDate,
          user.id,
          cleanProject.employeeName,
          cleanProject.visibility
        );
      const projectId = Number(projInfo.lastInsertRowid);

      let validUploadId: number | null = null;
      if (uploadedFileId) {
        const up = db.prepare(`SELECT id FROM uploaded_files WHERE id = ?`).get(uploadedFileId) as { id: number } | undefined;
        if (up) {
          validUploadId = up.id;
          db.prepare(`UPDATE uploaded_files SET project_id = ? WHERE id = ?`).run(projectId, validUploadId);
        }
      }

      const planInfo = db
        .prepare(`
          INSERT INTO cutting_plans (
            project_id, employee_id, uploaded_file_id, material, product_type, section_size,
            stock_length, saw_kerf, quantity_per_row, optimization_mode,
            total_pieces, total_piece_length, total_bars, total_stock_length, total_cuts, total_kerf, total_offcut,
            utilisation_percent, excel_filename, template_pdf_filename, pdf_filename, status,
            validation_summary_json, extracted_rows_json, comparison_json, profile_groups_json, stock_matching_json, patterns_json, source_columns_json
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Generated', ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          projectId,
          user.id,
          validUploadId,
          cleanStock.material,
          cleanStock.productType,
          cleanStock.sectionSize,
          cleanStock.stockLength,
          cleanStock.sawKerf,
          cleanStock.quantityPerRow,
          cleanStock.optimizationMode,
          optimization.totalPieces,
          optimization.totalPieceLength,
          optimization.totalBars,
          optimization.totalStockLength,
          optimization.totalCuts,
          optimization.totalKerf,
          optimization.totalOffcut,
          optimization.utilisationPercent,
          excelFilename,
          templatePdfFilename,
          pdfFilename,
          JSON.stringify(optimization.validations),
          JSON.stringify(rows),
          JSON.stringify(optimization.comparison ?? []),
          JSON.stringify(optimization.profileGroups),
          JSON.stringify(optimization.stockMatching),
          JSON.stringify(optimization.patterns ?? []),
          JSON.stringify(cleanSourceColumns)
        );
      const planId = Number(planInfo.lastInsertRowid);

      const barInsert = db.prepare(`
        INSERT INTO cutting_bars (cutting_plan_id, bar_no, stock_length, profile_group_key, material, product_type, section_size, used_length, kerf_total, offcut_length, piece_count, stock_shortfall)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const pieceInsert = db.prepare(`
        INSERT INTO cutting_pieces (cutting_bar_id, cutting_plan_id, sr_no, panel_code, length_mm, source_row_index, material, product_type, section_size)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      for (const bar of optimization.bars) {
        const bInfo = barInsert.run(
          planId,
          bar.barNo,
          bar.stockLength,
          bar.profileKey,
          bar.material,
          bar.productType,
          bar.sectionSize,
          bar.usedLength,
          bar.kerfTotal,
          bar.offcutLength,
          bar.pieceCount,
          bar.stockShortfall ? 1 : 0
        );
        const barId = Number(bInfo.lastInsertRowid);
        for (const p of bar.pieces) {
          pieceInsert.run(
            barId,
            planId,
            p.srNo,
            p.panelCode,
            p.lengthMm,
            p.sourceRowIndex,
            p.material || bar.material,
            p.productType || bar.productType,
            p.sectionSize || bar.sectionSize
          );
        }
      }

      return planId;
    });

    const newPlanId = insertTx();

    logAudit(user.id, user.name, 'GENERATE_PLAN', 'cutting_plan', newPlanId, {
      projectNumber: cleanProject.projectNumber,
      totalBars: optimization.totalBars,
      totalPieces: optimization.totalPieces,
      profileGroups: optimization.profileGroups.length,
    });

    const createdRow = db
      .prepare(`
        SELECT cp.*, p.project_name, p.project_number, p.panel_series, p.item_name, p.client_name, p.drawing_number, p.drawing_revision,
               p.project_date, p.employee_name, p.visibility, uf.original_filename
        FROM cutting_plans cp
        JOIN projects p ON p.id = cp.project_id
        LEFT JOIN uploaded_files uf ON uf.id = cp.uploaded_file_id
        WHERE cp.id = ?
      `)
      .get(newPlanId) as Record<string, unknown>;

    res.status(201).json(hydratePlanRow(createdRow, true));
  } catch (error) {
    console.error('Plan generation error:', error);
    res.status(400).json({ error: error instanceof Error ? error.message : 'Failed to generate cutting plan.' });
  }
});

app.put('/api/plans/:id', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const planId = Number(req.params.id);
    const user = req.user!;
    const existing = db
      .prepare(
        `SELECT cp.*, p.visibility, p.employee_id as proj_emp FROM cutting_plans cp JOIN projects p ON p.id = cp.project_id WHERE cp.id = ?`
      )
      .get(planId) as
      | { id: number; project_id: number; employee_id: number; visibility: string; excel_filename: string; pdf_filename: string; source_columns_json?: string }
      | undefined;

    if (!existing) {
      res.status(404).json({ error: 'Cutting plan not found.' });
      return;
    }
    if (user.role !== 'ADMIN' && existing.employee_id !== user.id) {
      res.status(403).json({ error: 'You can only edit your own cutting plans.' });
      return;
    }

    const { project, stock, rows, sourceColumns } = req.body as {
      project: ProjectDetailsInput;
      stock: StockConfigInput;
      rows: ExtractedPieceRow[];
      sourceColumns?: string[];
    };

    const inputRows = parseAndValidateRows(rows);
    const inventory = loadStockInventoryList();
    const optimization = optimizeCuttingPlan(
      inputRows,
      Number(stock.stockLength),
      Number(stock.sawKerf),
      Number(stock.quantityPerRow || 1),
      stock.optimizationMode === 'ADVANCED' ? 'ADVANCED' : 'BFD',
      inventory
    );

    let cleanSourceColumns: string[] = [];
    if (Array.isArray(sourceColumns)) {
      cleanSourceColumns = sourceColumns.map((c) => String(c ?? '').trim()).filter(Boolean);
    } else {
      try {
        const parsed = JSON.parse(String(existing.source_columns_json || '[]'));
        if (Array.isArray(parsed)) cleanSourceColumns = parsed;
      } catch {
        cleanSourceColumns = [];
      }
    }
    if (cleanSourceColumns.length > 0) {
      optimization.sourceColumns = cleanSourceColumns;
    }

    const nowStr = new Date().toISOString().replace('T', ' ').slice(0, 19);
    const cleanProject: ProjectDetailsInput = {
      projectName: (project?.projectName ?? '').trim(),
      projectNumber: (project?.projectNumber ?? '').trim(),
      panelSeries: (project?.panelSeries ?? '').trim(),
      itemName: (project?.itemName ?? '').trim(),
      clientName: (project?.clientName ?? '').trim(),
      drawingNumber: (project?.drawingNumber ?? '').trim(),
      drawingRevision: (project?.drawingRevision ?? '').trim(),
      projectDate: (project?.projectDate ?? '').trim(),
      employeeName: (project?.employeeName || user.name).trim(),
      visibility: user.role === 'ADMIN' && project?.visibility === 'PRIVATE' ? 'PRIVATE' : 'SHARED',
    };
    const cleanStock: StockConfigInput = {
      material: (stock?.material ?? '').trim(),
      productType: (stock?.productType ?? '').trim(),
      sectionSize: (stock?.sectionSize ?? '').trim(),
      stockLength: Number(stock.stockLength),
      sawKerf: Number(stock.sawKerf),
      quantityPerRow: Number(stock.quantityPerRow || 1),
      optimizationMode: stock.optimizationMode === 'ADVANCED' ? 'ADVANCED' : 'BFD',
    };

    const reportCtx = {
      planId,
      project: cleanProject,
      stock: cleanStock,
      optimization,
      createdAt: nowStr,
    };

    const excelFilename = await generateExcelReport(reportCtx);
    const templatePdfFilename = await generateTemplatePdfReport(reportCtx, excelFilename);
    const pdfFilename = await generatePdfReport(reportCtx);

    db.transaction(() => {
      db.prepare(`
        UPDATE projects SET
          project_name = ?, project_number = ?, panel_series = ?, item_name = ?, client_name = ?, drawing_number = ?, drawing_revision = ?,
          project_date = ?, employee_name = ?, visibility = ?, updated_at = datetime('now')
        WHERE id = ?
      `).run(
        cleanProject.projectName,
        cleanProject.projectNumber,
        cleanProject.panelSeries ?? '',
        cleanProject.itemName ?? '',
        cleanProject.clientName,
        cleanProject.drawingNumber,
        cleanProject.drawingRevision,
        cleanProject.projectDate,
        cleanProject.employeeName,
        cleanProject.visibility,
        existing.project_id
      );

      db.prepare(`
        UPDATE cutting_plans SET
          material = ?, product_type = ?, section_size = ?, stock_length = ?, saw_kerf = ?,
          quantity_per_row = ?, optimization_mode = ?, total_pieces = ?, total_piece_length = ?,
          total_bars = ?, total_stock_length = ?, total_cuts = ?, total_kerf = ?, total_offcut = ?, utilisation_percent = ?,
          excel_filename = ?, template_pdf_filename = ?, pdf_filename = ?, validation_summary_json = ?,
          extracted_rows_json = ?, comparison_json = ?, profile_groups_json = ?, stock_matching_json = ?, patterns_json = ?, source_columns_json = ?
        WHERE id = ?
      `).run(
        cleanStock.material,
        cleanStock.productType,
        cleanStock.sectionSize,
        cleanStock.stockLength,
        cleanStock.sawKerf,
        cleanStock.quantityPerRow,
        cleanStock.optimizationMode,
        optimization.totalPieces,
        optimization.totalPieceLength,
        optimization.totalBars,
        optimization.totalStockLength,
        optimization.totalCuts,
        optimization.totalKerf,
        optimization.totalOffcut,
        optimization.utilisationPercent,
        excelFilename,
        templatePdfFilename,
        pdfFilename,
        JSON.stringify(optimization.validations),
        JSON.stringify(rows),
        JSON.stringify(optimization.comparison ?? []),
        JSON.stringify(optimization.profileGroups),
        JSON.stringify(optimization.stockMatching),
        JSON.stringify(optimization.patterns ?? []),
        JSON.stringify(cleanSourceColumns),
        planId
      );

      db.prepare(`DELETE FROM cutting_bars WHERE cutting_plan_id = ?`).run(planId);
      const barInsert = db.prepare(`
        INSERT INTO cutting_bars (cutting_plan_id, bar_no, stock_length, profile_group_key, material, product_type, section_size, used_length, kerf_total, offcut_length, piece_count, stock_shortfall)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const pieceInsert = db.prepare(`
        INSERT INTO cutting_pieces (cutting_bar_id, cutting_plan_id, sr_no, panel_code, length_mm, source_row_index, material, product_type, section_size)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      for (const bar of optimization.bars) {
        const bInfo = barInsert.run(
          planId,
          bar.barNo,
          bar.stockLength,
          bar.profileKey,
          bar.material,
          bar.productType,
          bar.sectionSize,
          bar.usedLength,
          bar.kerfTotal,
          bar.offcutLength,
          bar.pieceCount,
          bar.stockShortfall ? 1 : 0
        );
        const barId = Number(bInfo.lastInsertRowid);
        for (const p of bar.pieces) {
          pieceInsert.run(
            barId,
            planId,
            p.srNo,
            p.panelCode,
            p.lengthMm,
            p.sourceRowIndex,
            p.material || bar.material,
            p.productType || bar.productType,
            p.sectionSize || bar.sectionSize
          );
        }
      }
    })();

    logAudit(user.id, user.name, 'UPDATE_PLAN', 'cutting_plan', planId, {
      projectNumber: cleanProject.projectNumber,
    });

    const updatedRow = db
      .prepare(`
        SELECT cp.*, p.project_name, p.project_number, p.panel_series, p.item_name, p.client_name, p.drawing_number, p.drawing_revision,
               p.project_date, p.employee_name, p.visibility, uf.original_filename
        FROM cutting_plans cp
        JOIN projects p ON p.id = cp.project_id
        LEFT JOIN uploaded_files uf ON uf.id = cp.uploaded_file_id
        WHERE cp.id = ?
      `)
      .get(planId) as Record<string, unknown>;

    res.json(hydratePlanRow(updatedRow, true));
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : 'Failed to update cutting plan.' });
  }
});

// ---------------- HISTORY & REPORT DOWNLOADS ----------------
app.get('/api/plans', requireAuth, (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const { search, material, employeeId, date } = req.query as Record<string, string | undefined>;

  const conditions: string[] = [];
  const params: Array<string | number> = [];

  if (user.role !== 'ADMIN') {
    conditions.push(`(cp.employee_id = ? OR p.visibility = 'SHARED')`);
    params.push(user.id);
  }

  if (search?.trim()) {
    const q = `%${search.trim()}%`;
    conditions.push(`(p.project_name LIKE ? OR p.project_number LIKE ? OR p.client_name LIKE ?)`);
    params.push(q, q, q);
  }
  if (material?.trim() && material !== 'ALL') {
    conditions.push(`cp.material = ?`);
    params.push(material.trim());
  }
  if (employeeId?.trim() && employeeId !== 'ALL' && user.role === 'ADMIN') {
    conditions.push(`cp.employee_id = ?`);
    params.push(Number(employeeId));
  }
  if (date?.trim()) {
    conditions.push(`(p.project_date = ? OR date(cp.created_at) = ?)`);
    params.push(date.trim(), date.trim());
  }

  const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const rows = db
    .prepare(
      `
      SELECT cp.*, p.project_name, p.project_number, p.panel_series, p.item_name, p.client_name, p.drawing_number, p.drawing_revision,
             p.project_date, p.employee_name, p.visibility, uf.original_filename
      FROM cutting_plans cp
      JOIN projects p ON p.id = cp.project_id
      LEFT JOIN uploaded_files uf ON uf.id = cp.uploaded_file_id
      ${whereSql}
      ORDER BY cp.created_at DESC, cp.id DESC
    `
    )
    .all(...params) as Array<Record<string, unknown>>;

  res.json(rows.map((r) => hydratePlanRow(r, false)));
});

app.get('/api/plans/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  const planId = Number(req.params.id);
  const row = db
    .prepare(
      `
      SELECT cp.*, p.project_name, p.project_number, p.panel_series, p.item_name, p.client_name, p.drawing_number, p.drawing_revision,
             p.project_date, p.employee_name, p.visibility, uf.original_filename
      FROM cutting_plans cp
      JOIN projects p ON p.id = cp.project_id
      LEFT JOIN uploaded_files uf ON uf.id = cp.uploaded_file_id
      WHERE cp.id = ?
    `
    )
    .get(planId) as (Record<string, unknown> & { employee_id: number; visibility: string }) | undefined;

  if (!row) {
    res.status(404).json({ error: 'Cutting plan not found.' });
    return;
  }
  if (!canAccessPlan(req.user!, row)) {
    res.status(403).json({ error: 'Access denied to this private project.' });
    return;
  }
  res.json(hydratePlanRow(row, true));
});

app.patch('/api/plans/:id/visibility', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
  const planId = Number(req.params.id);
  const { visibility } = req.body as { visibility?: 'SHARED' | 'PRIVATE' };
  const plan = db.prepare(`SELECT project_id FROM cutting_plans WHERE id = ?`).get(planId) as
    | { project_id: number }
    | undefined;
  if (!plan) {
    res.status(404).json({ error: 'Cutting plan not found.' });
    return;
  }
  const cleanVis = visibility === 'PRIVATE' ? 'PRIVATE' : 'SHARED';
  db.prepare(`UPDATE projects SET visibility = ?, updated_at = datetime('now') WHERE id = ?`).run(
    cleanVis,
    plan.project_id
  );
  logAudit(req.user!.id, req.user!.name, 'SET_VISIBILITY', 'cutting_plan', planId, { visibility: cleanVis });
  res.json({ ok: true, visibility: cleanVis });
});

app.delete('/api/plans/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  const planId = Number(req.params.id);
  const user = req.user!;
  const row = db
    .prepare(`SELECT id, project_id, employee_id, excel_filename, template_pdf_filename, pdf_filename FROM cutting_plans WHERE id = ?`)
    .get(planId) as
    | { id: number; project_id: number; employee_id: number; excel_filename: string; template_pdf_filename?: string; pdf_filename: string }
    | undefined;

  if (!row) {
    res.status(404).json({ error: 'Cutting plan not found.' });
    return;
  }
  if (user.role !== 'ADMIN' && row.employee_id !== user.id) {
    res.status(403).json({ error: 'You do not have permission to delete this cutting plan.' });
    return;
  }

  db.prepare(`DELETE FROM projects WHERE id = ?`).run(row.project_id);

  for (const fname of [row.excel_filename, row.template_pdf_filename || '', row.pdf_filename]) {
    if (fname) {
      try {
        const p = safeConfinedPath(REPORTS_DIR, fname);
        if (fs.existsSync(p)) fs.unlinkSync(p);
      } catch {
        // ignore missing cleanup
      }
    }
  }

  logAudit(user.id, user.name, 'DELETE_PLAN', 'cutting_plan', planId);
  res.json({ ok: true });
});

function buildPlanReportContext(row: Record<string, unknown>) {
  const hydrated = hydratePlanRow(row, true);
  const bars = hydrated.bars ?? [];
  return {
    planId: hydrated.id,
    project: {
      projectName: hydrated.projectName,
      projectNumber: hydrated.projectNumber,
      panelSeries: hydrated.panelSeries,
      itemName: hydrated.itemName,
      clientName: hydrated.clientName,
      drawingNumber: hydrated.drawingNumber,
      drawingRevision: hydrated.drawingRevision,
      projectDate: hydrated.projectDate,
      employeeName: hydrated.employeeName,
      visibility: hydrated.visibility,
    },
    stock: {
      material: hydrated.material,
      productType: hydrated.productType,
      sectionSize: hydrated.sectionSize,
      stockLength: hydrated.stockLength,
      sawKerf: hydrated.sawKerf,
      quantityPerRow: hydrated.quantityPerRow,
      optimizationMode: hydrated.optimizationMode,
    },
    optimization: {
      mode: hydrated.optimizationMode,
      selectedAlgorithm: 'Saved Plan',
      totalPieces: hydrated.totalPieces,
      totalPieceLength: hydrated.totalPieceLength,
      totalBars: hydrated.totalBars,
      totalStockLength: hydrated.totalStockLength,
      totalCuts: hydrated.totalCuts ?? Math.max(0, hydrated.totalPieces - hydrated.totalBars),
      totalKerf: hydrated.totalKerf,
      totalOffcut: hydrated.totalOffcut,
      utilisationPercent: hydrated.utilisationPercent,
      bars,
      profileGroups: hydrated.profileGroups ?? [],
      stockMatching: hydrated.stockMatching ?? [],
      patterns: hydrated.patterns,
      sourceColumns: hydrated.sourceColumns,
      validations: hydrated.validations ?? [],
      allValid: true,
      comparison: hydrated.comparison,
    },
    createdAt: hydrated.createdAt,
  };
}

app.get('/api/plans/:id/excel', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const planId = Number(req.params.id);
    const row = db
      .prepare(
        `
        SELECT cp.*, p.project_name, p.project_number, p.panel_series, p.item_name, p.client_name, p.drawing_number, p.drawing_revision,
               p.project_date, p.employee_name, p.visibility, uf.original_filename
        FROM cutting_plans cp
        JOIN projects p ON p.id = cp.project_id
        LEFT JOIN uploaded_files uf ON uf.id = cp.uploaded_file_id
        WHERE cp.id = ?
      `
      )
      .get(planId) as (Record<string, unknown> & { employee_id: number; visibility: string }) | undefined;

    if (!row) {
      res.status(404).json({ error: 'Plan not found.' });
      return;
    }
    if (!canAccessPlan(req.user!, row)) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }

    let excelFilename = String(row.excel_filename ?? '');
    let fullPath = excelFilename ? safeConfinedPath(REPORTS_DIR, excelFilename) : '';
    if (!excelFilename || !fs.existsSync(fullPath)) {
      excelFilename = await generateExcelReport(buildPlanReportContext(row));
      db.prepare(`UPDATE cutting_plans SET excel_filename = ? WHERE id = ?`).run(excelFilename, planId);
      fullPath = safeConfinedPath(REPORTS_DIR, excelFilename);
    }

    const safeNum = String(row.project_number || row.project_name || `Plan_${planId}`).replace(/[^a-zA-Z0-9_-]/g, '_');
    res.download(fullPath, `CuttingPlan_Template_${safeNum}.xlsx`);
  } catch (error) {
    res.status(500).json({
      error: error instanceof Error ? error.message : 'Failed to serve Excel report.',
    });
  }
});

app.get('/api/plans/:id/template-pdf', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const planId = Number(req.params.id);
    const row = db
      .prepare(
        `
        SELECT cp.*, p.project_name, p.project_number, p.panel_series, p.item_name, p.client_name, p.drawing_number, p.drawing_revision,
               p.project_date, p.employee_name, p.visibility, uf.original_filename
        FROM cutting_plans cp
        JOIN projects p ON p.id = cp.project_id
        LEFT JOIN uploaded_files uf ON uf.id = cp.uploaded_file_id
        WHERE cp.id = ?
      `
      )
      .get(planId) as (Record<string, unknown> & { employee_id: number; visibility: string }) | undefined;

    if (!row) {
      res.status(404).json({ error: 'Plan not found.' });
      return;
    }
    if (!canAccessPlan(req.user!, row)) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }

    let tplPdfFilename = String(row.template_pdf_filename ?? '');
    let fullPath = tplPdfFilename ? safeConfinedPath(REPORTS_DIR, tplPdfFilename) : '';

    // Lazily generate & cache for older historical plans if not yet built
    if (!tplPdfFilename || !fs.existsSync(fullPath)) {
      const hydrated = hydratePlanRow(row, true);
      const bars = hydrated.bars ?? [];
      const optSummary = {
        mode: hydrated.optimizationMode,
        selectedAlgorithm: 'Saved Plan',
        totalPieces: hydrated.totalPieces,
        totalPieceLength: hydrated.totalPieceLength,
        totalBars: hydrated.totalBars,
        totalStockLength: hydrated.totalStockLength,
        totalCuts: hydrated.totalCuts ?? Math.max(0, hydrated.totalPieces - hydrated.totalBars),
        totalKerf: hydrated.totalKerf,
        totalOffcut: hydrated.totalOffcut,
        utilisationPercent: hydrated.utilisationPercent,
        bars,
        profileGroups: hydrated.profileGroups ?? [],
        stockMatching: hydrated.stockMatching ?? [],
        patterns: hydrated.patterns,
        sourceColumns: hydrated.sourceColumns,
        validations: hydrated.validations ?? [],
        allValid: true,
        comparison: hydrated.comparison,
      };
      tplPdfFilename = await generateTemplatePdfReport(
        {
          planId: hydrated.id,
          project: {
            projectName: hydrated.projectName,
            projectNumber: hydrated.projectNumber,
            panelSeries: hydrated.panelSeries,
            itemName: hydrated.itemName,
            clientName: hydrated.clientName,
            drawingNumber: hydrated.drawingNumber,
            drawingRevision: hydrated.drawingRevision,
            projectDate: hydrated.projectDate,
            employeeName: hydrated.employeeName,
            visibility: hydrated.visibility,
          },
          stock: {
            material: hydrated.material,
            productType: hydrated.productType,
            sectionSize: hydrated.sectionSize,
            stockLength: hydrated.stockLength,
            sawKerf: hydrated.sawKerf,
            quantityPerRow: hydrated.quantityPerRow,
            optimizationMode: hydrated.optimizationMode,
          },
          optimization: optSummary,
          createdAt: hydrated.createdAt,
        },
        String(row.excel_filename ?? '')
      );
      db.prepare(`UPDATE cutting_plans SET template_pdf_filename = ? WHERE id = ?`).run(tplPdfFilename, planId);
      fullPath = safeConfinedPath(REPORTS_DIR, tplPdfFilename);
    }

    const safeNum = (String(row.project_number || row.project_name || `Plan_${planId}`)).replace(
      /[^a-zA-Z0-9_-]/g,
      '_'
    );
    res.download(fullPath, `CuttingPlan_Template_${safeNum}.pdf`);
  } catch (error) {
    res.status(500).json({
      error: error instanceof Error ? error.message : 'Failed to serve Excel Template PDF.',
    });
  }
});

app.get('/api/plans/:id/pdf', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const planId = Number(req.params.id);
    const row = db
      .prepare(
        `
        SELECT cp.*, p.project_name, p.project_number, p.panel_series, p.item_name, p.client_name, p.drawing_number, p.drawing_revision,
               p.project_date, p.employee_name, p.visibility, uf.original_filename
        FROM cutting_plans cp
        JOIN projects p ON p.id = cp.project_id
        LEFT JOIN uploaded_files uf ON uf.id = cp.uploaded_file_id
        WHERE cp.id = ?
      `
      )
      .get(planId) as (Record<string, unknown> & { employee_id: number; visibility: string }) | undefined;

    if (!row) {
      res.status(404).json({ error: 'Plan not found.' });
      return;
    }
    if (!canAccessPlan(req.user!, row)) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }

    let pdfFilename = String(row.pdf_filename ?? '');
    let fullPath = pdfFilename ? safeConfinedPath(REPORTS_DIR, pdfFilename) : '';
    if (!pdfFilename || !fs.existsSync(fullPath)) {
      pdfFilename = await generatePdfReport(buildPlanReportContext(row));
      db.prepare(`UPDATE cutting_plans SET pdf_filename = ? WHERE id = ?`).run(pdfFilename, planId);
      fullPath = safeConfinedPath(REPORTS_DIR, pdfFilename);
    }

    const safeNum = String(row.project_number || row.project_name || `Plan_${planId}`).replace(/[^a-zA-Z0-9_-]/g, '_');
    res.download(fullPath, `CuttingPlan_Visual_${safeNum}.pdf`);
  } catch (error) {
    res.status(500).json({
      error: error instanceof Error ? error.message : 'Failed to serve Visual PDF report.',
    });
  }
});

// Explicit Admin Stock Deduction Confirmation (compatible single batch OR multi-profile auto match)
app.post('/api/plans/:id/deduct-stock', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
  const planId = Number(req.params.id);
  const { stockItemId } = req.body as { stockItemId?: number };

  const setting = db
    .prepare(`SELECT value FROM app_settings WHERE key = 'stock_consumption_enabled'`)
    .get() as { value: string } | undefined;
  if (setting?.value !== 'true') {
    res.status(403).json({ error: 'Confirmed stock consumption is disabled in Settings.' });
    return;
  }

  const plan = db
    .prepare(`SELECT id, total_bars, stock_deducted, material, product_type, section_size, stock_length FROM cutting_plans WHERE id = ?`)
    .get(planId) as
    | {
        id: number;
        total_bars: number;
        stock_deducted: number;
        material: string;
        product_type: string;
        section_size: string;
        stock_length: number;
      }
    | undefined;

  if (!plan) {
    res.status(404).json({ error: 'Cutting plan not found.' });
    return;
  }
  if (plan.stock_deducted === 1) {
    res.status(400).json({ error: 'Stock has already been deducted for this cutting plan.' });
    return;
  }

  const planBars = db
    .prepare(`SELECT bar_no, stock_length, profile_group_key, material, product_type, section_size FROM cutting_bars WHERE cutting_plan_id = ?`)
    .all(planId) as Array<{
    bar_no: number;
    stock_length: number;
    profile_group_key: string;
    material: string;
    product_type: string;
    section_size: string;
  }>;

  if (stockItemId) {
    const stockItem = db
      .prepare(`SELECT * FROM stock_inventory WHERE id = ?`)
      .get(Number(stockItemId)) as
      | {
          id: number;
          material: string;
          profile: string;
          section_size: string;
          stock_length: number;
          available_quantity: number;
        }
      | undefined;

    if (!stockItem) {
      res.status(404).json({ error: 'Selected stock inventory item not found.' });
      return;
    }

    const stockProfileKey = buildProfileKey(stockItem.material, stockItem.profile, stockItem.section_size);
    const barKeys = new Set(
      planBars.map((b) =>
        buildProfileKey(
          b.material || plan.material,
          b.product_type || plan.product_type,
          b.section_size || plan.section_size
        )
      )
    );
    if (barKeys.size > 1 || (barKeys.size === 1 && !barKeys.has(stockProfileKey) && !barKeys.has('||'))) {
      res.status(400).json({
        error: `Selected stock (${stockItem.material} · ${stockItem.profile} · ${stockItem.section_size}) does not match the cutting plan profile(s). Use compatible auto-match deduction instead.`,
      });
      return;
    }

    if (stockItem.available_quantity < plan.total_bars) {
      res.status(400).json({
        error: `Insufficient stock: ${stockItem.available_quantity} bars available, ${plan.total_bars} required.`,
      });
      return;
    }

    db.transaction(() => {
      db.prepare(`UPDATE stock_inventory SET available_quantity = available_quantity - ?, updated_at = datetime('now') WHERE id = ?`).run(
        plan.total_bars,
        stockItem.id
      );
      db.prepare(`UPDATE cutting_plans SET stock_deducted = 1 WHERE id = ?`).run(planId);
      recordStockTransaction({
        stockItemId: stockItem.id,
        planId,
        employeeId: req.user!.id,
        employeeName: req.user!.name,
        txType: 'DEDUCT',
        quantityDelta: -plan.total_bars,
        material: stockItem.material,
        profile: stockItem.profile,
        sectionSize: stockItem.section_size,
        stockLength: stockItem.stock_length,
        note: `Plan #${planId} confirmed stock deduction`,
      });
    })();

    logAudit(req.user!.id, req.user!.name, 'DEDUCT_STOCK', 'cutting_plan', planId, {
      stockItemId: stockItem.id,
      barsDeducted: plan.total_bars,
    });
    res.json({ ok: true, deductedCount: plan.total_bars });
    return;
  }

  // Compatible multi-profile, multi-length auto deduction
  const requiredBuckets = new Map<
    string,
    { profileKey: string; stockLength: number; count: number; material: string; profile: string; sectionSize: string }
  >();
  for (const b of planBars) {
    const mat = b.material || plan.material;
    const prof = b.product_type || plan.product_type;
    const sec = b.section_size || plan.section_size;
    const pk = buildProfileKey(mat, prof, sec);
    const key = `${pk}::${b.stock_length}`;
    const cur = requiredBuckets.get(key);
    if (cur) cur.count += 1;
    else {
      requiredBuckets.set(key, {
        profileKey: pk,
        stockLength: b.stock_length,
        count: 1,
        material: mat,
        profile: prof,
        sectionSize: sec,
      });
    }
  }

  const allStock = loadStockInventoryList().filter((s) => s.availableQuantity > 0);
  const deductions: Array<{ stock: StockInventoryItem; take: number }> = [];

  for (const reqBucket of requiredBuckets.values()) {
    let remainingNeeded = reqBucket.count;
    const candidates = allStock.filter(
      (s) =>
        s.availableQuantity > 0 &&
        Math.abs(s.stockLength - reqBucket.stockLength) < 0.01 &&
        (reqBucket.profileKey === '||' || buildProfileKey(s.material, s.profile, s.sectionSize) === reqBucket.profileKey)
    );
    for (const c of candidates) {
      if (remainingNeeded <= 0) break;
      const take = Math.min(c.availableQuantity, remainingNeeded);
      if (take > 0) {
        c.availableQuantity -= take;
        remainingNeeded -= take;
        deductions.push({ stock: c, take });
      }
    }
    if (remainingNeeded > 0) {
      res.status(400).json({
        error: `Insufficient compatible stock for ${reqBucket.material || 'Profile'} ${reqBucket.sectionSize} (${reqBucket.stockLength} mm): ${remainingNeeded} bar(s) short.`,
      });
      return;
    }
  }

  db.transaction(() => {
    const updStmt = db.prepare(
      `UPDATE stock_inventory SET available_quantity = available_quantity - ?, updated_at = datetime('now') WHERE id = ?`
    );
    for (const d of deductions) {
      updStmt.run(d.take, d.stock.id);
      recordStockTransaction({
        stockItemId: d.stock.id,
        planId,
        employeeId: req.user!.id,
        employeeName: req.user!.name,
        txType: 'DEDUCT',
        quantityDelta: -d.take,
        material: d.stock.material,
        profile: d.stock.profile,
        sectionSize: d.stock.sectionSize,
        stockLength: d.stock.stockLength,
        note: `Plan #${planId} compatible multi-batch deduction`,
      });
    }
    db.prepare(`UPDATE cutting_plans SET stock_deducted = 1 WHERE id = ?`).run(planId);
  })();

  logAudit(req.user!.id, req.user!.name, 'DEDUCT_STOCK', 'cutting_plan', planId, {
    batches: deductions.length,
    barsDeducted: plan.total_bars,
  });
  res.json({ ok: true, deductedCount: plan.total_bars });
});

app.post('/api/plans/:id/save-remnants', requireAuth, (req: AuthenticatedRequest, res) => {
  const planId = Number(req.params.id);
  const minLengthMm = Math.max(50, Number((req.body as { minLengthMm?: number })?.minLengthMm ?? 300));

  const plan = db
    .prepare(
      `SELECT cp.id, cp.employee_id, cp.remnants_saved, cp.material, cp.product_type, cp.section_size, p.visibility
       FROM cutting_plans cp JOIN projects p ON p.id = cp.project_id WHERE cp.id = ?`
    )
    .get(planId) as
    | {
        id: number;
        employee_id: number;
        remnants_saved: number;
        material: string;
        product_type: string;
        section_size: string;
        visibility: string;
      }
    | undefined;

  if (!plan) {
    res.status(404).json({ error: 'Cutting plan not found.' });
    return;
  }
  if (!canAccessPlan(req.user!, plan)) {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }
  if (plan.remnants_saved === 1) {
    res.status(400).json({ error: 'Reusable remnants from this plan have already been saved to stock.' });
    return;
  }

  const offcutBars = db
    .prepare(
      `SELECT bar_no, offcut_length, material, product_type, section_size
       FROM cutting_bars WHERE cutting_plan_id = ? AND offcut_length >= ? ORDER BY bar_no ASC`
    )
    .all(planId, minLengthMm) as Array<{
    bar_no: number;
    offcut_length: number;
    material: string;
    product_type: string;
    section_size: string;
  }>;

  if (offcutBars.length === 0) {
    res.status(400).json({ error: `No reusable offcuts >= ${minLengthMm} mm found in this plan.` });
    return;
  }

  // Group identical remnant lengths + profile specs into clean stock batches
  const grouped = new Map<
    string,
    { material: string; profile: string; sectionSize: string; lengthMm: number; qty: number; barNos: number[] }
  >();
  for (const b of offcutBars) {
    const mat = (b.material || plan.material || 'MS (Mild Steel)').trim();
    const prof = (b.product_type || plan.product_type || 'Custom Profile').trim();
    const sec = (b.section_size || plan.section_size || 'Standard').trim();
    const len = Math.round(b.offcut_length * 100) / 100;
    const k = `${mat}::${prof}::${sec}::${len}`;
    const existing = grouped.get(k);
    if (existing) {
      existing.qty += 1;
      existing.barNos.push(b.bar_no);
    } else {
      grouped.set(k, { material: mat, profile: prof, sectionSize: sec, lengthMm: len, qty: 1, barNos: [b.bar_no] });
    }
  }

  const inserted = db.transaction(() => {
    const ins = db.prepare(`
      INSERT INTO stock_inventory (material, profile, section_size, stock_length, available_quantity, supplier, reference_number, is_remnant)
      VALUES (?, ?, ?, ?, ?, '', ?, 1)
    `);
    let totalSaved = 0;
    for (const g of grouped.values()) {
      const ref = `REM-PLAN-${planId}-BAR-${g.barNos.slice(0, 3).join(',')}${g.barNos.length > 3 ? '+' : ''}`;
      const info = ins.run(g.material, g.profile, g.sectionSize, g.lengthMm, g.qty, ref);
      recordStockTransaction({
        stockItemId: Number(info.lastInsertRowid),
        planId,
        employeeId: req.user!.id,
        employeeName: req.user!.name,
        txType: 'REMNANT_ADD',
        quantityDelta: g.qty,
        material: g.material,
        profile: g.profile,
        sectionSize: g.sectionSize,
        stockLength: g.lengthMm,
        note: `Reusable offcut >= ${minLengthMm} mm saved from Plan #${planId}`,
      });
      totalSaved += g.qty;
    }
    db.prepare(`UPDATE cutting_plans SET remnants_saved = 1 WHERE id = ?`).run(planId);
    return totalSaved;
  })();

  logAudit(req.user!.id, req.user!.name, 'SAVE_REMNANTS', 'cutting_plan', planId, {
    savedBars: inserted,
    minLengthMm,
  });

  res.json({ ok: true, savedCount: inserted });
});

// ---------------- STOCK INVENTORY ----------------
app.get('/api/stock', requireAuth, (_req, res) => {
  res.json(loadStockInventoryList());
});

app.get('/api/stock/transactions', requireAuth, (_req, res) => {
  const rows = db
    .prepare(`SELECT * FROM stock_transactions ORDER BY id DESC LIMIT 200`)
    .all() as Array<{
    id: number;
    stock_item_id: number | null;
    plan_id: number | null;
    employee_id: number | null;
    employee_name: string;
    tx_type: StockTransactionItem['txType'];
    quantity_delta: number;
    material: string;
    profile: string;
    section_size: string;
    stock_length: number;
    note: string;
    created_at: string;
  }>;

  const items: StockTransactionItem[] = rows.map((r) => ({
    id: r.id,
    stockItemId: r.stock_item_id,
    planId: r.plan_id,
    employeeId: r.employee_id,
    employeeName: r.employee_name,
    txType: r.tx_type,
    quantityDelta: r.quantity_delta,
    material: r.material,
    profile: r.profile,
    sectionSize: r.section_size,
    stockLength: r.stock_length,
    note: r.note,
    createdAt: r.created_at,
  }));
  res.json(items);
});

app.post('/api/stock', requireAuth, (req: AuthenticatedRequest, res) => {
  const { material, profile, sectionSize, stockLength, availableQuantity, supplier, referenceNumber, isRemnant } =
    req.body as Partial<StockInventoryItem>;

  if (
    !material?.trim() ||
    !profile?.trim() ||
    !sectionSize?.trim() ||
    !Number.isFinite(Number(stockLength)) ||
    Number(stockLength) <= 0 ||
    !Number.isInteger(Number(availableQuantity)) ||
    Number(availableQuantity) < 0
  ) {
    res.status(400).json({ error: 'Valid material, profile, section size, stock length, and quantity are required.' });
    return;
  }

  const cleanMat = material.trim();
  const cleanProf = profile.trim();
  const cleanSec = sectionSize.trim();
  const cleanLen = Number(stockLength);
  const cleanQty = Number(availableQuantity);
  const remFlag = isRemnant ? 1 : 0;

  const info = db
    .prepare(`
      INSERT INTO stock_inventory (material, profile, section_size, stock_length, available_quantity, supplier, reference_number, is_remnant)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .run(
      cleanMat,
      cleanProf,
      cleanSec,
      cleanLen,
      cleanQty,
      (supplier ?? '').trim(),
      (referenceNumber ?? '').trim(),
      remFlag
    );

  const newId = Number(info.lastInsertRowid);
  recordStockTransaction({
    stockItemId: newId,
    employeeId: req.user!.id,
    employeeName: req.user!.name,
    txType: remFlag === 1 ? 'REMNANT_ADD' : 'ADD',
    quantityDelta: cleanQty,
    material: cleanMat,
    profile: cleanProf,
    sectionSize: cleanSec,
    stockLength: cleanLen,
    note: (referenceNumber ?? '').trim() || 'Manual stock entry',
  });

  logAudit(req.user!.id, req.user!.name, 'ADD_STOCK', 'stock_inventory', newId, {
    material: cleanMat,
    profile: cleanProf,
    qty: cleanQty,
  });

  res.status(201).json({ id: newId });
});

app.post('/api/stock/bulk', requireAuth, (req: AuthenticatedRequest, res) => {
  const { items } = req.body as { items?: StockBulkRowInput[] };
  if (!Array.isArray(items) || items.length === 0) {
    res.status(400).json({ error: 'Provide at least one valid stock row.' });
    return;
  }

  const insertStmt = db.prepare(`
    INSERT INTO stock_inventory (material, profile, section_size, stock_length, available_quantity, supplier, reference_number, is_remnant)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertedIds: number[] = [];
  db.transaction(() => {
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (
        !it.material?.trim() ||
        !it.profile?.trim() ||
        !it.sectionSize?.trim() ||
        !Number.isFinite(Number(it.stockLength)) ||
        Number(it.stockLength) <= 0 ||
        !Number.isInteger(Number(it.availableQuantity)) ||
        Number(it.availableQuantity) < 0
      ) {
        throw new Error(`Stock row ${i + 1}: Material, profile, section dimensions, stock length, and quantity are required.`);
      }
      const cleanMat = it.material.trim();
      const cleanProf = it.profile.trim();
      const cleanSec = it.sectionSize.trim();
      const cleanLen = Number(it.stockLength);
      const cleanQty = Number(it.availableQuantity);
      const remFlag = it.isRemnant ? 1 : 0;
      const info = insertStmt.run(
        cleanMat,
        cleanProf,
        cleanSec,
        cleanLen,
        cleanQty,
        (it.supplier ?? '').trim(),
        (it.referenceNumber ?? '').trim(),
        remFlag
      );
      const rowId = Number(info.lastInsertRowid);
      insertedIds.push(rowId);
      recordStockTransaction({
        stockItemId: rowId,
        employeeId: req.user!.id,
        employeeName: req.user!.name,
        txType: remFlag === 1 ? 'REMNANT_ADD' : 'ADD',
        quantityDelta: cleanQty,
        material: cleanMat,
        profile: cleanProf,
        sectionSize: cleanSec,
        stockLength: cleanLen,
        note: (it.referenceNumber ?? '').trim() || 'Bulk stock entry',
      });
    }
  })();

  logAudit(req.user!.id, req.user!.name, 'BULK_ADD_STOCK', 'stock_inventory', insertedIds.length, {
    count: insertedIds.length,
  });

  res.status(201).json({ insertedCount: insertedIds.length });
});

app.post('/api/stock/import', requireAuth, upload.single('file'), (req: AuthenticatedRequest, res) => {
  try {
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: 'No stock file uploaded.' });
      return;
    }
    const ext = path.extname(file.originalname).toLowerCase();
    if (!['.xlsx', '.xls', '.csv'].includes(ext)) {
      res.status(400).json({ error: 'Upload an XLSX, XLS, or CSV file for stock import.' });
      return;
    }
    const items = extractStockFromSpreadsheet(file.buffer);
    if (items.length === 0) {
      res.status(422).json({ error: 'No valid stock rows found in the uploaded spreadsheet.' });
      return;
    }
    res.json({ items });
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : 'Failed to parse stock file.' });
  }
});

app.patch('/api/stock/:id', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const { availableQuantity, supplier, referenceNumber, stockLength, sectionSize } =
    req.body as Partial<StockInventoryItem>;

  const existing = db.prepare(`SELECT * FROM stock_inventory WHERE id = ?`).get(id) as
    | {
        id: number;
        material: string;
        profile: string;
        available_quantity: number;
        supplier: string;
        reference_number: string;
        stock_length: number;
        section_size: string;
      }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Stock item not found.' });
    return;
  }

  const nextQty = availableQuantity !== undefined ? Number(availableQuantity) : existing.available_quantity;
  const nextLen = stockLength !== undefined ? Number(stockLength) : existing.stock_length;
  const nextSec = sectionSize !== undefined ? sectionSize.trim() : existing.section_size;

  db.prepare(`
    UPDATE stock_inventory SET
      available_quantity = ?, supplier = ?, reference_number = ?, stock_length = ?, section_size = ?, updated_at = datetime('now')
    WHERE id = ?
  `).run(
    nextQty,
    supplier !== undefined ? supplier.trim() : existing.supplier,
    referenceNumber !== undefined ? referenceNumber.trim() : existing.reference_number,
    nextLen,
    nextSec,
    id
  );

  recordStockTransaction({
    stockItemId: id,
    employeeId: req.user!.id,
    employeeName: req.user!.name,
    txType: 'ADJUST',
    quantityDelta: nextQty - existing.available_quantity,
    material: existing.material,
    profile: existing.profile,
    sectionSize: nextSec,
    stockLength: nextLen,
    note: 'Manual stock adjustment',
  });

  logAudit(req.user!.id, req.user!.name, 'UPDATE_STOCK', 'stock_inventory', id);
  res.json({ ok: true });
});

app.delete('/api/stock/:id', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare(`SELECT * FROM stock_inventory WHERE id = ?`).get(id) as
    | {
        id: number;
        material: string;
        profile: string;
        section_size: string;
        stock_length: number;
        available_quantity: number;
      }
    | undefined;
  db.prepare(`DELETE FROM stock_inventory WHERE id = ?`).run(id);
  if (existing) {
    recordStockTransaction({
      stockItemId: null,
      employeeId: req.user!.id,
      employeeName: req.user!.name,
      txType: 'DELETE',
      quantityDelta: -existing.available_quantity,
      material: existing.material,
      profile: existing.profile,
      sectionSize: existing.section_size,
      stockLength: existing.stock_length,
      note: 'Removed stock batch',
    });
  }
  logAudit(req.user!.id, req.user!.name, 'DELETE_STOCK', 'stock_inventory', id);
  res.json({ ok: true });
});

// Explicit JSON 404 guard for unmatched /api/* endpoints
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

// ---------------- SERVER STARTUP (DEV VITE OR PROD DIST) ----------------
async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`CUTTING PLANNER server listening on http://localhost:${PORT}`);
  });
}

startServer();
