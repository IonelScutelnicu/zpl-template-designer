// ZPL ^BC invocation codes `>1`…`>;` map to values 95…105. Their meaning
// depends on the active subset, so encoding requires a state machine:
//
//   value   Subset A    Subset B    Subset C
//   95      US          DEL         pair "95"
//   96      FNC3        FNC3        pair "96"
//   97      FNC2        FNC2        pair "97"
//   98      Shift       Shift       pair "98"
//   99      Code C      Code C      pair "99"
//   100     Code B      FNC4        Code B
//   101     FNC4        Code A      Code A
//   102     FNC1        FNC1        FNC1
//   103/104/105         Start A / Start B / Start C
//
// In mode N, ZPL programs Subsets A and C as pairs of decimal digits (00–99),
// while Subset B reads characters directly. bwip-js receives the resolved raw
// codewords so its own auto-switching cannot change that field-data grammar.

const START_VALUE = { A: 103, B: 104, C: 105 };
const LATCH_VALUE = { A: 101, B: 100, C: 99 };
const SHIFT_VALUE = 98;
const FIRST_INVOCATION_VALUE = 95;
// '1'…'9', ':', ';' — consecutive in ASCII, which is what makes the rule work.
const INVOCATION_CHARS = '123456789:;';

/** Target subset, or null when the value is data or already selects `subset`. */
function latchTarget(value, subset) {
  if (value === START_VALUE.A) return subset === 'A' ? null : 'A';
  if (value === START_VALUE.B) return subset === 'B' ? null : 'B';
  if (value === START_VALUE.C) return subset === 'C' ? null : 'C';
  if (value === LATCH_VALUE.C) return subset === 'C' ? null : 'C';
  if (value === LATCH_VALUE.B) return subset === 'B' ? null : 'B';
  if (value === LATCH_VALUE.A) return subset === 'A' ? null : 'A';
  return null;
}

/** Drop redundant starts and Code C self-latches; A/B self-codes are FNC4 data. */
function isSelfLatch(value, subset) {
  return (value === LATCH_VALUE.C && subset === 'C') || value === START_VALUE[subset];
}

/** Subset A/B codeword, or -1 when Zebra would drop the character. */
function charValue(char, subset) {
  const code = char.charCodeAt(0);
  if (subset === 'A') {
    if (code >= 32 && code <= 95) return code - 32;
    if (code < 32) return code + 64;
    return -1;
  }
  if (code >= 32 && code <= 127) return code - 32;
  return -1;
}

/** Human-readable character for a Subset A codeword; functions 96–99 are silent. */
function subsetAText(value) {
  if (value < 64) return String.fromCharCode(value + 32);
  if (value < 96) return String.fromCharCode(value - 64);
  return '';
}

/** Two-digit ZPL data value at `index`, or null for a malformed/odd pair. */
function digitPair(source, index) {
  const pair = source.slice(index, index + 2);
  return /^\d\d$/u.test(pair) ? { pair, value: Number(pair) } : null;
}

/**
 * Encode ^BC field data into Code 128 codewords.
 *
 * @param {string} data - ^FD content, invocation codes included, start code already removed
 * @param {string} startSubset - 'A' | 'B' | 'C' (the ^FD start code, default B)
 * @returns {{ codewords: number[], text: string }} raw codewords without check/stop,
 *   plus human-readable text
 */
export function encodeCode128(data, startSubset = 'B') {
  let subset = START_VALUE[startSubset] ? startSubset : 'B';
  const codewords = [START_VALUE[subset]];
  let text = '';
  const source = data || '';

  for (let i = 0; i < source.length;) {
    const char = source[i];

    if (char === '>' && i + 1 < source.length) {
      const next = source[i + 1];
      // `>>` is the escape for a literal '>', not an invocation.
      if (next !== '>') {
        const index = INVOCATION_CHARS.indexOf(next);
        if (index !== -1) {
          const value = FIRST_INVOCATION_VALUE + index;
          const target = latchTarget(value, subset);
          if (target) {
            codewords.push(value);
            subset = target;
          } else if (value === SHIFT_VALUE && subset !== 'C') {
            // Shift borrows the opposite subset for one symbol. A symbols still
            // use ZPL's two-digit field-data form; B symbols use one character.
            if (subset === 'B') {
              const shiftedPair = digitPair(source, i + 2);
              if (shiftedPair) {
                codewords.push(SHIFT_VALUE, shiftedPair.value);
                text += subsetAText(shiftedPair.value);
                i += 4;
                continue;
              }
            } else {
              const shifted = source[i + 2];
              const shiftedValue = shifted === undefined ? -1 : charValue(shifted, 'B');
              if (shiftedValue >= 0) {
                codewords.push(SHIFT_VALUE, shiftedValue);
                text += shifted;
                i += 3;
                continue;
              }
            }
          } else if (!isSelfLatch(value, subset)) {
            codewords.push(value);
            // In C, values 95–98 print as digit pairs; 102 is a silent FNC1.
            if (subset === 'C' && value >= FIRST_INVOCATION_VALUE && value <= 98) {
              text += String(value);
            }
          }
          i += 2;
          continue;
        }
      }
    }

    if (subset === 'A' || subset === 'C') {
      // ZPL programs A/C as two-digit codeword values. C prints the pair as
      // entered; A decodes the value through its character table.
      const encodedPair = digitPair(source, i);
      if (encodedPair) {
        codewords.push(encodedPair.value);
        text += subset === 'C' ? encodedPair.pair : subsetAText(encodedPair.value);
        i += 2;
        continue;
      }
      i += 1;
      continue;
    }

    // `>>` collapses to the single '>' it escapes, so it consumes two characters
    // but contributes one.
    const escaped = char === '>' && source[i + 1] === '>';
    const value = charValue(char, subset);
    if (value >= 0) {
      codewords.push(value);
      text += char;
    }
    i += escaped ? 2 : 1;
  }

  return { codewords, text };
}

