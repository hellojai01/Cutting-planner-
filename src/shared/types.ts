export type UserRole = 'ADMIN' | 'EMPLOYEE';
export type ApprovalStatus = 'APPROVED' | 'PENDING' | 'REJECTED';

export interface EmployeeUser {
  id: number;
  name: string;
  email: string;
  role: UserRole;
  active: boolean;
  approvalStatus?: ApprovalStatus;
  createdAt: string;
}

export interface MaterialDefault {
  id: number;
  material: string;
  productType: string;
  sectionSize: string;
  stockLength: number;
  sawKerf: number;
  cuttingAllowance: number;
}

export interface ProjectDetailsInput {
  projectName: string;
  projectNumber: string;
  panelSeries?: string;
  itemName?: string;
  clientName: string;
  drawingNumber: string;
  drawingRevision: string;
  projectDate: string;
  employeeName: string;
  visibility?: 'SHARED' | 'PRIVATE';
}

export interface StockConfigInput {
  material: string;
  productType: string;
  sectionSize: string;
  stockLength: number;
  sawKerf: number;
  quantityPerRow: number;
  optimizationMode: 'BFD' | 'ADVANCED';
  allowShortfall?: boolean;
}

export interface ExtractedPieceRow {
  id: string;
  material?: string;
  profileType?: string;
  sectionDimensions?: string;
  panelCode: string;
  lengthMm: number | null;
  quantity: number;
  remarks?: string;
  extraCells?: Record<string, string>;
  uncertain?: boolean;
  uncertaintyReason?: string;
  confirmed?: boolean;
}

export interface ExtractionResult {
  uploadedFileId: number;
  originalFilename: string;
  fileSize: number;
  mimeType: string;
  sourceType: 'SPREADSHEET' | 'AI_VISION';
  sourceColumns?: string[];
  rows: ExtractedPieceRow[];
  remarks: string[];
  extractionNotes: string;
}

export interface CutPieceResult {
  srNo: number;
  panelCode: string;
  lengthMm: number;
  sourceRowIndex: number;
  material?: string;
  productType?: string;
  sectionSize?: string;
  extraCells?: Record<string, string>;
}

export interface CutBarResult {
  barNo: number;
  stockLength: number;
  profileKey: string;
  material: string;
  productType: string;
  sectionSize: string;
  pieces: CutPieceResult[];
  pieceCount: number;
  sumPieceLength: number;
  kerfTotal: number;
  usedLength: number;
  offcutLength: number;
  stockShortfall?: boolean;
}

export interface ProfileGroupResult {
  profileKey: string;
  material: string;
  productType: string;
  sectionSize: string;
  labels: string[];
  totalPieces: number;
  totalPieceLength: number;
  totalBars: number;
  totalStockLength: number;
  totalKerf: number;
  totalOffcut: number;
  utilisationPercent: number;
  bars: CutBarResult[];
}

export interface StockAvailabilityMatch {
  profileKey: string;
  material: string;
  productType: string;
  sectionSize: string;
  matchingAvailableBars: number;
  stockBreakdown: Array<{ stockLength: number; available: number; used: number }>;
  requiredBars: number;
  remainingStock: number;
  insufficientBars: number;
  status: 'SUFFICIENT' | 'INSUFFICIENT' | 'UNAVAILABLE';
}

export interface ValidationCheck {
  name: string;
  passed: boolean;
  detail: string;
}

export interface OptimizationComparisonItem {
  mode: string;
  label: string;
  totalBars: number;
  utilisationPercent: number;
  totalOffcut: number;
}

export interface CutPatternSummary {
  patternNo: number;
  profileKey: string;
  material: string;
  productType: string;
  sectionSize: string;
  stockLength: number;
  repeatCount: number;
  barNumbers: number[];
  piecesSummary: Array<{ panelCode: string; lengthMm: number; qty: number }>;
  totalPiecesPerBar: number;
  usedLength: number;
  kerfTotal: number;
  offcutLength: number;
  utilisationPercent: number;
}

export interface OptimizationSummary {
  mode: 'BFD' | 'ADVANCED';
  selectedAlgorithm: string;
  totalPieces: number;
  totalPieceLength: number;
  totalBars: number;
  totalStockLength: number;
  totalCuts: number;
  totalKerf: number;
  totalOffcut: number;
  utilisationPercent: number;
  bars: CutBarResult[];
  profileGroups: ProfileGroupResult[];
  stockMatching: StockAvailabilityMatch[];
  patterns?: CutPatternSummary[];
  sourceColumns?: string[];
  validations: ValidationCheck[];
  allValid: boolean;
  comparison?: OptimizationComparisonItem[];
}

export interface CuttingPlanRecord {
  id: number;
  projectId: number;
  projectName: string;
  projectNumber: string;
  panelSeries?: string;
  itemName?: string;
  clientName: string;
  drawingNumber: string;
  drawingRevision: string;
  projectDate: string;
  employeeId: number;
  employeeName: string;
  visibility: 'SHARED' | 'PRIVATE';
  uploadedFileId: number | null;
  originalFilename: string | null;
  material: string;
  productType: string;
  sectionSize: string;
  stockLength: number;
  sawKerf: number;
  quantityPerRow: number;
  optimizationMode: 'BFD' | 'ADVANCED';
  totalPieces: number;
  totalPieceLength: number;
  totalBars: number;
  totalStockLength: number;
  totalCuts?: number;
  totalKerf: number;
  totalOffcut: number;
  utilisationPercent: number;
  status: string;
  stockDeducted: boolean;
  remnantsSaved?: boolean;
  createdAt: string;
  bars?: CutBarResult[];
  profileGroups?: ProfileGroupResult[];
  stockMatching?: StockAvailabilityMatch[];
  patterns?: CutPatternSummary[];
  sourceColumns?: string[];
  extractedRows?: ExtractedPieceRow[];
  validations?: ValidationCheck[];
  comparison?: OptimizationComparisonItem[];
}

export interface StockInventoryItem {
  id: number;
  material: string;
  profile: string;
  sectionSize: string;
  stockLength: number;
  availableQuantity: number;
  supplier: string;
  referenceNumber: string;
  isRemnant?: boolean;
  updatedAt: string;
}

export interface StockBulkRowInput {
  material: string;
  profile: string;
  sectionSize: string;
  stockLength: number;
  availableQuantity: number;
  supplier?: string;
  referenceNumber?: string;
  isRemnant?: boolean;
}

export interface StockTransactionItem {
  id: number;
  stockItemId: number | null;
  planId: number | null;
  employeeId: number | null;
  employeeName: string;
  txType: 'ADD' | 'DEDUCT' | 'REMNANT_ADD' | 'ADJUST' | 'DELETE';
  quantityDelta: number;
  material: string;
  profile: string;
  sectionSize: string;
  stockLength: number;
  note: string;
  createdAt: string;
}

export interface ContactRequestPayload {
  fullName: string;
  email: string;
  subject: string;
  message: string;
}

export interface AuditLogItem {
  id: number;
  employeeId: number | null;
  employeeName: string;
  action: string;
  entityType: string;
  entityId: string;
  details: string;
  createdAt: string;
}

export interface DashboardSummary {
  totalProjects: number;
  totalBarsUsed: number;
  totalPiecesProcessed: number;
  avgUtilisation: number;
  pendingApprovals?: number;
  recentProjects: CuttingPlanRecord[];
}
