/**
 * public/js/components.js
 * Reusable UI component library for StarCaster by Alphire.
 *
 * ── Components ────────────────────────────────────────────────────────────────
 *
 *   App.components.DataGrid(options)   — sortable, filterable table
 *   App.components.Modal(options)      — dialog with header, body, footer
 *   App.components.confirmDialog(opts) — the shared "are you sure?" (promise); promptDialog for one text answer
 *   App.components.Card(options)       — titled card with optional actions
 *   App.components.Toast               — toast notification manager
 *
 * ── Usage pattern ─────────────────────────────────────────────────────────────
 *
 *   All components return a { el, update(), destroy() } object.
 *   el     — the root DOM element; mount it wherever you like
 *   update — re-render with new data/options (efficient: no full DOM rebuild)
 *   destroy — clean up event listeners and remove el from DOM
 *
 * ── Adding a new component ────────────────────────────────────────────────────
 *
 *   1. Add a factory function here following the { el, update, destroy } pattern
 *   2. Register it in the App.components object at the bottom
 *   3. Import components.js in index.html before app.js (it's already there if
 *      you followed the #10 deploy steps)
 */

window.App = window.App || {};
App.components = App.components || {};

// ---------------------------------------------------------------------------
// Utility — create a DOM element with properties
// ---------------------------------------------------------------------------

function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class')           el.className = v;
    else if (k === 'style')      Object.assign(el.style, v);
    else if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v);
    else                         el.setAttribute(k, v);
  }
  for (const child of children) {
    if (child == null) continue;
    el.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
  }
  return el;
}

// ---------------------------------------------------------------------------
// 1. DataGrid
// ---------------------------------------------------------------------------

/**
 * Sortable, filterable data grid.
 *
 * @param {object} opts
 * @param {Array<{ key: string, label: string, render?: (val, row) => string|Node }>} opts.columns
 *   Column definitions. `render` is optional — defaults to String(value).
 * @param {Array<object>} opts.rows
 *   Data rows. Each must have properties matching column keys.
 * @param {string} [opts.emptyMessage]
 *   Message shown when no rows match. Default: 'No data to display.'
 * @param {boolean} [opts.filterable]
 *   Show per-column filter inputs. Default: true.
 * @param {boolean} [opts.sortable]
 *   Enable column sort on header click. Default: true.
 * @param {string} [opts.class]
 *   Extra CSS class on the wrapper div.
 * @param {(row: object) => void} [opts.onRowClick]
 *   Optional row click handler.
 *
 * @returns {{ el: HTMLElement, update: (newOpts) => void, destroy: () => void }}
 */
