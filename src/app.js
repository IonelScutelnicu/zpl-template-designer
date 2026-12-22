// Application imports
import { CanvasRenderer } from './canvas-renderer.js';
import { InteractionHandler } from './interaction-handler.js';
import { BUILTIN_FONTS, DEFAULT_FONT_ID, DEFAULT_FONT_HEIGHT } from './config/constants.js';
import { AppState } from './state/AppState.js';
import { ElementService } from './services/ElementService.js';
import { AlignmentService } from './services/AlignmentService.js';
import { SerializationService } from './services/SerializationService.js';
import { ZPLGenerator } from './services/ZPLGenerator.js';
import { TemplateManager } from './services/TemplateManager.js';
import { PropertiesPanelRenderer } from './ui/PropertiesPanelRenderer.js';
import { ElementsListRenderer } from './ui/ElementsListRenderer.js';
import { HistoryPanel } from './ui/HistoryPanel.js';
import { PreviewDataPanel } from './ui/PreviewDataPanel.js';
import { CustomFontsManager } from './ui/CustomFontsManager.js';
import { StoredGraphicsManager } from './ui/StoredGraphicsManager.js';
import { attachFontPicker, ensureSpecimenFaces, fontPickerHtml } from './ui/FontPicker.js';
import { MAX_CUSTOM_FONT_BYTES, buildFontDownloadPreamble, bytesToBase64, fontPreambleSignature, formatFontDownload, isTrueTypeFont, nextCustomFontId, normalizeCustomFontSources, normalizePrinterFontPath, sanitizePrinterFontPath, sha256Hex } from './utils/customFonts.js';
import { ensureCustomFontLoaded } from './utils/fontLoader.js';
import { buildGraphicDownloadPreamble, clampMagnification, effectiveMagnification, findGraphic, formatGraphicDownload, graphicPreambleSignature, graphicSourceDataUrl, graphicSourceFromBitmap, graphicBitmap, normalizeGraphicPath, sanitizeGraphicPath, syncRecallGraphics } from './utils/storedGraphics.js';
import { PropertyListenersManager } from './ui/PropertyListenersManager.js';
import { TooltipManager } from './ui/TooltipManager.js';
import { WarningParser } from './services/WarningParser.js';
import { WarningsPanelRenderer } from './ui/WarningsPanelRenderer.js';
import { highlightZPL } from './utils/zpl-highlighter.js';
import { ZPLParser } from './services/ZPLParser.js';
import { UrlShareService } from './services/UrlShareService.js';
import { SmartGuideService } from './services/SmartGuideService.js';
import { ContextMenu } from './ui/ContextMenu.js';
import { OnboardingWalkthrough } from './ui/OnboardingWalkthrough.js';
import { WorkspaceController } from './ui/WorkspaceController.js';
import { ConfirmModal } from './ui/ConfirmModal.js';
import { DensityRescaleModal } from './ui/DensityRescaleModal.js';
import { analyzeRescale, applyRescale } from './services/DensityRescaleService.js';
import { imageToBitmap, resampleBitmap, rotateBitmap } from './utils/graphicField.js';
import { loadImage } from './utils/loadImage.js';
import { escapeHtml, autoGrowTextarea } from './utils/dom-helpers.js';
import { createTemplate, loadTemplate, updateTemplate } from './services/DriveFiles.js';
import * as driveAuth from './services/DriveAuth.js';
import { isConfigured as isDriveConfigured } from './config/drive-config.js';
import { getCurrentView } from './router.js';
import { normalizeElementFontSize, getBitmapFontAllowedSizes, snapRequestedToAllowed, enforceFontMinSize } from './utils/zplFontSnap.js';
import { fontSizeSelectHtml } from './ui/fontSizeSelect.js';
import { SYMBOLOGY_META, resolveSymbology } from './utils/barcodeGeometry.js';
import { isEmbedMode, initEmbedBridge } from './services/EmbedBridge.js';
import { isLocalDraftEnabled, saveLocalDraft, readLocalDraft, clearLocalDraft } from './services/LocalDraftService.js';

// Initialize centralized state management
const state = new AppState();

// Initialize services
const serializationService = new SerializationService();
const alignmentService = new AlignmentService();
const zplGenerator = new ZPLGenerator();
const templateManager = new TemplateManager(serializationService);
const zplParser = new ZPLParser();
const urlShareService = new UrlShareService(serializationService);
const smartGuideService = new SmartGuideService();
let elementService; // Initialized after pushHistory is defined
let currentTemplateMetadata = null;

// Drive document state — tracks the editor's relationship with Drive.
const driveDoc = {
  fileId: null,        // null = unsaved
  folderId: null,
  dirty: false,
  saving: false,
  lastSavedAt: null,
  driveMode: false, // 'create' = Save As, 'update' = Rename/edit existing, false = Export JSON
};

// Guards against repeat Drive fetches when the user re-enters the editor view
// with the same ?drive=<id> still in the URL.
let lastLoadedDriveId = null;

function rehydrateFromHandoff() {
  // sessionStorage throws in sandboxed iframes without allow-same-origin.
  let galleryTemplateJson = null;
  try {
    galleryTemplateJson = sessionStorage.getItem('gallery_template');
  } catch { }
  if (galleryTemplateJson) {
    sessionStorage.removeItem('gallery_template');
    try {
      const galleryTemplate = JSON.parse(galleryTemplateJson);
      if (galleryTemplate.elements && galleryTemplate.labelSettings) {
        importTemplate(galleryTemplate);
      }
      if (galleryTemplate.driveFileId) {
        driveDoc.fileId = galleryTemplate.driveFileId;
        driveDoc.folderId = galleryTemplate.driveFolderId || null;
        lastLoadedDriveId = galleryTemplate.driveFileId;
        markClean();
        syncEditorUrlForDrive();
        updateDriveSaveBtnState();
      } else {
        // Public/duplicated gallery template carries no Drive file. Detach from
        // any Drive file left open from a previous edit so Save creates a new
        // file instead of overwriting the unrelated one we last had open.
        resetDriveDoc();
      }
    } catch (err) {
      console.warn('Failed to load gallery template:', err);
    }
    return;
  }

  // No sessionStorage payload — fall back to URL ?drive=<id>. Drive is
  // unavailable in embed mode (OAuth won't run in cross-origin iframes).
  const urlParams = new URLSearchParams(window.location.search);
  const driveId = urlParams.get('drive');
  if (driveId && !isEmbedMode() && driveId !== lastLoadedDriveId && driveAuth.isConnected()) {
    lastLoadedDriveId = driveId;
    loadTemplate(driveId).then(({ json, meta }) => {
      const template = {
        metadata: json.metadata || { name: (meta.name || '').replace(/\.json$/i, '') },
        elements: json.elements || [],
        labelSettings: json.labelSettings || {},
      };
      importTemplate(template);
      driveDoc.fileId = meta.id;
      driveDoc.folderId = (meta.parents && meta.parents[0]) || null;
      markClean();
      updateDriveSaveBtnState();
    }).catch((err) => {
      console.warn('Failed to load Drive template by URL:', err);
      showToast('Couldn\'t load template from Drive: ' + (err.message || ''), 'error');
    });
  }
}

// Localhost-only debug aid: bring back the label that was open before the
// refresh. Skipped whenever another load path owns this boot — a gallery
// handoff, ?drive=<id>, a share URL or an embed host all supply their own
// template and must win over the draft.
function restoreLocalDraft() {
  const json = readLocalDraft();
  if (!json) return;
  if (isEmbedMode()) return;
  if (new URLSearchParams(window.location.search).has('drive')) return;
  if (urlShareService.getTemplateFromUrl()) return;
  try {
    if (sessionStorage.getItem('gallery_template')) return;
  } catch { }

  const template = serializationService.importTemplate(json);
  if (!template) {
    clearLocalDraft();
    return;
  }
  importTemplate(template, { historyLabel: 'Restored local draft' });
}

// Snapshot of the open label in the shape importTemplate() expects.
function localDraftTemplate() {
  const template = serializationService.serializeAppState(state.elements, state.labelSettings);
  if (currentTemplateMetadata) template.metadata = currentTemplateMetadata;
  return template;
}

// Single-slot registry for outside-click listeners attached to `document`.
// Re-renders bind to a slot via bindOutsideClick(slot, fn); the previous
// listener under that slot is removed first so handlers never stack up.
const outsideClickHandlers = {};
function bindOutsideClick(slot, handler) {
  if (outsideClickHandlers[slot]) {
    document.removeEventListener('click', outsideClickHandlers[slot]);
  }
  outsideClickHandlers[slot] = handler;
  document.addEventListener('click', handler);
}
function unbindOutsideClick(slot) {
  if (outsideClickHandlers[slot]) {
    document.removeEventListener('click', outsideClickHandlers[slot]);
    delete outsideClickHandlers[slot];
  }
}

// Initialize UI renderers (getSectionState will be available later)
let propertiesPanelRenderer;
const elementsListRenderer = new ElementsListRenderer();
const warningParser = new WarningParser();
const warningsPanelRenderer = new WarningsPanelRenderer(
  (id) => state.elements.find(el => String(el.id) === String(id)) || null
);

// Export state for use in other modules
export { state };

// Label dimension unit preference (display/entry only — state stays mm)
const LABEL_UNIT_KEY = 'zebra-label-unit';
let labelUnit = 'mm';
try {
  if (localStorage.getItem(LABEL_UNIT_KEY) === 'in') labelUnit = 'in';
} catch {
  // localStorage unavailable — keep mm default
}

// Section State Management with localStorage
const SECTION_STATE_KEY = 'zebra-sections-state';

function getSectionState(elementType, sectionTitle) {
  try {
    const stored = localStorage.getItem(SECTION_STATE_KEY);
    if (!stored) return true; // Default to expanded

    const state = JSON.parse(stored);
    if (state[elementType] && typeof state[elementType][sectionTitle] === 'boolean') {
      return state[elementType][sectionTitle];
    }
    return true; // Default to expanded if not found
  } catch (error) {
    console.warn('Failed to read section state from localStorage:', error);
    return true; // Default to expanded on error
  }
}

function setSectionState(elementType, sectionTitle, isOpen) {
  try {
    const stored = localStorage.getItem(SECTION_STATE_KEY);
    const state = stored ? JSON.parse(stored) : {};

    if (!state[elementType]) {
      state[elementType] = {};
    }

    state[elementType][sectionTitle] = isOpen;
    localStorage.setItem(SECTION_STATE_KEY, JSON.stringify(state));
  } catch (error) {
    console.warn('Failed to save section state to localStorage:', error);
  }
}

// Initialize properties panel renderer (after helper functions are defined)
propertiesPanelRenderer = new PropertiesPanelRenderer(() => state.labelSettings, getSectionState);

// Initialize UI renderers (will be fully initialized after DOM elements are loaded)
let historyPanelUI;
let previewDataPanel;
let customFontsManager;
let storedGraphicsManager;
// Font ID the shared TTF picker is attaching a preview font to, or null when it
// is being used to upload a brand new font.
let attachFontTargetId = null;
let attachGraphicTargetPath = null;
let confirmModal;
let propertyListenersManager;
let workspace;

// DOM Elements
const addTextBlockBtn = document.getElementById("add-textblock-btn");
const addTextBtn = document.getElementById("add-text-btn");
const addBarcodeBtn = document.getElementById("add-barcode-btn");
const addQRCodeBtn = document.getElementById("add-qrcode-btn");
const addBoxBtn = document.getElementById("add-box-btn");
const addFieldBlockBtn = document.getElementById("add-fieldblock-btn");
const addLineBtn = document.getElementById("add-line-btn");
const addDiagonalLineBtn = document.getElementById("add-diagonalline-btn");
const addGraphicSymbolBtn = document.getElementById("add-graphicsymbol-btn");
const addCircleBtn = document.getElementById("add-circle-btn");
const addGraphicBtn = document.getElementById("add-graphic-btn");
const addGraphicFileInput = document.getElementById("add-graphic-file-input");
const addRawBtn = document.getElementById("add-raw-btn");
const undoBtn = document.getElementById("undo-btn");
const redoBtn = document.getElementById("redo-btn");
const historyToggleBtn = document.getElementById("history-toggle-btn");
const historyPanel = document.getElementById("history-panel");
const historyCloseBtn = document.getElementById("history-close-btn");
const historyList = document.getElementById("history-list");
const historyClearBtn = document.getElementById("history-clear-btn");
const elementsList = document.getElementById("elements-list");
const propertiesPanel = document.getElementById("properties-panel");
const zplOutputHighlight = document.getElementById("zpl-output-highlight");
const zplOutputRaw = document.getElementById("zpl-output-raw");
const copyBtn = document.getElementById("copy-btn");
const copyBtnLabel = document.getElementById("copy-btn-label");
const exportBtn = document.getElementById("export-btn");
const exportGalleryBtn = document.getElementById("export-gallery-btn");
const exportGalleryModal = document.getElementById("export-gallery-modal");
const exportGalleryCloseBtn = document.getElementById("export-gallery-close-btn");
const exportGalleryCancelBtn = document.getElementById("export-gallery-cancel-btn");
const exportGalleryConfirmBtn = document.getElementById("export-gallery-confirm-btn");
const newTemplateBtn = document.getElementById("new-template-btn");
const importBtn = document.getElementById("import-btn");
const importFile = document.getElementById("import-file");
const downloadZplBtn = document.getElementById("download-zpl-btn");
const openZplBtn = document.getElementById("open-zpl-btn");
const openZplFile = document.getElementById("open-zpl-file");
const shareBtn = document.getElementById("share-btn");
const shareBtnLabel = document.getElementById("share-btn-label");
const zplMoreBtn = document.getElementById("zpl-more-btn");
const zplMoreMenu = document.getElementById("zpl-more-menu");
const copyZplMenu = document.getElementById("copy-zpl-menu");
const shareMenu = document.getElementById("share-menu");
const importZPLBtn = document.getElementById("import-zpl-btn");
const openLabelaryBtn = document.getElementById("open-labelary-btn");
const zplImportModal = document.getElementById("zpl-import-modal");
const zplImportInput = document.getElementById("zpl-import-input");
const zplImportWarnings = document.getElementById("zpl-import-warnings");
const zplImportWarningsList = document.getElementById("zpl-import-warnings-list");
const zplImportCloseBtn = document.getElementById("zpl-import-close-btn");
const zplImportCancelBtn = document.getElementById("zpl-import-cancel-btn");
const zplImportConfirmBtn = document.getElementById("zpl-import-confirm-btn");
const labelWidth = document.getElementById("label-width");
const labelHeight = document.getElementById("label-height");
const labelWidthLabel = document.getElementById("label-width-label");
const labelHeightLabel = document.getElementById("label-height-label");
const labelUnitMmBtn = document.getElementById("label-unit-mm");
const labelUnitInBtn = document.getElementById("label-unit-in");
const labelDpmm = document.getElementById("label-dpmm");
const homeX = document.getElementById("home-x");
const homeY = document.getElementById("home-y");
const labelTop = document.getElementById("label-top");
const labelShift = document.getElementById("label-shift");
const orientationButtons = document.querySelectorAll('[data-orientation]');
const mirrorButtons = document.querySelectorAll('[data-mirror]');

const setOrientationActive = (value) => {
  orientationButtons.forEach(btn => {
    const isActive = btn.getAttribute('data-orientation') === value;
    btn.className = `px-3 py-1 text-xs rounded transition-colors ${isActive ? 'bg-white text-blue-600 shadow' : 'text-slate-500 hover:bg-slate-200'}`;
    btn.setAttribute('aria-pressed', String(isActive));
  });
};

const setMirrorActive = (value) => {
  mirrorButtons.forEach(btn => {
    const isActive = btn.getAttribute('data-mirror') === value;
    btn.className = `px-3 py-1 text-xs rounded transition-colors ${isActive ? 'bg-white text-blue-600 shadow' : 'text-slate-500 hover:bg-slate-200'}`;
    btn.setAttribute('aria-pressed', String(isActive));
  });
};
const mediaTrackingButtons = document.querySelectorAll('[data-media-tracking]');
const setMediaTrackingActive = (value) => {
  mediaTrackingButtons.forEach(btn => {
    const isActive = btn.getAttribute('data-media-tracking') === value;
    btn.className = `flex flex-col items-center gap-2 rounded-lg p-3 transition-colors ${isActive ? 'border-2 border-blue-500 bg-blue-50 text-blue-600' : 'border border-slate-200 bg-white text-slate-700 hover:border-slate-300'}`;
    btn.setAttribute('aria-pressed', String(isActive));
  });
};
const mediaTypeButtons = document.querySelectorAll('[data-media-type]');
const setMediaTypeActive = (value) => {
  mediaTypeButtons.forEach(btn => {
    const isActive = btn.getAttribute('data-media-type') === value;
    btn.className = `flex flex-col items-center gap-2 rounded-lg p-3 transition-colors ${isActive ? 'border-2 border-blue-500 bg-blue-50 text-blue-600' : 'border border-slate-200 bg-white text-slate-700 hover:border-slate-300'}`;
    btn.setAttribute('aria-pressed', String(isActive));
  });
};
const mediaDarkness = document.getElementById("media-darkness");
const printSpeed = document.getElementById("print-speed");
const slewSpeed = document.getElementById("slew-speed");
const backfeedSpeed = document.getElementById("backfeed-speed");
const printQuantity = document.getElementById("print-quantity");
const pauseCount = document.getElementById("pause-count");
const replicatesInput = document.getElementById("replicates");
const printQuantityPlaceholder = document.getElementById("print-quantity-placeholder");
const fontId = document.getElementById("font-id");
const defaultFontSizeControls = document.getElementById("default-font-size-controls");
const fontPicker = document.getElementById("font-picker");
const newFontId = document.getElementById("new-font-id");
const newFontFile = document.getElementById("new-font-file");
const addCustomFontBtn = document.getElementById("add-custom-font-btn");
const customFontsList = document.getElementById("custom-fonts-list");
const customFontUpload = document.getElementById("custom-font-upload");
const uploadCustomFontBtn = document.getElementById("upload-custom-font-btn");
const customFontError = document.getElementById("custom-font-error");
const storedGraphicsList = document.getElementById("stored-graphics-list");
const storedGraphicUpload = document.getElementById("stored-graphic-upload");
const uploadStoredGraphicBtn = document.getElementById("upload-stored-graphic-btn");
const addStoredGraphicBtn = document.getElementById("add-stored-graphic-btn");
const newGraphicPath = document.getElementById("new-graphic-path");
const storedGraphicError = document.getElementById("stored-graphic-error");
const previewImage = document.getElementById("preview-image");
const previewBacking = document.getElementById("preview-backing");
const previewError = document.getElementById("preview-error");
const previewErrorRetryBtn = document.getElementById("preview-error-retry");
const previewErrorBackBtn = document.getElementById("preview-error-back");
const previewPlaceholder = document.getElementById("preview-placeholder");
const refreshPreviewIcon = document.getElementById("refresh-preview-icon");
const renderingIsland = document.getElementById("preview-rendering-island");
const warningsPanel = document.getElementById("warnings-panel");
const warningsList = document.getElementById("warnings-list");
const warningsCount = document.getElementById("warnings-count");
const modeCanvasBtn = document.getElementById("mode-canvas-btn");
const modeOverlayBtn = document.getElementById("mode-overlay-btn");
const modeApiBtn = document.getElementById("mode-api-btn");
const overlayOpacityControl = document.getElementById("overlay-opacity-control");
const overlayOpacitySlider = document.getElementById("overlay-opacity-slider");
const overlayOpacityValueLabel = document.getElementById("overlay-opacity-value");
const labelCanvas = document.getElementById("label-canvas");
const apiPreviewContainer = document.getElementById("api-preview-container");
const previewContainer = document.getElementById("preview-container");
const previewViewport = document.getElementById("preview-viewport");
const previewStage = document.getElementById("preview-stage");
const marqueeOverlay = document.getElementById("marquee-overlay");
const zoomControls = document.getElementById("zoom-controls");
const zoomLevelBtn = document.getElementById("zoom-level-btn");
const zoomLevelLabel = document.getElementById("zoom-level-label");
const zoomInBtn = document.getElementById("zoom-in-btn");
const zoomOutBtn = document.getElementById("zoom-out-btn");
const zoomPresetsMenu = document.getElementById("zoom-presets-menu");
const rotateViewBtn = document.getElementById("rotate-view-btn");
const viewRotationLabel = document.getElementById("view-rotation-label");

// Canvas and interaction state
let canvasRenderer = null;
let interactionHandler = null;
let contextMenu = null;
let lastContextMenuLabelPosition = null;
let previewMode = 'canvas'; // 'canvas', 'overlay', or 'api'

// ============================================================
// Viewport: zoom + pan
// ============================================================

// Single zoom/pan applied to all 3 preview modes. `zoom` is the ratio of
// screen pixels to label dots; `panX/Y` is the translation in screen pixels
// applied on top of the centered viewport. `isAtFit` is sticky: while true,
// zoom auto-recomputes to fit on label/container resize; any explicit zoom
// interaction clears it until the user picks Fit again.
const ZOOM_MIN = 0.1;
const ZOOM_MAX = 8;
const ZOOM_PRESETS = [0.1, 0.25, 0.5, 0.75, 1, 1.5, 2, 4, 8];
let zoom = 1;
let panX = 0;
let panY = 0;
let isAtFit = true;
// Edges covered by floating panels. Fit centres the label in what is left. Held
// while the user has their own zoom/pan, so opening a panel doesn't move it.
let canvasInsets = { left: 0, right: 0, top: 0, bottom: 0 };
// Canvas rotation: a view-only quarter-turn of the preview stage, so a label
// whose content reads sideways can be worked on upright. Deliberately kept out
// of AppState.labelSettings — serialize() copies that wholesale into every
// history entry and export, so living here is what guarantees rotation never
// reaches the ZPL, templates, undo, share links, or the Drive dirty flag.
// Distinct from Print Orientation (^PO), which does affect output.
let viewRotation = 0; // 0 | 90 | 180 | 270, clockwise-positive
let isSpacePressed = false;
let isPanning = false;
let panStartClientX = 0;
let panStartClientY = 0;
let panStartPanX = 0;
let panStartPanY = 0;
let viewportResizeObserver = null;
let canvasPreviewFrame = null;