const FNC1_VALUE = 102;

/** Mode A keeps invocation syntax literal; GS1 mode D still recognizes FNC1. */
function readAutoItems(source, gs1 = false) {
  const items = [];
  for (let i = 0; i < source.length; i++) {
    if (gs1 && source[i] === '>' && source[i + 1] === '8') {
      items.push({ fnc1: true });
      i++;
    } else {
      items.push({ char: source[i] });
    }
  }
  return items;
}

/** Every character an automatic mode would print. */
export function code128AutoText(data) {
  return readAutoItems(data || '').filter(item => item.char !== undefined).map(item => item.char).join('');
}

/** Mode D retains presentation punctuation but replaces SSCC/GTIN check digits. */
export function uccEanData(data) {
  let text = String(data ?? '');
  text = text.replace(/(^|\()(00|01|02)(\)?)([\d ]+)/gu, (match, open, ai, close, body) => {
    const count = ai === '00' ? 18 : 14;
    const digits = body.replace(/ /g, '');
    if (digits.length < count) return match;
    let sum = 0;
    for (let i = 0; i < count - 1; i++) sum += Number(digits[i]) * (i % 2 === 0 ? 3 : 1);
    const check = String((10 - sum % 10) % 10);
    let index = 0;
    return open + ai + close + body.replace(/\d/g, digit => ++index === count ? check : digit);
  });
  return { bars: text.replace(/[() ]/gu, ''), text: text.replace(/>8/g, '') };
}

/** Normalize UCC Case data to 19 digits and append its mod-10 check digit. */
export function uccCaseDigits(data) {
  const digits = String(data ?? '').replace(/\D/gu, '');
  const body = digits.length >= 19 ? digits.slice(0, 19) : digits.padStart(19, '0');
  let sum = 0;
  for (let i = 0; i < body.length; i++) {
    // Weight 3 on the rightmost digit, then alternating.
    sum += Number(body[i]) * ((body.length - i) % 2 === 1 ? 3 : 1);
  }
  const check = String((10 - (sum % 10)) % 10);
  return { bars: `${body}${check}`, text: `${digits}${check}` };
}

function isDigitItem(item) {
  return Boolean(item) && item.char !== undefined && item.char >= '0' && item.char <= '9';
}

/** Length of the digit run starting at `from`. */
function digitRunLength(items, from) {
  let n = 0;
  while (isDigitItem(items[from + n])) n += 1;
  return n;
}

/** A or B, chosen by the first character that needs one: control characters need A. */
function abFor(items, from) {
  for (let i = from; i < items.length; i++) {
    const { char } = items[i];
    if (char === undefined) continue;
    if (char.charCodeAt(0) < 32) return 'A';
    if (charValue(char, 'B') >= 0) return 'B';
  }
  return 'B';
}

/**
 * Encode ^BC automatic modes. Subset C takes any run of 4+ digits, internal ones
 * included where ISO/IEC 15417 Annex B asks for 6; odd runs spend their first digit
 * in A/B. Measured on Labelary: `AB1234CD` -> B A B C 12 34 B C D.
 *
 * @param {string} data - ^FD content (GS1 modes recognize the `>8` separator)
 * @param {boolean} leadingFnc1 - prepend FNC1, which is what makes m=D/U a GS1-128
 * @returns {{ codewords: number[], text: string }} same shape as encodeCode128
 */
export function encodeCode128Auto(data, leadingFnc1 = false) {
  const items = readAutoItems(data || '', leadingFnc1);
  const leadingDigits = digitRunLength(items, 0);
  // Start C for exactly two digits or a leading run of 4+; three starts in A/B.
  let subset = (leadingDigits >= 4 || (leadingDigits === 2 && items.length === 2))
    ? 'C'
    : abFor(items, 0);

  const codewords = [START_VALUE[subset]];
  if (leadingFnc1) codewords.push(FNC1_VALUE);
  let text = '';

  for (let i = 0; i < items.length;) {
    const item = items[i];
    if (item.fnc1) {
      codewords.push(FNC1_VALUE);
      i++;
      continue;
    }
    if (subset === 'C') {
      if (isDigitItem(items[i]) && isDigitItem(items[i + 1])) {
        const pair = `${items[i].char}${items[i + 1].char}`;
        codewords.push(Number(pair));
        text += pair;
        i += 2;
        continue;
      }
      const target = abFor(items, i);
      codewords.push(LATCH_VALUE[target]);
      subset = target;
      continue;
    }

    const run = digitRunLength(items, i);
    const worthC = run >= 4;
    if (worthC) {
      if (run % 2 === 1) {
        codewords.push(charValue(item.char, subset));
        text += item.char;
        i += 1;
      }
      codewords.push(LATCH_VALUE.C);
      subset = 'C';
      continue;
    }

    const value = charValue(item.char, subset);
    if (value >= 0) {
      codewords.push(value);
      text += item.char;
      i += 1;
      continue;
    }
    // The other of A/B carries what this one cannot (lowercase in A, controls in B).
    const other = subset === 'A' ? 'B' : 'A';
    if (charValue(item.char, other) >= 0) {
      codewords.push(LATCH_VALUE[other]);
      subset = other;
      continue;
    }
    i += 1; // Encodable in neither subset — dropped, as the printer drops it.
  }

  return { codewords, text };
}

/** The codeword list as bwip-js `raw` text: one `^NNN` token per codeword. */
export function code128RawText(codewords) {
  return codewords.map(value => `^${String(value).padStart(3, '0')}`).join('');
}