App.components.DataGrid = function DataGrid(opts) {
  // ── State ──────────────────────────────────────────────────────────────
  let { columns = [], rows = [], emptyMessage = 'No data to display.',
        filterable = true, sortable = true, onRowClick = null,
        selectable = false, bulkActions = [], rowKey = 'id' } = opts;

  let sortKey = null;
  let sortDir = 'asc';
  let filters = {};
  let selectedIds = new Set();

  // ── Root element ───────────────────────────────────────────────────────
  const wrapper = h('div', { class: 'c-grid' + (opts.class ? ' ' + opts.class : '') });

  // ── Bulk Actions Toolbar ───────────────────────────────────────────────
  const toolbar = h('div', { class: 'c-grid__toolbar hidden', style: { padding: '0.75rem 1rem', background: 'var(--bg-alt)', border: '1px solid var(--border)', borderBottom: 'none', borderRadius: '6px 6px 0 0', display: 'flex', alignItems: 'center', justifyContent: 'space-between' } });
  const toolbarText = h('span', { class: 'c-grid__toolbar-text', style: { fontWeight: '600' } });
  const toolbarActions = h('div', { class: 'c-grid__toolbar-actions', style: { display: 'flex', gap: '0.5rem' } });
  toolbar.appendChild(toolbarText);
  toolbar.appendChild(toolbarActions);
  wrapper.appendChild(toolbar);

  function updateToolbar() {
    if (!selectable) return;
    if (selectedIds.size > 0) {
      toolbar.classList.remove('hidden');
      toolbarText.textContent = `${selectedIds.size} selected`;
      toolbarActions.innerHTML = '';
      for (const action of bulkActions) {
        toolbarActions.appendChild(h('button', {
          class: 'btn btn-sm' + (action.danger ? ' btn-danger' : (action.save ? ' btn-save' : (action.primary ? ' btn-primary' : ''))),
          onclick: () => action.onClick(Array.from(selectedIds), clearSelection)
        }, action.label));
      }
    } else {
      toolbar.classList.add('hidden');
    }
  }

  function clearSelection() {
    selectedIds.clear();
    updateToolbar();
    renderHeader(); // update check all box
    renderBody();
  }

  // ── Table ──────────────────────────────────────────────────────────────
  const table  = h('table', { class: 'c-grid__table' });
  const thead  = h('thead');
  const tbody  = h('tbody');
  table.appendChild(thead);
  table.appendChild(tbody);
  wrapper.appendChild(table);

  let checkAllCheckbox = null;

  function renderHeader() {
    thead.innerHTML = '';
    
    // 1. Filter Row
    if (filterable) {
      const filterTr = h('tr', { class: 'table-filter-row' });
      if (selectable) filterTr.appendChild(h('th')); // empty corner
      for (const col of columns) {
        const th = h('th');
        let filterControl;
        if (col.filterOptions) {
          filterControl = h('select', {
            class: 'c-grid__filter-select',
            'aria-label': 'Filter by ' + (col.label || col.key),
            onchange: (e) => { filters[col.key] = e.target.value; renderBody(); }
          });
          for (const opt of col.filterOptions) {
            const isSelected = filters[col.key] === opt.value;
            const optionEl = h('option', { value: opt.value }, opt.label);
            if (isSelected) optionEl.selected = true;
            filterControl.appendChild(optionEl);
          }
        } else {
          filterControl = h('input', {
            class:       'c-grid__filter-input',
            'aria-label': 'Filter by ' + (col.label || col.key),
            placeholder: col.label || col.key,
            value:       filters[col.key] || '',
            oninput:     (e) => { filters[col.key] = e.target.value; renderBody(); }
          });
        }
        th.appendChild(filterControl);
        filterTr.appendChild(th);
      }
      thead.appendChild(filterTr);
    }

    // 2. Headings Row
    const tr = h('tr');
    
    if (selectable) {
      checkAllCheckbox = h('input', { 
        type: 'checkbox',
        'aria-label': 'Select all rows',
        onchange: (e) => {
          const isChecked = e.target.checked;
          const currentData = getFilteredSorted();
          if (isChecked) {
            currentData.forEach(row => selectedIds.add(row[rowKey]));
          } else {
            currentData.forEach(row => selectedIds.delete(row[rowKey]));
          }
          updateToolbar();
          renderBody();
        }
      });
      tr.appendChild(h('th', { class: 'c-grid__th', style: { width: '40px', textAlign: 'center' } }, checkAllCheckbox));
    }

    for (const col of columns) {
      const isSorted = sortKey === col.key;
      const isSortable = sortable && col.sortable !== false;
      const th = h('th', {
        class:   'c-grid__th' + (sortable && col.sortable !== false ? ' c-grid__th--sortable' : ''),
        onclick: sortable && col.sortable !== false ? () => {
          if (sortKey === col.key) sortDir = sortDir === 'asc' ? 'desc' : 'asc';
          else { sortKey = col.key; sortDir = 'asc'; }
          renderHeader();
          renderBody();
          // The heading row was rebuilt, so put keyboard focus back on the
          // sorted column's button or a second Enter does nothing.
          const keep = Array.from(thead.querySelectorAll('th[data-sort-col]')).find((c) => c.dataset.sortCol === String(col.key));
          const keepBtn = keep && keep.querySelector('button.table-sort-btn');
          if (keepBtn) keepBtn.focus();
        } : null
      }, isSortable ? '' : (col.label || col.key));
      // A sortable heading is a real button with aria-sort (Alphire UX 8.7).
      if (isSortable) th.dataset.sortCol = String(col.key);
      if (isSortable) App.setSortHeader(th, col.label || col.key, isSorted ? sortDir : null);
      tr.appendChild(th);
    }
    thead.appendChild(tr);
  }

  function getFilteredSorted() {
    let data = [...rows];

    // Filter
    for (const col of columns) {
      const needle = String(filters[col.key] || '').trim().toLowerCase();
      if (!needle) continue;
      data = data.filter(row => {
        const val = row[col.key];
        return String(val == null ? '' : val).toLowerCase().includes(needle);
      });
    }

    // Sort
    if (sortKey) {
      // Blanks last in both directions (Alphire UX 8.7).
      data.sort((a, b) => App.compareSortValues(a[sortKey], b[sortKey], sortDir));
    }

    return data;
  }

  function renderBody() {
    tbody.innerHTML = '';
    const data = getFilteredSorted();
    
    if (checkAllCheckbox) {
      const allSelected = data.length > 0 && data.every(r => selectedIds.has(r[rowKey]));
      checkAllCheckbox.checked = allSelected;
      checkAllCheckbox.indeterminate = !allSelected && data.some(r => selectedIds.has(r[rowKey]));
    }

    if (!data.length) {
      const tr = h('tr');
      const td = h('td', { class: 'c-grid__empty', colspan: String(columns.length + (selectable ? 1 : 0)) }, emptyMessage);
      tr.appendChild(td);
      tbody.appendChild(tr);
      return;
    }

    for (const row of data) {
      const tr = h('tr', { class: 'c-grid__row' + (onRowClick ? ' c-grid__row--clickable' : '') });
      
      if (selectable) {
        const isSelected = selectedIds.has(row[rowKey]);
        if (isSelected) tr.classList.add('c-grid__row--selected');
        
        const cb = h('input', {
          type: 'checkbox',
          'aria-label': 'Select row',
          checked: isSelected,
          onchange: (e) => {
            if (e.target.checked) selectedIds.add(row[rowKey]);
            else selectedIds.delete(row[rowKey]);
            updateToolbar();
            if (checkAllCheckbox) {
              const allSelected = data.length > 0 && data.every(r => selectedIds.has(r[rowKey]));
              checkAllCheckbox.checked = allSelected;
              checkAllCheckbox.indeterminate = !allSelected && data.some(r => selectedIds.has(r[rowKey]));
            }
            if (isSelected !== e.target.checked) {
              if (e.target.checked) tr.classList.add('c-grid__row--selected');
              else tr.classList.remove('c-grid__row--selected');
            }
          }
        });
        
        const td = h('td', { class: 'c-grid__td', style: { width: '40px', textAlign: 'center' } }, cb);
        // Do not trigger row click if clicking checkbox cell
        td.addEventListener('click', (e) => e.stopPropagation());
        tr.appendChild(td);
      }
      
      if (onRowClick) tr.addEventListener('click', () => onRowClick(row));
      for (const col of columns) {
        const raw = row[col.key];
        const td  = h('td', { class: 'c-grid__td' });
        if (col.render) {
          const rendered = col.render(raw, row);
          td.appendChild(typeof rendered === 'string'
            ? document.createTextNode(rendered)
            : rendered);
        } else {
          td.textContent = raw == null ? '' : String(raw);
        }
        tr.appendChild(td);
      }
      tbody.appendChild(tr);
    }
  }

  function render() {
    renderHeader();
    renderBody();
    updateToolbar();
  }

  render();

  // ── Public API ─────────────────────────────────────────────────────────
  function update(newOpts = {}) {
    if (newOpts.columns !== undefined) columns     = newOpts.columns;
    if (newOpts.rows    !== undefined) rows        = newOpts.rows;
    if (newOpts.emptyMessage)         emptyMessage = newOpts.emptyMessage;
    if (newOpts.onRowClick !== undefined) onRowClick = newOpts.onRowClick;
    render();
  }

  function destroy() {
    wrapper.remove();
  }

  return { el: wrapper, update, destroy };
};