// Initialize function
export function initApp() {
  // Initialize tooltip manager
  new TooltipManager().init();

  // Initialize confirmation modal
  confirmModal = new ConfirmModal();
  const densityRescaleModal = new DensityRescaleModal();

  // Start a fresh blank label. Confirms first when there's work to lose
  // (any elements, or an in-progress Drive doc), then resets to the boot
  // state and detaches from any open Drive file.
  const startNewTemplate = async () => {
    if (state.elements.length > 0 || driveDoc.dirty) {
      const ok = await confirmModal.show(
        "Discard the current label and start a new one? This can't be undone."
      );
      if (!ok) return;
    }
    const blank = {
      elements: [],
      labelSettings: new AppState().labelSettings,
      metadata: null,
    };
    importTemplate(blank, { historyLabel: "New template", historyKind: "new" });
    resetDriveDoc();
  };

  // Initialize workspace controller (floating panels + icon rail)
  workspace = new WorkspaceController({ onLayoutChange: onPanelLayoutChange });
  workspace.init();

  // Initialize canvas renderer
  canvasRenderer = new CanvasRenderer('label-canvas');

  // Initialize history panel UI
  historyPanelUI = new HistoryPanel(
    { panel: historyPanel, list: historyList },
    (index) => {
      if (index === state.getHistoryIndex()) return;
      state.setHistoryIndex(index);
      const historyEntries = state.getHistoryEntries();
      applyAppState(historyEntries[state.getHistoryIndex()].state);
    }
  );

  // Initialize the Preview Data panel
  previewDataPanel = new PreviewDataPanel(
    document.getElementById('preview-data-panel'),
    (previewData) => applyPreviewData(previewData)
  );
  // Render once up front: every other call site is an element or settings change,
  // so an empty label would otherwise show a blank panel with no way to add a
  // placeholder by hand.
  renderPreviewDataPanel();

  // Initialize custom fonts manager
  customFontsManager = new CustomFontsManager(
    {
      newFontId,
      newFontFile,
      list: customFontsList,
      error: customFontError,
      fontDropdown: fontId
    },
    BUILTIN_FONTS,
    {
      onRemove: (fontId) => removeCustomFont(fontId),
      onUpdateFile: (fontId, newFile) => updateCustomFontFile(fontId, newFile),
      onExport: (fontId) => exportCustomFontInstall(fontId),
      onAttach: (fontId) => { attachFontTargetId = fontId; customFontUpload.click(); },
      onRender: () => renderCustomFonts()
    }
  );
  storedGraphicsManager = new StoredGraphicsManager(
    { list: storedGraphicsList, error: storedGraphicError },
    {
      onRemove: (path) => removeStoredGraphic(path),
      onRename: (fromPath, toPath) => renameStoredGraphic(fromPath, toPath),
      onExport: (path) => exportStoredGraphicInstall(path),
      onPlace: (path) => placeStoredGraphic(path),
      onAttach: (path) => { attachGraphicTargetPath = path; storedGraphicUpload.click(); },
      onRender: () => renderStoredGraphics()
    }
  );
  uploadStoredGraphicBtn.addEventListener('click', () => {
    attachGraphicTargetPath = null; // a cancelled attach must not capture the next upload
    storedGraphicUpload.click();
  });
  storedGraphicUpload.addEventListener('change', async () => {
    const file = storedGraphicUpload.files?.[0];
    const targetPath = attachGraphicTargetPath;
    attachGraphicTargetPath = null;
    storedGraphicUpload.value = '';
    if (!file) return;
    if (targetPath) await attachStoredGraphicImage(targetPath, file);
    else await uploadStoredGraphic(file);
  });
  addStoredGraphicBtn.addEventListener('click', addReferenceGraphic);
  // Render once up front for the same reason Preview Data does: every other
  // call site is a store change, so an empty label would show raw markup.
  renderStoredGraphics();

  uploadCustomFontBtn.addEventListener('click', () => {
    attachFontTargetId = null; // a cancelled attach must not capture the next upload
    customFontUpload.click();
  });
  customFontUpload.addEventListener('change', async () => {
    const file = customFontUpload.files?.[0];
    const targetId = attachFontTargetId;
    attachFontTargetId = null;
    customFontUpload.value = '';
    if (!file) return;
    if (targetId) await attachPreviewFont(targetId, file);
    else await uploadCustomFont(file);
  });

  // Initialize property listeners manager
  propertyListenersManager = new PropertyListenersManager({
    onPropertyChange: (element) => {
      updateZPLOutput();
      updateElementsList();
      renderCanvasPreview();
      updateZplDocLink();
      scheduleHistoryCommit(`element-${element.id}`, `Updated ${element.type} properties`, {
        kind: "edit",
        detail: element.getDisplayName()
      });
    },
    // Preview values are label-wide, so this deliberately skips
    // renderPropertiesPanel() — a rebuild would steal focus on every keystroke.
    onPreviewValueChange: (name, value) => {
      applyPreviewData({ ...state.labelSettings.previewData, [name]: value });
    },
    onRevealPreviewData: () => revealPreviewDataPanel(),
    onContentPlaceholdersChanged: (element) => {
      const host = document.getElementById("prop-content-placeholders");
      if (!host) return;
      host.innerHTML = propertiesPanelRenderer.renderContentPlaceholders(element);
      for (const field of host.querySelectorAll("[data-content-placeholder]")) autoGrowTextarea(field);
    },
    getPlaceholderNames: () => PreviewDataPanel.known(state.elements, state.labelSettings),
    getPreviewData: () => state.labelSettings.previewData || {},
    // Defining from the insert menu seeds an empty value; the placeholder still
    // shows up in Preview Data, ready for a sample.
    onDefinePlaceholder: (name) => {
      applyPreviewData({ ...state.labelSettings.previewData, [name]: '' });
    },
    onAlignmentAction: (action, element) => {
      applyAlignmentAction(action, element);
      updateZPLOutput();
      updateElementsList();
      renderCanvasPreview();
      renderPropertiesPanel();
      scheduleHistoryCommit(`element-${element.id}`, `Aligned ${element.type}`, {
        kind: "align",
        detail: element.getDisplayName()
      });
    },
    onSectionToggle: (elementType, sectionTitle, isOpen) => {
      setSectionState(elementType, sectionTitle, isOpen);
    },
    onGraphicReencode: (element, opts) => {
      reencodeGraphicElement(element, opts);
    },
    onGraphicReplace: (element) => {
      pendingGraphicReplaceId = String(element.id);
      addGraphicFileInput.click();
    },
    onRecallGraphicChange: (element, { rerenderPanel = true } = {}) => {
      onGraphicElementUpdated(element, { rerenderPanel });
      if (!rerenderPanel) {
        const caption = document.getElementById('prop-graphic-size-caption');
        if (caption) caption.textContent = propertiesPanelRenderer.recallGraphicSizeCaption(element);
      }
    },
    onGraphicToStorage: (element) => moveGraphicToStorage(element),
    onGraphicInline: (element) => inlineStoredGraphic(element),
    onRevealGraphicsPanel: (path) => revealGraphicsPanel(path),
    onRerenderProperties: () => renderPropertiesPanel(),
    getLabelSettings: () => state.labelSettings
  });

  // Initialize element service with callbacks
  elementService = new ElementService(state, {
    onElementsChanged: () => {
      interactionHandler.updateElements(state.elements);
      updateElementsList();
      renderPropertiesPanel();
      updateZPLOutput();
      renderCanvasPreview();
      updateCopyExportUI();
    },
    onPushHistory: (label, options) => pushHistory(label, options)
  });

  // Initialize interaction handler
  interactionHandler = new InteractionHandler(canvasRenderer, state.elements, state.labelSettings, {
    onElementSelected: (element) => {
      state.setSelectedElement(element);
      updateElementsList();
      renderPropertiesPanel();
      renderCanvasPreview();
    },
    onElementEditContent: (element) => {
      if (!state.selectedElement || state.selectedElement.id !== element.id) {
        state.setSelectedElement(element);
        updateElementsList();
        renderPropertiesPanel();
        renderCanvasPreview();
      }
      const contentInput = document.getElementById('prop-content');
      if (contentInput) {
        contentInput.focus();
        contentInput.select();
      }
    },
    onElementDragging: (element) => {
      scheduleCanvasPreviewRender();
      // Update properties panel X/Y inputs if properties panel is showing this element
      if (state.selectedElement && state.selectedElement.id === element.id) {
        const propX = document.getElementById('prop-x');
        const propY = document.getElementById('prop-y');
        if (propX) propX.value = element.x;
        if (propY) propY.value = element.y;

        // Update size properties if they exist (for resizing)
        if (element.type === 'FIELDBLOCK') {
          const propBlockWidth = document.getElementById('prop-block-width');
          const propMaxLines = document.getElementById('prop-max-lines');
          if (propBlockWidth) propBlockWidth.value = element.blockWidth;
          if (propMaxLines) propMaxLines.value = element.maxLines;
        } else if (element.type === 'BOX') {
          const propWidth = document.getElementById('prop-width');
          const propHeight = document.getElementById('prop-height');
          if (propWidth) propWidth.value = element.width;
          if (propHeight) propHeight.value = element.height;
        } else if (element.type === 'BARCODE') {
          const propWidth = document.getElementById('prop-width');
          const propHeight = document.getElementById('prop-height');
          if (propWidth) propWidth.value = element.width;
          if (propHeight) propHeight.value = element.height;
        } else if (element.type === 'TEXT') {
          const propFontSize = document.getElementById('prop-font-size');
          const propFontWidth = document.getElementById('prop-font-width');
          if (propFontSize) propFontSize.value = element.fontSize === 0 ? "" : element.fontSize;
          if (propFontWidth) propFontWidth.value = element.fontWidth === 0 ? "" : element.fontWidth;
        }
      }
    },
    onElementDragEnd: (element) => {
      // Finalize drag - update ZPL output
      updateZPLOutput();
      renderCanvasPreview();
      renderPropertiesPanel();
      finalizeTransformSession(element);
      // GRAPHIC needs an async re-rasterize after corner-handle resize so the
      // emitted bitmap matches the new dot dimensions.
      if (element && element.type === 'GRAPHIC' && element.isEditable && element.isEditable() && element._needsReencode) {
        element._needsReencode = false;
        reencodeGraphicElement(element, { widthDots: element.widthDots, heightDots: element.heightDots });
      }
    },
    onElementMoved: () => {
      // Keyboard nudge - update everything
      updateZPLOutput();
      renderCanvasPreview();
      renderPropertiesPanel();
    },
    onElementDeleted: (element) => {
      if (element.locked) return;
      if (previewMode !== 'api') {
        const idStr = String(element.id);
        deleteElement(idStr);
      }
    },
    onElementTransformStart: (element, mode) => {
      startTransformSession(element, mode);
    },
    onElementTransformCancel: (element) => {
      cancelTransformSession(element);
    },
    onKeyboardMoveStart: (element) => {
      startKeyboardMoveSession(element);
    },
    onKeyboardMoveEnd: (element) => {
      endKeyboardMoveSession(element);
    },
    // ===== Multi-select callbacks =====
    onSelectionChanged: (elements) => {
      state.setSelection(elements);
      updateElementsList();
      renderPropertiesPanel();
      renderCanvasPreview();
    },
    toggleSelection: (element) => {
      state.toggleSelection(element);
      updateElementsList();
      renderPropertiesPanel();
      renderCanvasPreview();
    },
    onSelectAll: () => {
      state.selectAll();
      updateElementsList();
      renderPropertiesPanel();
      renderCanvasPreview();
    },
    getSelectedElements: () => state.getSelectedElements(),
    onMarqueeUpdate: (clientRect) => {
      setMarqueeOverlay(clientRect);
    },
    onMarqueeSelect: (elements, clientRect) => {
      // Live update during marquee drag: selection + canvas only (panels are
      // refreshed once on release via onSelectionChanged).
      state.setSelection(elements);
      setMarqueeOverlay(clientRect);
      scheduleCanvasPreviewRender();
    },
    onElementsDragging: () => {
      scheduleCanvasPreviewRender();
    },
    onGroupTransformStart: (elements) => startGroupTransformSession(elements),
    onElementsDragEnd: (elements) => {
      updateZPLOutput();
      renderCanvasPreview();
      renderPropertiesPanel();
      finalizeGroupTransformSession(elements);
    },
    onGroupTransformCancel: (elements) => cancelGroupTransformSession(elements),
    onElementsMoved: () => {
      updateZPLOutput();
      renderCanvasPreview();
      renderPropertiesPanel();
    },
    onGroupMoveStart: (elements) => startGroupTransformSession(elements),
    onGroupMoveEnd: (elements) => finalizeGroupTransformSession(elements),
    onElementsDeleted: (elements) => {
      if (previewMode === 'api') return;
      elementService.deleteElements(elements.map(el => el.id));
    },
    onUndo: () => undo(),
    onRedo: () => redo(),
    onNewTemplate: () => startNewTemplate(),
    getSelectedElement: () => state.selectedElement,  // Read from state
    serializeElement: (element) => serializeElement(element),
    pasteElement: (data) => pasteElementFromData(data),
    onContextMenu: (clientX, clientY, labelPosition, element) => {
      if (previewMode !== 'api') {
        lastContextMenuLabelPosition = labelPosition;
        contextMenu.show(clientX, clientY, element);
      }
    }
  });

  // Wire up smart guide service
  interactionHandler.smartGuideService = smartGuideService;

  const runContextMenuAlignment = (action, element, historyLabel) => {
    applyAlignmentAction(action, element);
    updateZPLOutput();
    updateElementsList();
    renderCanvasPreview();
    renderPropertiesPanel();
    scheduleHistoryCommit(`element-${element.id}`, historyLabel, {
      kind: 'align',
      detail: element.getDisplayName()
    });
  };

  // Initialize context menu
  contextMenu = new ContextMenu(document.getElementById('preview-container'), {
    getSelectedElement: () => state.selectedElement,
    getSelectedElements: () => state.getSelectedElements(),
    onGroupAlign: (action) => runGroupAlignment(action),
    onGroupAlignLabel: (action) => runGroupAlignToLabel(action),
    onGroupMatchSize: (dimension) => runGroupMatchSize(dimension),
    onGroupDistribute: (axis) => runGroupDistribute(axis),
    onGroupDelete: (elements) => {
      if (previewMode === 'api') return;
      elementService.deleteElements(elements.map(el => el.id));
    },
    getClipboardData: () => interactionHandler.clipboardData,
    getElements: () => state.elements,
    closeOtherMenus: () => closeZPLMoreMenu(),
    onCopy: (element) => {
      interactionHandler.clipboardData = serializeElement(element);
    },
    onPaste: () => {
      if (interactionHandler.clipboardData) {
        pasteElementFromData(interactionHandler.clipboardData, lastContextMenuLabelPosition);
      }
    },
    onDuplicate: (element) => {
      const data = serializeElement(element);
      if (data) {
        pasteElementFromData(data);
      }
    },
    onMoveUp: (element) => {
      const index = state.elements.findIndex(el => String(el.id) === String(element.id));
      if (index > 0) {
        moveElementUp(index);
      }
    },
    onMoveDown: (element) => {
      const index = state.elements.findIndex(el => String(el.id) === String(element.id));
      if (index >= 0 && index < state.elements.length - 1) {
        moveElementDown(index);
      }
    },
    onSendToBack: (element) => {
      const index = state.elements.findIndex(el => String(el.id) === String(element.id));
      if (index > 0) {
        moveElementToTop(index);
      }
    },
    onSendToFront: (element) => {
      const index = state.elements.findIndex(el => String(el.id) === String(element.id));
      if (index >= 0 && index < state.elements.length - 1) {
        moveElementToBottom(index);
      }
    },
    onCenterHorizontally: (element) => {
      runContextMenuAlignment('center-x', element, `Centered ${element.type} horizontally`);
    },
    onCenterVertically: (element) => {
      runContextMenuAlignment('center-y', element, `Centered ${element.type} vertically`);
    },
    onMatchLabelWidth: (element) => {
      runContextMenuAlignment('match-width', element, `Matched ${element.type} to label width`);
    },
    onMatchLabelHeight: (element) => {
      runContextMenuAlignment('match-height', element, `Matched ${element.type} to label height`);
    },
    onToggleLock: (element) => {
      element.locked = !element.locked;
      pushHistory(element.locked ? `Locked ${element.type}` : `Unlocked ${element.type}`, {
        kind: 'edit',
        detail: element.getDisplayName()
      });
      updateElementsList();
      renderPropertiesPanel();
      renderCanvasPreview();
    },
    onDelete: (element) => {
      if (element.locked) return;
      deleteElement(String(element.id));
    }
  });

  // Add button event listeners
  addTextBlockBtn.addEventListener("click", addTextBlockElement);
  addTextBtn.addEventListener("click", addTextElement);
  addBarcodeBtn.addEventListener("click", addBarcodeElement);
  addQRCodeBtn.addEventListener("click", addQRCodeElement);
  addBoxBtn.addEventListener("click", addBoxElement);
  addFieldBlockBtn.addEventListener("click", addFieldBlockElement);
  addLineBtn.addEventListener("click", addLineElement);
  addDiagonalLineBtn.addEventListener("click", addDiagonalLineElement);
  addGraphicSymbolBtn.addEventListener("click", addGraphicSymbolElement);
  addCircleBtn.addEventListener("click", addCircleElement);
  addGraphicBtn.addEventListener("click", () => addGraphicFileInput.click());
  addGraphicFileInput.addEventListener("change", handleGraphicFileSelected);
  addRawBtn.addEventListener("click", addRawElement);
  copyBtn.addEventListener("click", copyZPL);
  copyZplMenu.addEventListener("click", () => { closeZPLMoreMenu(); copyZPL(); });
  previewErrorRetryBtn.addEventListener("click", () => { void updatePreview(); });
  previewErrorBackBtn.addEventListener("click", () => setPreviewMode('canvas'));
  // Mode switching
  modeCanvasBtn.addEventListener("click", () => setPreviewMode('canvas'));
  modeOverlayBtn.addEventListener("click", () => setPreviewMode('overlay'));
  modeApiBtn.addEventListener("click", () => setPreviewMode('api'));
  window.addEventListener('resize', () => {
    if (isAtFit) renderCanvasPreview();
    else applyViewport();
  });
  // Overlay opacity slider — stop click from bubbling to the parent div (which would re-trigger mode switch)
  overlayOpacitySlider.addEventListener("click", (e) => e.stopPropagation());
  overlayOpacitySlider.addEventListener("input", () => {
    const pct = overlayOpacitySlider.value;
    overlayOpacityValueLabel.textContent = `${pct}%`;
    previewImage.style.opacity = pct / 100;
  });
  zplMoreBtn.addEventListener("click", (event) => {
    event.stopPropagation();
    toggleZPLMoreMenu();
  });
  newTemplateBtn.addEventListener("click", () => {
    closeZPLMoreMenu();
    startNewTemplate();
  });
  exportBtn.addEventListener("click", () => {
    exportTemplate();
    closeZPLMoreMenu();
  });
  exportGalleryBtn.addEventListener("click", () => {
    openExportGalleryModal();
    closeZPLMoreMenu();
  });
  exportGalleryCloseBtn.addEventListener("click", closeExportGalleryModal);
  exportGalleryCancelBtn.addEventListener("click", closeExportGalleryModal);
  exportGalleryConfirmBtn.addEventListener("click", doExportForGallery);
  // Light-dismiss: clicking the ::backdrop area targets the <dialog> itself.
  const dismissOnBackdrop = (dialog) => dialog.addEventListener("click", (e) => {
    if (e.target === dialog) dialog.close();
  });
  dismissOnBackdrop(exportGalleryModal);
  dismissOnBackdrop(zplImportModal);
  dismissOnBackdrop(historyPanel);
  shareBtn.addEventListener("click", shareTemplate);
  shareMenu.addEventListener("click", () => { closeZPLMoreMenu(); shareTemplate(); });
  importBtn.addEventListener("click", async () => {
    closeZPLMoreMenu();
    if (state.elements.length > 0) {
      if (await confirmModal.show(
        "Importing a template will replace your current work. Continue?"
      )) importFile.click();
      return;
    }
    importFile.click();
  });
  importFile.addEventListener("change", handleFileImport);
  downloadZplBtn.addEventListener("click", () => {
    closeZPLMoreMenu();
    downloadZPL();
  });
  openZplBtn.addEventListener("click", async () => {
    closeZPLMoreMenu();
    if (state.elements.length > 0) {
      if (await confirmModal.show(
        "Opening a ZPL file will replace your current work. Continue?"
      )) openZplFile.click();
      return;
    }
    openZplFile.click();
  });
  openZplFile.addEventListener("change", handleOpenZPLFile);
  importZPLBtn.addEventListener("click", async () => {
    closeZPLMoreMenu();
    if (state.elements.length > 0) {
      if (await confirmModal.show(
        "Importing a ZPL template will replace your current work. Continue?"
      )) openZPLImportModal();
      return;
    }
    openZPLImportModal();
  });
  openLabelaryBtn.addEventListener("click", () => {
    closeZPLMoreMenu();
    openInLabelary();
  });
  document.addEventListener("click", (event) => {
    if (zplMoreMenu.classList.contains("hidden")) return;
    if (zplMoreMenu.contains(event.target) || zplMoreBtn.contains(event.target)) return;
    closeZPLMoreMenu();
  });
  zplImportCloseBtn.addEventListener("click", closeZPLImportModal);
  zplImportCancelBtn.addEventListener("click", closeZPLImportModal);
  zplImportConfirmBtn.addEventListener("click", handleZPLImport);
  zplImportInput.addEventListener("input", () => {
    pendingZPLResult = null;
    zplImportConfirmBtn.textContent = 'Import';
    zplImportWarnings.classList.add('hidden');
  });
  undoBtn.addEventListener("click", undo);
  redoBtn.addEventListener("click", redo);
  historyToggleBtn.addEventListener("click", openHistoryPanel);
  historyCloseBtn.addEventListener("click", closeHistoryPanel);
  historyClearBtn.addEventListener("click", () => resetHistory("History cleared", { kind: "clear" }));
  historyList.addEventListener("click", handleHistoryClick);

  // Shortcuts modal — <dialog> handles Esc and the backdrop click dismisses.
  const shortcutsBtn = document.getElementById("shortcuts-btn");
  const shortcutsModal = document.getElementById("shortcuts-modal");
  const shortcutsClose = document.getElementById("shortcuts-close");
  if (shortcutsBtn) shortcutsBtn.addEventListener("click", () => shortcutsModal.showModal());
  if (shortcutsClose) shortcutsClose.addEventListener("click", () => shortcutsModal.close());
  dismissOnBackdrop(shortcutsModal);
  document.addEventListener("keydown", (e) => {
    // "?" opens the shortcuts modal — only when not typing in an input
    if (e.key !== "?" || shortcutsModal.open) return;
    if (e.target.closest("input,textarea,select,[contenteditable]")) return;
    e.preventDefault();
    shortcutsModal.showModal();
  });

  warningsList.addEventListener("click", (e) => {
    const item = e.target.closest('.warning-item[data-element-id]');
    if (!item) return;
    const elementId = item.getAttribute('data-element-id');
    const element = state.elements.find(el => String(el.id) === String(elementId));
    if (element) {
      state.setSelectedElement(element);
      updateElementsList();
      renderPropertiesPanel();
      renderCanvasPreview();
    }
  });

  // Mirror the label into localStorage (localhost only). `historyChanged` is
  // what catches property edits, which mutate elements in place and so never
  // fire `elementsChanged`.
  if (isLocalDraftEnabled()) {
    const queueDraftSave = () => saveLocalDraft(localDraftTemplate);
    state.subscribe('elementsChanged', queueDraftSave);
    state.subscribe('labelSettingsChanged', queueDraftSave);
    state.subscribe('historyChanged', queueDraftSave);
  }

  // Subscribe to warnings changes
  state.subscribe('warningsChanged', (warnings) => {
    if (warnings.length > 0) {
      warningsPanel.classList.remove('hidden');
      warningsCount.textContent = warnings.length;
      warningsList.innerHTML = warningsPanelRenderer.render(warnings);
    } else {
      warningsPanel.classList.add('hidden');
      warningsPanel.classList.remove('warnings-collapsed');
    }
    onPanelLayoutChange();
    updateElementsList();
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !e.defaultPrevented && !zplMoreMenu.classList.contains('hidden')) {
      closeZPLMoreMenu();
    }
  });

  // Label settings event listeners
  labelUnitMmBtn.addEventListener("click", () => setLabelUnit('mm'));
  labelUnitInBtn.addEventListener("click", () => setLabelUnit('in'));

  labelWidth.addEventListener("input", (e) => {
    state.updateLabelSettings({ width: parseLabelDimensionMm(e.target.value, 100) });
    updateZPLOutput();
    renderCanvasPreview();
    scheduleHistoryCommit("label-settings", "Updated label settings", { kind: "settings" });
  });

  labelHeight.addEventListener("input", (e) => {
    state.updateLabelSettings({ height: parseLabelDimensionMm(e.target.value, 50) });
    updateZPLOutput();
    renderCanvasPreview();
    scheduleHistoryCommit("label-settings", "Updated label settings", { kind: "settings" });
  });

  labelDpmm.addEventListener("change", async (e) => {
    const oldDpmm = state.labelSettings.dpmm || 8;
    const newDpmm = parseInt(e.target.value) || 8;
    if (oldDpmm === newDpmm) return;

    // The combined density+rescale is committed as a single history entry, so
    // the pending debounced "label-settings" commit must not also fire. But a
    // recent width/height/font edit is still sitting in that timer — flush it as
    // its own entry first so it isn't lost from history (and dirty tracking) if
    // the user cancels below.
    if (state.getHistoryCommitTimer("label-settings")) {
      state.clearHistoryCommitTimer("label-settings");
      pushHistory("Updated label settings", { kind: "settings" });
    }

    const analysis = analyzeRescale({
      elements: state.elements,
      labelSettings: state.labelSettings,
      oldDpmm,
      newDpmm,
    });

    if (!analysis.hasWorkToDo) {
      state.updateLabelSettings({ dpmm: newDpmm });
      updateZPLOutput();
      renderCanvasPreview();
      pushHistory(`Changed density ${oldDpmm} → ${newDpmm} dpmm`, { kind: "settings" });
      return;
    }

    const choice = await densityRescaleModal.show({
      oldDpmm,
      newDpmm,
      unscalableGraphicCount: analysis.unscalableGraphicCount,
      clampedBarcodeCount: analysis.clampedBarcodeCount,
      rawElementCount: analysis.rawElementCount,
    });

    if (choice === 'cancel') {
      labelDpmm.value = String(oldDpmm);
      return;
    }

    if (choice === 'keep') {
      state.updateLabelSettings({ dpmm: newDpmm });
      updateZPLOutput();
      renderCanvasPreview();
      pushHistory(`Changed density ${oldDpmm} → ${newDpmm} dpmm`, { kind: "settings" });
      return;
    }

    // 'scale' — mutate elements + label settings, then re-rasterize any
    // editable graphics before committing a single history entry.
    const { labelSettingsPatch, editableGraphicsToReencode } = applyRescale({
      elements: state.elements,
      labelSettings: state.labelSettings,
      oldDpmm,
      newDpmm,
    });
    state.updateLabelSettings(labelSettingsPatch);

    if (editableGraphicsToReencode.length > 0) {
      // Inline the re-raster so it doesn't trigger per-element history
      // commits via onGraphicElementUpdated — the whole rescale is a
      // single history entry.
      await Promise.all(
        editableGraphicsToReencode.map(async ({ element, widthDots, heightDots }) => {
          element._reencodeSeq = (element._reencodeSeq || 0) + 1;
          const seq = element._reencodeSeq;
          try {
            const result = await imageToBitmap(
              element.sourceDataUrl,
              widthDots,
              element.threshold ?? 128,
              heightDots
            );
            if (element._reencodeSeq !== seq) return;
            element.setBitmap(result);
          } catch (err) {
            console.error('Failed to re-rasterize graphic during density rescale:', err);
          }
        })
      );
    }

    updateElementsList();
    renderPropertiesPanel();
    updateZPLOutput();
    renderCanvasPreview();

    const scaledCount = state.elements.length;
    const label = scaledCount > 0
      ? `Changed density ${oldDpmm} → ${newDpmm} dpmm and scaled ${scaledCount} element${scaledCount === 1 ? '' : 's'}`
      : `Changed density ${oldDpmm} → ${newDpmm} dpmm and rescaled settings`;
    pushHistory(label, { kind: "settings" });
  });

  orientationButtons.forEach(btn => {
    btn.addEventListener("click", () => {
      const value = btn.getAttribute('data-orientation');
      state.updateLabelSettings({ printOrientation: value });
      setOrientationActive(value);
      updateZPLOutput();
      renderCanvasPreview();
      scheduleHistoryCommit("label-settings", "Updated label settings", { kind: "settings" });
    });
  });

  mirrorButtons.forEach(btn => {
    btn.addEventListener("click", () => {
      const value = btn.getAttribute('data-mirror');
      state.updateLabelSettings({ printMirror: value });
      setMirrorActive(value);
      updateZPLOutput();
      renderCanvasPreview();
      scheduleHistoryCommit("label-settings", "Updated label settings", { kind: "settings" });
    });
  });

  mediaTrackingButtons.forEach(btn => {
    btn.addEventListener("click", () => {
      const value = btn.getAttribute('data-media-tracking');
      const nextValue = state.labelSettings.mediaTracking === value ? '' : value;
      state.updateLabelSettings({ mediaTracking: nextValue });
      setMediaTrackingActive(nextValue);
      updateZPLOutput();
      scheduleHistoryCommit("label-settings", "Updated label settings", { kind: "settings" });
    });
  });

  mediaTypeButtons.forEach(btn => {
    btn.addEventListener("click", () => {
      const value = btn.getAttribute('data-media-type');
      state.updateLabelSettings({ mediaType: value });
      setMediaTypeActive(value);
      updateZPLOutput();
      scheduleHistoryCommit("label-settings", "Updated label settings", { kind: "settings" });
    });
  });

  mediaDarkness.addEventListener("input", (e) => {
    state.updateLabelSettings({ mediaDarkness: parseInt(e.target.value) || 15 });
    updateZPLOutput();
    scheduleHistoryCommit("label-settings", "Updated label settings", { kind: "settings" });
  });

  printSpeed.addEventListener("input", (e) => {
    state.updateLabelSettings({ printSpeed: parseInt(e.target.value) || 4 });
    updateZPLOutput();
    scheduleHistoryCommit("label-settings", "Updated label settings", { kind: "settings" });
  });

  slewSpeed.addEventListener("input", (e) => {
    state.updateLabelSettings({ slewSpeed: parseInt(e.target.value) || 4 });
    updateZPLOutput();
    scheduleHistoryCommit("label-settings", "Updated label settings", { kind: "settings" });
  });

  backfeedSpeed.addEventListener("input", (e) => {
    state.updateLabelSettings({ backfeedSpeed: parseInt(e.target.value) || 4 });
    updateZPLOutput();
    scheduleHistoryCommit("label-settings", "Updated label settings", { kind: "settings" });
  });

  printQuantity.addEventListener("input", (e) => {
    state.updateLabelSettings({ printQuantity: parseInt(e.target.value) || 1 });
    updateZPLOutput();
    scheduleHistoryCommit("label-settings", "Updated label settings", { kind: "settings" });
  });

  pauseCount.addEventListener("input", (e) => {
    state.updateLabelSettings({ pauseCount: parseInt(e.target.value) || 0 });
    updateZPLOutput();
    scheduleHistoryCommit("label-settings", "Updated label settings", { kind: "settings" });
  });

  replicatesInput.addEventListener("input", (e) => {
    state.updateLabelSettings({ replicates: parseInt(e.target.value) || 0 });
    updateZPLOutput();
    scheduleHistoryCommit("label-settings", "Updated label settings", { kind: "settings" });
  });

  printQuantityPlaceholder.addEventListener("input", (e) => {
    state.updateLabelSettings({ printQuantityPlaceholder: e.target.value || '' });
    renderPreviewDataPanel();
    updateZPLOutput();
    scheduleHistoryCommit("label-settings", "Updated label settings", { kind: "settings" });
  });

  // Font settings event listeners
  fontId.addEventListener("change", (e) => {
    // The sizes have to land on the new font's allowed grid before the size controls
    // re-render, or the dropdown would offer an off-grid value.
    applyLabelDefaultFont(e.target.value || "0");
    renderDefaultFontPicker();
    renderDefaultFontSizeControls();
    // Inheriting elements resolve their size controls through the label font, so the
    // properties panel has to be rebuilt for the input/dropdown swap to take effect.
    renderPropertiesPanel();
    updateZPLOutput();
    renderCanvasPreview();
    scheduleHistoryCommit("label-settings", "Updated label settings", { kind: "settings" });
  });

  // Custom fonts management
  addCustomFontBtn.addEventListener("click", addCustomFont);

  // Delegated: the height/width controls are regenerated whenever the label font changes,
  // so direct refs would go stale. A <select> fires both events; the handler is idempotent.
  const handleDefaultFontSize = (e) => {
    const parsed = parseInt(e.target.value);
    if (e.target.id === "default-font-height") {
      state.updateLabelSettings({ defaultFontHeight: Number.isNaN(parsed) ? DEFAULT_FONT_HEIGHT : Math.max(1, parsed) });
    } else if (e.target.id === "default-font-width") {
      state.updateLabelSettings({ defaultFontWidth: Number.isNaN(parsed) ? 0 : Math.max(0, parsed) });
    } else {
      return;
    }
    updateZPLOutput();
    renderCanvasPreview();
    scheduleHistoryCommit("label-settings", "Updated label settings", { kind: "settings" });
  };
  defaultFontSizeControls.addEventListener("input", handleDefaultFontSize);
  defaultFontSizeControls.addEventListener("change", handleDefaultFontSize);

  // Position offset event listeners
  homeX.addEventListener("input", (e) => {
    let value = parseInt(e.target.value) || 0;
    if (value < 0) { value = -value; e.target.value = value; }
    state.updateLabelSettings({ homeX: value });
    updateZPLOutput();
    renderCanvasPreview();
    scheduleHistoryCommit("label-settings", "Updated label settings", { kind: "settings" });
  });

  homeY.addEventListener("input", (e) => {
    let value = parseInt(e.target.value) || 0;
    if (value < 0) { value = -value; e.target.value = value; }
    state.updateLabelSettings({ homeY: value });
    updateZPLOutput();
    renderCanvasPreview();
    scheduleHistoryCommit("label-settings", "Updated label settings", { kind: "settings" });
  });

  labelTop.addEventListener("input", (e) => {
    state.updateLabelSettings({ labelTop: parseInt(e.target.value) || 0 });
    updateZPLOutput();
    renderCanvasPreview();
    scheduleHistoryCommit("label-settings", "Updated label settings", { kind: "settings" });
  });

  labelShift.addEventListener("input", (e) => {
    const value = Math.max(-9999, Math.min(9999, parseInt(e.target.value) || 0));
    if (e.target.value !== '' && e.target.value !== String(value)) e.target.value = value;
    state.updateLabelSettings({ labelShift: value });
    updateZPLOutput();
    renderCanvasPreview();
    scheduleHistoryCommit("label-settings", "Updated label settings", { kind: "settings" });
  });

  // Set up event delegation for elements list (only once)
  elementsList.addEventListener("click", (e) => {
    // Check if lock button was clicked
    const lockBtn = e.target.closest(".lock-btn");
    if (lockBtn) {
      e.stopPropagation();
      e.preventDefault();
      const idStr = lockBtn.getAttribute("data-id");
      if (idStr) {
        const element = state.elements.find((el) => String(el.id) === idStr);
        if (element) {
          element.locked = !element.locked;
          pushHistory(element.locked ? `Locked ${element.type}` : `Unlocked ${element.type}`, { kind: "edit", detail: element.getDisplayName() });
          updateElementsList();
          renderPropertiesPanel();
          renderCanvasPreview();
        }
      }
      return;
    }

    // Check if delete button was clicked (either directly or as closest parent)
    const deleteBtn = e.target.closest(".delete-btn");
    if (deleteBtn || e.target.classList.contains("delete-btn")) {
      e.stopPropagation();
      e.preventDefault();
      const btn = deleteBtn || e.target;
      const idStr = btn.getAttribute("data-id");
      if (idStr) {
        const element = state.elements.find((el) => String(el.id) === idStr);
        if (element && element.locked) return;
        deleteElement(idStr);
      }
      return;
    }

    // Check if move up button was clicked
    const moveUpBtn = e.target.closest(".move-up-btn");
    if (moveUpBtn) {
      e.stopPropagation();
      e.preventDefault();
      const index = parseInt(moveUpBtn.getAttribute("data-index"));
      if (!isNaN(index) && index > 0) {
        moveElementUp(index);
      }
      return;
    }

    // Check if move down button was clicked
    const moveDownBtn = e.target.closest(".move-down-btn");
    if (moveDownBtn) {
      e.stopPropagation();
      e.preventDefault();
      const index = parseInt(moveDownBtn.getAttribute("data-index"));
      if (!isNaN(index) && index < state.elements.length - 1) {
        moveElementDown(index);
      }
      return;
    }

    // Check if element item was clicked (but not the delete button or reorder buttons)
    const elementItem = e.target.closest(".element-item");
    if (elementItem) {
      const idStr = elementItem.getAttribute("data-id");
      if (idStr) {
        // Find element by comparing string representations of IDs
        const element = state.elements.find((el) => String(el.id) === idStr);
        if (element) {
          state.setSelectedElement(element);
          updateElementsList();
          renderPropertiesPanel();
          renderCanvasPreview();
          if (previewMode === 'api') {
            updatePreview(); // Auto-refresh preview to show debug highlight
          }
        }
      }
    }
  });

  // Wire viewport (zoom + pan) listeners before the first render.
  wireViewportListeners();

  // Initialize functionality
  setPreviewMode('canvas');
  // Convert the static mm defaults in the inputs when the persisted unit is inches.
  refreshLabelDimensionInputs();
  renderDefaultFontPicker();
  renderDefaultFontSizeControls();

  updateZPLOutput();
  renderCanvasPreview();
  resetHistory("Initial state", { kind: "init" });
  updateCopyExportUI();

  // Restore the localhost debug draft before the other load paths, so any
  // template they bring overwrites it.
  restoreLocalDraft();

  // Hydrate from sessionStorage (gallery handoff) or ?drive=<id> URL param.
  rehydrateFromHandoff();

  // Re-run on every editor view entry so navigating gallery→editor without
  // a full reload still imports the chosen template. Also repaint the
  // shared header chip since the gallery may have overwritten it.
  const editorViewContainer = document.getElementById('view-editor');
  if (editorViewContainer) {
    editorViewContainer.addEventListener('view:enter', () => {
      rehydrateFromHandoff();
      renderEditorHeaderChip();
      updateDriveChipLabel();
    });
    // Hide the header doc-name when leaving the editor (currentView is already
    // the next view by the time view:leave fires).
    editorViewContainer.addEventListener('view:leave', () => updateDriveChipLabel());
  }

  // Check for shared template in URL hash
  const sharedEncoded = urlShareService.getTemplateFromUrl();
  if (sharedEncoded) {
    urlShareService.decodeTemplate(sharedEncoded).then(template => {
      if (template) {
        try {
          importTemplate(template);
        } catch (err) {
          console.error('Failed to apply shared template:', err);
        }
      } else {
        console.warn('Invalid shared template in URL');
      }
    }).catch(error => {
      console.error('Failed to decode shared template:', error);
    }).finally(() => {
      urlShareService.clearUrlTemplate();
    });
  }

  // Initialize onboarding walkthrough (not in embed mode — hosts don't
  // want a first-run tour inside their app)
  const walkthrough = new OnboardingWalkthrough({ showPanel: (panel, isTarget) => workspace.showTourPanel(panel, isTarget) });
  if (!isEmbedMode()) walkthrough.init();
  document.getElementById('tour-btn').addEventListener('click', () => walkthrough.start());

  if (isEmbedMode()) {
    // The load that opens the session owns history; a host swapping the
    // document into an editor that is already showing one lands as a single
    // undoable step, so the user can get back to what they had.
    const hostImportHistory = (undoable) => (undoable
      ? { historyLabel: 'Replaced template', replaceHistory: false }
      : {});

    initEmbedBridge({
      state,
      // Both imports normalize font sources before committing: the parser is
      // synchronous and cannot hash, and an unhashed source has no FontFace.
      importTemplateJson: async (json, { undoable = false } = {}) => {
        const template = serializationService.importTemplate(json);
        if (!template) return false;
        await normalizeCustomFontSources(template.labelSettings?.customFonts);
        applyHostFontsToImport(template.labelSettings || {});
        importTemplate(template, hostImportHistory(undoable));
        return true;
      },
      importZPL: async (zpl, { undoable = false } = {}) => {
        const dpmm = state.labelSettings.dpmm || 8;
        const labelHeightVal = state.labelSettings.height || 50;
        const result = zplParser.parse(zpl, { dpmm, labelHeight: labelHeightVal });
        await normalizeCustomFontSources(result.labelSettings.customFonts);
        applyHostFontsToImport(result.labelSettings);
        importTemplate({ elements: result.elements, labelSettings: result.labelSettings }, hostImportHistory(undoable));
        return result.warnings;
      },
      setHostFonts: (fonts) => setHostPreviewFonts(fonts),
      focusPanel: (panel) => workspace.focusPanel(panel),
      getResult: () => {
        const template = JSON.parse(
          serializationService.exportTemplate(state.elements, withoutHostFontSources(state.labelSettings))
        );
        if (currentTemplateMetadata) template.metadata = currentTemplateMetadata;
        return { template, zpl: zplGenerator.generateZPL(state.elements, state.labelSettings) };
      },
      // Merged, not replaced: a host topping up one value must not wipe the
      // placeholders the loaded template already defined.
      setPreviewData: (map) => {
        applyPreviewData({ ...state.labelSettings.previewData, ...map });
      },
      // The host now holds the template, so drop the unsaved-changes state that
      // would otherwise make the browser warn when the embed window is closed.
      onSaveSent: markClean,
    });
  }

  // Expose internals for automated tests only
  const isE2E = typeof window !== 'undefined' && (
    window.__E2E__ === true ||
    window.location.search.includes('e2e=1')
  );
  if (isE2E) {
    window.canvasRenderer = canvasRenderer;
    window.appState = state;
    window.interactionHandler = interactionHandler;
  }
}

