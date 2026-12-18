// Workspace Controller
// State of the panels floating over the canvas: which icon-rail tab is open,
// and whether the rail, Properties card, ZPL strip and warnings chip are
// collapsed. Layout itself is CSS, driven by classes on #view-editor.

// Keep in sync with the phone breakpoint in index.html.
const PHONE = window.matchMedia('(max-width: 767px)');

export class WorkspaceController {
  constructor() {
    this.viewEditor = document.getElementById('view-editor');
    this.zplCollapseBtn = document.getElementById('zpl-collapse-btn');
    this.zplCollapseIcon = document.getElementById('zpl-collapse-icon');
    this.warningsPanel = document.getElementById('warnings-panel');
    this.railButtons = document.querySelectorAll('#fs-icon-rail .fs-icon-btn');
  }

  init() {
    this.zplCollapseBtn.addEventListener('click', () => this.toggleZplCollapsed());

    const propertiesChevron = document.querySelector('[data-fs-chevron="properties"]');
    propertiesChevron.addEventListener('click', () => {
      const collapsed = document.getElementById('properties-card').classList.toggle('fs-collapsed');
      propertiesChevron.querySelector('.material-icons-round').textContent = collapsed ? 'expand_more' : 'expand_less';
    });

    // Section-title chevron: collapses the content card the same way
    // clicking the active rail icon does — only the icon rail stays.
    document.querySelectorAll('[data-fs-section-collapse]').forEach(btn => {
      btn.addEventListener('click', () => this.collapseRail());
    });

    // Clicking the already-active icon collapses the content card so only
    // the rail stays visible; clicking any icon re-opens it.
    this.railButtons.forEach(btn => {
      btn.addEventListener('click', () => {
        if (btn.classList.contains('active')) this.collapseRail();
        else this.focusPanel(btn.dataset.fsTab);
      });
    });

    // Warnings chip: clicking anywhere on the header, button included,
    // toggles the list.
    this.warningsPanel.querySelector('.border-b').addEventListener('click', () => {
      this.warningsPanel.classList.toggle('fs-chip-expanded');
    });

    // On a phone an open panel covers the canvas, so start on the rail alone and
    // get out of the way again once an element has been added.
    if (PHONE.matches) this.collapseRail();
    document.querySelector('#elements-card > div[data-fs-tab="add"]').addEventListener('click', (e) => {
      if (PHONE.matches && e.target.closest('button')) this.collapseRail();
    });

    this.viewEditor.style.setProperty('--hdr', `${document.querySelector('header').offsetHeight}px`);
  }

  collapseRail() {
    this.viewEditor.classList.add('fs-rail-collapsed');
    this.railButtons.forEach(btn => btn.classList.remove('active'));
  }

  // Open a named panel as if its rail icon had been clicked. Also used by the
  // embed bridge, to let a host point the user at the settings it wants fixed.
  focusPanel(tab) {
    // A collapsed rail would swallow the panel we were asked to show.
    this.viewEditor.classList.remove('fs-rail-collapsed');
    this.viewEditor.setAttribute('data-fs-active-tab', tab);
    this.railButtons.forEach(btn => btn.classList.toggle('active', btn.dataset.fsTab === tab));
  }

  toggleZplCollapsed() {
    const collapsed = this.viewEditor.classList.toggle('zpl-collapsed');
    this.zplCollapseIcon.textContent = collapsed ? 'expand_more' : 'expand_less';
    this.zplCollapseBtn.setAttribute('data-tooltip', collapsed ? 'Expand' : 'Collapse');
  }

  // Called by updateZPLOutput() to refresh the inline truncated preview
  updateInlineZpl(zpl) {
    document.getElementById('zpl-output-inline').textContent = (zpl || '').replace(/\s+/g, ' ').trim();
  }
}
