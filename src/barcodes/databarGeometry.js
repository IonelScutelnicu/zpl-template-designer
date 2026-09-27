export const DATABAR_BCID = {
  omni: 'databaromni',
  truncated: 'databartruncated',
  stacked: 'databarstacked',
  stackedomni: 'databarstackedomni',
  limited: 'databarlimited',
  expanded: 'databarexpanded',
  upca: 'upca',
};

export const DATABAR_TYPES = ['omni', 'truncated', 'stacked', 'stackedomni', 'limited', 'expanded', 'upca'];
export const DATABAR_TYPE_NUM = { omni: 1, truncated: 2, stacked: 3, stackedomni: 4, limited: 5, expanded: 6, upca: 7 };
export const DATABAR_TYPE_BY_NUM = { 1: 'omni', 2: 'truncated', 3: 'stacked', 4: 'stackedomni', 5: 'limited', 6: 'expanded', 7: 'upca' };

// GS1 DataBar linear variants have a fixed nominal bar height defined by the GS1
// spec as a multiple of X (the module width = magnification). Labelary ignores the
// ^BR height (e) parameter entirely and always renders at this nominal height
// (verified live: omni=33X, truncated=13X, limited=10X, expanded=34X), so we drive
// the canvas height from magnification too. Stacked / stacked-omni are multi-row
// and get their height from the module matrix, so they're not listed here.
const DATABAR_LINEAR_X_HEIGHT = { omni: 33, truncated: 13, limited: 10, expanded: 34, upca: 74 };

/** Nominal bar height (in dots) for a linear GS1 DataBar variant, matching Labelary. */
export function databarLinearBarDots(element) {
  const x = DATABAR_LINEAR_X_HEIGHT[element.databarType] ?? 33;
  return x * (element.magnification || 5);
}

// Separator row height (in X) emitted as ^BR's separator parameter. The render and
// the stacked-geometry expansion below must agree, so both read this constant.
export const DATABAR_SEPARATOR_HEIGHT = 2;

// Stacked GS1 DataBar data-row heights (in X), fixed by the GS1 spec: [top, bottom].
// bwip collapses each variable-height row of a stacked symbol to a single module row
// in `pixs`, so the uniform matrix renderer would draw a squat 3-row (or 5-row) block
// instead of Labelary's tall two-row symbol. The first and last `pixs` rows are the
// data rows (these heights); every row between them is a separator row of
// DATABAR_SEPARATOR_HEIGHT X. (Verified against Labelary: stacked = 5+2+7 = 14X,
// stackedomni = 33+2+2+2+33 = 72X, both at ^BR separator = 2.)
const DATABAR_STACKED_DATA_X = { stacked: [5, 7], stackedomni: [33, 33] };

/**
 * Expand a stacked GS1 DataBar's collapsed module matrix to true module resolution,
 * repeating each `pixs` row by its real X-height so the standard uniform matrix
 * renderer reproduces Labelary's proportions. Returns null for non-stacked variants
 * (the caller keeps bwip's matrix as-is).
 */
export function expandStackedDatabar(element, cols, rows, pixs) {
  const dataX = DATABAR_STACKED_DATA_X[element.databarType];
  if (!dataX || rows < 2) return null;
  const rowX = (r) => (r === 0 ? dataX[0] : r === rows - 1 ? dataX[1] : DATABAR_SEPARATOR_HEIGHT);
  let totalRows = 0;
  for (let r = 0; r < rows; r++) totalRows += rowX(r);
  const out = new Uint8Array(totalRows * cols);
  let y = 0;
  for (let r = 0; r < rows; r++) {
    for (let h = rowX(r); h > 0; h--, y++) {
      out.set(pixs.slice(r * cols, r * cols + cols), y * cols);
    }
  }
  return { kind: 'matrix', cols, rows: totalRows, pixs: out };
}

function databarGtin13(data) {
  const d = String(data ?? '').replace(/\D/g, '');
  return d.length >= 13 ? d.slice(0, 13) : d.padStart(13, '0');
}

// Fixed-length GS1 AIs (AI -> data length); any other AI runs to the end of the data.
const GS1_FIXED_AI = { '00': 18, '01': 14, '02': 14, '11': 6, '12': 6, '13': 6, '15': 6, '16': 6, '17': 6, '20': 2 };

/** `0112345678901231` -> `(01)12345678901231`, or null when the string doesn't split. */
function bracketElementString(digits) {
  let out = '';
  for (let i = 0; i < digits.length;) {
    const ai2 = digits.slice(i, i + 2);
    // 31nn-36nn (measures) and 410-415 (locations) are fixed too.
    const ai = /^3[1-6]/.test(ai2) ? digits.slice(i, i + 4) : /^41[0-5]/.test(digits.slice(i, i + 3)) ? digits.slice(i, i + 3) : ai2;
    const length = GS1_FIXED_AI[ai] ?? (ai.length === 4 ? 6 : ai.length === 3 ? 13 : digits.length - i - ai.length);
    const value = digits.slice(i + ai.length, i + ai.length + length);
    if (value.length !== length || !length) return null;
    out += `(${ai})${value}`;
    i += ai.length + length;
  }
  return out || null;
}

export function databarBwipText(element, data = '') {
  if (element.databarType === 'upca') return String(data).replace(/\D/g, '').slice(0, 11).padStart(11, '0');
  if (element.databarType === 'expanded') {
    if (data.includes('(')) return data;
    // Unbracketed data is the GS1 element string itself: measured, Labelary prints
    // `^BRN,6,2,2,100^FD0112345678901231` bar-for-bar as bwip's (01)12345678901231.
    return (/^\d+$/.test(data) && bracketElementString(data)) || `(01)${databarGtin13(data)}`;
  }
  return `(01)${databarGtin13(data)}`;
}

/** Expand the composite encoder's variable-height rows at printer module resolution. */
export function expandDatabarComposite(element, raw) {
  const heights = [...raw.rowheights];
  const upca = element.databarType === 'upca';
  if (upca) heights[heights.length - 1] = 74;
  else heights[heights.length - 2] = element.databarSeparator || DATABAR_SEPARATOR_HEIGHT;
  // ^BR includes the left quiet-zone inset in its field origin.
  const inset = upca ? 4 : 1;
  const cols = raw.pixx + inset;
  const rows = heights.reduce((sum, height) => sum + height, 0);
  const pixs = new Uint8Array(cols * rows);
  let y = 0;
  heights.forEach((height, row) => {
    const bits = raw.pixs.slice(row * raw.pixx, (row + 1) * raw.pixx);
    for (let h = 0; h < height; h++, y++) pixs.set(bits, y * cols + inset);
  });
  return { kind: 'matrix', cols, rows, pixs };
}