// ---------------------------------------------------------------------------
// 2. Modal
// ---------------------------------------------------------------------------

/**
 * Accessible modal dialog.
 *
 * @param {object} opts
 * @param {string}          opts.title    - Modal header title
 * @param {string|Node}     opts.body     - HTML string or DOM node for body content
 * @param {Array<{ label: string, primary?: boolean, save?: boolean, onClick: () => void }>} [opts.actions]
 *   Footer buttons. primary=true styles as the main CTA; save=true is the green
 *   Save button (`.btn-save`) — use it for every action that commits work.
 * @param {() => void}      [opts.onClose] - Called when modal is dismissed
 * @param {boolean}         [opts.closeOnBackdrop] - Click backdrop to close. Default: true.
 *
 * @returns {{ el: HTMLElement, open: () => void, close: () => void,
 *             setBody: (content: string|Node) => void, destroy: () => void }}
 */
App.components.Modal = function Modal(opts) {
  const { title = '', body = '', actions = [], onClose = null,
          closeOnBackdrop = true, dialogClass = '', bodyClass = '', headerTools = null } = opts;

  // ── Build DOM ──────────────────────────────────────────────────────────
  const backdrop = h('div', { class: 'c-modal__backdrop' });
  const dialog   = h('div', { class: 'c-modal__dialog' + (dialogClass ? ' ' + dialogClass : ''), role: 'dialog',
                               'aria-modal': 'true', 'aria-label': title });

  const header = h('div', { class: 'c-modal__header' });
  header.appendChild(h('h2', { class: 'c-modal__title' }, title));
  if (headerTools instanceof Node) {
    header.appendChild(headerTools);
  }
  header.appendChild(h('button', { class: 'c-modal__close', 'aria-label': 'Close', onclick: close }, '×'));

  const bodyEl = h('div', { class: 'c-modal__body' + (bodyClass ? ' ' + bodyClass : '') });
  setBodyContent(body);

  const footer = h('div', { class: 'c-modal__footer' });
  for (const action of actions) {
    footer.appendChild(h('button', {
      class:   'btn' + (action.danger ? ' btn-danger' : (action.save ? ' btn-save' : (action.primary ? ' btn-primary' : ''))),
      onclick: () => { action.onClick(); }
    }, action.label));
  }

  dialog.appendChild(header);
  dialog.appendChild(bodyEl);
  if (actions.length) dialog.appendChild(footer);
  backdrop.appendChild(dialog);

  if (closeOnBackdrop) {
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) close();
    });
  }

  // Trap Escape key
  function onKeydown(e) {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Escape') close();
  }

  // ── Helpers ────────────────────────────────────────────────────────────
  function setBodyContent(content) {
    bodyEl.innerHTML = '';
    if (typeof content === 'string') {
      bodyEl.innerHTML = content;
    } else if (content instanceof Node) {
      bodyEl.appendChild(content);
    }
  }

  function open() {
    backdrop.setAttribute('data-dialog-open', '');
    document.body.appendChild(backdrop);
    document.addEventListener('keydown', onKeydown);
    // Focus first focusable element
    const focusable = dialog.querySelector('button, input, select, textarea, [tabindex]');
    if (focusable) focusable.focus();
  }

  function close() {
    backdrop.removeAttribute('data-dialog-open');
    backdrop.remove();
    document.removeEventListener('keydown', onKeydown);
    if (App.components.Toast && App.components.Toast.dialogClosed) App.components.Toast.dialogClosed(backdrop);
    if (onClose) onClose();
  }

  function destroy() {
    close();
    backdrop.remove();
  }

  return { el: backdrop, open, close, setBody: setBodyContent, destroy };
};