function toggleZPLMoreMenu() {
  if (zplMoreMenu.classList.contains('hidden')) {
    zplMoreMenu.classList.remove('hidden');
    zplMoreBtn.setAttribute('aria-expanded', 'true');
    return;
  }
  closeZPLMoreMenu();
}

function closeZPLMoreMenu() {
  zplMoreMenu.classList.add('hidden');
  zplMoreBtn.setAttribute('aria-expanded', 'false');
}

// Render Canvas Preview
function scheduleCanvasPreviewRender() {
  if (!canvasRenderer || canvasPreviewFrame !== null) return;
  canvasPreviewFrame = requestAnimationFrame(() => {
    canvasPreviewFrame = null;
    renderCanvasPreview();
  });
}

export function renderCanvasPreview() {
  if (!canvasRenderer) return;
  // Recall elements carry only a path and a magnification; resolve them against
  // graphic storage before anything reads their bitmap or bounds.
  syncRecallGraphics(state.elements, state.labelSettings);
  if (canvasPreviewFrame !== null) {
    cancelAnimationFrame(canvasPreviewFrame);
    canvasPreviewFrame = null;
  }
  if (isAtFit) {
    // Auto mode (sticky): pick 100% when the label fits at native size,
    // otherwise scale down to fit. See CONTEXT.md `Fit` glossary entry.
    const fit = computeFitZoom();
    if (fit > 0) zoom = fit >= 1 ? 1 : fit;
  }
  canvasRenderer.setZoom(zoom);
  canvasRenderer.setViewRotation(viewRotation);
  canvasRenderer.setTransparentBackground(previewMode === 'overlay');
  canvasRenderer.renderCanvas(state.elements, state.labelSettings, state.getSelectedElements());
  applyViewport();
}

