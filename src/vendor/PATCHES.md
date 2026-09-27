# Local patches to vendored bwip-js

These files (`bwip-js.mjs`, `bwipp.mjs`) are vendored from
[bwip-js](https://github.com/metafloor/bwip-js) **v4.11.2 (2026-07-01)** and are
imported directly at runtime. They carry a small number of deliberate local
modifications listed below.

**If you re-vendor / upgrade bwip-js, re-apply each patch and re-run the barcode
tests.** Each patch is marked with a `PATCHED` comment at the edit site and is
guarded by a regression test that fails if the patch is missing.

---

## 1. Micro-PDF417 numeric compaction for all-digit data

- **File:** `bwipp.mjs`, function `bwipp_micropdf417` (source ref `//#24379`)
- **Change:** in the numeric-compaction test
  `(($_.n == $_.msglen) && ($_.n >= 8))`, the threshold `8` is lowered to `1`.
- **Why:** Zebra's `^BF` (and Labelary) encode an all-digit field with **numeric
  compaction** regardless of length. Stock bwip-js only switches to numeric for a
  whole-message digit run of length ≥ 8 (otherwise text compaction), so short
  all-digit data (e.g. `12345`) produced a different bar pattern than the printer /
  Labelary — and 7 all-digit characters even overflowed the 1-column variant.
  Lowering the threshold makes any all-digit field use numeric compaction, matching
  Zebra exactly (verified against Labelary: 0 module differences for `1`, `12345`,
  `1234567`, `12345678`, and `ABCDE` is unaffected).
- **Scope:** only affects fully-numeric Micro-PDF417 fields of length 1–7 (length ≥ 8
  already used numeric). Mixed/alpha data is unchanged. The sibling `bwipp_pdf417`
  (`^B7`, source ref `//#22971`) has the same heuristic but is intentionally **not**
  patched — `^B7` was not validated against Labelary for short all-digit data.
- **Guard test:** `tests/e2e/barcode-symbology.spec.ts` →
  "Micro-PDF417 uses numeric compaction for all-digit data (vendor patch guard)".

---

## 2. Planet / POSTNET accept any digit count (≥ 1)

- **File:** `bwipp.mjs`, functions `bwipp_postnet` (source ref `//#16094`) and
  `bwipp_planet` (source ref `//#16276`)
- **Change:** the length validation `barlen != 5/9/11` (POSTNET) and
  `barlen != 11/13` (Planet) is relaxed to `barlen < 1` at both edit sites; the
  error message text is updated to match.
- **Why:** Zebra's `^BZ`/`^B5` (and Labelary) render a symbol for **any** number
  of digits — the encoder appends the mod-10 check digit and frame bars
  regardless of length (verified on Labelary: `^B5` with 1, 5, 7, and 20 digits
  all render; e.g. 5 digits → 32 bars = frame + (5 data + 1 check) × 5 + frame).
  Stock bwip-js enforces the USPS spec lengths and throws, so the canvas fell
  back to a placeholder box while the Labelary preview showed real bars. The
  encoder bodies are already length-generic; only the validation gates changed.
  (Non-digit `^FD` characters are stripped before bwip-js is called — see
  `normalizeBarcodeData` — matching Labelary, which drops them from bars and HRI.)
- **Scope:** only `postnet` and `planet` symbols with non-USPS lengths (previously
  a hard encode error). Spec-length data produces byte-identical geometry.
- **Guard test:** `tests/e2e/barcode-symbology.spec.ts` →
  "Planet Code / POSTNET render any digit count like Labelary (vendor patch guard)".

---

## 3. Explicit Zebra QR data-mode boundaries

- **File:** `bwipp.mjs`, function `bwipp_qrcode` (source ref `//#27458`)
- **Change:** add the local `zplmode` option. It accepts either one QR data mode
  (`N`, `A`, `B`, or `K`) or a comma-separated mode/byte-length sequence such as
  `N:10,A:5,B:7`, and replaces stock bwip-js's selected sequence before encoding.
- **Why:** Zebra's automatic `^BQ` input mode uses different numeric,
  alphanumeric, and byte boundaries from stock bwip-js. Although both symbols
  decode to the same payload, their modules and sometimes their selected version
  differ. The application derives Zebra's boundaries before mask selection and
  passes them through this option.
- **Scope:** the option is local and unset by default, so direct stock bwip-js QR
  calls are unchanged. The application uses it for imported/manual QR modes and
  ASCII automatic-mode data; non-ASCII automatic data keeps stock segmentation.
- **Guard test:** `tests/e2e/barcode-symbology.spec.ts` →
  "QR automatic input uses Zebra mode boundaries for mixed payloads".

## 4. Zebra composite component input and row heights

- **Files:** `bwipp.mjs` (`bwipp_gs1_cc`, `bwipp_databaromnicomposite`,
  `bwipp_upcacomposite`); `bwip-js.mjs` (`ToRaw`).
- **Change:** the opt-in `zplraw` option accepts an unbracketed secondary
  component as the GS1 general-purpose field, bypassing AI validation for that
  component. Ordinary calls retain GS1 AI processing. `ToRaw` also exposes
  `rowheights`, allowing the renderer to expand each composite row correctly.
- **Why:** `^BR` accepts `primary|secondary` with arbitrary secondary text.
  Treating the whole field as the primary loses the composite component and can
  change the primary's digits. The raw matrix mixes short component/separator
  rows with tall linear bars, so uniform row scaling cannot reproduce it.
- **Guard tests:** `tests/e2e/zebra-command-parity.spec.ts`, cases `032-br`
  and `033-br`, compare against the original Labelary references.

## 5. Data Matrix final Text triplet

- **File:** `bwipp.mjs`, `bwipp_datamatrix` (source refs `//#25240`, `//#25706`).
- **Change:** the opt-in `zpltext` option retains complete Text triplets when
  exactly one codeword remains and re-encodes the last ASCII character in that
  slot, without an explicit unlatch. This also covers a final character whose
  shift value is already part of the last triplet.
- **Why:** the Labelary reference for `{uid_barcode}` uses this ending and fits
  in 16×16 modules. Stock bwip-js backs up to an earlier character boundary,
  emits an unlatch and three ASCII characters, and grows the symbol to 18×18.
- **Scope:** only Text endings that fill the symbol with one ASCII codeword.
  Forced sizes with spare capacity retain the explicit unlatch. The option is
  off by default and enabled by the application's Data Matrix geometry path.
- **Guard test:** `tests/e2e/datamatrix-encoder.spec.ts` compares every module
  against codewords decoded from the reference, including forced-size cases.

## 6. Data Matrix two-value C40/Text ending

- **File:** `bwipp.mjs`, `bwipp_datamatrix`, just before the end-of-data backup
  (source ref `//#25706`), marked `PATCHED(zebra-zpl-dm-c40-pad)`.
- **Change:** under the same opt-in `zpltext` option, when the data ends in C40 or
  Text with exactly two values of an unfinished triplet, pad that triplet with a
  Shift 1 (value 0) and let the normal unlatch follow.
- **Why:** Zebra and Labelary finish that way (ISO/IEC 16022's two-values-remaining
  rule). Stock bwip-js backs up and re-encodes those characters in ASCII, which
  takes the same number of codewords but draws different modules (measured on
  Labelary for `ABCDEFGH`, `ABCDEFGHIJK`, `abcdefgh`, `abcdefghijk`, and the
  Colissimo label's `…MARIEDUPONT`).
- **Scope:** only endings with two leftover C40/Text values; the one-value case is
  patch 5, and full triplets are unchanged. Off unless `zpltext` is set.
- **Guard test:** `tests/e2e/datamatrix-encoder.spec.ts` →
  "Data Matrix pads a two-value C40/Text ending with Shift 1 (vendor patch guard)".

## 7. Data Matrix look-ahead after four characters

- **File:** `bwipp.mjs`, `bwipp_datamatrix` `lookup` (source ref `//#25526`), marked
  `PATCHED(zebra-zpl-dm-lookahead)`.
- **Change:** under `zpltext`, the in-data mode decision runs once four characters
  have been processed (`k >= 3`) instead of five (`k >= 4`).
- **Why:** ISO/IEC 16022 Annex P decides after "at least four data characters";
  Zebra follows that, and stock bwipp's extra character makes it latch C40/Text
  earlier than the printer. A port of the look-ahead run over 22 strings measured
  on Labelary fixes three (two real shipping payloads and `x|ABCDEFGH`) and breaks
  none; the Example11 and posteit Data Matrix symbols now match codeword for codeword.
- **Scope:** every Data Matrix drawn by the application (the geometry path sets
  `zpltext`); stock calls are unchanged.
- **Guard test:** `tests/e2e/datamatrix-encoder.spec.ts` →
  "Data Matrix latches C40 where Zebra does (vendor patch guard)". End-of-data
  decisions still differ in places (e.g. `A|Somecorp`: Zebra latches Text one
  character later); no single cost rule fitted all 22 measured strings.