// ---------------------------------------------------------------------------
// 2b. Ask (SC-1180, Alphire UX 9) — the one "are you sure?" dialog
// ---------------------------------------------------------------------------

/**
 * The shared admin question. It replaces the browser's own confirm() and
 * prompt() boxes, which no stylesheet can reach. Both answer LATER, so
 * the caller awaits them; nothing the question guards happens before the
 * answer, and a second press while one is open does nothing.
 *
 *   await App.components.confirmDialog({ title, message, confirmLabel, tone })
 *       -> true only when the named button is pressed; Cancel, the corner ×,
 *          and Escape all answer false; a click outside does nothing.
 *   await App.components.promptDialog({ title, label, value, confirmLabel })
 *       -> the text typed, or null for every way out.
 *
 * tone: 'danger' (red, a delete), 'save' (green), anything else blue.
 * The keyboard stays inside the box and focus goes back to the button that
 * opened it. Cancel takes focus first so a stray Enter never deletes.
 */
(function () {
  let openAsk = null;

  function ask(opts, withInput) {
    // A second question while one is open is refused, not stacked.
    if (openAsk) return Promise.resolve(withInput ? null : false);
    const o = opts || {};
    const opener = document.activeElement;
    const tone = o.tone || (withInput ? 'primary' : 'danger');
    const confirmLabel = o.confirmLabel || (withInput ? 'Save' : 'Confirm');

    return new Promise((resolve) => {
      let settled = false;
      let modal = null;
      let input = null;

      const body = h('div', { class: 'c-ask' });
      const lines = Array.isArray(o.message) ? o.message : String(o.message || '').split(/\n{2,}/);
      for (const line of lines) {
        if (line instanceof Node) body.appendChild(line);
        else if (String(line).trim()) body.appendChild(h('p', { class: 'c-ask__text' }, String(line).trim()));
      }
      if (withInput) {
        input = h('input', { type: 'text', class: 'c-ask__input', 'aria-label': o.label || o.title || 'Value' });
        input.value = o.value == null ? '' : String(o.value);
        if (o.label) body.appendChild(h('label', { class: 'c-ask__label' }, String(o.label)));
        body.appendChild(input);
      }

      function finish(yes) {
        if (settled) return;
        settled = true;
        const value = withInput ? (yes ? input.value : null) : Boolean(yes);
        document.removeEventListener('keydown', onKey, true);
        openAsk = null;
        if (modal) modal.close();
        if (opener && opener.isConnected && typeof opener.focus === 'function') opener.focus();
        resolve(value);
      }

      function onKey(e) {
        if (!modal || !modal.el.isConnected) return;
        // Accepting a word in an input method editor (Japanese, Chinese,
        // Korean) must not submit or close, as the browser's prompt() did not.
        if (e.isComposing || e.keyCode === 229) return;
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopImmediatePropagation();
          finish(false);
          return;
        }
        if (e.key === 'Enter' && input && e.target === input) {
          e.preventDefault();
          finish(true);
          return;
        }
        if (e.key === 'Tab') {
          const items = Array.from(modal.el.querySelectorAll('button, input, select, textarea, [tabindex]:not([tabindex="-1"])'))
            .filter((el) => !el.disabled);
          if (!items.length) return;
          const first = items[0];
          const last = items[items.length - 1];
          if (e.shiftKey && (document.activeElement === first || !modal.el.contains(document.activeElement))) {
            e.preventDefault(); last.focus();
          } else if (!e.shiftKey && (document.activeElement === last || !modal.el.contains(document.activeElement))) {
            e.preventDefault(); first.focus();
          }
        }
      }

      modal = App.components.Modal({
        title: o.title || (withInput ? 'Enter a value' : 'Are you sure?'),
        body,
        dialogClass: 'c-ask-dialog',
        closeOnBackdrop: false,
        onClose: () => finish(false),
        actions: [
          { label: o.cancelLabel || 'Cancel', onClick: () => finish(false) },
          {
            label: confirmLabel,
            danger: tone === 'danger',
            save: tone === 'save',
            primary: tone !== 'danger' && tone !== 'save',
            onClick: () => finish(true),
          },
        ],
      });
      openAsk = modal;
      document.addEventListener('keydown', onKey, true);
      modal.el.classList.add('c-ask-backdrop');
      modal.open();
      // A native <dialog> opened with showModal() sits in the browser's top
      // layer, and nothing outside it can be clicked however high its z-index.
      // Mount the question inside the open one so it can be answered.
      const nativeOpen = Array.from(document.querySelectorAll('dialog[open]')).pop();
      if (nativeOpen) nativeOpen.appendChild(modal.el);
      if (input) { input.focus(); input.select(); }
      else {
        const cancel = modal.el.querySelector('.c-modal__footer .btn');
        if (cancel) cancel.focus();
      }
    });
  }

  // A short, one-line piece of an item's text for a question's wording.
  App.components.excerpt = (text, max) => {
    const t = String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
    const n = max || 60;
    return t.length > n ? t.slice(0, n - 1).trimEnd() + '…' : t;
  };
  App.components.confirmDialog = (opts) => ask(opts, false);
  App.components.promptDialog = (opts) => ask(opts, true);
})();