// ============================================================
// Viewport helpers — size + position the canvas, preview image, and
// preview backing inside the pan/zoom viewport.
// ============================================================

function getLabelDots() {
  const dpmm = state.labelSettings?.dpmm || 8;
  const actualDpi = Math.floor(dpmm * 25.4);
  const w = Math.floor(((state.labelSettings?.width || 100) / 25.4) * actualDpi);
  const h = Math.floor(((state.labelSettings?.height || 50) / 25.4) * actualDpi);
  return { w: Math.max(1, w), h: Math.max(1, h) };
}

function refitCanvas() {
  updateCanvasInsets();
  renderCanvasPreview();
}

// A panel opened, closed or changed size: repaint only if that moves the label.
function onPanelLayoutChange() {
  if (isAtFit && updateCanvasInsets()) renderCanvasPreview();
}

// Returns whether the insets changed.
function updateCanvasInsets() {
  if (!previewContainer?.clientWidth) return false;
  const previous = canvasInsets;
  canvasInsets = workspace.getCanvasInsets(previewContainer.getBoundingClientRect());
  return Object.keys(canvasInsets).some((edge) => canvasInsets[edge] !== previous[edge]);
}

function getCanvasCenterOffset() {
  return {
    x: (canvasInsets.left - canvasInsets.right) / 2,
    y: (canvasInsets.top - canvasInsets.bottom) / 2,
  };
}

function computeFitZoom() {
  if (!previewContainer) return 1;
  // Bail if the container hasn't been laid out yet — the ResizeObserver
  // re-fits the moment it becomes measurable.
  if (!previewContainer.clientWidth || !previewContainer.clientHeight) return 1;
  const { w, h } = getLabelDots();
  // Reserve breathing room so the label doesn't touch the edge, less of it
  // where space is scarce.
  const usable = (size) => Math.max(1, size - Math.min(48, size * 0.2));
  const availW = usable(previewContainer.clientWidth - canvasInsets.left - canvasInsets.right);
  const availH = usable(previewContainer.clientHeight - canvasInsets.top - canvasInsets.bottom);
  // At 90°/270° the label occupies its transpose on screen, so fit against the
  // swapped dimensions — #preview-container clips its children.
  const rotated = isViewRotationSwapped();
  return Math.min(availW / (rotated ? h : w), availH / (rotated ? w : h));
}

function applyViewport() {
  if (!previewViewport) return;
  const { w, h } = getLabelDots();
  const pxW = Math.max(1, Math.round(w * zoom));
  const pxH = Math.max(1, Math.round(h * zoom));

  // The viewport box is the label's *on-screen* footprint (transposed at
  // 90°/270°); the stage keeps the label's own dimensions and carries the
  // rotation. Since the footprint is the transpose of the stage box, the
  // rotated stage fills the viewport exactly and both share a centre.
  const rotated = isViewRotationSwapped();
  const offset = getCanvasCenterOffset();
  setStyleIfChanged(previewViewport, 'width', `${rotated ? pxH : pxW}px`);
  setStyleIfChanged(previewViewport, 'height', `${rotated ? pxW : pxH}px`);
  setStyleIfChanged(
    previewViewport,
    'transform',
    `translate(-50%, -50%) translate(${Math.round(offset.x + panX)}px, ${Math.round(offset.y + panY)}px)`
  );

  if (previewStage) {
    setStyleIfChanged(previewStage, 'width', `${pxW}px`);
    setStyleIfChanged(previewStage, 'height', `${pxH}px`);
    setStyleIfChanged(previewStage, 'transform', `translate(-50%, -50%) rotate(${viewRotation}deg)`);
  }

  // The canvas's internal width/height is set by the renderer; force the CSS
  // size to match (so rect.width === canvas.width and `cssScaleX === 1`).
  if (labelCanvas) {
    setStyleIfChanged(labelCanvas, 'width', `${pxW}px`);
    setStyleIfChanged(labelCanvas, 'height', `${pxH}px`);
  }
  if (previewImage) {
    setStyleIfChanged(previewImage, 'width', `${pxW}px`);
    setStyleIfChanged(previewImage, 'height', `${pxH}px`);
    setStyleIfChanged(previewImage, 'maxWidth', `${pxW}px`);
    setStyleIfChanged(previewImage, 'maxHeight', `${pxH}px`);
  }
  if (previewBacking) {
    setStyleIfChanged(previewBacking, 'width', `${pxW}px`);
    setStyleIfChanged(previewBacking, 'height', `${pxH}px`);
  }

  updateZoomLabel();
}

function setStyleIfChanged(element, property, value) {
  if (element.style[property] !== value) element.style[property] = value;
}

function updateZoomLabel() {
  if (!zoomLevelLabel) return;
  const pct = Math.round(zoom * 100);
  const text = isAtFit ? `Fit ${pct}%` : `${pct}%`;
  if (zoomLevelLabel.textContent !== text) zoomLevelLabel.textContent = text;
}

function clampZoom(z) {
  return Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, z));
}

// Zoom around an anchor point in *container* coordinates so the dot under
// the anchor stays visually fixed across the zoom step.
function setZoomAt(newZoom, anchorClientX, anchorClientY, { fromUser = true } = {}) {
  const next = clampZoom(newZoom);
  if (Math.abs(next - zoom) < 1e-6 && fromUser) return;

  const rect = previewContainer.getBoundingClientRect();
  const offset = getCanvasCenterOffset();
  const centerX = rect.width / 2 + offset.x;
  const centerY = rect.height / 2 + offset.y;
  // Default anchor: center of the unobstructed area.
  const ax = (anchorClientX ?? (rect.left + centerX)) - rect.left;
  const ay = (anchorClientY ?? (rect.top + centerY)) - rect.top;

  // Convert anchor to the offset relative to the viewport's centered origin.
  // viewport.transform = translate(-50%, -50%) translate(offset + pan); so
  // the viewport center is at (unobstructed center + pan).
  const cx = centerX + panX;
  const cy = centerY + panY;
  const dx = ax - cx;
  const dy = ay - cy;

  // After zoom changes from `zoom` to `next`, the dot that was under the
  // anchor should stay under it. Distance from viewport center scales by
  // (next/zoom); adjust pan to keep the anchor stable.
  const ratio = next / zoom;
  panX = panX + dx - dx * ratio;
  panY = panY + dy - dy * ratio;
  zoom = next;
  if (fromUser) isAtFit = false;

  renderCanvasPreview();
}

function setZoomPreset(preset, { fromUser = true } = {}) {
  if (preset === 'fit') {
    isAtFit = true;
    panX = 0;
    panY = 0;
    refitCanvas();
    return;
  }
  const z = Number(preset);
  if (!Number.isFinite(z)) return;
  // Preset-via-button keeps the center of the viewport stable (no anchor).
  setZoomAt(z, undefined, undefined, { fromUser });
}

// True when the view rotation transposes the label's on-screen footprint.
function isViewRotationSwapped() {
  return viewRotation === 90 || viewRotation === 270;
}

/**
 * Rotate the canvas view by a quarter-turn. View-only: the ZPL output, label
 * settings, and history are untouched. Zoom and pan are preserved as-is; when
 * the view is at Fit, renderCanvasPreview() recomputes a centered fit for the
 * new footprint.
 * @param {number} deg - Absolute angle; normalized into 0/90/180/270.
 */
function setViewRotation(deg) {
  const next = ((Math.round(deg) % 360) + 360) % 360;
  if (next % 90 !== 0) return;
  viewRotation = next;
  updateViewRotationLabel();
  renderCanvasPreview();
}

function updateViewRotationLabel() {
  // Upright is the common case, so the button is icon-only at 0° and grows a
  // degree readout only once the view is turned — which also calls out a
  // rotated canvas so it is never mistaken for Print Orientation (^PO).
  const active = viewRotation !== 0;

  if (viewRotationLabel) {
    viewRotationLabel.textContent = active ? `${viewRotation}°` : '';
    viewRotationLabel.classList.toggle('hidden', !active);
  }

  if (rotateViewBtn) {
    rotateViewBtn.className =
      `h-7 min-w-[28px] px-1.5 inline-flex items-center justify-center gap-1 rounded-full transition-colors ${active ? 'text-blue-600 bg-blue-50 hover:bg-blue-100' : 'text-slate-600 hover:bg-slate-100'}`;
    rotateViewBtn.setAttribute('aria-label', `Canvas rotation: ${viewRotation} degrees`);
  }
}

function stepZoom(direction, anchorClientX, anchorClientY) {
  const ladder = ZOOM_PRESETS;
  // Find next preset strictly above (or below) current zoom.
  let target;
  if (direction > 0) {
    target = ladder.find((p) => p > zoom + 1e-6);
    if (target === undefined) target = ZOOM_MAX;
  } else {
    for (let i = ladder.length - 1; i >= 0; i--) {
      if (ladder[i] < zoom - 1e-6) { target = ladder[i]; break; }
    }
    if (target === undefined) target = ZOOM_MIN;
  }
  setZoomAt(target, anchorClientX, anchorClientY);
}

function toggleZoomPresetsMenu(force) {
  if (!zoomPresetsMenu) return;
  const wantOpen = force ?? zoomPresetsMenu.classList.contains('hidden');
  zoomPresetsMenu.classList.toggle('hidden', !wantOpen);
}

function wireViewportListeners() {
  if (!previewContainer) return;

  updateViewRotationLabel();

  // Pill: buttons + preset dropdown.
  if (zoomInBtn) zoomInBtn.addEventListener('click', (e) => { e.stopPropagation(); stepZoom(+1); });
  if (zoomOutBtn) zoomOutBtn.addEventListener('click', (e) => { e.stopPropagation(); stepZoom(-1); });
  if (zoomLevelBtn) zoomLevelBtn.addEventListener('click', (e) => { e.stopPropagation(); toggleZoomPresetsMenu(); });
  // One button, one job: step to the next quarter-turn and wrap at 360.
  if (rotateViewBtn) rotateViewBtn.addEventListener('click', (e) => { e.stopPropagation(); setViewRotation(viewRotation + 90); });
  if (zoomPresetsMenu) {
    zoomPresetsMenu.addEventListener('click', (e) => {
      const btn = e.target.closest('.zoom-preset');
      if (!btn) return;
      e.stopPropagation();
      setZoomPreset(btn.getAttribute('data-zoom'));
      toggleZoomPresetsMenu(false);
    });
  }
  // Dismiss the presets menu on outside click.
  document.addEventListener('click', (e) => {
    if (!zoomPresetsMenu || zoomPresetsMenu.classList.contains('hidden')) return;
    if (zoomControls && zoomControls.contains(e.target)) return;
    toggleZoomPresetsMenu(false);
  });

  // Ctrl+wheel = zoom anchored at cursor; plain wheel = vertical pan;
  // Shift+wheel = horizontal pan. preventDefault so the page doesn't scroll.
  previewContainer.addEventListener('wheel', (e) => {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      const factor = Math.exp(-e.deltaY * 0.0015);
      setZoomAt(zoom * factor, e.clientX, e.clientY);
      return;
    }
    if (e.shiftKey) {
      // Some browsers/devices emit deltaX when Shift is held; others keep deltaY.
      // Honor whichever has a value so horizontal pan works everywhere.
      e.preventDefault();
      panX -= e.deltaX || e.deltaY;
      isAtFit = false;
      applyViewport();
      return;
    }
    if (zoom <= computeFitZoom() + 1e-3) return; // No pan if fully visible
    e.preventDefault();
    panX -= e.deltaX;
    panY -= e.deltaY;
    isAtFit = false;
    applyViewport();
  }, { passive: false });

  // Middle-mouse pan starts on container; Space+left-button pan uses
  // capture-phase so we intercept before the canvas's selection handler.
  previewContainer.addEventListener('mousedown', (e) => {
    const wantPan = e.button === 1 || (e.button === 0 && isSpacePressed);
    if (!wantPan) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    beginPan(e);
  }, true);

  window.addEventListener('mousemove', (e) => {
    if (!isPanning) return;
    panX = panStartPanX + (e.clientX - panStartClientX);
    panY = panStartPanY + (e.clientY - panStartClientY);
    isAtFit = false;
    applyViewport();
  });

  window.addEventListener('mouseup', () => {
    if (!isPanning) return;
    isPanning = false;
    previewContainer.style.cursor = isSpacePressed ? 'grab' : '';
  });

  // Space: hold to pan (Figma-style). Ignore when typing in an input.
  document.addEventListener('keydown', (e) => {
    if (e.code !== 'Space') return;
    const tag = document.activeElement && document.activeElement.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || (document.activeElement && document.activeElement.isContentEditable)) return;
    if (isSpacePressed) return; // ignore key repeat
    isSpacePressed = true;
    previewContainer.style.cursor = 'grab';
    e.preventDefault();
  });
  document.addEventListener('keyup', (e) => {
    if (e.code !== 'Space') return;
    isSpacePressed = false;
    if (!isPanning) previewContainer.style.cursor = '';
  });

  // Zoom shortcuts work in all 3 modes — bound at document level.
  document.addEventListener('keydown', (e) => {
    const tag = document.activeElement && document.activeElement.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || (document.activeElement && document.activeElement.isContentEditable)) return;
    if (!(e.ctrlKey || e.metaKey)) return;
    if (e.key === '0') { e.preventDefault(); setZoomPreset('fit'); return; }
    if (e.key === '1') { e.preventDefault(); setZoomPreset('1'); return; }
    if (e.key === '=' || e.key === '+') { e.preventDefault(); stepZoom(+1); return; }
    if (e.key === '-' || e.key === '_') { e.preventDefault(); stepZoom(-1); return; }
  });

  // Re-fit on container resize while at Fit; otherwise hold the zoom.
  if (typeof ResizeObserver !== 'undefined') {
    viewportResizeObserver = new ResizeObserver(() => {
      if (isAtFit) refitCanvas();
      else applyViewport();
    });
    viewportResizeObserver.observe(previewContainer);
    // The toolbar floats, so its height changing (the Overlay slider's own row
    // on phones) doesn't resize the container.
    new ResizeObserver(onPanelLayoutChange).observe(document.querySelector('#preview-card > .border-b'));
  }
}

function beginPan(e) {
  isPanning = true;
  panStartClientX = e.clientX;
  panStartClientY = e.clientY;
  panStartPanX = panX;
  panStartPanY = panY;
  previewContainer.style.cursor = 'grabbing';
}

/**
 * Show/hide the marquee band. The overlay is fixed-position, so the client-px
 * rect from the interaction handler applies directly — the band stays visible
 * over the workspace and past the preview card, which clips its own children.
 */
function setMarqueeOverlay(clientRect) {
  if (!clientRect) {
    marqueeOverlay.classList.add('hidden');
    return;
  }
  marqueeOverlay.style.left = `${clientRect.x}px`;
  marqueeOverlay.style.top = `${clientRect.y}px`;
  marqueeOverlay.style.width = `${clientRect.width}px`;
  marqueeOverlay.style.height = `${clientRect.height}px`;
  marqueeOverlay.classList.remove('hidden');
}

const OVERLAY_PREVIEW_DEBOUNCE_MS = 400;
const PREVIEW_DEBOUNCE_MS = 1000;
const PREVIEW_REQUEST_MIN_INTERVAL_MS = 1000;
let previewRefreshTimer = null;
let nextPreviewRequestAt = 0;
let previewRequestGate = Promise.resolve();

function clearPreviewRefresh() {
  if (!previewRefreshTimer) return;
  clearTimeout(previewRefreshTimer);
  previewRefreshTimer = null;
}

function schedulePreviewRefresh() {
  if (previewMode !== 'overlay' && previewMode !== 'api') return;

  clearPreviewRefresh();
  const delay = previewMode === 'overlay' ? OVERLAY_PREVIEW_DEBOUNCE_MS : PREVIEW_DEBOUNCE_MS;
  previewRefreshTimer = setTimeout(() => {
    previewRefreshTimer = null;
    void updatePreview();
  }, delay);
}

