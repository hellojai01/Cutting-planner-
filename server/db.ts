import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';

const DATA_DIR = path.resolve(process.cwd(), 'data');
export const UPLOADS_DIR = path.resolve(DATA_DIR, 'uploads');
export const REPORTS_DIR = path.resolve(DATA_DIR, 'reports');
const DB_PATH = path.resolve(DATA_DIR, 'cutting_planner.db');

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOADS_DIR, { recursive: true });
fs.mkdirSync(REPORTS_DIR, { recursive: true });

export const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

function ensureColumn(table: string, column: string, definition: string): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

export function initDatabase(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS employees (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('ADMIN', 'EMPLOYEE')),
      active INTEGER NOT NULL DEFAULT 1,
      approval_status TEXT NOT NULL DEFAULT 'APPROVED' CHECK (approval_status IN ('APPROVED', 'PENDING', 'REJECTED')),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS user_sessions (
      id TEXT PRIMARY KEY,
      employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL,
      last_seen_at INTEGER NOT NULL,
      user_agent TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_user_sessions_emp ON user_sessions(employee_id);
    CREATE INDEX IF NOT EXISTS idx_user_sessions_exp ON user_sessions(expires_at);

    CREATE TABLE IF NOT EXISTS material_catalog (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      is_custom INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS profile_catalog (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      is_custom INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS material_defaults (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      material TEXT NOT NULL,
      product_type TEXT NOT NULL,
      section_size TEXT NOT NULL,
      stock_length REAL NOT NULL,
      saw_kerf REAL NOT NULL,
      cutting_allowance REAL NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(material, product_type)
    );

    CREATE TABLE IF NOT EXISTS projects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_name TEXT NOT NULL,
      project_number TEXT NOT NULL,
      client_name TEXT NOT NULL DEFAULT '',
      drawing_number TEXT NOT NULL DEFAULT '',
      drawing_revision TEXT NOT NULL DEFAULT '',
      project_date TEXT NOT NULL,
      employee_id INTEGER NOT NULL REFERENCES employees(id),
      employee_name TEXT NOT NULL,
      visibility TEXT NOT NULL DEFAULT 'SHARED' CHECK (visibility IN ('SHARED', 'PRIVATE')),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS uploaded_files (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL,
      employee_id INTEGER NOT NULL REFERENCES employees(id),
      original_filename TEXT NOT NULL,
      stored_filename TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      file_size INTEGER NOT NULL,
      extracted_rows_json TEXT NOT NULL DEFAULT '[]',
      remarks_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS cutting_plans (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      employee_id INTEGER NOT NULL REFERENCES employees(id),
      uploaded_file_id INTEGER REFERENCES uploaded_files(id) ON DELETE SET NULL,
      material TEXT NOT NULL,
      product_type TEXT NOT NULL,
      section_size TEXT NOT NULL,
      stock_length REAL NOT NULL,
      saw_kerf REAL NOT NULL,
      quantity_per_row INTEGER NOT NULL DEFAULT 1,
      optimization_mode TEXT NOT NULL DEFAULT 'BFD' CHECK (optimization_mode IN ('BFD', 'ADVANCED')),
      total_pieces INTEGER NOT NULL,
      total_piece_length REAL NOT NULL,
      total_bars INTEGER NOT NULL,
      total_stock_length REAL NOT NULL,
      total_kerf REAL NOT NULL,
      total_offcut REAL NOT NULL DEFAULT 0,
      utilisation_percent REAL NOT NULL,
      excel_filename TEXT NOT NULL,
      pdf_filename TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'Generated',
      validation_summary_json TEXT NOT NULL DEFAULT '[]',
      extracted_rows_json TEXT NOT NULL DEFAULT '[]',
      comparison_json TEXT NOT NULL DEFAULT '[]',
      profile_groups_json TEXT NOT NULL DEFAULT '[]',
      stock_matching_json TEXT NOT NULL DEFAULT '[]',
      patterns_json TEXT NOT NULL DEFAULT '[]',
      source_columns_json TEXT NOT NULL DEFAULT '[]',
      stock_deducted INTEGER NOT NULL DEFAULT 0,
      remnants_saved INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS cutting_bars (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      cutting_plan_id INTEGER NOT NULL REFERENCES cutting_plans(id) ON DELETE CASCADE,
      bar_no INTEGER NOT NULL,
      stock_length REAL NOT NULL DEFAULT 6000,
      profile_group_key TEXT NOT NULL DEFAULT '',
      material TEXT NOT NULL DEFAULT '',
      product_type TEXT NOT NULL DEFAULT '',
      section_size TEXT NOT NULL DEFAULT '',
      used_length REAL NOT NULL,
      kerf_total REAL NOT NULL,
      offcut_length REAL NOT NULL,
      piece_count INTEGER NOT NULL,
      stock_shortfall INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS cutting_pieces (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      cutting_bar_id INTEGER NOT NULL REFERENCES cutting_bars(id) ON DELETE CASCADE,
      cutting_plan_id INTEGER NOT NULL REFERENCES cutting_plans(id) ON DELETE CASCADE,
      sr_no INTEGER NOT NULL,
      panel_code TEXT NOT NULL,
      length_mm REAL NOT NULL,
      source_row_index INTEGER NOT NULL DEFAULT 0,
      material TEXT NOT NULL DEFAULT '',
      product_type TEXT NOT NULL DEFAULT '',
      section_size TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS stock_inventory (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      material TEXT NOT NULL,
      profile TEXT NOT NULL,
      section_size TEXT NOT NULL,
      stock_length REAL NOT NULL,
      available_quantity INTEGER NOT NULL DEFAULT 0,
      supplier TEXT NOT NULL DEFAULT '',
      reference_number TEXT NOT NULL DEFAULT '',
      is_remnant INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS stock_transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      stock_item_id INTEGER REFERENCES stock_inventory(id) ON DELETE SET NULL,
      plan_id INTEGER REFERENCES cutting_plans(id) ON DELETE SET NULL,
      employee_id INTEGER REFERENCES employees(id) ON DELETE SET NULL,
      employee_name TEXT NOT NULL,
      tx_type TEXT NOT NULL CHECK (tx_type IN ('ADD', 'DEDUCT', 'REMNANT_ADD', 'ADJUST', 'DELETE')),
      quantity_delta INTEGER NOT NULL,
      material TEXT NOT NULL DEFAULT '',
      profile TEXT NOT NULL DEFAULT '',
      section_size TEXT NOT NULL DEFAULT '',
      stock_length REAL NOT NULL DEFAULT 0,
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS contact_submissions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      full_name TEXT NOT NULL,
      email TEXT NOT NULL,
      subject TEXT NOT NULL,
      message TEXT NOT NULL,
      recipient_email TEXT NOT NULL,
      provider TEXT NOT NULL,
      delivery_status TEXT NOT NULL CHECK (delivery_status IN ('SENT', 'FAILED')),
      error_message TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_id INTEGER REFERENCES employees(id) ON DELETE SET NULL,
      employee_name TEXT NOT NULL,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      details_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  // Safe migrations for existing databases
  ensureColumn('projects', 'panel_series', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('projects', 'item_name', "TEXT NOT NULL DEFAULT ''");

  ensureColumn('cutting_plans', 'total_offcut', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('cutting_plans', 'total_cuts', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('cutting_plans', 'template_pdf_filename', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('cutting_plans', 'profile_groups_json', "TEXT NOT NULL DEFAULT '[]'");
  ensureColumn('cutting_plans', 'stock_matching_json', "TEXT NOT NULL DEFAULT '[]'");
  ensureColumn('cutting_plans', 'patterns_json', "TEXT NOT NULL DEFAULT '[]'");
  ensureColumn('cutting_plans', 'source_columns_json', "TEXT NOT NULL DEFAULT '[]'");
  ensureColumn('cutting_plans', 'remnants_saved', 'INTEGER NOT NULL DEFAULT 0');

  ensureColumn('cutting_bars', 'stock_length', 'REAL NOT NULL DEFAULT 6000');
  ensureColumn('cutting_bars', 'profile_group_key', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('cutting_bars', 'material', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('cutting_bars', 'product_type', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('cutting_bars', 'section_size', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('cutting_bars', 'stock_shortfall', 'INTEGER NOT NULL DEFAULT 0');

  ensureColumn('employees', 'approval_status', "TEXT NOT NULL DEFAULT 'APPROVED'");
  ensureColumn('cutting_pieces', 'material', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('cutting_pieces', 'product_type', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('cutting_pieces', 'section_size', "TEXT NOT NULL DEFAULT ''");

  ensureColumn('stock_inventory', 'is_remnant', 'INTEGER NOT NULL DEFAULT 0');

  seedCatalogsAndDefaults();
}

function seedCatalogsAndDefaults(): void {
  const matCount = db.prepare('SELECT COUNT(*) as c FROM material_catalog').get() as { c: number };
  if (matCount.c === 0) {
    const insertMat = db.prepare('INSERT OR IGNORE INTO material_catalog (name, is_custom) VALUES (?, 0)');
    insertMat.run('MS (Mild Steel)');
    insertMat.run('Aluminium');
  }

  const profCount = db.prepare('SELECT COUNT(*) as c FROM profile_catalog').get() as { c: number };
  if (profCount.c === 0) {
    const insertProf = db.prepare('INSERT OR IGNORE INTO profile_catalog (name, is_custom) VALUES (?, 0)');
    const profiles = [
      'Square Tube',
      'Rectangular Tube',
      'Round Pipe',
      'Flat Bar',
      'Round Bar',
      'Angle',
      'Channel',
      'I Beam',
      'H Beam',
      'Custom Profile',
    ];
    for (const p of profiles) {
      insertProf.run(p);
    }
  }

  const defCount = db.prepare('SELECT COUNT(*) as c FROM material_defaults').get() as { c: number };
  if (defCount.c === 0) {
    const insertDef = db.prepare(`
      INSERT OR IGNORE INTO material_defaults (material, product_type, section_size, stock_length, saw_kerf, cutting_allowance)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    const seeds: Array<[string, string, string, number, number, number]> = [
      ['MS (Mild Steel)', 'Square Tube', '50 x 50 x 3.0 mm', 6000, 3, 0],
      ['MS (Mild Steel)', 'Rectangular Tube', '60 x 40 x 3.0 mm', 6000, 3, 0],
      ['MS (Mild Steel)', 'Round Pipe', '48.3 x 3.2 mm', 6000, 3, 0],
      ['MS (Mild Steel)', 'Flat Bar', '50 x 6.0 mm', 6000, 2.5, 0],
      ['MS (Mild Steel)', 'Round Bar', '20 mm Dia', 6000, 3, 0],
      ['MS (Mild Steel)', 'Angle', '50 x 50 x 5.0 mm', 6000, 3, 0],
      ['MS (Mild Steel)', 'Channel', '100 x 50 mm ISMC', 6000, 3.5, 0],
      ['MS (Mild Steel)', 'I Beam', '150 x 75 mm ISMB', 12000, 4, 0],
      ['MS (Mild Steel)', 'H Beam', '150 x 150 mm HEA', 12000, 4, 0],
      ['MS (Mild Steel)', 'Custom Profile', 'Custom Section', 6000, 3, 0],
      ['Aluminium', 'Square Tube', '40 x 40 x 2.5 mm', 6000, 3, 0],
      ['Aluminium', 'Rectangular Tube', '50 x 25 x 2.0 mm', 6000, 3, 0],
      ['Aluminium', 'Round Pipe', '40 x 2.5 mm', 6000, 3, 0],
      ['Aluminium', 'Flat Bar', '40 x 5.0 mm', 4000, 2.5, 0],
      ['Aluminium', 'Round Bar', '16 mm Dia', 3660, 2.5, 0],
      ['Aluminium', 'Angle', '40 x 40 x 3.0 mm', 6000, 3, 0],
      ['Aluminium', 'Channel', '50 x 25 x 3.0 mm', 6000, 3, 0],
      ['Aluminium', 'I Beam', '100 x 55 mm', 6000, 3.5, 0],
      ['Aluminium', 'H Beam', '100 x 100 mm', 6000, 3.5, 0],
      ['Aluminium', 'Custom Profile', 'Extrusion Profile', 6000, 3, 0],
    ];
    for (const row of seeds) {
      insertDef.run(...row);
    }
  }

  db.prepare(`INSERT OR IGNORE INTO app_settings (key, value) VALUES ('stock_consumption_enabled', 'false')`).run();
}

export function logAudit(
  employeeId: number | null,
  employeeName: string,
  action: string,
  entityType: string,
  entityId: string | number,
  details: Record<string, unknown> = {}
): void {
  db.prepare(`
    INSERT INTO audit_logs (employee_id, employee_name, action, entity_type, entity_id, details_json)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(employeeId, employeeName, action, entityType, String(entityId), JSON.stringify(details));
}

export function recordStockTransaction(entry: {
  stockItemId?: number | null;
  planId?: number | null;
  employeeId?: number | null;
  employeeName: string;
  txType: 'ADD' | 'DEDUCT' | 'REMNANT_ADD' | 'ADJUST' | 'DELETE';
  quantityDelta: number;
  material: string;
  profile: string;
  sectionSize: string;
  stockLength: number;
  note?: string;
}): void {
  db.prepare(`
    INSERT INTO stock_transactions (
      stock_item_id, plan_id, employee_id, employee_name, tx_type, quantity_delta,
      material, profile, section_size, stock_length, note
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    entry.stockItemId ?? null,
    entry.planId ?? null,
    entry.employeeId ?? null,
    entry.employeeName,
    entry.txType,
    entry.quantityDelta,
    entry.material,
    entry.profile,
    entry.sectionSize,
    entry.stockLength,
    entry.note ?? ''
  );
}

export function safeConfinedPath(baseDir: string, filename: string): string {
  const safeName = path.basename(filename);
  const resolved = path.resolve(baseDir, safeName);
  if (!resolved.startsWith(baseDir + path.sep)) {
    throw new Error('Invalid file path');
  }
  return resolved;
}