// ---------------------------------------------------------------------------
// 3. Card
// ---------------------------------------------------------------------------

/**
 * Titled card with optional header actions and body content.
 *
 * @param {object} opts
 * @param {string}          opts.title     - Card header title
 * @param {string|Node}     [opts.body]    - Body content (HTML string or Node)
 * @param {string}          [opts.subtitle] - Subtitle shown under title
 * @param {Array<{ label: string, onClick: () => void, primary?: boolean, save?: boolean }>} [opts.actions]
 *   Buttons shown in the card header (top right). save=true is the green Save button.
 * @param {string}          [opts.class]   - Extra CSS class on the card el
 * @param {string}          [opts.status]  - Status badge text (e.g. 'sent', 'draft')
 * @param {string}          [opts.statusClass] - CSS class for the status badge
 *
 * @returns {{ el: HTMLElement, update: (newOpts) => void, setBody: (content) => void, destroy: () => void }}
 */
App.components.Card = function Card(opts) {
  const card = h('div', { class: 'c-card' + (opts.class ? ' ' + opts.class : '') });

  // ── Header ─────────────────────────────────────────────────────────────
  const headerEl  = h('div', { class: 'c-card__header' });
  const titleWrap = h('div', { class: 'c-card__title-wrap' });
  const titleEl   = h('h3', { class: 'c-card__title' }, opts.title || '');
  titleWrap.appendChild(titleEl);

  if (opts.subtitle) {
    titleWrap.appendChild(h('p', { class: 'c-card__subtitle' }, opts.subtitle));
  }

  headerEl.appendChild(titleWrap);

  const actionsEl = h('div', { class: 'c-card__actions' });
  if (opts.status) {
    actionsEl.appendChild(h('span', {
      class: 'badge ' + (opts.statusClass || 'badge-grey')
    }, opts.status));
  }
  for (const action of (opts.actions || [])) {
    actionsEl.appendChild(h('button', {
      class:   'btn btn-sm ' + (action.save ? 'btn-save' : (action.primary ? 'btn-primary' : '')),
      onclick: action.onClick
    }, action.label));
  }
  headerEl.appendChild(actionsEl);

  // ── Body ───────────────────────────────────────────────────────────────
  const bodyEl = h('div', { class: 'c-card__body' });
  if (opts.body) setBodyContent(opts.body);

  card.appendChild(headerEl);
  card.appendChild(bodyEl);

  function setBodyContent(content) {
    bodyEl.innerHTML = '';
    if (typeof content === 'string') {
      bodyEl.innerHTML = content;
    } else if (content instanceof Node) {
      bodyEl.appendChild(content);
    }
  }

  function update(newOpts = {}) {
    if (newOpts.title !== undefined)  titleEl.textContent = newOpts.title;
    if (newOpts.body  !== undefined)  setBodyContent(newOpts.body);
  }

  function destroy() { card.remove(); }

  return { el: card, update, setBody: setBodyContent, destroy };
};

// ---------------------------------------------------------------------------
// 4. Toast — the ONE message strip (task 86bcyrqbu)
// ---------------------------------------------------------------------------

/**
 * App.components.Toast.show(message, options)
 *   options.type     — 'success' | 'error' | 'info'  (default: 'info')
 *   options.duration — ms before it closes by itself (default: 4000 for
 *                      success/info; errors stay until dismissed)
 *   A plain string as the second argument is read as the type.
 *
 * App.components.Toast.success(message)
 * App.components.Toast.error(message)
 * App.components.Toast.info(message)
 *
 * Messages land in #appMessageStrip (src/layout.html), which sits in the
 * page's normal flow under the header: it pushes the page down rather than
 * floating over it, so it can never cover a table row or a button. One
 * message at a time — a new one replaces the old. If the strip is scrolled
 * out of view, the page scrolls just far enough to show it.
 * Rules: docs/UI_RULES.md S9.
 */