function waitForPreviewRequestWindow() {
  const scheduled = previewRequestGate.then(async () => {
    const delay = Math.max(0, nextPreviewRequestAt - Date.now());
    if (delay > 0) {
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
    nextPreviewRequestAt = Date.now() + PREVIEW_REQUEST_MIN_INTERVAL_MS;
  });

  previewRequestGate = scheduled.catch(() => {});
  return scheduled;
}

// Set Preview Mode
function setPreviewMode(mode) {
  const prevMode = previewMode;
  previewMode = mode;
  if (mode !== 'overlay' && mode !== 'api') {
    clearPreviewRefresh();
  }

  // Reset button styles
  const activeClass = ["bg-white", "text-slate-700", "shadow-sm"];
  const inactiveClass = ["text-slate-500", "hover:text-slate-700"];
  const buttonModes = [
    [modeCanvasBtn, 'canvas'],
    [modeOverlayBtn, 'overlay'],
    [modeApiBtn, 'api']
  ];

  buttonModes.forEach(([button, buttonMode]) => {
    const isActive = buttonMode === mode;
    button.classList.toggle(activeClass[0], isActive);
    button.classList.toggle(activeClass[1], isActive);
    button.classList.toggle(activeClass[2], isActive);
    button.classList.toggle(inactiveClass[0], !isActive);
    button.classList.toggle(inactiveClass[1], !isActive);
    button.setAttribute('aria-pressed', String(isActive));
  });

  previewContainer.dataset.mode = mode;

  const isOverlay = mode === 'overlay';
  overlayOpacityControl.classList.toggle('hidden', !isOverlay);

  if (mode === 'canvas') {
    labelCanvas.classList.remove('hidden');
    apiPreviewContainer.classList.add('hidden');
    previewError.classList.add('hidden');
    previewBacking.classList.add('hidden');
    previewImage.classList.add('hidden');
    labelCanvas.classList.add('bg-white');
    labelCanvas.classList.remove('bg-transparent');
    previewImage.style.opacity = '';
    previewImage.classList.add('opacity-100');

    renderCanvasPreview();
    return;
  }

  labelCanvas.classList.toggle('hidden', mode === 'api');
  apiPreviewContainer.classList.remove('hidden');
  previewBacking.classList.remove('hidden');
  labelCanvas.classList.toggle('bg-white', !isOverlay);
  labelCanvas.classList.toggle('bg-transparent', isOverlay);
  previewBacking.classList.toggle('shadow-lg', mode === 'api');
  previewBacking.classList.toggle('shadow-none', isOverlay);
  // In overlay mode drive opacity from the slider; otherwise restore full opacity via class.
  previewImage.classList.remove('opacity-20');
  if (isOverlay) {
    previewImage.classList.remove('opacity-100');
    previewImage.style.opacity = overlayOpacitySlider.value / 100;
  } else {
    previewImage.style.opacity = '';
    previewImage.classList.add('opacity-100');
  }
  applyViewport();
  if (isOverlay) renderCanvasPreview();
  // When returning to overlay from the editor (canvas), discard the cached
  // preview image so the stale frame isn't shown while the new one loads.
  if (isOverlay && prevMode === 'canvas') {
    currentPreviewUrl = null;
    previewImage.classList.add('hidden');
  }
  void updatePreview();
}

function serializeAppState() {
  return state.serialize();
}

/**
 * Render the width/height inputs, their labels, and the unit toggle from
 * state + the current display unit. State is always mm; only display/entry
 * converts, so toggling units never drifts the stored value.
 */
function refreshLabelDimensionInputs() {
  const isInch = labelUnit === 'in';

  const min = isInch ? 0.39 : 10;
  const max = isInch ? 15 : 381;
  const step = isInch ? 0.01 : 0.1;
  [labelWidth, labelHeight].forEach((input) => {
    input.min = min;
    input.max = max;
    input.step = step;
  });

  labelWidth.value = isInch ? +(state.labelSettings.width / 25.4).toFixed(2) : state.labelSettings.width;
  labelHeight.value = isInch ? +(state.labelSettings.height / 25.4).toFixed(2) : state.labelSettings.height;
  labelWidthLabel.textContent = `Width (${labelUnit})`;
  labelHeightLabel.textContent = `Height (${labelUnit})`;

  const activeClass = ["bg-white", "text-slate-700", "shadow-sm"];
  const inactiveClass = ["text-slate-500", "hover:text-slate-700"];
  [[labelUnitMmBtn, 'mm'], [labelUnitInBtn, 'in']].forEach(([button, unit]) => {
    const isActive = unit === labelUnit;
    activeClass.forEach(c => button.classList.toggle(c, isActive));
    inactiveClass.forEach(c => button.classList.toggle(c, !isActive));
    button.setAttribute('aria-pressed', String(isActive));
  });
}

function setLabelUnit(unit) {
  if (unit === labelUnit) return;
  labelUnit = unit;
  try {
    localStorage.setItem(LABEL_UNIT_KEY, unit);
  } catch {
    // localStorage unavailable — preference lasts for this session only
  }
  // A pure display toggle: state mm is untouched, so no ZPL update, no
  // re-render, and no history entry.
  refreshLabelDimensionInputs();
}

/**
 * Parse a width/height input value into mm. In inch mode the value converts
 * and clamps to the label's mm range; in mm mode behavior is unchanged
 * (no clamping, NaN falls back).
 */
function parseLabelDimensionMm(rawValue, fallbackMm) {
  const parsed = parseFloat(rawValue);
  // Falsy (NaN or 0) falls back, matching the original
  // `parseFloat(value) || 100` semantics of the mm inputs.
  if (!parsed) return fallbackMm;
  if (labelUnit !== 'in') return parsed;
  return Math.min(381, Math.max(10, Math.round(parsed * 25.4 * 10) / 10));
}

function syncLabelSettingsInputs() {
  refreshLabelDimensionInputs();
  labelDpmm.value = state.labelSettings.dpmm;
  homeX.value = state.labelSettings.homeX;
  homeY.value = state.labelSettings.homeY;
  labelTop.value = state.labelSettings.labelTop;
  labelShift.value = state.labelSettings.labelShift;
  setOrientationActive(state.labelSettings.printOrientation);
  setMirrorActive(state.labelSettings.printMirror);
  setMediaTrackingActive(state.labelSettings.mediaTracking || '');
  setMediaTypeActive(state.labelSettings.mediaType || 'D');
  mediaDarkness.value = state.labelSettings.mediaDarkness;
  printSpeed.value = state.labelSettings.printSpeed;
  slewSpeed.value = state.labelSettings.slewSpeed;
  backfeedSpeed.value = state.labelSettings.backfeedSpeed;
  printQuantity.value = state.labelSettings.printQuantity ?? 1;
  pauseCount.value = state.labelSettings.pauseCount ?? 0;
  replicatesInput.value = state.labelSettings.replicates ?? 0;
  printQuantityPlaceholder.value = state.labelSettings.printQuantityPlaceholder ?? '';
  // The Qty Placeholder is discovered alongside the Content placeholders.
  renderPreviewDataPanel();
  // Before assigning fontId.value: a custom font id only sticks once its option
  // exists, so the pickers have to carry the restored font list first.
  refreshCustomFontPickers();
  refreshStoredGraphics();
  fontId.value = state.labelSettings.fontId;
  renderDefaultFontSizeControls();
}

/**
 * Renders the specimen-row popover that drives the hidden #font-id select. Rebuilt
 * whenever the selected font or the custom font list changes, so the trigger and the
 * rows stay in step with the select.
 */
function renderDefaultFontPicker() {
  if (!fontPicker) return;
  fontPicker.innerHTML = fontPickerHtml({
    selectId: "font-id",
    current: state.labelSettings.fontId,
    customFonts: state.labelSettings.customFonts,
  });
  attachFontPicker(fontPicker);
  ensureSpecimenFaces(state.labelSettings.customFonts);
}

/**
 * Renders the label default font Height/Width controls. Bitmap fonts (A–H, P–V) only render at
 * integer magnifications of their base cell, so they get dropdowns of the allowed values;
 * scalable fonts (0, custom) keep free numeric inputs.
 */
function renderDefaultFontSizeControls() {
  const height = state.labelSettings.defaultFontHeight;
  const width = state.labelSettings.defaultFontWidth || 0;
  const allowed = getBitmapFontAllowedSizes(state.labelSettings.fontId, state.labelSettings.customFonts);
  const inputClass = "w-full rounded-md border border-slate-200 py-1.5 px-2 text-xs text-slate-700 focus:ring-1 focus:ring-blue-500 focus:border-blue-500 bg-white";
  // ^CF always emits a height, so the height control has no "default" option; a width of
  // 0 omits the parameter and lets the printer pick the proportional width.
  const heightControl = allowed
    ? fontSizeSelectHtml("default-font-height", height, allowed.heights, null)
    : `<input type="number" id="default-font-height" value="${height}" min="1" class="${inputClass}" />`;
  const widthControl = allowed
    ? fontSizeSelectHtml("default-font-width", width, allowed.widths, "Proportional")
    : `<input type="number" id="default-font-width" value="${width || ''}" min="0" class="${inputClass}" />`;

  defaultFontSizeControls.innerHTML = `
    <div>
      <label class="block font-medium text-slate-700 mb-1">Height</label>
      ${heightControl}
    </div>
    <div>
      <label class="block font-medium text-slate-700 mb-1">Width</label>
      ${widthControl}
    </div>
  `;
}

/**
 * Points the label default at `newFontId`, keeping the sizes that resolve through it on
 * that font's allowed grid — the label's own Height/Width, and every element inheriting
 * it (fontId === ''). State only; callers do their own re-rendering.
 */
function applyLabelDefaultFont(newFontId) {
  const customFonts = state.labelSettings.customFonts;
  const snapped = snapRequestedToAllowed(newFontId, state.labelSettings.defaultFontHeight, state.labelSettings.defaultFontWidth, customFonts);
  const clamped = enforceFontMinSize(newFontId, snapped.height, snapped.width);
  state.updateLabelSettings({ fontId: newFontId, defaultFontHeight: clamped.height, defaultFontWidth: clamped.width });
  state.elements.forEach(el => { if (!el.fontId) normalizeElementFontSize(el, newFontId, customFonts); });
}

function addCustomFont() {
  const id = newFontId.value;
  const file = newFontFile.value;

  const newFonts = customFontsManager.add(id, file, state.labelSettings.customFonts);
  if (newFonts === null) {
    return; // Validation failed, error already shown
  }

  state.updateLabelSettings({ customFonts: newFonts });
  refreshCustomFontPickers();
  updateZPLOutput();
  renderCanvasPreview();
  scheduleHistoryCommit("custom-fonts", "Added custom font", { kind: "settings" });
}

function removeCustomFont(id) {
  const customFonts = customFontsManager.remove(id, state.labelSettings.customFonts);
  state.updateLabelSettings({ customFonts });
  // Removing an imported ^CW collision reveals the resident font with the same
  // ID. A non-resident alias has no such fallback, so references to it are still
  // cleared exactly as before.
  const restoresResident = BUILTIN_FONTS.includes(id);
  if (restoresResident) {
    // The override let those elements hold any size; the resident font behind it only
    // renders on its own grid, so re-snap them the way applyLabelDefaultFont does for
    // the elements that inherit.
    state.elements.forEach(el => { if (el.fontId === id) normalizeElementFontSize(el, id, customFonts); });
  } else {
    state.elements.forEach(el => { if (el.fontId === id) el.fontId = ''; });
  }
  applyLabelDefaultFont(!restoresResident && state.labelSettings.fontId === id
    ? DEFAULT_FONT_ID
    : state.labelSettings.fontId);
  refreshCustomFontPickers();
  fontId.value = state.labelSettings.fontId;
  renderDefaultFontSizeControls();
  updateZPLOutput();
  renderCanvasPreview();
  scheduleHistoryCommit("custom-fonts", "Removed custom font", { kind: "settings" });
}

function renderCustomFonts() {
  customFontsManager.render(state.labelSettings.customFonts);
}

// The custom font list feeds three places: its own list, the label-default font
// dropdown, and the selected element's "Font ID (override)" select. The last one
// only exists inside the rendered properties panel, so it needs a re-render —
// otherwise a font added while an element is selected stays invisible to it.
function refreshCustomFontPickers() {
  renderCustomFonts();
  updateFontDropdownOptions();
  renderPropertiesPanel();
}


function updateCustomFontFile(fontId, newFontFile) {
  const customFonts = customFontsManager.updateFile(fontId, newFontFile, state.labelSettings.customFonts);
  state.updateLabelSettings({ customFonts });
  // Both pickers show the ^CW path on their specimen rows, so a renamed path has to
  // rebuild them too — not just the custom font list.
  refreshCustomFontPickers();
  updateZPLOutput();
  renderCanvasPreview();
  scheduleHistoryCommit("label-settings", "Updated custom font", { kind: "settings" });
}

// Validates a picked TTF and turns it into a custom font source, or shows the
// reason it can't be used and returns null.
async function readCustomFontSource(file) {
  if (!/\.ttf$/i.test(file.name)) {
    customFontsManager.showError('Only TrueType (.ttf) fonts are supported');
    return null;
  }
  if (file.size <= 0 || file.size > MAX_CUSTOM_FONT_BYTES) {
    customFontsManager.showError('Font must be between 1 byte and 10 MB');
    return null;
  }
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (!isTrueTypeFont(bytes)) {
      customFontsManager.showError('The selected file is not a valid TrueType font');
      return null;
    }
    const source = {
      fileName: file.name,
      mimeType: 'font/ttf',
      size: bytes.length,
      sha256: await sha256Hex(bytes),
      data: bytesToBase64(bytes),
    };
    // Browser preview support is best-effort. Zebra printers and browser font
    // sanitizers do not accept exactly the same set of valid TrueType files.
    await ensureCustomFontLoaded(source);
    return source;
  } catch {
    customFontsManager.showError('The selected font could not be uploaded');
    return null;
  }
}

async function uploadCustomFont(file) {
  const source = await readCustomFontSource(file);
  if (!source) return;
  const id = nextCustomFontId(state.labelSettings.customFonts);
  if (!id) {
    customFontsManager.showError('All supported custom font IDs are already in use');
    return;
  }
  const fontFile = sanitizePrinterFontPath(file.name, state.labelSettings.customFonts);
  state.updateLabelSettings({ customFonts: [...state.labelSettings.customFonts, { id, fontFile, source }] });
  customFontsManager.hideError();
  refreshCustomFontPickers();
  updateZPLOutput();
  renderCanvasPreview();
  scheduleHistoryCommit('custom-fonts', `Uploaded ${file.name}`, { kind: 'settings' });
}

// A reference-only font names a font the printer already holds, so attaching a
// TTF to it is a preview concern only: the declared ^CW path is kept as-is and
// the bytes just feed the canvas and API previews.
async function attachPreviewFont(fontId, file) {
  const source = await readCustomFontSource(file);
  if (!source) return;
  const customFonts = state.labelSettings.customFonts.map(font =>
    font.id === fontId ? { ...font, source } : font
  );
  state.updateLabelSettings({ customFonts });
  customFontsManager.hideError();
  refreshCustomFontPickers();
  updateZPLOutput();
  renderCanvasPreview();
  scheduleHistoryCommit('custom-fonts', `Attached ${file.name} to font ${fontId}`, { kind: 'settings' });
}

// Fonts the Host supplied in Embed mode, keyed by the ^CW path stem they match
// (E:NOTO.TTF ← NOTO.ttf). They act as preview files the user never had to
// attach, and never travel back to the Host on save.
const hostPreviewFonts = new Map();

function printerPathStem(value) {
  return normalizePrinterFontPath(value).replace(/^[A-Z]:/, '').replace(/\.TTF$/, '');
}

async function readHostFontSource(name, bytes) {
  if (!bytes || bytes.length === 0 || bytes.length > MAX_CUSTOM_FONT_BYTES || !isTrueTypeFont(bytes)) {
    return null;
  }
  const source = {
    fileName: name,
    mimeType: 'font/ttf',
    size: bytes.length,
    sha256: await sha256Hex(bytes),
    data: bytesToBase64(bytes),
    host: true,
  };
  await ensureCustomFontLoaded(source);
  return source;
}

/**
 * Register Host-supplied fonts and fill in any font on the current label that
 * matches one. Returns the names that were rejected as unusable.
 * @param {Array<{name: string, bytes: Uint8Array}>} fonts
 */
async function setHostPreviewFonts(fonts) {
  const rejected = [];
  for (const { name, bytes } of fonts) {
    const source = await readHostFontSource(name, bytes);
    if (source) hostPreviewFonts.set(printerPathStem(name), source);
    else rejected.push(name);
  }
  matchHostFonts();
  return rejected;
}

// A copy of customFonts with Host fonts attached, or null when nothing matched.
// Entries are replaced rather than mutated: AppState.serialize() shares font
// objects by reference with every history snapshot.
function withHostFonts(customFonts) {
  if (hostPreviewFonts.size === 0) return null;
  let matched = false;
  const next = customFonts.map(font => {
    if (font.source) return font;
    const source = hostPreviewFonts.get(printerPathStem(font.fontFile));
    if (!source) return font;
    matched = true;
    return { ...font, source };
  });
  return matched ? next : null;
}

// Applied to a parsed template before it is committed, so the Host's fonts are
// part of the imported state (and of its history entry) instead of an edit on top.
function applyHostFontsToImport(labelSettings) {
  const customFonts = withHostFonts(labelSettings.customFonts || []);
  if (customFonts) labelSettings.customFonts = customFonts;
}

// For fonts that arrive after the content is already loaded.
function matchHostFonts() {
  const customFonts = withHostFonts(state.labelSettings.customFonts);
  if (!customFonts) return;
  state.updateLabelSettings({ customFonts });
  refreshCustomFontPickers();
  updateZPLOutput();
  renderCanvasPreview();
}

// The Host already holds the files it sent, so echoing their bytes back in
// every save payload would bloat it for nothing; those fonts go back out as the
// reference-only entries the template declared.
function withoutHostFontSources(labelSettings) {
  const customFonts = labelSettings.customFonts || [];
  if (!customFonts.some(font => font.source?.host)) return labelSettings;
  return {
    ...labelSettings,
    customFonts: customFonts.map(font =>
      font.source?.host ? { id: font.id, fontFile: font.fontFile } : font
    ),
  };
}

// --- Graphic storage (~DG / ^XG / ^IM) -------------------------------------
// Mirrors the custom fonts block above: app.js owns labelSettings, the manager
// only renders. Every mutation ends in one debounced history commit.

function renderStoredGraphics() {
  storedGraphicsManager?.render(state.labelSettings.storedGraphics || [], state.elements);
}

// The store feeds three places: its own list, the recall element's Source
// picker in Element Properties, and the elements' resolved bitmaps. The picker
// only exists inside the rendered properties panel, so it needs a re-render.
function refreshStoredGraphics() {
  syncRecallGraphics(state.elements, state.labelSettings);
  renderStoredGraphics();
  renderPropertiesPanel();
}

function commitStoredGraphics(storedGraphics, label) {
  state.updateLabelSettings({ storedGraphics });
  refreshStoredGraphics();
  updateZPLOutput();
  updateElementsList();
  renderCanvasPreview();
  scheduleHistoryCommit('stored-graphics', label, { kind: 'settings' });
}

// Rasterizes a picked image into a stored-graphic payload, or shows why it
// can't be used and returns null. Width follows the source image, capped to the
// label the way a dropped-in Image element is.
async function readGraphicSource(file) {
  if (!/^image\//.test(file.type || '')) {
    storedGraphicsManager.showError('Only image files can be stored as graphics');
    return null;
  }
  const dataUrl = await readFileAsDataUrl(file).catch(() => null);
  if (!dataUrl) {
    storedGraphicsManager.showError('The selected image could not be read');
    return null;
  }
  const dpmm = state.labelSettings?.dpmm || 8;
  const labelWidthDots = Math.round((state.labelSettings?.width || 50) * dpmm);
  const labelHeightDots = Math.round((state.labelSettings?.height || 50) * dpmm);
  const maxDots = Math.max(8, Math.floor(Math.min(labelWidthDots, labelHeightDots) * 0.8));
  try {
    const probe = await loadImageNaturalSize(dataUrl);
    const targetWidth = Math.max(8, Math.min(probe.width, maxDots));
    const result = await imageToBitmap(dataUrl, targetWidth, 128);
    return graphicSourceFromBitmap(result, file.name, dataUrl);
  } catch (err) {
    console.error('Failed to rasterize stored graphic:', err);
    storedGraphicsManager.showError('The selected image could not be converted');
    return null;
  }
}

async function uploadStoredGraphic(file) {
  const source = await readGraphicSource(file);
  if (!source) return;
  const storedGraphics = state.labelSettings.storedGraphics || [];
  const path = sanitizeGraphicPath(file.name, storedGraphics);
  storedGraphicsManager.hideError();
  commitStoredGraphics([...storedGraphics, { path, source }], `Stored ${path}`);
}

// A reference-only graphic names an image the printer already holds, so
// attaching one is a preview concern: the path every ^XG resolves is kept.
async function attachStoredGraphicImage(targetPath, file) {
  const source = await readGraphicSource(file);
  if (!source) return;
  const key = normalizeGraphicPath(targetPath);
  const storedGraphics = (state.labelSettings.storedGraphics || []).map(entry =>
    normalizeGraphicPath(entry.path) === key ? { ...entry, source } : entry
  );
  storedGraphicsManager.hideError();
  commitStoredGraphics(storedGraphics, `Attached ${file.name} to ${key}`);
}

function addReferenceGraphic() {
  const storedGraphics = state.labelSettings.storedGraphics || [];
  const path = storedGraphicsManager.validatePath(newGraphicPath.value, storedGraphics);
  if (!path) return;
  newGraphicPath.value = '';
  storedGraphicsManager.hideError();
  commitStoredGraphics([...storedGraphics, { path }], `Added ${path}`);
}

// The path is the identity, so a rename has to travel to every ^XG / ^IM that
// names it — otherwise the elements would silently become unresolved.
function renameStoredGraphic(fromPath, toPath) {
  const storedGraphics = state.labelSettings.storedGraphics || [];
  const from = normalizeGraphicPath(fromPath);
  const path = storedGraphicsManager.validatePath(toPath, storedGraphics, from);
  if (!path) {
    renderStoredGraphics();
    return;
  }
  storedGraphicsManager.hideError();
  state.elements.forEach(el => {
    if (el.graphicPath && normalizeGraphicPath(findGraphic(storedGraphics, el.graphicPath)?.path) === from) el.graphicPath = path;
  });
  commitStoredGraphics(
    storedGraphics.map(entry => (normalizeGraphicPath(entry.path) === from ? { ...entry, path } : entry)),
    `Renamed ${from} to ${path}`
  );
}

async function removeStoredGraphic(pathToRemove) {
  const key = normalizeGraphicPath(pathToRemove);
  const storedGraphics = state.labelSettings.storedGraphics || [];
  const users = state.elements.filter(el => el.graphicPath
    && normalizeGraphicPath(findGraphic(storedGraphics, el.graphicPath)?.path) === key);
  if (users.length > 0) {
    const ok = await confirmModal.show(
      `${users.length} element${users.length === 1 ? '' : 's'} on this label recall ${key}. `
      + `Removing the graphic deletes ${users.length === 1 ? 'it' : 'them'} too. Continue?`
    );
    if (!ok) return;
    const doomed = new Set(users.map(el => el.id));
    state.setElements(state.elements.filter(el => !doomed.has(el.id)));
    state.setSelectedElement(null);
  }
  storedGraphicsManager.hideError();
  commitStoredGraphics(
    storedGraphics.filter(entry => normalizeGraphicPath(entry.path) !== key),
    `Removed ${key}`
  );
}

function exportStoredGraphicInstall(pathToExport) {
  const entry = findGraphic(state.labelSettings.storedGraphics, pathToExport);
  const download = formatGraphicDownload(entry);
  if (!download) {
    storedGraphicsManager.showError('This graphic has no image data to export');
    return;
  }
  const stem = normalizeGraphicPath(entry.path).replace(/^[REBA]:/, '').slice(0, -4).toLowerCase();
  templateManager.downloadFile(`${stem}-install.zpl`, `${download}\n`, 'text/plain;charset=utf-8');
}

function placeStoredGraphic(path) {
  elementService.createElement('GRAPHIC', {
    graphicPath: normalizeGraphicPath(path),
    recall: 'XG',
    magX: 1,
    magY: 1,
  });
  refreshStoredGraphics();
  renderCanvasPreview();
}

// Converts an inline ^GF element into a stored graphic the label recalls —
// the way a logo repeated across several labels stops being inlined N times.
function moveGraphicToStorage(element) {
  if (!element?.bytes || element.graphicPath) return;
  const storedGraphics = state.labelSettings.storedGraphics || [];
  const path = sanitizeGraphicPath(element.sourceDataUrl ? 'IMAGE' : 'GRAPHIC', storedGraphics);
  // The element's own image travels into the store with the bitmap, so this is
  // reversible without the original file — see inlineStoredGraphic.
  const source = graphicSourceFromBitmap(rotateBitmap(element.bytes,
    element.widthDots, element.heightDots, element.bytesPerRow, element.orientation), path, element.sourceDataUrl);
  source.sourceOrientation = element.orientation;
  source.threshold = element.threshold;
  source.naturalAspectRatio = element.naturalAspectRatio;
  element.orientation = 'N';
  element.graphicPath = path;
  element.recall = 'XG';
  element.magX = 1;
  element.magY = 1;
  element.sourceDataUrl = null;
  element._recallKey = null;
  storedGraphicsManager.hideError();
  commitStoredGraphics([...storedGraphics, { path, source }], `Moved graphic to ${path}`);
  // Show where the image went: the element now only names it, and everything
  // that can be done to it from here lives in the Graphics panel.
  revealGraphicsPanel(path);
  showToast(`Image moved to ${path} in Graphics`, 'success');
}

/**
 * The inverse: put the stored bitmap back on the element as an inline ^GF. No
 * file picker — the image is already in the label, which is the whole point of
 * being able to undo a "Move to storage" on a template someone else sent you.
 * The graphic itself stays in storage; only this element stops referencing it.
 */
function inlineStoredGraphic(element) {
  const entry = findGraphic(state.labelSettings.storedGraphics, element?.graphicPath);
  let bitmap = graphicBitmap(entry);
  if (!bitmap) return;
  const sourceDataUrl = graphicSourceDataUrl(entry);
  const { magX, magY } = effectiveMagnification(element);
  bitmap = resampleBitmap(bitmap.bytes, bitmap.widthDots, bitmap.heightDots, bitmap.bytesPerRow, magX, magY);
  // Restore the original image's axes when it is available for future tuning.
  const orientation = sourceDataUrl && ['R', 'I', 'B'].includes(entry.source.sourceOrientation)
    ? entry.source.sourceOrientation : 'N';
  const inverse = { N: 'N', R: 'B', I: 'I', B: 'R' }[orientation];
  bitmap = rotateBitmap(bitmap.bytes, bitmap.widthDots, bitmap.heightDots, bitmap.bytesPerRow, inverse);
  element.orientation = orientation;
  delete element.graphicPath;
  delete element.recall;
  delete element.magX;
  delete element.magY;
  delete element.srcWidthDots;
  delete element.srcHeightDots;
  delete element._recallKey;
  element.opaqueRaw = null;
  element.encodingFormat = 'A';
  element.crcWarning = false;
  // Present only when the editor still holds the picture behind the bitmap;
  // a ~DG import has none, and the element stays a non-tunable parsed graphic.
  element.sourceDataUrl = sourceDataUrl;
  element.threshold = Number.isFinite(entry.source.threshold)
    ? Math.min(255, Math.max(0, entry.source.threshold)) : (element.threshold ?? 128);
  element.naturalAspectRatio = Number.isFinite(entry.source.naturalAspectRatio) && entry.source.naturalAspectRatio > 0
    ? entry.source.naturalAspectRatio : bitmap.heightDots / bitmap.widthDots;
  element.setBitmap(bitmap);
  onGraphicElementUpdated(element, { rerenderPanel: true });
  showToast(sourceDataUrl
    ? 'Image inlined on this element (^GF)'
    : 'Bitmap inlined (^GF) — no original image, so width and threshold stay fixed', 'success');
}

