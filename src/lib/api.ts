import type {
  AuditLogItem,
  ContactRequestPayload,
  CuttingPlanRecord,
  DashboardSummary,
  EmployeeUser,
  ExtractedPieceRow,
  ExtractionResult,
  MaterialDefault,
  OptimizationSummary,
  ProjectDetailsInput,
  StockBulkRowInput,
  StockConfigInput,
  StockInventoryItem,
  StockTransactionItem,
  UserRole,
} from '../shared/types';
import {
  getNativeSessionToken,
  isNativeApp,
  saveAndShareBlobNative,
  setNativeSessionToken,
} from './native';

const API_BASE = String(import.meta.env.VITE_API_BASE_URL ?? '')
  .trim()
  .replace(/\/+$/, '');

function resolveApiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  return API_BASE ? `${API_BASE}${path}` : path;
}

// On web/PWA, session persists via HttpOnly cookie + optional in-memory token.
// On Android Capacitor native runtime, Preferences stores the session token securely across restarts.
let memoryToken: string | null = null;
let unauthorizedHandler: (() => void) | null = null;

export function setAuthToken(token: string | null): void {
  memoryToken = token;
}

export function getAuthToken(): string | null {
  return memoryToken;
}

export async function persistAuthSession(token: string | null): Promise<void> {
  memoryToken = token;
  if (isNativeApp()) {
    await setNativeSessionToken(token);
  }
}

export async function hydrateNativeToken(): Promise<string | null> {
  if (isNativeApp()) {
    const stored = await getNativeSessionToken();
    if (stored) {
      memoryToken = stored;
      return stored;
    }
  }
  return memoryToken;
}

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