App.components.Toast = (function () {
  // Showing, keeping, burying and taking back a message all live HERE, once.
  // A screen never keeps its own copy of any of it (SC-1178; a test fails if
  // one does). Every message may carry an `id` naming the ACTION it belongs
  // to, and taking one back matches that id, never its words, because two
  // screens can fail with the same words.
  //
  //   id      — names the action ("contact:save:42"). Trying that action again
  //             (working / show with the same id) clears its old error.
  //   anchor  — an element: if the error is pushed out of the strip by another
  //             message it is written again in red beside that element.
  //
  // An error is never lost. When another message takes its place it waits, and
  // comes back when that message closes, or is written beside its anchor. It
  // leaves only on its ×, on the same action being tried again, or on opening
  // another screen. A progress line ("Saving…") stays until its step ends.
  const slots = new Map();   // host element → { el, current, timer }
  const held = [];           // errors and progress lines pushed out, oldest first
  let seq = 0;

  function getStrip() {
    let strip = document.getElementById('appMessageStrip');
    if (!strip) {
      strip = h('div', { id: 'appMessageStrip', class: 'c-message-strip', 'aria-live': 'polite' });
      document.body.insertBefore(strip, document.body.firstChild);
    }
    return strip;
  }

  function topDialog() {
    // Only a window the Modal component has OPENED counts: the page also holds
    // closed windows in its own markup, and a message must never land in one.
    const all = document.querySelectorAll('.c-modal__backdrop[data-dialog-open]');
    return all.length ? all[all.length - 1] : null;
  }

  function dialogSlotEl(backdrop) {
    const dialog = backdrop.querySelector('.c-modal__dialog');
    if (!dialog) return null;
    let slot = dialog.querySelector(':scope > .c-modal__message');
    if (!slot) {
      slot = h('div', { class: 'c-modal__message c-message-strip', 'aria-live': 'polite' });
      const header = dialog.querySelector(':scope > .c-modal__header');
      if (header && header.nextSibling) dialog.insertBefore(slot, header.nextSibling);
      else dialog.appendChild(slot);
    }
    return slot;
  }

  function slotFor(el) {
    let slot = slots.get(el);
    if (!slot) { slot = { el, current: null, timer: null, backdrop: null }; slots.set(el, slot); }
    return slot;
  }

  function sameAction(rec, id) { return id != null && rec.id === id; }

  function clearInline(id) {
    document.querySelectorAll('.c-inline-error').forEach((node) => {
      if (id == null || node.dataset.msgId === id) node.remove();
    });
  }

  function dropHeld(id) {
    for (let i = held.length - 1; i >= 0; i -= 1) {
      if (id == null || held[i].id === id) held.splice(i, 1);
    }
  }

  function writeInline(rec) {
    if (!rec.anchor || !rec.anchor.isConnected) return false;
    clearInline(rec.id == null ? '__none__' : rec.id);
    const note = h('div', { class: 'c-inline-error', role: 'alert' },
      h('span', { class: 'c-inline-error__text' }, rec.text),
      h('button', { type: 'button', class: 'c-inline-error__close', 'aria-label': 'Dismiss',
                    onclick: () => note.remove() }, '×'));
    if (rec.id != null) note.dataset.msgId = rec.id;
    rec.anchor.insertAdjacentElement('afterend', note);
    return true;
  }

  // Put a displaced error or progress line somewhere it is not lost.
  function bury(rec, backdrop) {
    if (rec.type === 'error' && writeInline(rec)) return;
    // An error with no action id cannot be taken back by its own success (there
    // is nothing to match), so holding it would bring a FIXED failure back after
    // the retry worked. Like every message before it, it is replaced.
    if ((rec.type === 'error' && rec.id != null) || rec.progress) {
      rec.fromDialog = backdrop || null;
      held.push(rec);
    }
  }

  function render(slot, rec) {
    slot.el.textContent = '';
    const item = h('div', {
      class: `c-message-strip__item c-message-strip__item--${rec.type}`,
      role: rec.type === 'error' ? 'alert' : 'status',
    },
      h('span', { class: 'c-message-strip__text' }, rec.text),
      h('button', { type: 'button', class: 'c-message-strip__close', 'aria-label': 'Dismiss',
                    onclick: () => release(slot, rec) }, '×'));
    rec.item = item;
    slot.el.appendChild(item);
    slot.current = rec;
    if (slot.timer) { clearTimeout(slot.timer); slot.timer = null; }
    if (rec.duration > 0) slot.timer = setTimeout(() => release(slot, rec), rec.duration);
    return item;
  }

  // The message is finished (× pressed, or its time ran out): take it off and
  // bring back whatever it had pushed out.
  function release(slot, rec) {
    if (slot.current !== rec) return;
    if (rec.item) rec.item.remove();
    slot.current = null;
    if (slot.timer) { clearTimeout(slot.timer); slot.timer = null; }
    if (rec.progress && rec.onDismiss) rec.onDismiss();
    if (rec.onClose) rec.onClose(); // × pressed, timed out, or another screen opened
    showNext(slot);
  }

  function showNext(slot) {
    const isStrip = slot.el.id === 'appMessageStrip';
    // A window's own line gets back what it displaced; the strip gets back what
    // the strip displaced and any window that closed.
    for (let i = held.length - 1; i >= 0; i -= 1) {
      const rec = held[i];
      if (isStrip) {
        if (rec.fromDialog && rec.fromDialog.isConnected) continue;
      } else if (!slot.backdrop || rec.fromDialog !== slot.backdrop) continue;
      held.splice(i, 1);
      render(slot, rec);
      return;
    }
  }

  function show(message, opts) {
    const options = typeof opts === 'string' ? { type: opts } : (opts || {});
    const type = ['success', 'error', 'info'].includes(options.type) ? options.type : 'info';
    const rec = {
      n: (seq += 1),
      at: Date.now(),
      id: options.id == null ? null : String(options.id),
      type,
      text: String(message),
      anchor: options.anchor || null,
      progress: options.progress === true,
      onClose: typeof options.onClose === 'function' ? options.onClose : null,
      duration: options.duration !== undefined
        ? options.duration
        : (type === 'error' || options.progress === true ? 0 : 4000),
    };

    // Trying the same action again, or finishing it, takes the old message back
    // wherever it sits: the strip, a window, held or beside a control. Without
    // this a "Saving..." in the strip outlived the window that said "Imported".
    if (rec.id != null) take(rec.id);
    if (rec.id != null && type !== 'error') { dropHeld(rec.id); clearInline(rec.id); }
    if (rec.id != null && type === 'error') { clearInline(rec.id); }

    const backdrop = options.inDialog === false ? null : topDialog();
    const hostEl = backdrop ? dialogSlotEl(backdrop) : getStrip();
    const slot = slotFor(hostEl || getStrip());
    slot.backdrop = backdrop || null;

    const prev = slot.current;
    if (prev && !sameAction(prev, rec.id)) {
      if (prev.item) prev.item.remove();
      bury(prev, backdrop);
    } else if (prev && prev.item) {
      prev.item.remove();
    }
    // a held copy of this same action is replaced by the new message
    if (rec.id != null) dropHeld(rec.id);

    const item = render(slot, rec);
    const top = slot.el.getBoundingClientRect().top;
    if (top < 0 || top > window.innerHeight) slot.el.scrollIntoView({ block: 'nearest' });
    return item;
  }

  // Take a message back by its action id. Words are never compared.
  function take(id) {
    if (id == null) return false;
    const key = String(id);
    let found = false;
    slots.forEach((slot) => {
      if (slot.current && slot.current.id === key) {
        const rec = slot.current;
        if (rec.item) rec.item.remove();
        slot.current = null;
        if (slot.timer) { clearTimeout(slot.timer); slot.timer = null; }
        found = true;
        showNext(slot);
      }
    });
    const before = held.length;
    dropHeld(key);
    if (held.length !== before) found = true;
    if (document.querySelector(`.c-inline-error[data-msg-id="${CSS && CSS.escape ? CSS.escape(key) : key}"]`)) {
      clearInline(key);
      found = true;
    }
    return found;
  }

  // Take back every message whose action id starts with `prefix` (a panel that
  // is switched to another project drops the old client's messages). Ids only.
  function takePrefix(prefix) {
    const p = String(prefix || '');
    if (!p) return false;
    const ids = new Set();
    slots.forEach((slot) => { if (slot.current && slot.current.id && slot.current.id.startsWith(p)) ids.add(slot.current.id); });
    held.forEach((rec) => { if (rec.id && rec.id.startsWith(p)) ids.add(rec.id); });
    document.querySelectorAll('.c-inline-error[data-msg-id]').forEach((n) => {
      if (n.dataset.msgId.startsWith(p)) ids.add(n.dataset.msgId);
    });
    ids.forEach((id) => take(id));
    return ids.size > 0;
  }

  // A window just closed: whatever error, progress line or success it still held
  // moves to the strip (a success said just before closing is otherwise never
  // seen); a plain note goes with the window.
  function dialogClosed(backdrop) {
    const slotEl = backdrop && backdrop.querySelector('.c-modal__message');
    const slot = slotEl ? slots.get(slotEl) : null;
    if (slot) {
      const rec = slot.current;
      slots.delete(slotEl);
      if (slot.timer) clearTimeout(slot.timer);
      // The window keeps no copy: opened again, it starts empty.
      slotEl.textContent = '';
      if (rec && (rec.type === 'error' || rec.type === 'success' || rec.progress)) {
        const stripSlot = slotFor(getStrip());
        const prev = stripSlot.current;
        if (prev && prev.id !== rec.id) { if (prev.item) prev.item.remove(); bury(prev, null); }
        render(stripSlot, rec);
      }
    }
    for (const rec of held) {
      if (rec.fromDialog === backdrop) rec.fromDialog = null;
    }
    const stripSlot = slotFor(getStrip());
    if (!stripSlot.current) showNext(stripSlot);
  }

  // Opening another screen: errors from the one left do not follow.
  // An error raised in the moment of opening a screen (its own load failing, as
  // Add Contact opens) belongs to that screen and stays; so does a progress line.
  const OPENING_GRACE_MS = 2000;
  function screenChanged() {
    const now = Date.now();
    const fresh = (rec) => now - rec.at < OPENING_GRACE_MS;
    for (let i = held.length - 1; i >= 0; i -= 1) {
      if (held[i].type === 'error' && !held[i].progress && !fresh(held[i])) held.splice(i, 1);
    }
    document.querySelectorAll('.c-inline-error').forEach((node) => node.remove());
    const stripSlot = slotFor(getStrip());
    const rec = stripSlot.current;
    if (rec && rec.type === 'error' && !rec.progress && !fresh(rec)) release(stripSlot, rec);
  }

  // The saved card takes the strip's place: one message at a time (7.2).
  // An error is never given up for it.
  function settle() {
    const stripSlot = slotFor(getStrip());
    const rec = stripSlot.current;
    if (rec && rec.type !== 'error' && !rec.progress) release(stripSlot, rec);
  }

  // Change the words of a message already on the strip, held or beside a
  // control, without moving anything: used when one of several listed failures
  // is fixed while another message is on show.
  function retext(id, text) {
    if (id == null) return false;
    const key = String(id);
    const words = String(text);
    let found = false;
    slots.forEach((slot) => {
      const rec = slot.current;
      if (rec && rec.id === key) {
        rec.text = words;
        const span = rec.item && rec.item.querySelector('.c-message-strip__text');
        if (span) span.textContent = words;
        found = true;
      }
    });
    held.forEach((rec) => { if (rec.id === key) { rec.text = words; found = true; } });
    return found;
  }

  return {
    show,
    take,
    retext,
    takePrefix,
    dialogClosed,
    screenChanged,
    settle,
    dismiss: () => { const s = slotFor(getStrip()); if (s.current) release(s, s.current); },
    success: (msg, opts) => show(msg, { ...opts, type: 'success' }),
    error:   (msg, opts) => show(msg, { ...opts, type: 'error' }),
    info:    (msg, opts) => show(msg, { ...opts, type: 'info' }),
    // "Saving…" — stays until end(id) / a result with the same id.
    working: (msg, opts) => show(msg, { ...opts, type: 'info', progress: true, duration: 0 }),
    end: (id) => take(id),
  };
}());