function exportCustomFontInstall(fontIdToExport) {
  const font = state.labelSettings.customFonts.find(item => item.id === fontIdToExport);
  const download = formatFontDownload(font);
  if (!download) {
    customFontsManager.showError('This font has no embedded TTF data to export');
    return;
  }
  templateManager.downloadFile(
    `${font.fontFile.slice(2, -4).toLowerCase()}-install.zpl`,
    `${download}\n`,
    'text/plain;charset=utf-8'
  );
}

function updateFontDropdownOptions() {
  customFontsManager.updateFontDropdown(state.labelSettings.customFonts);
  renderDefaultFontPicker();
}


function applyAppState(stateData) {
  if (!stateData) return;
  state.setApplyingHistory(true);
  state.setActiveTransformSession(null);
  state.setKeyboardMoveSession(null);

  state.restore(stateData, createElementFromData);
  interactionHandler.updateElements(state.elements);

  syncLabelSettingsInputs();

  updateElementsList();
  renderPropertiesPanel();
  updateZPLOutput();
  renderCanvasPreview();

  state.setApplyingHistory(false);
  updateUndoRedoUI();
  updateCopyExportUI();
  renderHistoryList();
}

function pushHistory(label, options = {}) {
  if (state.isApplyingHistory() && !options.force) return;
  const entry = {
    id: Date.now() + Math.random(),
    label,
    timestamp: new Date(),
    state: serializeAppState(),
    kind: options.kind || "edit",
    detail: options.detail || ""
  };

  state.addHistoryEntry(entry);
  updateUndoRedoUI();
  renderHistoryList();

  // Skip init/import/load so loading a doc doesn't show as "Unsaved changes".
  if (options.kind !== 'init' && options.kind !== 'import') {
    markDirty();
  }
}

// ============================================================
// Drive save lifecycle
// ============================================================

function markDirty() {
  if (!driveDoc.dirty) {
    driveDoc.dirty = true;
    updateSaveStatusUI();
  }
}

function markClean() {
  driveDoc.dirty = false;
  driveDoc.lastSavedAt = new Date();
  updateSaveStatusUI();
}

// Detach the editor from any open Google Drive file — used by "New template".
// Returns the editor to a brand-new, unsaved-document state and strips the
// ?drive= URL param so a reload starts clean instead of reopening the old file.
function resetDriveDoc() {
  driveDoc.fileId = null;
  driveDoc.folderId = null;
  driveDoc.dirty = false;
  driveDoc.saving = false;
  driveDoc.lastSavedAt = null;
  driveDoc.driveMode = false;
  // Clear the re-entry guard too — otherwise revisiting the same ?drive=<id>
  // later in this SPA session is skipped as "already loaded" even though no
  // Drive doc is open anymore.
  lastLoadedDriveId = null;
  try {
    const url = new URL(window.location.href);
    if (url.searchParams.has('drive')) {
      url.searchParams.delete('drive');
      window.history.replaceState({}, '', url.toString());
    }
  } catch {
    // best-effort
  }
  updateSaveStatusUI();
  updateDriveSaveBtnState();
  updateDriveChipLabel();
}

function setSaving(saving) {
  driveDoc.saving = saving;
  updateSaveStatusUI();
}

function updateSaveStatusUI() {
  const dot = document.getElementById('editor-doc-dot');
  if (!dot) return;
  const base = 'h-2 w-2 rounded-full shrink-0';
  // The save-state dot is shown whenever Drive is configured: it surfaces that
  // there are unsaved changes (prompting the user to connect and save). It's
  // hidden only when Drive isn't set up at all, where saving isn't an option.
  const active = isDriveConfigured();
  if (active && driveDoc.saving) {
    dot.className = `${base} bg-blue-500`;
    dot.dataset.tooltip = 'Saving…';
  } else if (active && driveDoc.dirty) {
    dot.className = `${base} bg-amber-500`;
    dot.dataset.tooltip = 'Unsaved changes';
  } else {
    dot.className = `hidden ${base}`;
    delete dot.dataset.tooltip;
  }
}

// Re-render the relative timestamp every 30s so "just now" → "30s ago" etc.
setInterval(() => { if (driveDoc.lastSavedAt && !driveDoc.dirty && !driveDoc.saving) updateSaveStatusUI(); }, 30000);

function resetHistory(label, options = {}) {
  state.resetHistory();
  pushHistory(label, { force: true, kind: options.kind, detail: options.detail });
}

function scheduleHistoryCommit(key, label, options = {}) {
  if (state.isApplyingHistory()) return;
  const delay = options.delay ?? 300;

  state.clearHistoryCommitTimer(key);

  const timer = setTimeout(() => {
    state.deleteHistoryCommitTimer(key);
    pushHistory(label, { kind: options.kind, detail: options.detail });
  }, delay);

  state.setHistoryCommitTimer(key, timer);
}

function updateUndoRedoUI() {
  const historyIndex = state.getHistoryIndex();
  const historyEntries = state.getHistoryEntries();
  const canUndo = historyIndex > 0;
  const canRedo = historyIndex >= 0 && historyIndex < historyEntries.length - 1;

  undoBtn.disabled = !canUndo;
  redoBtn.disabled = !canRedo;

  undoBtn.classList.toggle("text-blue-600", canUndo);
  undoBtn.classList.toggle("text-slate-400", !canUndo);
  undoBtn.classList.toggle("hover:bg-blue-100", canUndo);
  undoBtn.classList.toggle("cursor-not-allowed", !canUndo);

  redoBtn.classList.toggle("text-blue-600", canRedo);
  redoBtn.classList.toggle("hover:bg-blue-100", canRedo);
  redoBtn.classList.toggle("text-slate-400", !canRedo);
  redoBtn.classList.toggle("cursor-not-allowed", !canRedo);

  const chip = document.getElementById("history-count-chip");
  if (chip) chip.textContent = String(historyEntries.length);
}

function updateCopyExportUI() {
  const hasElements = state.elements.length > 0;

  copyBtn.disabled = !hasElements;
  copyBtn.classList.toggle('opacity-50', !hasElements);
  copyBtn.classList.toggle('cursor-not-allowed', !hasElements);

  copyZplMenu.disabled = !hasElements;
  copyZplMenu.classList.toggle('opacity-50', !hasElements);
  copyZplMenu.classList.toggle('cursor-not-allowed', !hasElements);

  shareMenu.disabled = !hasElements;
  shareMenu.classList.toggle('opacity-50', !hasElements);
  shareMenu.classList.toggle('cursor-not-allowed', !hasElements);

  exportBtn.disabled = !hasElements;
  exportBtn.classList.toggle('opacity-50', !hasElements);
  exportBtn.classList.toggle('cursor-not-allowed', !hasElements);

  downloadZplBtn.disabled = !hasElements;
  downloadZplBtn.classList.toggle('opacity-50', !hasElements);
  downloadZplBtn.classList.toggle('cursor-not-allowed', !hasElements);

  exportGalleryBtn.disabled = !hasElements;
  exportGalleryBtn.classList.toggle('opacity-50', !hasElements);
  exportGalleryBtn.classList.toggle('cursor-not-allowed', !hasElements);

  shareBtn.disabled = !hasElements;
  shareBtn.classList.toggle('opacity-50', !hasElements);
  shareBtn.classList.toggle('cursor-not-allowed', !hasElements);

  openLabelaryBtn.disabled = !hasElements;
  openLabelaryBtn.classList.toggle('opacity-50', !hasElements);
  openLabelaryBtn.classList.toggle('cursor-not-allowed', !hasElements);
}

function renderHistoryList() {
  if (!historyList) return;
  const html = historyPanelUI.renderList(state.getHistoryEntries(), state.getHistoryIndex());
  historyList.innerHTML = html;
}

function undo() {
  const historyIndex = state.getHistoryIndex();
  if (historyIndex <= 0) return;
  state.setHistoryIndex(historyIndex - 1);
  const historyEntries = state.getHistoryEntries();
  applyAppState(historyEntries[state.getHistoryIndex()].state);
}

function redo() {
  const historyIndex = state.getHistoryIndex();
  const historyEntries = state.getHistoryEntries();
  if (historyIndex >= historyEntries.length - 1) return;
  state.setHistoryIndex(historyIndex + 1);
  applyAppState(historyEntries[state.getHistoryIndex()].state);
}

// Fields captured/restored per element type for a transform (move/resize) so the
// operation lands as one undoable history entry. Single source of truth shared by
// getElementTransformState and restoreElementTransformState — add a new resize-
// mutable field here once and both capture and restore pick it up.
const TRANSFORM_FIELDS = {
  BOX: ["width", "height", "thickness"],
  LINE: ["width", "thickness", "orientation"],
  BARCODE: ["width", "height"],
  CIRCLE: ["width", "height", "thickness"],
  FIELDBLOCK: ["blockWidth", "maxLines"],
  QRCODE: ["magnification", "moduleSize", "moduleWidth", "rowHeight"],
  TEXT: ["fontSize", "fontWidth"],
};

function getElementTransformState(element) {
  if (!element) return null;
  const state = { x: element.x, y: element.y, type: element.type };
  for (const field of TRANSFORM_FIELDS[element.type] || []) {
    state[field] = element[field];
  }
  return state;
}

function restoreElementTransformState(element, before) {
  if (!element || !before) return;

  if (typeof before.x === "number") element.x = before.x;
  if (typeof before.y === "number") element.y = before.y;

  for (const field of TRANSFORM_FIELDS[element.type] || []) {
    if (before[field] !== undefined) element[field] = before[field];
  }
}

function startTransformSession(element, mode) {
  if (!element) return;
  state.setActiveTransformSession({
    id: String(element.id),
    mode,
    before: getElementTransformState(element)
  });
}

function finalizeTransformSession(element) {
  const activeTransformSession = state.getActiveTransformSession();
  if (!activeTransformSession || !element) return;
  if (String(element.id) !== activeTransformSession.id) {
    state.setActiveTransformSession(null);
    return;
  }

  const after = getElementTransformState(element);
  if (JSON.stringify(after) !== JSON.stringify(activeTransformSession.before)) {
    const isResize = activeTransformSession.mode === "resize";
    const label = isResize ? `Resized ${element.type}` : `Moved ${element.type}`;
    pushHistory(label, { kind: isResize ? "resize" : "move", detail: element.getDisplayName() });
  }

  state.setActiveTransformSession(null);
}

function cancelTransformSession(element) {
  const activeTransformSession = state.getActiveTransformSession();
  if (!activeTransformSession || !element) return;

  if (String(element.id) !== activeTransformSession.id) {
    state.setActiveTransformSession(null);
    return;
  }

  restoreElementTransformState(element, activeTransformSession.before);
  state.setActiveTransformSession(null);
  updateZPLOutput();
  renderCanvasPreview();
  renderPropertiesPanel();
}

function startKeyboardMoveSession(element) {
  if (!element) return;
  if (state.getKeyboardMoveSession()) return;
  state.setKeyboardMoveSession({
    id: String(element.id),
    before: { x: element.x, y: element.y }
  });
}

function endKeyboardMoveSession(element) {
  const keyboardMoveSession = state.getKeyboardMoveSession();
  if (!keyboardMoveSession) return;
  const target = element && String(element.id) === keyboardMoveSession.id
    ? element
    : state.elements.find((el) => String(el.id) === keyboardMoveSession.id);

  if (target && (target.x !== keyboardMoveSession.before.x || target.y !== keyboardMoveSession.before.y)) {
    pushHistory(`Moved ${target.type} (keyboard)`, { kind: "move", detail: target.getDisplayName() });
  }

  state.setKeyboardMoveSession(null);
}

// ============================================================
// Group transform sessions — a multi-element drag or keyboard-move is recorded
// as a single undo entry. Used for both pointer drag and arrow-key nudge.
// ============================================================

let groupTransformSession = null;

function startGroupTransformSession(elements) {
  if (!elements || elements.length === 0) return;
  groupTransformSession = {
    before: elements.map(el => ({ id: String(el.id), x: el.x, y: el.y }))
  };
}

function finalizeGroupTransformSession() {
  if (!groupTransformSession) return;
  const { before } = groupTransformSession;
  groupTransformSession = null;

  const moved = before.some(b => {
    const el = state.elements.find(e => String(e.id) === b.id);
    return el && (el.x !== b.x || el.y !== b.y);
  });
  if (moved) {
    pushHistory(`Moved ${before.length} elements`, { kind: "move" });
  }
}

function cancelGroupTransformSession() {
  if (!groupTransformSession) return;
  for (const b of groupTransformSession.before) {
    const el = state.elements.find(e => String(e.id) === b.id);
    if (el) { el.x = b.x; el.y = b.y; }
  }
  groupTransformSession = null;
  updateZPLOutput();
  renderCanvasPreview();
  renderPropertiesPanel();
}

// ============================================================
// Group align / distribute / delete — each a single history entry.
// ============================================================

// Screen edges in clockwise order, for mapping a clicked direction onto the
// label edge that currently faces that way.
const VIEW_ALIGN_EDGE_RING = ['left', 'top', 'right', 'bottom'];

// Action pairs that trade places when the view rotation transposes the axes.
const VIEW_ALIGN_AXIS_SWAP = {
  'center-x': 'center-y', 'center-y': 'center-x',
  'center-h': 'middle', 'middle': 'center-h',
  'match-width': 'match-height', 'match-height': 'match-width',
  'horizontal': 'vertical', 'vertical': 'horizontal',
  'width': 'height', 'height': 'width'
};

/**
 * Translate an alignment action from the direction the user sees into the label
 * axis it currently corresponds to, so "align left" always pins to the edge on
 * the left of the screen. AlignmentService stays purely label-relative.
 *
 * Identity at 0°, which keeps existing behaviour byte-for-byte.
 * @param {string} action - Edge ('left'/'top'/…), axis ('center-x', 'width', …)
 * @returns {string} The equivalent label-space action
 */
function viewToLabelAlignAction(action) {
  if (!viewRotation) return action;
  const edge = VIEW_ALIGN_EDGE_RING.indexOf(action);
  if (edge !== -1) {
    const shift = (4 - viewRotation / 90) % 4;
    return VIEW_ALIGN_EDGE_RING[(edge + shift) % VIEW_ALIGN_EDGE_RING.length];
  }
  // A half-turn keeps each axis on its own screen axis; quarter-turns swap them.
  if (!isViewRotationSwapped()) return action;
  return VIEW_ALIGN_AXIS_SWAP[action] || action;
}

function runGroupAlignment(action) {
  const elements = state.getSelectedElements();
  if (!alignmentService.alignElements(viewToLabelAlignAction(action), elements, state.labelSettings, canvasRenderer)) return;
  updateZPLOutput();
  updateElementsList();
  renderCanvasPreview();
  renderPropertiesPanel();
  const count = elements.filter(el => !el.locked).length;
  pushHistory(`Aligned ${count} elements`, { kind: "align" });
}

function runGroupDistribute(axis) {
  const elements = state.getSelectedElements();
  if (!alignmentService.distributeElements(viewToLabelAlignAction(axis), elements, state.labelSettings, canvasRenderer)) return;
  updateZPLOutput();
  updateElementsList();
  renderCanvasPreview();
  renderPropertiesPanel();
  const count = elements.filter(el => !el.locked).length;
  pushHistory(`Distributed ${count} elements`, { kind: "align" });
}

const LABEL_ALIGN_NAMES = {
  'left': 'left edge', 'center-x': 'horizontal center', 'right': 'right edge',
  'top': 'top edge', 'center-y': 'vertical center', 'bottom': 'bottom edge'
};

function runGroupAlignToLabel(action) {
  const elements = state.getSelectedElements();
  if (!alignmentService.alignElementsToLabel(viewToLabelAlignAction(action), elements, state.labelSettings, canvasRenderer)) return;
  updateZPLOutput();
  updateElementsList();
  renderCanvasPreview();
  renderPropertiesPanel();
  const count = elements.filter(el => !el.locked).length;
  pushHistory(`Aligned ${count} elements to label ${LABEL_ALIGN_NAMES[action] || action}`, { kind: "align" });
}

function runGroupMatchSize(dimension) {
  const elements = state.getSelectedElements();
  if (!alignmentService.matchSizeToLargest(viewToLabelAlignAction(dimension), elements, state.labelSettings, canvasRenderer)) return;
  updateZPLOutput();
  updateElementsList();
  renderCanvasPreview();
  renderPropertiesPanel();
  const count = elements.filter(el => !el.locked && el.canMatchLabelSize?.()).length;
  pushHistory(`Matched ${count} elements to largest ${dimension}`, { kind: "align" });
}

function deleteSelectedElements() {
  if (previewMode === 'api') return;
  const elements = state.getSelectedElements().filter(el => !el.locked);
  if (elements.length === 0) return;
  if (elements.length === 1) {
    deleteElement(String(elements[0].id));
  } else {
    elementService.deleteElements(elements.map(el => el.id));
  }
}

// Add Element Functions (delegated to ElementService)
function addTextBlockElement() {
  elementService.createElement('TEXTBLOCK', { content: 'Sample text block content', blockWidth: 200, blockHeight: 50 });
}

function addTextElement() {
  elementService.createElement('TEXT', { content: 'Sample Text', orientation: 'N' });
}

function addBarcodeElement() {
  elementService.createElement('BARCODE', { content: '1234567890', height: 50, width: 2, ratio: 2.0 });
}

function addQRCodeElement() {
  elementService.createElement('QRCODE', { content: 'https://example.com', model: 2, magnification: 5, errorCorrection: 'Q' });
}

function addBoxElement() {
  elementService.createElement('BOX', { width: 100, height: 50, thickness: 3, color: 'B', rounding: 0 });
}

function addFieldBlockElement() {
  elementService.createElement('FIELDBLOCK', { content: 'Sample text that can wrap across multiple lines', blockWidth: 200, maxLines: 3, justification: 'L' });
}

function addLineElement() {
  elementService.createElement('LINE', { width: 200, thickness: 3, orientation: 'H' });
}

function addGraphicSymbolElement() {
  elementService.createElement('GRAPHICSYMBOL', { symbol: 'A', height: 100, width: 100, orientation: 'N' });
}

function addDiagonalLineElement() {
  elementService.createElement('DIAGONALLINE', { width: 150, height: 100, thickness: 3, color: 'B', orientation: 'R' });
}

function addCircleElement() {
  elementService.createElement('CIRCLE', { width: 80, height: 80, thickness: 3, color: 'B' });
}

function addRawElement() {
  elementService.createElement('RAW', { text: '' });
}

let pendingGraphicReplaceId = null;

async function handleGraphicFileSelected(event) {
  const file = event.target.files && event.target.files[0];
  event.target.value = '';
  const replaceId = pendingGraphicReplaceId;
  pendingGraphicReplaceId = null;
  if (!file) return;

  const dataUrl = await readFileAsDataUrl(file).catch(() => null);
  if (!dataUrl) return;

  const dpmm = state.labelSettings?.dpmm || 8;
  const labelWidthDots = Math.round((state.labelSettings?.width || 50) * dpmm);
  const labelHeightDots = Math.round((state.labelSettings?.height || 50) * dpmm);
  const maxDots = Math.max(8, Math.floor(Math.min(labelWidthDots, labelHeightDots) * 0.8));

  if (replaceId) {
    const target = state.elements.find(el => String(el.id) === replaceId);
    if (!target) return;
    let result;
    try {
      const probe = await loadImageNaturalSize(dataUrl);
      const desired = target.widthDots && target.isEditable && target.isEditable()
        ? target.widthDots
        : Math.max(8, Math.min(probe.width, maxDots));
      result = await imageToBitmap(dataUrl, desired, target.threshold ?? 128);
    } catch (err) {
      console.error('Failed to rasterize replacement graphic:', err);
      return;
    }
    target.opaqueRaw = null;
    target.sourceDataUrl = dataUrl;
    target.encodingFormat = 'A';
    target.crcWarning = false;
    target.threshold = target.threshold ?? 128;
    target.setBitmap(result);
    onGraphicElementUpdated(target, { rerenderPanel: true });
    return;
  }

  let result;
  try {
    const probe = await loadImageNaturalSize(dataUrl);
    const targetWidth = Math.max(8, Math.min(probe.width, maxDots));
    result = await imageToBitmap(dataUrl, targetWidth, 128);
  } catch (err) {
    console.error('Failed to rasterize graphic image:', err);
    return;
  }

  elementService.createElement('GRAPHIC', {
    sourceDataUrl: dataUrl,
    widthDots: result.widthDots,
    heightDots: result.heightDots,
    bytesPerRow: result.bytesPerRow,
    threshold: 128,
    encodingFormat: 'A',
    bytes: result.bytes,
    imageData: result.imageData,
    naturalAspectRatio: result.naturalAspectRatio,
  });
}

async function reencodeGraphicElement(element, opts = {}) {
  if (!element || !element.sourceDataUrl) return;
  const widthDots = Math.max(8, Math.min(32000, opts.widthDots ?? element.widthDots));
  const threshold = Math.max(1, Math.min(255, opts.threshold ?? element.threshold ?? 128));
  // When unlocked, preserve the user's current heightDots on a width-only
  // change so it doesn't auto-derive from the source aspect.
  const heightOpt = opts.heightDots ?? (element.aspectLocked === false ? element.heightDots : null);
  const heightDots = heightOpt ? Math.max(1, Math.round(heightOpt)) : null;
  // Monotonic token: if a newer reencode starts before this one resolves,
  // drop the stale result instead of overwriting the latest dimensions.
  element._reencodeSeq = (element._reencodeSeq || 0) + 1;
  const seq = element._reencodeSeq;
  let result;
  try {
    result = await imageToBitmap(element.sourceDataUrl, widthDots, threshold, heightDots);
  } catch (err) {
    console.error('Failed to re-encode graphic:', err);
    return;
  }
  if (element._reencodeSeq !== seq) return;
  element.threshold = threshold;
  element.setBitmap(result);
  // Width change auto-derives a new height — patch the readonly height field
  // so the panel doesn't show a stale value. Full re-render would steal focus
  // from the input the user is still interacting with.
  // Only patch when locked: when unlocked, the user owns the value.
  const widthChanged = 'widthDots' in opts;
  onGraphicElementUpdated(element, { patchHeightDisplay: widthChanged && element.aspectLocked !== false });
}