async function apiFetch<T>(url: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  if (memoryToken) {
    headers.set('Authorization', `Bearer ${memoryToken}`);
  }
  if (!(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(resolveApiUrl(url), {
    ...options,
    headers,
    credentials: 'include',
  });

  if (!res.ok) {
    if (
      res.status === 401 &&
      !url.startsWith('/api/auth/login') &&
      !url.startsWith('/api/auth/setup-admin') &&
      !url.startsWith('/api/auth/me')
    ) {
      await persistAuthSession(null);
      unauthorizedHandler?.();
    }
    let message = `Request failed (${res.status})`;
    try {
      const body = (await res.json()) as { error?: string };
      if (body?.error) message = body.error;
    } catch {
      // keep status message
    }
    throw new Error(message);
  }

  return res.json() as Promise<T>;
}

export async function downloadAuthenticatedFile(url: string, fallbackFilename: string): Promise<void> {
  const headers = new Headers();
  if (memoryToken) {
    headers.set('Authorization', `Bearer ${memoryToken}`);
  }
  const res = await fetch(resolveApiUrl(url), {
    headers,
    credentials: 'include',
  });
  if (!res.ok) {
    if (res.status === 401) {
      await persistAuthSession(null);
      unauthorizedHandler?.();
    }
    let message = `Download failed (${res.status})`;
    try {
      const body = (await res.json()) as { error?: string };
      if (body?.error) message = body.error;
    } catch {
      // ignore
    }
    throw new Error(message);
  }

  const blob = await res.blob();
  const disposition = res.headers.get('Content-Disposition') || '';
  const match = disposition.match(/filename="?([^"]+)"?/i);
  const filename = match?.[1] || fallbackFilename;

  if (isNativeApp()) {
    const shared = await saveAndShareBlobNative(blob, filename);
    if (shared) return;
  }

  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}

export const api = {
  getAuthStatus: () =>
    apiFetch<{ needsAdminSetup: boolean; hasEnvAdminPasscode: boolean }>('/api/auth/status'),

  getMe: () => apiFetch<{ user: EmployeeUser }>('/api/auth/me'),

  setupAdmin: (payload: { name: string; email: string; password: string }) =>
    apiFetch<{ token: string; user: EmployeeUser }>('/api/auth/setup-admin', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  login: (payload: { email: string; password: string }) =>
    apiFetch<{ token: string; user: EmployeeUser }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  registerUser: (payload: { name: string; email: string; password: string }) =>
    apiFetch<{ pendingApproval: boolean; message: string; user: EmployeeUser }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  logout: () =>
    apiFetch<{ ok: boolean }>('/api/auth/logout', {
      method: 'POST',
    }),

  sendContact: (payload: ContactRequestPayload) =>
    apiFetch<{ ok: boolean; submittedAt: string; message: string }>('/api/contact', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getDashboard: () => apiFetch<DashboardSummary>('/api/dashboard'),

  getCatalog: () =>
    apiFetch<{
      materials: string[];
      profiles: string[];
      defaults: MaterialDefault[];
      stockConsumptionEnabled: boolean;
    }>('/api/catalog'),

  addCustomMaterial: (name: string) =>
    apiFetch<{ ok: boolean; name: string }>('/api/catalog/materials', {
      method: 'POST',
      body: JSON.stringify({ name }),
    }),

  addCustomProfile: (name: string) =>
    apiFetch<{ ok: boolean; name: string }>('/api/catalog/profiles', {
      method: 'POST',
      body: JSON.stringify({ name }),
    }),

  saveMaterialDefault: (payload: Omit<MaterialDefault, 'id'>) =>
    apiFetch<{ ok: boolean }>('/api/catalog/defaults', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  setStockConsumption: (enabled: boolean) =>
    apiFetch<{ stockConsumptionEnabled: boolean }>('/api/settings/stock-consumption', {
      method: 'PUT',
      body: JSON.stringify({ enabled }),
    }),

  getEmployees: () => apiFetch<EmployeeUser[]>('/api/employees'),

  createEmployee: (payload: { name: string; email: string; password: string; role: UserRole }) =>
    apiFetch<EmployeeUser>('/api/employees', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  setEmployeeApproval: (id: number, status: 'APPROVED' | 'REJECTED') =>
    apiFetch<{ ok: boolean; status: 'APPROVED' | 'REJECTED' }>(`/api/employees/${id}/approval`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    }),

  setEmployeeStatus: (id: number, active: boolean) =>
    apiFetch<{ ok: boolean }>(`/api/employees/${id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ active }),
    }),

  resetEmployeePassword: (id: number, password: string) =>
    apiFetch<{ ok: boolean }>(`/api/employees/${id}/password`, {
      method: 'PATCH',
      body: JSON.stringify({ password }),
    }),

  getAuditLogs: () => apiFetch<AuditLogItem[]>('/api/audit-logs'),

  extractFile: (file: File) => {
    const form = new FormData();
    form.append('file', file);
    return apiFetch<ExtractionResult>('/api/extract', {
      method: 'POST',
      body: form,
    });
  },

  previewOptimization: (payload: {
    stock: StockConfigInput;
    rows: ExtractedPieceRow[];
    sourceColumns?: string[];
  }) =>
    apiFetch<OptimizationSummary>('/api/plans/preview', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  generatePlan: (payload: {
    project: ProjectDetailsInput;
    stock: StockConfigInput;
    rows: ExtractedPieceRow[];
    uploadedFileId?: number | null;
    sourceColumns?: string[];
  }) =>
    apiFetch<CuttingPlanRecord>('/api/plans/generate', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updatePlan: (
    id: number,
    payload: {
      project: ProjectDetailsInput;
      stock: StockConfigInput;
      rows: ExtractedPieceRow[];
      sourceColumns?: string[];
    }
  ) =>
    apiFetch<CuttingPlanRecord>(`/api/plans/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  getPlans: (filters: { search?: string; material?: string; employeeId?: string; date?: string } = {}) => {
    const params = new URLSearchParams();
    if (filters.search) params.set('search', filters.search);
    if (filters.material && filters.material !== 'ALL') params.set('material', filters.material);
    if (filters.employeeId && filters.employeeId !== 'ALL') params.set('employeeId', filters.employeeId);
    if (filters.date) params.set('date', filters.date);
    const qs = params.toString();
    return apiFetch<CuttingPlanRecord[]>(`/api/plans${qs ? `?${qs}` : ''}`);
  },

  getPlan: (id: number) => apiFetch<CuttingPlanRecord>(`/api/plans/${id}`),

  setPlanVisibility: (id: number, visibility: 'SHARED' | 'PRIVATE') =>
    apiFetch<{ ok: boolean; visibility: 'SHARED' | 'PRIVATE' }>(`/api/plans/${id}/visibility`, {
      method: 'PATCH',
      body: JSON.stringify({ visibility }),
    }),

  deletePlan: (id: number) =>
    apiFetch<{ ok: boolean }>(`/api/plans/${id}`, {
      method: 'DELETE',
    }),

  deductStock: (planId: number, stockItemId?: number) =>
    apiFetch<{ ok: boolean; deductedCount?: number }>(`/api/plans/${planId}/deduct-stock`, {
      method: 'POST',
      body: JSON.stringify(stockItemId ? { stockItemId } : { autoMatch: true }),
    }),

  savePlanRemnants: (planId: number, minLengthMm = 300) =>
    apiFetch<{ ok: boolean; savedCount: number }>(`/api/plans/${planId}/save-remnants`, {
      method: 'POST',
      body: JSON.stringify({ minLengthMm }),
    }),

  getStock: () => apiFetch<StockInventoryItem[]>('/api/stock'),

  getStockTransactions: () => apiFetch<StockTransactionItem[]>('/api/stock/transactions'),

  addStock: (payload: Omit<StockInventoryItem, 'id' | 'updatedAt'>) =>
    apiFetch<{ id: number }>('/api/stock', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  bulkAddStock: (items: StockBulkRowInput[]) =>
    apiFetch<{ insertedCount: number }>('/api/stock/bulk', {
      method: 'POST',
      body: JSON.stringify({ items }),
    }),

  importStockFile: (file: File) => {
    const form = new FormData();
    form.append('file', file);
    return apiFetch<{ items: StockBulkRowInput[] }>('/api/stock/import', {
      method: 'POST',
      body: form,
    });
  },

  updateStock: (id: number, payload: Partial<StockInventoryItem>) =>
    apiFetch<{ ok: boolean }>(`/api/stock/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  deleteStock: (id: number) =>
    apiFetch<{ ok: boolean }>(`/api/stock/${id}`, {
      method: 'DELETE',
    }),
};