// ---------------------------------------------------------------------------
// 5. SavedNotice — "it saved", at the top of the page, gone on its own
// ---------------------------------------------------------------------------

/**
 * App.components.SavedNotice.show(message, options)
 *   options.page     — the `.app-page` section that saved (default: the visible one)
 *   options.duration — ms before it fades (default: 3000)
 *
 * Scrolls back to the top, moves keyboard focus to the page's heading, and shows
 * a confirmation card at the top of the screen that fades by itself — nothing to
 * close (operator, 2026-11-04, task 86bcyjag0). Use it instead of a toast after a
 * form's Save, where the button sits at the bottom of a long form and a corner
 * toast is easy to miss. Errors still go through App.notify.
 */
App.components.SavedNotice = (function () {
  let current = null;

  function scrollPageToTop(page) {
    for (let node = page; node && node !== document.body; node = node.parentElement) {
      if (node.scrollTop > 0) node.scrollTop = 0;
    }
    window.scrollTo({ top: 0, behavior: 'auto' });
  }

  function focusHeading(page) {
    const heading = page && page.querySelector('.page-heading-row h1, h1, .page-heading-row h2, h2');
    if (!heading) return;
    if (!heading.hasAttribute('tabindex')) heading.setAttribute('tabindex', '-1');
    heading.focus({ preventScroll: true });
  }

  function show(message, { page = null, duration = 3000 } = {}) {
    const target = page || document.querySelector('.app-page:not(.hidden)');
    if (App.components.Toast && App.components.Toast.settle) App.components.Toast.settle();
    scrollPageToTop(target);
    focusHeading(target);

    if (current) current.remove();
    const notice = h('div', { class: 'c-saved-notice', role: 'status', 'aria-live': 'polite' },
      h('span', { class: 'c-saved-notice__icon', 'aria-hidden': 'true' }, '✓'),
      h('span', { class: 'c-saved-notice__message' }, String(message))
    );
    current = notice;
    document.body.appendChild(notice);
    requestAnimationFrame(() => notice.classList.add('c-saved-notice--visible'));

    setTimeout(() => {
      notice.classList.remove('c-saved-notice--visible');
      notice.addEventListener('transitionend', () => {
        notice.remove();
        if (current === notice) current = null;
      }, { once: true });
    }, duration);

    return notice;
  }

  return { show };
}());

// ---------------------------------------------------------------------------
// App.notify → the message strip
// ---------------------------------------------------------------------------
// App.notify used to write the old #message bar AND show a toast, so every
// message appeared twice (task 86bcyrqbu). It now shows exactly one.

App.notify = function notify(text, isError = false, opts) {
  App.components.Toast.show(text, { ...(opts || {}), type: isError ? 'error' : 'success' });
};