function onGraphicElementUpdated(element, options = {}) {
  updateZPLOutput();
  updateElementsList();
  renderCanvasPreview();
  scheduleHistoryCommit(`element-${element.id}`, `Updated ${element.type} properties`, {
    kind: 'edit',
    detail: element.getDisplayName(),
  });
  if (options.rerenderPanel) {
    renderPropertiesPanel();
  } else if (options.patchHeightDisplay) {
    const heightField = document.getElementById('prop-graphic-height');
    if (heightField) heightField.value = element.heightDots;
  }
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

function loadImageNaturalSize(dataUrl) {
  return loadImage(dataUrl, 'Image load failed')
    .then(img => ({ width: img.naturalWidth, height: img.naturalHeight }));
}

// Serialization functions (delegated to SerializationService)
function serializeElement(element) {
  return serializationService.serializeElement(element);
}

function createElementFromData(data, options = {}) {
  return serializationService.createElementFromData(data, options);
}

function pasteElementFromData(data, options = {}) {
  // The clipboard holds an array (multi-select copy) or a single object.
  if (Array.isArray(data)) {
    if (data.length === 1) {
      elementService.pasteElement(data[0], createElementFromData, options);
    } else if (data.length > 1) {
      elementService.pasteElements(data, createElementFromData);
    }
    return;
  }
  elementService.pasteElement(data, createElementFromData, options);
}

// Render Properties Panel
const ZPL_DOC_MAP = {
  TEXT: { command: '^A', url: 'https://docs.zebra.com/us/en/printers/software/zpl-pg/c-zpl-zpl-commands/r-zpl-a.html' },
  TEXTBLOCK: { command: '^TB', url: 'https://docs.zebra.com/us/en/printers/software/zpl-pg/c-zpl-zpl-commands/r-zpl-tb.html' },
  FIELDBLOCK: { command: '^FB', url: 'https://docs.zebra.com/us/en/printers/software/zpl-pg/c-zpl-zpl-commands/r-zpl-fb.html' },
  BARCODE: { command: '^BC', url: 'https://docs.zebra.com/us/en/printers/software/zpl-pg/c-zpl-zpl-commands/r-zpl-bc.html' },
  QRCODE: { command: '^BQ', url: 'https://docs.zebra.com/us/en/printers/software/zpl-pg/c-zpl-zpl-commands/r-zpl-bq.html' },
  BOX: { command: '^GB', url: 'https://docs.zebra.com/us/en/printers/software/zpl-pg/c-zpl-zpl-commands/r-zpl-gb.html' },
  LINE: { command: '^GB', url: 'https://docs.zebra.com/us/en/printers/software/zpl-pg/c-zpl-zpl-commands/r-zpl-gb.html' },
  DIAGONALLINE: { command: '^GD', url: 'https://docs.zebra.com/us/en/printers/software/zpl-pg/c-zpl-zpl-commands/r-zpl-gd.html' },
  CIRCLE: { command: '^GE', url: 'https://docs.zebra.com/us/en/printers/software/zpl-pg/c-zpl-zpl-commands/r-zpl-ge.html' },
  GRAPHIC: { command: '^GF', url: 'https://docs.zebra.com/us/en/printers/software/zpl-pg/c-zpl-zpl-commands/r-zpl-gf.html' },
  GRAPHICSYMBOL: { command: '^GS', url: 'https://docs.zebra.com/us/en/printers/software/zpl-pg/c-zpl-zpl-commands/r-zpl-gs.html' },
};

// A locked Circle exports ^GC; an unlocked Ellipse exports ^GE, so the doc link
// follows the aspect lock.
const ZPL_GC_DOC = { command: '^GC', url: 'https://docs.zebra.com/us/en/printers/software/zpl-pg/c-zpl-zpl-commands/r-zpl-gc.html' };

const ZPL_DOC_BASE = 'https://docs.zebra.com/us/en/printers/software/zpl-pg/c-zpl-zpl-commands/';

// Build a Zebra doc entry from a ZPL command (e.g. '^B3' -> r-zpl-b3.html).
function zplDocFor(command) {
  return { command, url: `${ZPL_DOC_BASE}r-zpl-${command.slice(1).toLowerCase()}.html` };
}

function resolveZplDoc(element) {
  if (!element) return null;
  if (element.type === 'CIRCLE' && element.aspectLocked !== false) return ZPL_GC_DOC;
  // Barcodes/QR codes carry a symbology that selects the ZPL command, so the
  // link tracks the chosen symbology rather than the element type.
  if (element.type === 'BARCODE' || element.type === 'QRCODE') {
    const meta = SYMBOLOGY_META[resolveSymbology(element)];
    if (meta) return zplDocFor(meta.code);
  }
  return ZPL_DOC_MAP[element.type] || null;
}

function renderPropertiesPanel() {
  syncRecallGraphics(state.elements, state.labelSettings);
  const selected = state.getSelectedElements();
  const html = propertiesPanelRenderer.render(selected);
  propertiesPanel.innerHTML = html;

  if (selected.length === 1) {
    attachPropertyListeners(selected[0]);
  } else if (selected.length > 1) {
    attachGroupActionListeners();
  }

  updateZplDocLink();
}

// Wire the group action buttons (align/distribute/delete) shown in the
// multi-selection summary panel.
function attachGroupActionListeners() {
  propertiesPanel.querySelectorAll('[data-group-align]').forEach(btn => {
    btn.addEventListener('click', () => runGroupAlignment(btn.dataset.groupAlign));
  });
  propertiesPanel.querySelectorAll('[data-group-distribute]').forEach(btn => {
    btn.addEventListener('click', () => runGroupDistribute(btn.dataset.groupDistribute));
  });
  propertiesPanel.querySelectorAll('[data-group-align-label]').forEach(btn => {
    btn.addEventListener('click', () => runGroupAlignToLabel(btn.dataset.groupAlignLabel));
  });
  propertiesPanel.querySelectorAll('[data-group-match]').forEach(btn => {
    btn.addEventListener('click', () => runGroupMatchSize(btn.dataset.groupMatch));
  });
  const del = propertiesPanel.querySelector('[data-group-action="delete"]');
  if (del) del.addEventListener('click', () => deleteSelectedElements());
}

// Sync the ZPL doc link to the current selection. Kept separate from the panel
// render so it can also refresh on property changes (e.g. toggling a Circle's
// aspect lock flips the link between ^GC and ^GE without a full re-render).
function updateZplDocLink() {
  const docLink = document.getElementById('zpl-doc-link');
  if (!docLink) return;
  // No single ZPL command applies to a multi-selection.
  const doc = state.selectionCount > 1 ? null : resolveZplDoc(state.selectedElement);
  if (doc) {
    docLink.textContent = `${doc.command} docs`;
    docLink.href = doc.url;
    docLink.removeAttribute('hidden');
  } else {
    docLink.setAttribute('hidden', '');
  }
}

// Update Elements List
function updateElementsList() {
  renderStoredGraphics();
  const html = elementsListRenderer.render(state.elements, state.getSelectedElements(), state.warnings);
  elementsList.innerHTML = html;
  // Placeholders are discovered from element Content, so the list of Preview Data
  // rows can change with any element edit.
  renderPreviewDataPanel();
}

function renderPreviewDataPanel() {
  previewDataPanel?.render(state.elements, state.labelSettings);
}

/**
 * The single write path for Preview Data, shared by the Preview Data panel, the
 * inline Preview Value rows in Element Properties, and the Host in Embed mode.
 * Both editors show the same values, so each one syncs the other's inputs in
 * place rather than re-rendering it out from under the caret.
 */
function applyPreviewData(previewData) {
  state.updateLabelSettings({ previewData });
  renderCanvasPreview();
  renderPreviewDataPanel();
  syncInlinePreviewValues();
  scheduleHistoryCommit("preview-data", "Updated preview data", { kind: "settings" });
}

function syncInlinePreviewValues() {
  const values = state.labelSettings.previewData || {};
  for (const input of document.querySelectorAll("[data-content-placeholder]")) {
    if (input === document.activeElement) continue;
    input.value = values[input.dataset.contentPlaceholder] ?? "";
    autoGrowTextarea(input);
  }
}

/** Open the Preview Data section and put the caret in it. */
function revealPreviewDataPanel() {
  workspace.focusPanel("preview-data");
  document.querySelector("#preview-data-panel [data-placeholder]")?.focus();
}

function revealGraphicsPanel(highlightPath = null) {
  workspace.focusPanel("graphics");
  if (highlightPath) {
    const entry = findGraphic(state.labelSettings.storedGraphics, highlightPath);
    requestAnimationFrame(() => storedGraphicsManager.highlight(entry?.path || highlightPath));
  }
}

// Element operations (delegated to ElementService)
function deleteElement(id) {
  elementService.deleteElement(id);
}

function moveElementUp(index) {
  const previousPositions = captureElementListPositions();
  if (elementService.moveElement(index, 'up')) {
    animateElementListReorder(previousPositions);
  }
}

function moveElementDown(index) {
  const previousPositions = captureElementListPositions();
  if (elementService.moveElement(index, 'down')) {
    animateElementListReorder(previousPositions);
  }
}

function moveElementToTop(index) {
  const previousPositions = captureElementListPositions();
  if (elementService.moveElement(index, 'top')) {
    animateElementListReorder(previousPositions);
  }
}

function moveElementToBottom(index) {
  const previousPositions = captureElementListPositions();
  if (elementService.moveElement(index, 'bottom')) {
    animateElementListReorder(previousPositions);
  }
}

function captureElementListPositions() {
  const positions = new Map();
  elementsList.querySelectorAll('.element-item').forEach((item) => {
    positions.set(item.dataset.id, item.getBoundingClientRect());
  });
  return positions;
}

function animateElementListReorder(previousPositions) {
  const items = elementsList.querySelectorAll('.element-item');
  items.forEach((item) => {
    const previous = previousPositions.get(item.dataset.id);
    if (!previous) return;
    const next = item.getBoundingClientRect();
    const deltaY = previous.top - next.top;
    if (!deltaY) return;
    item.style.transition = 'none';
    item.style.transform = `translateY(${deltaY}px)`;
  });

  requestAnimationFrame(() => {
    items.forEach((item) => {
      if (!item.style.transform) return;
      item.style.transition = 'transform 0.2s ease';
      item.style.transform = 'translateY(0)';
      item.addEventListener(
        'transitionend',
        () => {
          item.style.transition = '';
          item.style.transform = '';
        },
        { once: true }
      );
    });
  });
}



// Alignment operations (delegated to AlignmentService)
function applyAlignmentAction(action, element) {
  alignmentService.applyAlignment(viewToLabelAlignAction(action), element, state.labelSettings, canvasRenderer);
}

function attachPropertyListeners(element) {
  propertyListenersManager.attachListeners(element, propertiesPanel);
}

// Update ZPL Output
function updateZPLOutput() {
  syncRecallGraphics(state.elements, state.labelSettings);
  const zpl = zplGenerator.generateZPL(state.elements, state.labelSettings);
  zplOutputRaw.value = zpl;
  zplOutputHighlight.innerHTML = highlightZPL(zpl);
  zplOutputHighlight.classList.toggle("is-empty", zpl.trim().length === 0);
  if (workspace) workspace.updateInlineZpl(zpl);
  schedulePreviewRefresh();
}

// Cache for API preview — in-memory LRU keyed by the full Labelary request
// signature (dpmm + label size + ZPL). `currentPreviewUrl` tracks the object URL
// currently painted, so the previous frame can stay visible while a new render is
// in flight. Cached object URLs are revoked only on eviction.
const PREVIEW_CACHE_MAX = 30;
const previewCache = new Map();
let currentPreviewUrl = null;
let previewRequestId = 0;
let pendingPreviewFetches = 0;

// The rendering island only appears if a render is genuinely slow. Below this
// threshold we show nothing and keep the previous preview on screen, swapping
// crisply when the new one lands.
const RENDERING_INDICATOR_DELAY_MS = 500;
let renderingIslandTimer = null;

function buildPreviewCacheKey(dpmm, width, height, zpl) {
  return `${dpmm}|${width}|${height}|${zpl}`;
}

function cachePreviewResult(key, objectUrl, warnings) {
  previewCache.set(key, { objectUrl, warnings });
  if (previewCache.size > PREVIEW_CACHE_MAX) {
    const oldestKey = previewCache.keys().next().value;
    const oldest = previewCache.get(oldestKey);
    previewCache.delete(oldestKey);
    if (oldest) URL.revokeObjectURL(oldest.objectUrl);
  }
}

function showRenderingIndicator(visible) {
  renderingIsland.classList.toggle('hidden', !visible);
  refreshPreviewIcon.classList.toggle('animate-spin', visible);
}

function setRefreshSpinning(active) {
  if (active) pendingPreviewFetches++;
  else pendingPreviewFetches = Math.max(0, pendingPreviewFetches - 1);

  if (pendingPreviewFetches > 0) {
    // Arm the delayed reveal once; don't re-arm while it's already pending/shown.
    if (!renderingIslandTimer && renderingIsland.classList.contains('hidden')) {
      renderingIslandTimer = setTimeout(() => {
        renderingIslandTimer = null;
        if (pendingPreviewFetches > 0) showRenderingIndicator(true);
      }, RENDERING_INDICATOR_DELAY_MS);
    }
  } else {
    if (renderingIslandTimer) {
      clearTimeout(renderingIslandTimer);
      renderingIslandTimer = null;
    }
    showRenderingIndicator(false);
  }
}

async function fetchPreviewResponse(url, previewZpl, requestId, retriesRemaining = 1) {
  await waitForPreviewRequestWindow();

  if (requestId !== previewRequestId) {
    return null;
  }

  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "X-Linter": "On",
    },
    body: previewZpl,
  });

  if (response.status === 429 && retriesRemaining > 0) {
    return fetchPreviewResponse(url, previewZpl, requestId, retriesRemaining - 1);
  }

  return response;
}

// Update Preview using Labelary API
async function updatePreview() {
  const requestId = ++previewRequestId;
  const shouldPaintPreview = () => previewMode === 'api' || previewMode === 'overlay';

  if (state.elements.length === 0) {
    currentPreviewUrl = null;
    if (shouldPaintPreview()) {
      previewImage.classList.add('hidden');
      previewError.classList.add('hidden');
      previewPlaceholder.classList.remove('hidden');
    }
    state.clearWarnings();
    return;
  }

  // Generate preview ZPL with byte map for warning resolution
  const generated = zplGenerator.generatePreviewZPLWithMap(state.elements, state.labelSettings);
  // Downloads the label references but never carries: ~DY for custom fonts,
  // ~DG for stored graphics. Both are preview-only — exported ZPL keeps just
  // the ^CW / ^XG reference, and the install command is downloaded per item.
  const preamble = [
    buildFontDownloadPreamble(state.elements, state.labelSettings),
    buildGraphicDownloadPreamble(state.elements, state.labelSettings),
  ].filter(Boolean).join('\n');
  const prefix = preamble ? `${preamble}\n` : '';
  const previewZpl = prefix + generated.zpl;
  // The preamble is pure ASCII (~DY/~DG header + hex), so its string length is
  // its UTF-8 byte length.
  const byteShift = prefix.length;
  const byteMap = byteShift === 0 ? generated.byteMap : generated.byteMap.map(entry => ({
    ...entry,
    startByte: entry.startByte + byteShift,
    endByte: entry.endByte + byteShift,
  }));
  const { width, height, dpmm } = state.labelSettings;
  // Key on the compact preamble signatures rather than the multi-MB preamble;
  // it is fully determined by the referenced fonts' and graphics' identities.
  const cacheKey = buildPreviewCacheKey(dpmm, width, height,
    `${fontPreambleSignature(state.elements, state.labelSettings)}\n`
    + `${graphicPreambleSignature(state.elements, state.labelSettings)}\n${generated.zpl}`);

  // Cache hit — reuse the rendered image and its warnings (LRU bump).
  const cached = previewCache.get(cacheKey);
  if (cached) {
    previewCache.delete(cacheKey);
    previewCache.set(cacheKey, cached);
    currentPreviewUrl = cached.objectUrl;
    if (cached.warnings.length > 0) {
      state.setWarnings(cached.warnings);
    } else {
      state.clearWarnings();
    }
    if (shouldPaintPreview()) {
      previewError.classList.add('hidden');
      previewPlaceholder.classList.add('hidden');
      previewImage.src = cached.objectUrl;
      previewImage.classList.remove('hidden');
    }
    return;
  }

  // Keep the previous render visible while the new one is fetched.
  // The spinner indicates the in-flight request.
  if (shouldPaintPreview()) {
    previewError.classList.add('hidden');
    previewPlaceholder.classList.add('hidden');
    if (currentPreviewUrl) {
      previewImage.src = currentPreviewUrl;
      previewImage.classList.remove('hidden');
    } else {
      previewImage.classList.add('hidden');
    }
  }

  setRefreshSpinning(true);
  try {
    // Convert mm to inches for the API (1 inch = 25.4 mm)
    const widthInches = width / 25.4;
    const heightInches = height / 25.4;
    const url = `https://api.labelary.com/v1/printers/${dpmm}dpmm/labels/${widthInches}x${heightInches}/0/`;

    const response = await fetchPreviewResponse(url, previewZpl, requestId);

    if (!response) {
      return;
    }

    if (!response.ok) {
      throw new Error(`HTTP error! status: ${response.status}`);
    }

    if (requestId !== previewRequestId) {
      return;
    }

    // Parse linter warnings from response header
    const warningsHeader = response.headers.get('X-Warnings');
    let resolvedWarnings = [];
    if (warningsHeader) {
      const parsed = warningParser.parse(warningsHeader);
      resolvedWarnings = warningParser.resolveElements(parsed, byteMap);
      state.setWarnings(resolvedWarnings);
    } else {
      state.clearWarnings();
    }

    const blob = await response.blob();
    const imageUrl = URL.createObjectURL(blob);

    if (requestId !== previewRequestId) {
      URL.revokeObjectURL(imageUrl);
      return;
    }

    // Cache the render (image + warnings) under its request signature; the LRU
    // owns the object URL and revokes it on eviction.
    cachePreviewResult(cacheKey, imageUrl, resolvedWarnings);
    currentPreviewUrl = imageUrl;

    if (shouldPaintPreview()) {
      previewImage.src = imageUrl;
      previewImage.classList.remove('hidden');
    }

  } catch (error) {
    if (requestId !== previewRequestId) {
      return;
    }
    console.error("Preview error:", error);
    if (shouldPaintPreview()) {
      previewImage.classList.add('hidden');
      previewError.classList.remove('hidden');
    }
    state.clearWarnings();
  } finally {
    setRefreshSpinning(false);
  }
}

// Copy ZPL to Clipboard
async function copyZPL() {
  const text = zplOutputRaw.value;
  const copied = await copyTextToClipboard(text);
  if (!copied) {
    showToast('Failed to copy ZPL. Please select and copy the text manually.', 'error');
    return;
  }

  // Visual feedback
  copyBtnLabel.textContent = "Copied!";
  copyBtn.classList.remove('bg-slate-800', 'hover:bg-slate-700');
  copyBtn.classList.add('bg-green-600', 'hover:bg-green-700');

  setTimeout(() => {
    copyBtnLabel.textContent = "Copy";
    copyBtn.classList.remove('bg-green-600', 'hover:bg-green-700');
    copyBtn.classList.add('bg-slate-800', 'hover:bg-slate-700');
    // Re-sync disabled styling in case elements changed during the feedback window
    updateCopyExportUI();
  }, 2000);
}

async function copyTextToClipboard(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall back to execCommand copy below.
    }
  }
  return fallbackCopyZPL(text);
}

function fallbackCopyZPL(text) {
  // Don't select #zpl-output-raw: while collapsed, the ZPL body is
  // display:none, so select() is a no-op and execCommand copies nothing
  // (while still reporting success). A temporary textarea on <body> works
  // regardless of layout.
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.left = '-9999px';
  document.body.appendChild(ta);
  ta.select();
  ta.setSelectionRange(0, text.length); // For mobile devices
  let ok = false;
  try { ok = document.execCommand("copy"); } catch { ok = false; }
  document.body.removeChild(ta);
  return ok;
}


// Export Template to JSON
function exportTemplate() {
  templateManager.exportToFile(state.elements, state.labelSettings);
}

function downloadZPL() {
  const zpl = zplGenerator.generateZPL(state.elements, state.labelSettings);
  const name = (currentTemplateMetadata?.name || '')
    .trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  templateManager.downloadFile(`${name || 'zpl-template'}.zpl`, zpl, 'text/plain');
}

// Open a .zpl file from disk and route it through the ZPL import modal so
// parser warnings get the same review UI as pasted ZPL.
async function handleOpenZPLFile(event) {
  const file = event.target.files[0];
  event.target.value = ''; // allow re-picking the same file
  if (!file) return;

  const text = await file.text();
  openZPLImportModal();
  zplImportInput.value = text;
  handleZPLImport();
}

function openInLabelary() {
  const { width, height, dpmm } = state.labelSettings;
  const zpl = zplGenerator.generateZPL(state.elements, state.labelSettings);
  const qs =
    `density=${dpmm}` +
    `&quality=grayscale` +
    `&width=${width}` +
    `&height=${height}` +
    `&units=mm` +
    `&index=0` +
    `&rotation=0` +
    `&zpl=${encodeURIComponent(zpl)}`;
  window.open(`https://labelary.com/viewer.html?${qs}`, '_blank', 'noopener');
}

