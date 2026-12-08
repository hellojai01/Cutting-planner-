import type {
  CutBarResult,
  CutPatternSummary,
  CutPieceResult,
  OptimizationComparisonItem,
  OptimizationSummary,
  ProfileGroupResult,
  StockAvailabilityMatch,
  StockInventoryItem,
  ValidationCheck,
} from '../src/shared/types.ts';

export interface InputCutRow {
  panelCode: string;
  lengthMm: number;
  quantity: number;
  sourceRowIndex: number;
  material: string;
  productType: string;
  sectionSize: string;
  extraCells?: Record<string, string>;
}

interface ExpandedPiece {
  pieceUid: number;
  panelCode: string;
  lengthMm: number;
  sourceRowIndex: number;
  material: string;
  productType: string;
  sectionSize: string;
  extraCells?: Record<string, string>;
}

function roundMm(value: number): number {
  return Math.round(value * 1000) / 1000;
}

export function normalizeMaterial(raw: string): string {
  const s = (raw ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (s === 'ms' || s === 'mild steel' || s === 'ms (mild steel)' || s === 'mild-steel') {
    return 'ms (mild steel)';
  }
  if (s === 'al' || s === 'alu' || s === 'aluminum' || s === 'aluminium') {
    return 'aluminium';
  }
  if (s === 'ss' || s === 'stainless steel' || s === 'stainless') {
    return 'stainless steel';
  }
  return s;
}

export function normalizeProfile(raw: string): string {
  const s = (raw ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (s === 'sq tube' || s === 'square tube' || s === 'shs') return 'square tube';
  if (s === 'rect tube' || s === 'rectangular tube' || s === 'rhs') return 'rectangular tube';
  if (s === 'pipe' || s === 'round pipe' || s === 'chs') return 'round pipe';
  if (s === 'flat' || s === 'flat bar') return 'flat bar';
  if (s === 'round' || s === 'round bar') return 'round bar';
  return s;
}

export function normalizeDimensions(raw: string): string {
  let s = (raw ?? '').trim().toLowerCase();
  // Remove trailing/inline "mm" unit tokens
  s = s.replace(/\bmm\b/gi, '');
  // Normalize multiplication symbols to 'x'
  s = s.replace(/[×*]/g, 'x');
  // Collapse whitespace around 'x'
  s = s.replace(/\s*x\s*/g, 'x');
  // Collapse multiple spaces
  s = s.replace(/\s+/g, ' ').trim();
  // Strip redundant trailing .0 on numeric segments (e.g. 40x20x2.0 -> 40x20x2, keeping 2.5 as 2.5)
  s = s.replace(/(\d+)\.0+(?=$|[^0-9])/g, '$1');
  return s;
}

export function buildProfileKey(material: string, productType: string, sectionSize: string): string {
  return `${normalizeMaterial(material)}|${normalizeProfile(productType)}|${normalizeDimensions(sectionSize)}`;
}

interface InternalBar {
  stockLength: number;
  stockShortfall: boolean;
  pieces: ExpandedPiece[];
  sumPieceLength: number;
  kerfTotal: number;
  usedLength: number;
}

interface StockPoolEntry {
  stockLength: number;
  available: number;
  used: number;
}

function clonePool(pool: StockPoolEntry[]): StockPoolEntry[] {
  return pool.map((p) => ({ ...p }));
}

function pickStockBar(
  pool: StockPoolEntry[],
  needed: number,
  fallbackStockLength: number,
  preferLargest: boolean
): { stockLength: number; stockShortfall: boolean } {
  const candidates = pool
    .filter((p) => p.available - p.used > 0 && p.stockLength + 1e-6 >= needed)
    .sort((a, b) => (preferLargest ? b.stockLength - a.stockLength : a.stockLength - b.stockLength));

  if (candidates.length > 0) {
    candidates[0].used += 1;
    return { stockLength: candidates[0].stockLength, stockShortfall: false };
  }

  // No matching inventory left: check fallback stock length
  if (fallbackStockLength + 1e-6 >= needed) {
    return { stockLength: fallbackStockLength, stockShortfall: true };
  }

  // Fallback to largest defined stock length in pool even if exhausted
  const anyLarger = [...pool]
    .filter((p) => p.stockLength + 1e-6 >= needed)
    .sort((a, b) => a.stockLength - b.stockLength);
  if (anyLarger.length > 0) {
    return { stockLength: anyLarger[0].stockLength, stockShortfall: true };
  }

  throw new Error(
    `Required length + kerf (${needed} mm) exceeds available stock length (${fallbackStockLength} mm).`
  );
}

function runMultiLengthBFD(
  pieces: ExpandedPiece[],
  poolTemplate: StockPoolEntry[],
  fallbackStockLength: number,
  sawKerf: number,
  preferLargestNewBar: boolean
): { bars: InternalBar[]; pool: StockPoolEntry[] } {
  const pool = clonePool(poolTemplate);
  const sorted = [...pieces].sort((a, b) => {
    if (b.lengthMm !== a.lengthMm) return b.lengthMm - a.lengthMm;
    return a.sourceRowIndex - b.sourceRowIndex;
  });

  const bars: InternalBar[] = [];

  for (const piece of sorted) {
    const neededOnExistingBar = roundMm(piece.lengthMm + sawKerf);
    let bestBarIndex = -1;
    let smallestRemaining = Infinity;

    for (let i = 0; i < bars.length; i++) {
      const remaining = roundMm(bars[i].stockLength - bars[i].usedLength);
      if (remaining + 1e-6 >= neededOnExistingBar) {
        const after = roundMm(remaining - neededOnExistingBar);
        if (after < smallestRemaining) {
          smallestRemaining = after;
          bestBarIndex = i;
        }
      }
    }

    if (bestBarIndex === -1) {
      // First piece on a new bar needs 0 kerf cuts: (1 - 1) * sawKerf = 0
      const neededOnNewBar = roundMm(piece.lengthMm);
      const picked = pickStockBar(pool, neededOnNewBar, fallbackStockLength, preferLargestNewBar);
      bars.push({
        stockLength: picked.stockLength,
        stockShortfall: picked.stockShortfall,
        pieces: [piece],
        sumPieceLength: neededOnNewBar,
        kerfTotal: 0,
        usedLength: neededOnNewBar,
      });
    } else {
      const target = bars[bestBarIndex];
      target.pieces.push(piece);
      target.sumPieceLength = roundMm(target.sumPieceLength + piece.lengthMm);
      target.kerfTotal = roundMm(Math.max(0, target.pieces.length - 1) * sawKerf);
      target.usedLength = roundMm(target.sumPieceLength + target.kerfTotal);
    }
  }

  return { bars, pool };
}

function runMultiLengthFFD(
  pieces: ExpandedPiece[],
  poolTemplate: StockPoolEntry[],
  fallbackStockLength: number,
  sawKerf: number
): { bars: InternalBar[]; pool: StockPoolEntry[] } {
  const pool = clonePool(poolTemplate);
  const sorted = [...pieces].sort((a, b) => {
    if (b.lengthMm !== a.lengthMm) return b.lengthMm - a.lengthMm;
    return a.sourceRowIndex - b.sourceRowIndex;
  });

  const bars: InternalBar[] = [];

  for (const piece of sorted) {
    const neededOnExistingBar = roundMm(piece.lengthMm + sawKerf);
    let placed = false;

    for (let i = 0; i < bars.length; i++) {
      const remaining = roundMm(bars[i].stockLength - bars[i].usedLength);
      if (remaining + 1e-6 >= neededOnExistingBar) {
        bars[i].pieces.push(piece);
        bars[i].sumPieceLength = roundMm(bars[i].sumPieceLength + piece.lengthMm);
        bars[i].kerfTotal = roundMm(Math.max(0, bars[i].pieces.length - 1) * sawKerf);
        bars[i].usedLength = roundMm(bars[i].sumPieceLength + bars[i].kerfTotal);
        placed = true;
        break;
      }
    }

    if (!placed) {
      const neededOnNewBar = roundMm(piece.lengthMm);
      const picked = pickStockBar(pool, neededOnNewBar, fallbackStockLength, false);
      bars.push({
        stockLength: picked.stockLength,
        stockShortfall: picked.stockShortfall,
        pieces: [piece],
        sumPieceLength: neededOnNewBar,
        kerfTotal: 0,
        usedLength: neededOnNewBar,
      });
    }
  }

  return { bars, pool };
}

function runTightFillSearch(
  pieces: ExpandedPiece[],
  poolTemplate: StockPoolEntry[],
  fallbackStockLength: number,
  sawKerf: number
): { bars: InternalBar[]; pool: StockPoolEntry[] } {
  const pool = clonePool(poolTemplate);
  const remaining = [...pieces].sort((a, b) => {
    if (b.lengthMm !== a.lengthMm) return b.lengthMm - a.lengthMm;
    return a.sourceRowIndex - b.sourceRowIndex;
  });
  const bars: InternalBar[] = [];
  const startMs = Date.now();

  while (remaining.length > 0) {
    const anchor = remaining.shift()!;
    const anchorNeeded = roundMm(anchor.lengthMm);
    const picked = pickStockBar(pool, anchorNeeded, fallbackStockLength, true);
    const currentPieces: ExpandedPiece[] = [anchor];
    let used = anchorNeeded;
    let capLeft = roundMm(picked.stockLength - used);

    if (capLeft > 0 && remaining.length > 0 && Date.now() - startMs < 350) {
      // Group fitting candidates by distinct length so DFS explores all sizes without wasting steps on duplicate lengths
      const bucketMap = new Map<number, { lengthMm: number; cost: number; indices: number[] }>();
      for (let i = 0; i < remaining.length; i++) {
        const len = roundMm(remaining[i].lengthMm);
        const cost = roundMm(len + sawKerf);
        if (cost <= capLeft + 1e-6) {
          let b = bucketMap.get(len);
          if (!b) {
            b = { lengthMm: len, cost, indices: [] };
            bucketMap.set(len, b);
          }
          b.indices.push(i);
        }
      }

      const buckets = Array.from(bucketMap.values()).sort((a, b) => b.lengthMm - a.lengthMm);
      if (buckets.length > 0) {
        // Suffix max sum bound for branch-and-bound pruning
        const suffixMax = new Array<number>(buckets.length + 1).fill(0);
        for (let k = buckets.length - 1; k >= 0; k--) {
          suffixMax[k] = roundMm(suffixMax[k + 1] + buckets[k].cost * buckets[k].indices.length);
        }

        let bestFill = 0;
        let bestCount = 0;
        const bestTake = new Array<number>(buckets.length).fill(0);
        const curTake = new Array<number>(buckets.length).fill(0);
        let steps = 0;

        const dfs = (idx: number, curFill: number, curCount: number) => {
          steps++;
          if (steps > 12000) return;

          if (
            curFill > bestFill + 1e-6 ||
            (Math.abs(curFill - bestFill) <= 1e-6 && curCount > bestCount)
          ) {
            bestFill = curFill;
            bestCount = curCount;
            for (let j = 0; j < buckets.length; j++) bestTake[j] = curTake[j];
          }

          if (idx >= buckets.length) return;
          if (curFill + suffixMax[idx] < bestFill - 1e-6) return;

          const b = buckets[idx];
          const remCap = roundMm(capLeft - curFill);
          const maxTake = Math.min(
            b.indices.length,
            b.cost > 0 ? Math.floor((remCap + 1e-6) / b.cost) : b.indices.length
          );

          for (let take = maxTake; take >= 0; take--) {
            curTake[idx] = take;
            dfs(idx + 1, roundMm(curFill + take * b.cost), curCount + take);
            if (steps > 12000) break;
          }
          curTake[idx] = 0;
        };

        dfs(0, 0, 0);

        const chosenOriginalIndices: number[] = [];
        for (let j = 0; j < buckets.length; j++) {
          const take = bestTake[j];
          for (let t = 0; t < take; t++) {
            chosenOriginalIndices.push(buckets[j].indices[t]);
          }
        }

        chosenOriginalIndices.sort((a, b) => b - a);
        for (const origIdx of chosenOriginalIndices) {
          const p = remaining.splice(origIdx, 1)[0];
          currentPieces.push(p);
          used = roundMm(used + p.lengthMm + sawKerf);
        }
      }

      // Final greedy pass for any leftover small pieces if search stopped early
      capLeft = roundMm(picked.stockLength - used);
      for (let i = 0; i < remaining.length; i++) {
        const cost = roundMm(remaining[i].lengthMm + sawKerf);
        if (cost <= capLeft + 1e-6) {
          const p = remaining.splice(i, 1)[0];
          currentPieces.push(p);
          used = roundMm(used + cost);
          capLeft = roundMm(picked.stockLength - used);
          i--;
        }
      }
    }

    const sumPieceLength = roundMm(currentPieces.reduce((acc, p) => acc + p.lengthMm, 0));
    const kerfTotal = roundMm(Math.max(0, currentPieces.length - 1) * sawKerf);
    bars.push({
      stockLength: picked.stockLength,
      stockShortfall: picked.stockShortfall,
      pieces: currentPieces,
      sumPieceLength,
      kerfTotal,
      usedLength: roundMm(sumPieceLength + kerfTotal),
    });
  }

  return { bars, pool };
}

function finalizeGroupBars(
  internalBars: InternalBar[],
  sawKerf: number,
  profileKey: string,
  material: string,
  productType: string,
  sectionSize: string,
  startingBarNo: number
): CutBarResult[] {
  return internalBars.map((bar, idx) => {
    const pieces: CutPieceResult[] = bar.pieces.map((p, pIdx) => ({
      srNo: pIdx + 1,
      panelCode: p.panelCode,
      lengthMm: roundMm(p.lengthMm),
      sourceRowIndex: p.sourceRowIndex,
      material: p.material,
      productType: p.productType,
      sectionSize: p.sectionSize,
      extraCells: p.extraCells,
    }));
    const sumPieceLength = roundMm(pieces.reduce((acc, p) => acc + p.lengthMm, 0));
    const kerfTotal = roundMm(Math.max(0, pieces.length - 1) * sawKerf);
    const usedLength = roundMm(sumPieceLength + kerfTotal);
    const offcutLength = roundMm(bar.stockLength - usedLength);

    return {
      barNo: startingBarNo + idx,
      stockLength: bar.stockLength,
      profileKey,
      material,
      productType,
      sectionSize,
      pieces,
      pieceCount: pieces.length,
      sumPieceLength,
      kerfTotal,
      usedLength,
      offcutLength,
      stockShortfall: bar.stockShortfall,
    };
  });
}

function calcBarMetrics(bars: InternalBar[]) {
  const totalBars = bars.length;
  const totalStockLength = roundMm(bars.reduce((s, b) => s + b.stockLength, 0));
  const totalUsed = roundMm(bars.reduce((s, b) => s + b.usedLength, 0));
  const totalOffcut = roundMm(bars.reduce((s, b) => s + (b.stockLength - b.usedLength), 0));
  const shortfallBars = bars.filter((b) => b.stockShortfall).length;
  const maxSingleOffcut = bars.reduce((m, b) => Math.max(m, b.stockLength - b.usedLength), 0);
  const utilisationPercent =
    totalStockLength > 0 ? Math.round((totalUsed / totalStockLength) * 10000) / 100 : 0;
  return { totalBars, totalStockLength, totalUsed, totalOffcut, shortfallBars, maxSingleOffcut, utilisationPercent };
}

function validatePlan(
  bars: CutBarResult[],
  expandedPieces: ExpandedPiece[],
  sawKerf: number,
  stockMatching: StockAvailabilityMatch[]
): ValidationCheck[] {
  const outputPieces = bars.flatMap((b) => b.pieces);
  const expectedPieceCount = expandedPieces.length;
  const expectedTotalPieceLength = roundMm(expandedPieces.reduce((acc, p) => acc + p.lengthMm, 0));
  const expectedTotalCuts = bars.reduce((s, b) => s + Math.max(0, b.pieces.length - 1), 0);
  const expectedTotalKerf = roundMm(expectedTotalCuts * sawKerf);

  const actualTotalPieceLength = roundMm(outputPieces.reduce((acc, p) => acc + p.lengthMm, 0));
  const actualTotalKerf = roundMm(bars.reduce((acc, b) => acc + b.kerfTotal, 0));

  const everyBarUsedLengthValid = bars.every((b) => {
    const sumLen = roundMm(b.pieces.reduce((s, p) => s + p.lengthMm, 0));
    const expectedUsed = roundMm(sumLen + Math.max(0, b.pieces.length - 1) * sawKerf);
    return Math.abs(b.usedLength - expectedUsed) < 0.01;
  });

  const everyBarCapacityValid = bars.every((b) => b.usedLength <= b.stockLength + 0.001);

  const compatibilityValid = bars.every((b) =>
    b.pieces.every(
      (p) =>
        buildProfileKey(p.material || b.material, p.productType || b.productType, p.sectionSize || b.sectionSize) ===
        b.profileKey
    )
  );

  const makeKey = (p: { panelCode: string; lengthMm: number; sourceRowIndex: number; material?: string; productType?: string; sectionSize?: string }) =>
    `${p.sourceRowIndex}::${p.panelCode}::${roundMm(p.lengthMm)}::${buildProfileKey(p.material || '', p.productType || '', p.sectionSize || '')}`;

  const inputCounts = new Map<string, number>();
  for (const p of expandedPieces) {
    const k = makeKey(p);
    inputCounts.set(k, (inputCounts.get(k) ?? 0) + 1);
  }
  const outputCounts = new Map<string, number>();
  for (const p of outputPieces) {
    const k = makeKey(p);
    outputCounts.set(k, (outputCounts.get(k) ?? 0) + 1);
  }
  let identityMatched = inputCounts.size === outputCounts.size;
  if (identityMatched) {
    for (const [k, count] of inputCounts.entries()) {
      if (outputCounts.get(k) !== count) {
        identityMatched = false;
        break;
      }
    }
  }

  const allProfilesSufficient = stockMatching.every((m) => m.status === 'SUFFICIENT');
  const shortfallCount = stockMatching.reduce((s, m) => s + m.insufficientBars, 0);
  const unavailableCount = stockMatching.filter((m) => m.status === 'UNAVAILABLE').length;

  return [
    {
      name: 'Profile Compatibility',
      passed: compatibilityValid,
      detail: compatibilityValid
        ? 'No incompatible materials, profiles, or dimensions mixed'
        : 'Incompatible profile detected inside a cutting bar',
    },
    {
      name: 'Total Pieces & Quantities',
      passed: outputPieces.length === expectedPieceCount && expectedPieceCount > 0,
      detail: `${outputPieces.length} of ${expectedPieceCount} pieces scheduled`,
    },
    {
      name: 'Cutting Lengths Match',
      passed: Math.abs(actualTotalPieceLength - expectedTotalPieceLength) < 0.01,
      detail: `${actualTotalPieceLength} mm = ${expectedTotalPieceLength} mm`,
    },
    {
      name: 'Kerf Calculation',
      passed: Math.abs(actualTotalKerf - expectedTotalKerf) < 0.01 && everyBarUsedLengthValid,
      detail: `${actualTotalKerf} mm (${expectedTotalCuts} cuts × ${sawKerf} mm)`,
    },
    {
      name: 'Bar Capacity Limits',
      passed: everyBarCapacityValid,
      detail: everyBarCapacityValid
        ? `All ${bars.length} bars within stock bar length`
        : 'One or more bars exceed stock capacity',
    },
    {
      name: 'Piece Label Integrity',
      passed: identityMatched,
      detail: identityMatched
        ? 'Every panel label and dimension preserved'
        : 'Piece identity mismatch detected',
    },
    {
      name: 'Stock Availability',
      passed: true, // Informational/advisory status unless user explicitly blocks shortfall; surfaced clearly in UI
      detail: allProfilesSufficient
        ? 'All required bars available in matching stock inventory'
        : unavailableCount > 0
        ? `${unavailableCount} profile(s) missing from inventory (${shortfallCount} bars short)`
        : `${shortfallCount} bar(s) short of inventory quantity`,
    },
  ];
}

export function optimizeCuttingPlan(
  rows: InputCutRow[],
  fallbackStockLength: number,
  sawKerf: number,
  quantityPerRow: number,
  mode: 'BFD' | 'ADVANCED',
  stockInventory: StockInventoryItem[] = []
): OptimizationSummary {
  if (!Number.isFinite(fallbackStockLength) || fallbackStockLength <= 0) {
    throw new Error('Default stock bar length must be a positive number in millimeters.');
  }
  if (!Number.isFinite(sawKerf) || sawKerf < 0) {
    throw new Error('Saw kerf must be 0 or a positive number.');
  }
  if (!Number.isInteger(quantityPerRow) || quantityPerRow < 1) {
    throw new Error('Quantity per row multiplier must be at least 1.');
  }
  if (!rows.length) {
    throw new Error('At least one cutting piece row is required.');
  }

  const expandedPieces: ExpandedPiece[] = [];
  let uid = 1;

  // Group expanded pieces by compatible physical profile key
  const groupsMap = new Map<
    string,
    {
      profileKey: string;
      material: string;
      productType: string;
      sectionSize: string;
      pieces: ExpandedPiece[];
    }
  >();

  for (let idx = 0; idx < rows.length; idx++) {
    const row = rows[idx];
    const panelCode = (row.panelCode || '').trim();
    const material = (row.material || '').trim();
    const productType = (row.productType || '').trim();
    const sectionSize = (row.sectionSize || '').trim();

    if (!panelCode) {
      throw new Error(`Row ${idx + 1}: Panel code/label cannot be empty.`);
    }
    if (!Number.isFinite(row.lengthMm) || row.lengthMm <= 0) {
      throw new Error(`Row ${idx + 1} (${panelCode}): Length must be greater than 0 mm.`);
    }

    const rowQty = Number.isInteger(row.quantity) && row.quantity >= 1 ? row.quantity : 1;
    const totalQty = rowQty * quantityPerRow;
    const key = buildProfileKey(material, productType, sectionSize);

    let group = groupsMap.get(key);
    if (!group) {
      group = {
        profileKey: key,
        material,
        productType,
        sectionSize,
        pieces: [],
      };
      groupsMap.set(key, group);
    }

    for (let q = 0; q < totalQty; q++) {
      const piece: ExpandedPiece = {
        pieceUid: uid++,
        panelCode,
        lengthMm: roundMm(row.lengthMm),
        sourceRowIndex: row.sourceRowIndex ?? idx,
        material,
        productType,
        sectionSize,
        extraCells: row.extraCells,
      };
      expandedPieces.push(piece);
      group.pieces.push(piece);
    }
  }

  // Build stock pools per compatible profile key
  const allBars: CutBarResult[] = [];
  const profileGroups: ProfileGroupResult[] = [];
  const stockMatching: StockAvailabilityMatch[] = [];

  // Aggregate comparison metrics across all groups in ADVANCED mode
  const cmpAgg = {
    bfdSmall: { bars: 0, stockLen: 0, used: 0, offcut: 0 },
    bfdLarge: { bars: 0, stockLen: 0, used: 0, offcut: 0 },
    ffd: { bars: 0, stockLen: 0, used: 0, offcut: 0 },
    tight: { bars: 0, stockLen: 0, used: 0, offcut: 0 },
  };

  let nextBarNo = 1;
  let overallAlgorithmLabel = 'Best-Fit Decreasing (BFD)';

  for (const group of groupsMap.values()) {
    // Match stock inventory strictly by compatible material + profile + dimensions (only when non-blank)
    const matchingInv =
      group.profileKey === '||'
        ? []
        : stockInventory.filter(
            (s) =>
              s.availableQuantity > 0 &&
              buildProfileKey(s.material, s.profile, s.sectionSize) === group.profileKey
          );

    const poolByLength = new Map<number, number>();
    for (const item of matchingInv) {
      poolByLength.set(item.stockLength, (poolByLength.get(item.stockLength) ?? 0) + item.availableQuantity);
    }
    const poolTemplate: StockPoolEntry[] = Array.from(poolByLength.entries())
      .map(([stockLength, available]) => ({ stockLength, available, used: 0 }))
      .sort((a, b) => a.stockLength - b.stockLength);

    const maxAvailableLen = poolTemplate.reduce((m, p) => Math.max(m, p.stockLength), 0);
    const maxAllowed = Math.max(maxAvailableLen, fallbackStockLength);

    // Verify every piece in group fits individually in maxAllowed
    for (const p of group.pieces) {
      const needed = roundMm(p.lengthMm);
      if (needed > maxAllowed + 1e-6) {
        throw new Error(
          `Panel "${p.panelCode}" (${p.lengthMm} mm) exceeds maximum stock bar length (${maxAllowed} mm)${group.material || group.sectionSize ? ` for ${[group.material, group.sectionSize].filter(Boolean).join(' ')}` : ''}.`
        );
      }
    }

    const bfdSmall = runMultiLengthBFD(group.pieces, poolTemplate, fallbackStockLength, sawKerf, false);
    const bfdSmallM = calcBarMetrics(bfdSmall.bars);

    let chosen = bfdSmall;

    if (mode === 'ADVANCED') {
      const bfdLarge = runMultiLengthBFD(group.pieces, poolTemplate, fallbackStockLength, sawKerf, true);
      const bfdLargeM = calcBarMetrics(bfdLarge.bars);

      const ffd = runMultiLengthFFD(group.pieces, poolTemplate, fallbackStockLength, sawKerf);
      const ffdM = calcBarMetrics(ffd.bars);

      const tight = runTightFillSearch(group.pieces, poolTemplate, fallbackStockLength, sawKerf);
      const tightM = calcBarMetrics(tight.bars);

      cmpAgg.bfdSmall.bars += bfdSmallM.totalBars;
      cmpAgg.bfdSmall.stockLen += bfdSmallM.totalStockLength;
      cmpAgg.bfdSmall.used += bfdSmallM.totalUsed;
      cmpAgg.bfdSmall.offcut += bfdSmallM.totalOffcut;

      cmpAgg.bfdLarge.bars += bfdLargeM.totalBars;
      cmpAgg.bfdLarge.stockLen += bfdLargeM.totalStockLength;
      cmpAgg.bfdLarge.used += bfdLargeM.totalUsed;
      cmpAgg.bfdLarge.offcut += bfdLargeM.totalOffcut;

      cmpAgg.ffd.bars += ffdM.totalBars;
      cmpAgg.ffd.stockLen += ffdM.totalStockLength;
      cmpAgg.ffd.used += ffdM.totalUsed;
      cmpAgg.ffd.offcut += ffdM.totalOffcut;

      cmpAgg.tight.bars += tightM.totalBars;
      cmpAgg.tight.stockLen += tightM.totalStockLength;
      cmpAgg.tight.used += tightM.totalUsed;
      cmpAgg.tight.offcut += tightM.totalOffcut;

      const candidates = [
        { label: 'Best-Fit Decreasing (BFD)', res: bfdSmall, m: bfdSmallM },
        { label: 'BFD Multi-Length Consolidation', res: bfdLarge, m: bfdLargeM },
        { label: 'First-Fit Decreasing (FFD)', res: ffd, m: ffdM },
        { label: 'Advanced Subset-Fill', res: tight, m: tightM },
      ];

      candidates.sort((a, b) => {
        if (a.m.shortfallBars !== b.m.shortfallBars) return a.m.shortfallBars - b.m.shortfallBars;
        if (a.m.totalBars !== b.m.totalBars) return a.m.totalBars - b.m.totalBars;
        if (a.m.totalOffcut !== b.m.totalOffcut) return a.m.totalOffcut - b.m.totalOffcut;
        return b.m.maxSingleOffcut - a.m.maxSingleOffcut;
      });

      chosen = candidates[0].res;
      overallAlgorithmLabel = candidates[0].label;
    }

    const groupBars = finalizeGroupBars(
      chosen.bars,
      sawKerf,
      group.profileKey,
      group.material,
      group.productType,
      group.sectionSize,
      nextBarNo
    );
    nextBarNo += groupBars.length;
    allBars.push(...groupBars);

    const gTotalPieces = groupBars.reduce((s, b) => s + b.pieceCount, 0);
    const gPieceLen = roundMm(groupBars.reduce((s, b) => s + b.sumPieceLength, 0));
    const gStockLen = roundMm(groupBars.reduce((s, b) => s + b.stockLength, 0));
    const gKerf = roundMm(groupBars.reduce((s, b) => s + b.kerfTotal, 0));
    const gOffcut = roundMm(groupBars.reduce((s, b) => s + b.offcutLength, 0));
    const gUtil = gStockLen > 0 ? Math.round((gPieceLen / gStockLen) * 10000) / 100 : 0;
    const labels = Array.from(new Set(group.pieces.map((p) => p.panelCode)));

    profileGroups.push({
      profileKey: group.profileKey,
      material: group.material,
      productType: group.productType,
      sectionSize: group.sectionSize,
      labels,
      totalPieces: gTotalPieces,
      totalPieceLength: gPieceLen,
      totalBars: groupBars.length,
      totalStockLength: gStockLen,
      totalKerf: gKerf,
      totalOffcut: gOffcut,
      utilisationPercent: gUtil,
      bars: groupBars,
    });

    const totalAvail = poolTemplate.reduce((s, p) => s + p.available, 0);
    const requiredBars = groupBars.length;
    const remainingStock = Math.max(0, totalAvail - requiredBars);
    const insufficientBars = Math.max(0, requiredBars - totalAvail);
    const status: StockAvailabilityMatch['status'] =
      totalAvail === 0
        ? 'UNAVAILABLE'
        : insufficientBars > 0
        ? 'INSUFFICIENT'
        : 'SUFFICIENT';

    stockMatching.push({
      profileKey: group.profileKey,
      material: group.material,
      productType: group.productType,
      sectionSize: group.sectionSize,
      matchingAvailableBars: totalAvail,
      stockBreakdown: chosen.pool.map((p) => ({
        stockLength: p.stockLength,
        available: p.available,
        used: p.used,
      })),
      requiredBars,
      remainingStock,
      insufficientBars,
      status,
    });
  }

  const totalPieces = allBars.reduce((s, b) => s + b.pieceCount, 0);
  const totalPieceLength = roundMm(allBars.reduce((s, b) => s + b.sumPieceLength, 0));
  const totalBars = allBars.length;
  const totalStockLength = roundMm(allBars.reduce((s, b) => s + b.stockLength, 0));
  const totalCuts = allBars.reduce((s, b) => s + Math.max(0, b.pieces.length - 1), 0);
  const totalKerf = roundMm(allBars.reduce((s, b) => s + b.kerfTotal, 0));
  const totalOffcut = roundMm(allBars.reduce((s, b) => s + b.offcutLength, 0));
  const utilisationPercent =
    totalStockLength > 0
      ? Math.round((totalPieceLength / totalStockLength) * 10000) / 100
      : 0;

  let comparison: OptimizationComparisonItem[] | undefined;
  if (mode === 'ADVANCED') {
    const toItem = (id: string, label: string, c: typeof cmpAgg.bfdSmall): OptimizationComparisonItem => ({
      mode: id,
      label,
      totalBars: c.bars,
      utilisationPercent: c.stockLen > 0 ? Math.round((c.used / c.stockLen) * 10000) / 100 : 0,
      totalOffcut: roundMm(c.offcut),
    });
    comparison = [
      toItem('BFD', 'Best-Fit Decreasing (Smallest Stock)', cmpAgg.bfdSmall),
      toItem('BFD_LARGE', 'BFD Multi-Length Consolidation', cmpAgg.bfdLarge),
      toItem('FFD', 'First-Fit Decreasing', cmpAgg.ffd),
      toItem('TIGHT_FILL', 'Advanced Subset-Fill', cmpAgg.tight),
    ];
  }

  const validations = validatePlan(allBars, expandedPieces, sawKerf, stockMatching);
  const allValid = validations.every((v) => v.passed);

  if (!allValid) {
    const failed = validations.filter((v) => !v.passed).map((v) => `${v.name}: ${v.detail}`);
    throw new Error(`Optimization validation failed: ${failed.join('; ')}`);
  }

  const patterns = buildCutPatterns(allBars);

  return {
    mode,
    selectedAlgorithm: overallAlgorithmLabel,
    totalPieces,
    totalPieceLength,
    totalBars,
    totalStockLength,
    totalCuts,
    totalKerf,
    totalOffcut,
    utilisationPercent,
    bars: allBars,
    profileGroups,
    stockMatching,
    patterns,
    validations,
    allValid,
    comparison,
  };
}

export function buildCutPatterns(bars: CutBarResult[]): CutPatternSummary[] {
  const map = new Map<string, CutPatternSummary>();

  for (const bar of bars) {
    const groupedPieces = new Map<string, { panelCode: string; lengthMm: number; qty: number }>();
    for (const p of bar.pieces) {
      const k = `${p.panelCode}::${p.lengthMm}`;
      const existing = groupedPieces.get(k);
      if (existing) {
        existing.qty += 1;
      } else {
        groupedPieces.set(k, { panelCode: p.panelCode, lengthMm: p.lengthMm, qty: 1 });
      }
    }

    const piecesSummary = Array.from(groupedPieces.values()).sort((a, b) => {
      if (b.lengthMm !== a.lengthMm) return b.lengthMm - a.lengthMm;
      return a.panelCode.localeCompare(b.panelCode);
    });

    const sig = `${bar.profileKey}::${bar.stockLength}::${piecesSummary
      .map((s) => `${s.panelCode}@${s.lengthMm}x${s.qty}`)
      .join('|')}`;

    const existingPattern = map.get(sig);
    if (existingPattern) {
      existingPattern.repeatCount += 1;
      existingPattern.barNumbers.push(bar.barNo);
    } else {
      const util =
        bar.stockLength > 0
          ? Math.round((bar.usedLength / bar.stockLength) * 10000) / 100
          : 0;
      map.set(sig, {
        patternNo: map.size + 1,
        profileKey: bar.profileKey,
        material: bar.material,
        productType: bar.productType,
        sectionSize: bar.sectionSize,
        stockLength: bar.stockLength,
        repeatCount: 1,
        barNumbers: [bar.barNo],
        piecesSummary,
        totalPiecesPerBar: bar.pieceCount,
        usedLength: bar.usedLength,
        kerfTotal: bar.kerfTotal,
        offcutLength: bar.offcutLength,
        utilisationPercent: util,
      });
    }
  }

  return Array.from(map.values()).map((pat, idx) => ({
    ...pat,
    patternNo: idx + 1,
  }));
}