// Export for Gallery (also reused for Save to Drive via driveMode)
function openExportGalleryModal(driveMode = false) {
  const meta = currentTemplateMetadata || {};
  document.getElementById('gallery-name').value = meta.name || '';
  document.getElementById('gallery-use').value = meta.use || 'shipping';
  document.getElementById('gallery-desc').value = meta.desc || '';
  document.getElementById('gallery-tags').value = (meta.tags || []).join(', ');

  driveDoc.driveMode = driveMode;
  const titleEl = exportGalleryModal.querySelector('h2');
  if (titleEl) titleEl.textContent =
    driveMode === 'update' ? 'Edit Template' :
    driveMode === 'create' ? 'Save to Google Drive' :
    'Export for Gallery';
  if (exportGalleryConfirmBtn) {
    exportGalleryConfirmBtn.textContent =
      driveMode === 'update' ? 'Save' :
      driveMode === 'create' ? 'Save to Drive' :
      'Export JSON';
  }

  exportGalleryModal.showModal();
  document.getElementById('gallery-name').focus();
}

function deriveMediaString(labelSettings) {
  const w = labelSettings.width;
  const h = labelSettings.height;
  return `${w}×${h} mm`;
}

function closeExportGalleryModal() {
  exportGalleryModal.close();
}

async function doExportForGallery() {
  const name = document.getElementById('gallery-name').value.trim();
  const use = document.getElementById('gallery-use').value;
  const desc = document.getElementById('gallery-desc').value.trim();
  const tagsRaw = document.getElementById('gallery-tags').value.trim();

  if (!name || !desc) {
    showToast('Name and description are required.', 'error');
    return;
  }

  const tags = tagsRaw
    ? tagsRaw.split(',').map(s => s.trim()).filter(Boolean)
    : [];

  const serialized = JSON.parse(serializationService.exportTemplate(state.elements, state.labelSettings));

  const metadata = {
    name,
    use,
    media: deriveMediaString(serialized.labelSettings),
    tags,
    desc,
  };

  // Preserve addedAt from the loaded template if it had one.
  if (currentTemplateMetadata && currentTemplateMetadata.addedAt) {
    metadata.addedAt = currentTemplateMetadata.addedAt;
  }

  const galleryExport = {
    metadata,
    elements: serialized.elements,
    labelSettings: serialized.labelSettings,
  };

  // Drive-save branch.
  if (driveDoc.driveMode) {
    closeExportGalleryModal();
    try {
      setSaving(true);
      if (driveDoc.driveMode === 'update') {
        // Rename / edit existing file in place.
        const updated = await updateTemplate({ fileId: driveDoc.fileId, name, json: galleryExport });
        document.dispatchEvent(new CustomEvent('drive:template-saved', {
          detail: { json: galleryExport, fileMeta: { id: driveDoc.fileId, name: updated.name, modifiedTime: updated.modifiedTime } }
        }));
        showToast('Saved', 'success');
      } else {
        // 'create' — Save As or first save.
        const created = await createTemplate({ name, json: galleryExport });
        driveDoc.fileId = created.id;
        document.dispatchEvent(new CustomEvent('drive:template-saved', {
          detail: { json: galleryExport, fileMeta: { id: created.id, name: created.name, modifiedTime: created.modifiedTime, createdTime: created.createdTime } }
        }));
        syncEditorUrlForDrive();
        showToast('Saved to Drive', 'success');
      }
      currentTemplateMetadata = metadata;
      updateDriveChipLabel();
      updateDriveSaveBtnState();
      document.title = metadata.name + ' — Zebra ZPL Editor';
      setSaving(false);
      markClean();
    } catch (err) {
      setSaving(false);
      console.warn('Drive save failed:', err);
      showToast('Couldn\'t save to Drive: ' + (err.message || ''), 'error');
    }
    return;
  }

  // Default download path (unchanged).
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  const blob = new Blob([JSON.stringify(galleryExport, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = (slug || 'gallery-template') + '.json';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);

  closeExportGalleryModal();
}

// Share Template via URL
async function shareTemplate() {
  try {
    const url = await urlShareService.generateShareUrl(state.elements, state.labelSettings);
    const copied = await copyTextToClipboard(url);
    if (!copied) {
      throw new Error('Clipboard copy failed');
    }

    // Visual feedback
    shareBtnLabel.textContent = "Link Copied!";
    shareBtn.classList.remove('bg-indigo-600', 'hover:bg-indigo-700');
    shareBtn.classList.add('bg-green-600', 'hover:bg-green-700');

    setTimeout(() => {
      shareBtnLabel.textContent = "Share";
      shareBtn.classList.remove('bg-green-600', 'hover:bg-green-700');
      shareBtn.classList.add('bg-indigo-600', 'hover:bg-indigo-700');
      updateCopyExportUI();
    }, 2000);
  } catch (error) {
    console.error('Failed to share template URL:', error);
    showToast('Failed to copy share link. Please try exporting as a file instead.', 'error');
  }
}

// Handle File Import
function handleFileImport(event) {
  templateManager.handleFileImport(
    event,
    (template) => importTemplate(template),
    (error) => showToast("Error importing template: " + error, 'error')
  );
}

// ZPL Import Modal
let pendingZPLResult = null;

function openZPLImportModal() {
  zplImportInput.value = '';
  zplImportWarnings.classList.add('hidden');
  zplImportWarningsList.innerHTML = '';
  zplImportConfirmBtn.textContent = 'Import';
  pendingZPLResult = null;
  zplImportModal.showModal();
  zplImportInput.focus();
}

function closeZPLImportModal() {
  zplImportModal.close();
  pendingZPLResult = null;
}

function handleZPLImport() {
  const zplText = zplImportInput.value.trim();
  if (!zplText) return;

  // If we already parsed and showed warnings, proceed with import on second click
  if (pendingZPLResult) {
    void finalizeZPLImport(pendingZPLResult);
    pendingZPLResult = null;
    return;
  }

  const dpmm = state.labelSettings.dpmm || 8;
  const labelHeightVal = state.labelSettings.height || 50;
  const result = zplParser.parse(zplText, { dpmm, labelHeight: labelHeightVal });

  if (result.warnings.length > 0) {
    // Show warnings inline, change button to "Import Anyway"
    zplImportWarnings.classList.remove('hidden');
    zplImportWarningsList.innerHTML = result.warnings
      .map(w => {
        const cmd = w.command ? `<code class="bg-amber-100 px-1 rounded">${escapeHtml(w.command)}</code> ` : '';
        return `<li>${cmd}${escapeHtml(w.message)}</li>`;
      })
      .join('');
    zplImportConfirmBtn.textContent = 'Import Anyway';
    pendingZPLResult = result;
  } else {
    // No warnings, import directly
    void finalizeZPLImport(result);
  }
}

// Imported ~DY sources carry no sha256 (the parser is synchronous); compute
// the real content hashes before the fonts enter app state and history.
async function finalizeZPLImport(result) {
  await normalizeCustomFontSources(result.labelSettings.customFonts);
  importTemplate({
    elements: result.elements,
    labelSettings: result.labelSettings
  });
  closeZPLImportModal();
}

// Import Template from JSON
function importTemplate(template, { historyLabel = "Imported template", historyKind = "import", replaceHistory = true } = {}) {
  // Every load path (gallery, share URL, file import, Drive, embed, New) funnels
  // through here, so this is the one place the pre-Content format is upgraded.
  // Must run before the label settings below are merged — it seeds Preview Data.
  serializationService.migrateTemplate(template);

  // Reset viewport to Fit for the new template — different label dimensions
  // need a fresh fit, and the user's prior zoom/pan no longer makes sense.
  isAtFit = true;
  panX = 0;
  panY = 0;
  updateCanvasInsets();
  viewRotation = 0;
  updateViewRotationLabel();

  // Clear the painted Labelary preview so the old template doesn't flash in
  // overlay mode. The cache keeps its entries (keyed by request signature); the
  // new template renders under its own key.
  currentPreviewUrl = null;
  previewImage.classList.add('hidden');

  // Clear current elements
  state.setElements([]);
  state.setSelectedElement(null);
  state.clearWarnings();

  currentTemplateMetadata = template.metadata || null;
  updateDriveChipLabel();

  // Import label settings. Overlay the payload onto fresh defaults so fields
  // absent from older/partial payloads (e.g. mediaTracking) reset to their
  // default instead of leaking ^MN/^LL from the previously open label.
  const defaultLabelSettings = new AppState().labelSettings;
  state.updateLabelSettings({ ...defaultLabelSettings, ...template.labelSettings });
  // Repopulates the font pickers from the imported custom fonts too.
  syncLabelSettingsInputs();

  // Recreate elements from template. Pass the label default so inherited bitmap
  // sizes snap to the right grid.
  const importedElements = template.elements
    .map(elementData => createElementFromData(elementData, { keepId: false, labelFontId: state.labelSettings.fontId, customFonts: state.labelSettings.customFonts }))
    .filter(element => element !== null);

  // Set all imported elements at once
  state.setElements(importedElements);

  // Update UI
  interactionHandler.updateElements(state.elements);
  updateElementsList();
  renderPropertiesPanel();
  updateZPLOutput();
  renderCanvasPreview();
  if (replaceHistory) {
    resetHistory(historyLabel, { kind: historyKind });
  } else {
    // The document was swapped under an editor the user has already been
    // working in, so history survives and the swap is one more step on it —
    // Undo goes back to what they had. The pending debounced commits belong to
    // the document that just left and would commit under its label.
    state.clearHistoryCommitTimers();
    pushHistory(historyLabel, { kind: historyKind });
  }
  updateCopyExportUI();
}

function handleHistoryClick(e) {
  historyPanelUI.handleClick(e);
}

function openHistoryPanel() {
  historyPanelUI.open();
}

function closeHistoryPanel() {
  historyPanelUI.close();
}

// ============================================================
// Drive: editor-side wiring (Save button, Ctrl+S, name input,
// header chip, beforeunload, toasts).
// ============================================================

function updateDriveSaveBtnState() {
  // The Save / Save as… / Edit details items live in the Template menu and stay
  // visible but disabled when not usable (per the "disabled when not active" rule).
  const connected = isDriveConfigured() && driveAuth.isConnected();
  const saveBtn = document.getElementById('drive-menu-save');
  const saveAsBtn = document.getElementById('drive-menu-save-as');
  const renameBtn = document.getElementById('drive-menu-rename');

  if (saveBtn) {
    saveBtn.disabled = !connected;
    saveBtn.dataset.tooltip = connected ? 'Save to Google Drive' : 'Connect Google Drive to save';
  }
  if (saveAsBtn) {
    saveAsBtn.disabled = !connected;
    saveAsBtn.dataset.tooltip = connected ? 'Save as a new template' : 'Connect Google Drive to save';
  }
  if (renameBtn) {
    renameBtn.disabled = !connected || !driveDoc.fileId;
    renameBtn.dataset.tooltip = !connected
      ? 'Connect Google Drive to save'
      : (driveDoc.fileId ? 'Edit template details' : 'Save the template to Drive first');
  }
}

function updateDriveChipLabel() {
  // Header-left document name — shown only in the Editor view.
  const wrap = document.getElementById('editor-doc-name');
  const text = document.getElementById('editor-doc-name-text');
  if (!wrap || !text) return;
  const inEditor = getCurrentView() === 'editor';
  wrap.classList.toggle('hidden', !inEditor);
  wrap.classList.toggle('flex', inEditor);
  text.textContent = (currentTemplateMetadata && currentTemplateMetadata.name) || 'Untitled template';
}

function syncEditorUrlForDrive() {
  if (!driveDoc.fileId) return;
  try {
    const url = new URL(window.location.href);
    if (url.searchParams.get('drive') !== driveDoc.fileId) {
      url.searchParams.set('drive', driveDoc.fileId);
      window.history.replaceState({}, '', url.toString());
    }
  } catch {
    // best-effort
  }
}

async function saveToDrive() {
  if (!isDriveConfigured()) {
    showToast('Google Drive is not configured. See src/config/drive-config.js.', 'error');
    return;
  }
  if (!driveAuth.isConnected()) {
    showToast('Connect Google Drive first.', 'error');
    return;
  }
  if (state.elements.length === 0) {
    showToast('Add at least one element before saving.', 'error');
    return;
  }

  // First save → reuse Export-for-Gallery modal to collect metadata.
  if (!driveDoc.fileId) {
    openExportGalleryModal('create');
    return;
  }

  // Subsequent save → silent PATCH.
  const name = (currentTemplateMetadata && currentTemplateMetadata.name) || 'Untitled template';
  const serialized = JSON.parse(serializationService.exportTemplate(state.elements, state.labelSettings));
  const meta = currentTemplateMetadata || {};
  const payload = {
    metadata: {
      name,
      use: meta.use || 'shipping',
      media: deriveMediaString(serialized.labelSettings),
      tags: meta.tags || [],
      desc: meta.desc || '',
    },
    elements: serialized.elements,
    labelSettings: serialized.labelSettings,
  };
  try {
    setSaving(true);
    const updated = await updateTemplate({ fileId: driveDoc.fileId, name, json: payload });
    document.dispatchEvent(new CustomEvent('drive:template-saved', {
      detail: { json: payload, fileMeta: { id: driveDoc.fileId, name: updated.name, modifiedTime: updated.modifiedTime } }
    }));
    currentTemplateMetadata = payload.metadata;
    setSaving(false);
    markClean();
    updateDriveChipLabel();
    showToast('Saved', 'success');
  } catch (err) {
    setSaving(false);
    console.warn('Drive update failed:', err);
    showToast('Couldn\'t save: ' + (err.message || ''), 'error');
  }
}

function wireDriveEditorBindings() {
  // Save / Save as… / Edit details now live in the Template menu (#zpl-more-menu).
  const menuSave = document.getElementById('drive-menu-save');
  if (menuSave) menuSave.addEventListener('click', () => {
    closeZPLMoreMenu();
    saveToDrive();
  });
  const menuSaveAs = document.getElementById('drive-menu-save-as');
  if (menuSaveAs) menuSaveAs.addEventListener('click', () => {
    closeZPLMoreMenu();
    openExportGalleryModal('create');
  });
  const menuRename = document.getElementById('drive-menu-rename');
  if (menuRename) menuRename.addEventListener('click', () => {
    closeZPLMoreMenu();
    openExportGalleryModal('update');
  });

  // Ctrl/Cmd+S → Save to Drive (suppress browser save-page default). In embed
  // mode the Drive entry points are hidden, so the shortcut only swallows the
  // browser default instead of warning about a connection the host can't make.
  document.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && (e.key === 's' || e.key === 'S')) {
      e.preventDefault();
      if (isEmbedMode()) return;
      saveToDrive();
    }
  });

  // Confirm-on-close if dirty. Not in embed mode: the host owns the close
  // decision there and gets `change` pings to warn on its own terms.
  if (!isEmbedMode()) window.addEventListener('beforeunload', (e) => {
    if (driveDoc.dirty) {
      e.preventDefault();
      e.returnValue = '';
      return '';
    }
  });

  // Initial UI sync
  updateSaveStatusUI();
  updateDriveSaveBtnState();
  updateDriveChipLabel();

  // Mount header chip and listen for auth state changes.
  renderEditorHeaderChip();
  driveAuth.subscribe(renderEditorHeaderChip);
  driveAuth.subscribe(updateDriveSaveBtnState);
  driveAuth.subscribe(updateSaveStatusUI);
  driveAuth.refreshProfileIfMissing();
}

async function connectDriveFromEditor() {
  try {
    await driveAuth.signIn();
    if (!driveAuth.getFolder()) {
      const folder = await driveAuth.pickFolder();
      driveAuth.setFolder(folder.id, folder.name);
    }
    showToast('Connected to Google Drive', 'success');
  } catch (err) {
    if (err && /cancelled/i.test(err.message || '')) return;
    console.warn('Drive connect failed:', err);
    showToast(err.message || 'Failed to connect', 'error');
  }
}

function renderEditorHeaderChip() {
  // Only the active view owns the shared #drive-auth-chip slot — bail when
  // the gallery is showing so we don't clobber its rendering.
  if (getCurrentView() !== 'editor') return;
  const host = document.getElementById('drive-auth-chip');
  if (!host) return;

  if (!isDriveConfigured()) {
    host.innerHTML = '';
    unbindOutsideClick('editor-drive-profile');
    return;
  }

  const authState = driveAuth.getState();
  if (!authState.connected) {
    host.innerHTML = `<button id="editor-drive-connect-btn"
      class="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 transition-colors hover:border-blue-200 hover:bg-blue-50 hover:text-blue-700">
      <svg width="16" height="16" viewBox="0 0 87.3 78" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" class="shrink-0">
        <path fill="#0066da" d="M6.6 66.85l3.85 6.65c.8 1.4 1.95 2.5 3.3 3.3l13.75-23.8H0a7.3 7.3 0 0 0 1.05 3.55z"/>
        <path fill="#00ac47" d="M43.65 25L29.9 1.2C28.55 2 27.4 3.1 26.6 4.5L1.05 48.5A7.3 7.3 0 0 0 0 52h27.5z"/>
        <path fill="#ea4335" d="M73.55 76.8c1.35-.8 2.5-1.9 3.3-3.3l1.6-2.75 7.65-13.25c.7-1.2 1.05-2.5 1.05-3.8H59.8L73.55 76.8z"/>
        <path fill="#00832d" d="M43.65 25L57.4 1.2C56.05.45 54.55 0 52.9 0H34.4c-1.65 0-3.15.45-4.5 1.2z"/>
        <path fill="#2684fc" d="M59.8 52H27.5L13.75 75.8c1.35.75 2.85 1.2 4.5 1.2h50.3c1.65 0 3.15-.45 4.5-1.2z"/>
        <path fill="#ffba00" d="M73.4 26.5l-12.75-22.1c-.8-1.4-1.95-2.5-3.3-3.3L43.65 25 59.8 52h27.45a7.3 7.3 0 0 0-1.05-3.8z"/>
      </svg>
      <span>Connect Drive</span>
    </button>`;
    unbindOutsideClick('editor-drive-profile');
    document.getElementById('editor-drive-connect-btn').addEventListener('click', connectDriveFromEditor);
    return;
  }

  const profile = authState.profile || {};
  const initial = (profile.name || '?').charAt(0).toUpperCase();
  const avatarHtml = profile.picture
    ? `<img src="${escapeHtml(profile.picture)}" class="w-6 h-6 rounded-full object-cover flex-shrink-0" alt="">`
    : `<span class="w-6 h-6 rounded-full bg-blue-100 text-blue-700 text-[10px] font-bold inline-flex items-center justify-center flex-shrink-0">${escapeHtml(initial)}</span>`;

  host.innerHTML = `<div class="relative inline-flex items-center">
    <button id="editor-drive-profile-btn"
      class="inline-flex items-center gap-1.5 border border-slate-200 rounded-full py-[3px] pr-2.5 pl-[3px] text-xs font-medium text-slate-600 hover:bg-slate-50 transition-colors cursor-pointer bg-transparent"
      aria-haspopup="true" aria-expanded="false">
      ${avatarHtml}
      <span class="truncate max-w-[120px]">${escapeHtml(profile.name || 'Connected')}</span>
      <span class="material-icons-round text-[14px] text-slate-400">expand_more</span>
    </button>
    <div id="editor-drive-dropdown"
      class="hidden absolute top-[calc(100%+6px)] right-0 min-w-[220px] bg-white border border-slate-200 rounded-xl shadow-lg p-2 z-30">
      <button id="editor-drive-disconnect"
        class="flex items-center gap-2 w-full text-left text-[12.5px] font-medium text-red-500 px-2.5 py-1.5 rounded-lg hover:bg-red-50 transition-colors">
        <span class="material-icons-round text-[16px]">logout</span> Disconnect
      </button>
    </div>
  </div>`;

  const profileBtn = document.getElementById('editor-drive-profile-btn');
  const dropdown = document.getElementById('editor-drive-dropdown');

  profileBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const open = !dropdown.classList.contains('hidden');
    dropdown.classList.toggle('hidden', open);
    profileBtn.setAttribute('aria-expanded', String(!open));
  });

  // Slot-bound: each chip re-render (auth state change) replaces this handler.
  // Look up the nodes inside the handler — captured refs go stale across renders.
  bindOutsideClick('editor-drive-profile', () => {
    const dd = document.getElementById('editor-drive-dropdown');
    const btn = document.getElementById('editor-drive-profile-btn');
    if (dd) dd.classList.add('hidden');
    if (btn) btn.setAttribute('aria-expanded', 'false');
  });

  document.getElementById('editor-drive-disconnect').addEventListener('click', async () => {
    dropdown.classList.add('hidden');
    const ok = window.confirm('Disconnect Google Drive?\n\nYour templates remain in your Drive folder.');
    if (!ok) return;
    await driveAuth.disconnect();
  });
}


function showToast(message, kind) {
  const host = document.getElementById('toast-host');
  if (!host) {
    if (kind === 'error') console.warn(message); else console.log(message);
    return;
  }
  const el = document.createElement('div');
  const bg = kind === 'error' ? 'bg-red-600' : kind === 'success' ? 'bg-green-600' : 'bg-slate-800';
  el.className = `${bg} text-white text-xs font-medium px-3 py-2 rounded-lg shadow-lg pointer-events-auto flex items-center gap-2 max-w-sm`;
  el.style.animation = 'fadeIn 180ms ease-out';
  const icon = kind === 'error' ? 'error_outline' : kind === 'success' ? 'check_circle' : 'info';
  el.innerHTML = `<span class="material-icons-round text-[16px]">${icon}</span><span></span>`;
  el.querySelector('span:last-child').textContent = message;
  host.appendChild(el);
  setTimeout(() => {
    el.style.transition = 'opacity 200ms';
    el.style.opacity = '0';
    setTimeout(() => el.remove(), 220);
  }, 3200);
}

// Wire up on DOM ready. main.js will call this via the existing init path,
// but we also defer to a microtask to make sure all the DOM nodes exist.
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', wireDriveEditorBindings);
} else {
  queueMicrotask(wireDriveEditorBindings);
}
