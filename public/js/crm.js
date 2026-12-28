/**
 * public/js/crm.js
 * CRM module — per-project contact tables, lead-capture forms, and field config.
 */

window.App = window.App || {};
App.crm = (function () {
  const { api, notify, setActivePage } = App;

  // ── Shared state ────────────────────────────────────────────────────────────
  let currentConfig = null;   // the active CRM config for this project
  let currentContacts = [];
  let currentForms = [];
  let editingContactId = null;
  let editingFormId = null;
  /*
   * Whether the form editor on screen was actually OPENED (task 86bbzxjx4).
   * A reload on #page=crmFormEditorPage shows the page's bare markup without
   * running openFormEditor: no form, no fields, no theme, no colour pickers —
   * every colour control dead and the theme swatches blank. Dane hard-refreshed
   * on that page repeatedly and saw exactly that; every test opened the editor
   * through Edit or New Form and never met it.
   */
  let formEditorReady = false;
  let configFieldRows = [];
  let setupFieldRows = [];
  let fieldConfigDragIndex = null;
  let formEditorFieldRows = [];
  let formEditorDragIndex = null;
  let savedEditorForm = null;
  let activeCrmTab = 'contacts';
  let loadPageGeneration = 0;

  const CRM_META_KEY = '__crm_meta__';
  const CRM_FORM_STYLES_META_KEY = '__crm_form_styles__';

  let formEditorThemePalette = null;
  // The project's Builder pages, for the "Go to a page" picker (86bcwy44f).
  let formEditorPages = [];
  let formEditorThemeTypography = null;

  const THEME_COLOR_TOKENS = {
    'theme:primary': '--crm-theme-primary',
    'theme:secondary': '--crm-theme-secondary',
    'theme:accent': '--crm-theme-accent',
    'theme:background': '--crm-theme-background',
    'theme:text': '--bx-text',
    'theme:heading': '--bx-heading',
    'theme:link': '--bx-link',
  };

  const THEME_COLOR_FALLBACKS = {
    'theme:primary': '#18324a',
    'theme:secondary': '#475569',
    'theme:accent': '#1DC3FF',
    'theme:background': '#ffffff',
    'theme:text': '#214c71',
    'theme:heading': '#18324a',
    'theme:link': '#0b82d4',
  };

  const DEFAULT_FORM_STYLES = {
    headingColor: 'theme:heading',
    headingColorOpacity: '100',
    buttonBackgroundColor: 'theme:accent',
    buttonBackgroundColorOpacity: '100',
    buttonTextColor: 'theme:background',
    buttonTextColorOpacity: '100',
    buttonTextSize: '1.05rem',
    buttonTextWeight: '7',
    buttonAlign: 'left',
    buttonWidth: '100%',
    labelAlign: 'left',
    fieldAlign: 'left',
    fieldWidth: '75%',
    backgroundColor: 'theme:background',
    backgroundColorOpacity: '100',
    borderSize: '0',
    borderColor: 'theme:primary',
    borderColorOpacity: '100',
    borderRadius: '10px',
    padding: '18px',
    margin: '0',
  };

  const FORM_STYLE_EDITOR_IDS = [
    'crmFormEditorHeading',
    'crmFormEditorSubmitLabel',
    'crmFormEditorHeadingColor',
    'crmFormEditorHeadingColorOpacity',
    'crmFormEditorButtonBgColor',
    'crmFormEditorButtonBgColorOpacity',
    'crmFormEditorButtonTextColor',
    'crmFormEditorButtonTextColorOpacity',
    'crmFormEditorButtonTextSize',
    'crmFormEditorButtonTextWeight',
    'crmFormEditorButtonAlign',
    'crmFormEditorButtonWidth',
    'crmFormEditorLabelAlign',
    'crmFormEditorFieldAlign',
    'crmFormEditorFieldWidth',
    'crmFormEditorBackgroundColor',
    'crmFormEditorBackgroundColorOpacity',
    'crmFormEditorBorderColor',
    'crmFormEditorBorderColorOpacity',
    'crmFormEditorBorderSize',
    'crmFormEditorBorderRadius',
    'crmFormEditorPadding',
    'crmFormEditorMargin',
  ];

  const FORM_COLOR_CONTROL_IDS = [
    'crmFormEditorHeadingColor',
    'crmFormEditorButtonBgColor',
    'crmFormEditorButtonTextColor',
    'crmFormEditorBackgroundColor',
    'crmFormEditorBorderColor',
  ];

  function isThemeColorToken(value) {
    return Object.prototype.hasOwnProperty.call(THEME_COLOR_TOKENS, safeText(value).toLowerCase());
  }

  function normalizeHexColor(value, fallback) {
    const text = safeText(value);
    return /^#[0-9a-f]{3}([0-9a-f]{3})?$/i.test(text) ? text : fallback;
  }

  function clampOpacity(value, fallback = '100') {
    const num = Number.parseInt(String(value ?? fallback), 10);
    if (!Number.isFinite(num)) return fallback;
    return String(Math.min(100, Math.max(0, num)));
  }

  /**
   * The first opacity actually given. `a || b` read a saved 0 (fully
   * see-through) as "not given" and fell back to 100 — the one value where
   * that matters most (SC-866).
   */
  function firstSetOpacity(...values) {
    return values.find((value) => value !== undefined && value !== null && String(value).trim() !== '');
  }

  function normalizeFormColor(value, fallback) {
    const text = safeText(value).toLowerCase();
    if (text === 'none') return 'none';
    if (isThemeColorToken(text)) return text;
    return normalizeHexColor(value, fallback);
  }

  function hexToRgb(color) {
    const normalized = normalizeHexColor(color, '#000000').replace('#', '');
    const expanded = normalized.length === 3
      ? normalized.split('').map((char) => char + char).join('')
      : normalized;
    const value = Number.parseInt(expanded, 16);
    return {
      r: (value >> 16) & 255,
      g: (value >> 8) & 255,
      b: value & 255,
    };
  }

  function themeTokenCssVar(token) {
    const key = safeText(token).toLowerCase();
    const cssVar = THEME_COLOR_TOKENS[key];
    const fallback = THEME_COLOR_FALLBACKS[key] || '#18324a';
    return cssVar ? `var(${cssVar}, ${fallback})` : fallback;
  }

  function resolveFormColor(color, opacity, fallback) {
    const normalized = normalizeFormColor(color, fallback);
    if (normalized === 'none') return 'transparent';
    const alpha = Number.parseInt(clampOpacity(opacity), 10);
    if (isThemeColorToken(normalized)) {
      const cssColor = themeTokenCssVar(normalized);
      if (alpha >= 100) return cssColor;
      return `color-mix(in srgb, ${cssColor} ${alpha}%, transparent)`;
    }
    if (alpha >= 100) return normalized;
    const { r, g, b } = hexToRgb(normalized);
    return `rgba(${r}, ${g}, ${b}, ${alpha / 100})`;
  }

  function buildFormThemePaletteVars(palette, typography) {
    const vars = {};
    const source = palette && typeof palette === 'object' ? palette : {};
    if (safeText(source.primaryColor)) vars['--crm-theme-primary'] = safeText(source.primaryColor);
    if (safeText(source.secondaryColor)) vars['--crm-theme-secondary'] = safeText(source.secondaryColor);
    if (safeText(source.accentColor)) vars['--crm-theme-accent'] = safeText(source.accentColor);
    if (safeText(source.backgroundColor)) vars['--crm-theme-background'] = safeText(source.backgroundColor);
    const colors = typography?.colors && typeof typography.colors === 'object' ? typography.colors : {};
    if (safeText(colors.text)) vars['--bx-text'] = safeText(colors.text);
    if (safeText(colors.heading)) vars['--bx-heading'] = safeText(colors.heading);
    if (safeText(colors.link)) vars['--bx-link'] = safeText(colors.link);
    return vars;
  }

  function buildFormThemeColorSwatches(palette, typography) {
    const colors = typography?.colors && typeof typography.colors === 'object' ? typography.colors : {};
    return [
      { label: 'Primary', token: 'theme:primary', hex: safeText(palette?.primaryColor) },
      { label: 'Secondary', token: 'theme:secondary', hex: safeText(palette?.secondaryColor) },
      { label: 'Accent', token: 'theme:accent', hex: safeText(palette?.accentColor) },
      { label: 'Background', token: 'theme:background', hex: safeText(palette?.backgroundColor) },
      { label: 'Body Text', token: 'theme:text', hex: safeText(colors.text) },
      { label: 'Headings', token: 'theme:heading', hex: safeText(colors.heading) },
      { label: 'Link', token: 'theme:link', hex: safeText(colors.link) },
    ].filter((entry) => Boolean(entry.hex));
  }

  function hasThemePaletteColors(palette) {
    if (!palette || typeof palette !== 'object') return false;
    return Boolean(
      palette.primaryColor ||
      palette.secondaryColor ||
      palette.backgroundColor ||
      palette.accentColor
    );
  }

  /**
   * The theme whose colours the editor offers (task 86bbzxdf6).
   *
   * This used to be whichever theme was NAMED "Go Navy" — Marinoff's — and in
   * every other project (Delray, IZIT, Normie) that found nothing, so every
   * colour control on the form editor offered only "None" and looked dead.
   * Now: the theme the project's pages use most, else its first theme.
   */
  function pickFormEditorTheme(themes, pages) {
    const list = (Array.isArray(themes) ? themes : []).filter((theme) => theme && theme.id);
    if (!list.length) return null;
    const uses = new Map();
    (Array.isArray(pages) ? pages : []).forEach((page) => {
      const id = safeText(page?.themeId || page?.theme_id);
      if (id) uses.set(id, (uses.get(id) || 0) + 1);
    });
    let best = null;
    list.forEach((theme) => {
      const count = uses.get(safeText(theme.id)) || 0;
      if (count > 0 && (!best || count > best.count)) best = { theme, count };
    });
    return best ? best.theme : list[0];
  }

  function themeRecordToEditorPalette(themeRecord) {
    if (!themeRecord || typeof themeRecord !== 'object') return null;
    const palette = {
      primaryColor: safeText(themeRecord.primaryColor),
      secondaryColor: safeText(themeRecord.secondaryColor),
      backgroundColor: safeText(themeRecord.backgroundColor),
      accentColor: safeText(themeRecord.accentColor),
    };
    return hasThemePaletteColors(palette) ? palette : null;
  }

  function pickPageForTheme(pages, themeId) {
    const targetThemeId = safeText(themeId);
    if (!targetThemeId) return null;
    const list = Array.isArray(pages) ? pages : [];
    return list.find((page) => safeText(page?.themeId || page?.theme_id) === targetThemeId) || null;
  }

  async function loadFormEditorTheme() {
    try {
      const [themesRes, pagesRes] = await Promise.all([
        api('/api/builder/themes'),
        api('/api/builder/landing-pages'),
      ]);
      const themes = Array.isArray(themesRes?.themes)
        ? themesRes.themes
        : (Array.isArray(themesRes?.data) ? themesRes.data : []);
      const pages = Array.isArray(pagesRes?.pages)
        ? pagesRes.pages
        : (Array.isArray(pagesRes?.data) ? pagesRes.data : []);
      formEditorPages = pages;
      const editorTheme = pickFormEditorTheme(themes, pages);
      if (!editorTheme) {
        formEditorThemePalette = null;
        formEditorThemeTypography = null;
      } else {
        formEditorThemePalette = themeRecordToEditorPalette(editorTheme);
        const linkedPage = pickPageForTheme(pages, editorTheme.id);
        const pageTheme = linkedPage?.theme && typeof linkedPage.theme === 'object' ? linkedPage.theme : null;
        formEditorThemeTypography = editorTheme.typography || pageTheme?.typography || null;
      }
    } catch {
      formEditorThemePalette = null;
      formEditorThemeTypography = null;
    }
    renderFormThemeSwatches();
  }

  function renderFormThemeSwatches() {
    const swatches = buildFormThemeColorSwatches(formEditorThemePalette, formEditorThemeTypography);
    document.querySelectorAll('[data-crm-theme-swatches]').forEach((container) => {
      container.innerHTML = swatches.map((entry) =>
        `<button type="button" class="crm-form-color-swatch" data-color="${escHtml(entry.token)}" title="${escHtml(entry.label)}" aria-label="${escHtml(entry.label)}" style="background-color:${escHtml(entry.hex)};"></button>`
      ).join('');
    });
    document.querySelectorAll('.crm-form-color-control').forEach((control) => {
      delete control.dataset.crmColorBound;
    });
    bindFormColorPickers();
    syncAllFormColorPickers();
  }

  function applyFormEditorPreviewThemeVars() {
    const preview = el('crmFormEditorPreview');
    if (!preview) return;
    const vars = buildFormThemePaletteVars(formEditorThemePalette, formEditorThemeTypography);
    preview.style.cssText = Object.entries(vars).map(([key, value]) => `${key}:${value}`).join(';');
  }

  function normalizeFormStyles(input, legacyAccentColor) {
    const source = input && typeof input === 'object' ? input : {};
    const legacyButtonBg = safeText(legacyAccentColor);
    const align = (value, fallback) => {
      const next = safeText(value).toLowerCase();
      return next === 'center' || next === 'right' ? next : (fallback || 'left');
    };
    const cssSize = (value, fallback) => {
      const text = safeText(value);
      if (!text) return fallback;
      if (/^\d+(\.\d+)?(px|rem|em|%)$/.test(text)) return text;
      if (/^\d+(\.\d+)?$/.test(text)) return `${text}px`;
      return fallback;
    };
    const hex = (value, fallback) => normalizeHexColor(value, fallback);
    const weight = (value) => {
      const num = Number.parseInt(String(value || DEFAULT_FORM_STYLES.buttonTextWeight), 10);
      if (!Number.isFinite(num)) return DEFAULT_FORM_STYLES.buttonTextWeight;
      return String(Math.min(10, Math.max(1, num)));
    };
    const buttonWidth = (value) => {
      const text = safeText(value);
      const match = text.match(/^(\d+(?:\.\d+)?)%$/);
      const raw = match ? Number.parseFloat(match[1]) : Number.parseInt(text, 10);
      if (!Number.isFinite(raw)) return DEFAULT_FORM_STYLES.buttonWidth;
      return `${Math.min(100, Math.max(50, Math.round(raw)))}%`;
    };
    return {
      headingColor: normalizeFormColor(source.headingColor || source.heading_color, DEFAULT_FORM_STYLES.headingColor),
      headingColorOpacity: clampOpacity(firstSetOpacity(source.headingColorOpacity, source.heading_color_opacity)),
      buttonBackgroundColor: normalizeFormColor(
        source.buttonBackgroundColor || source.button_background_color || legacyButtonBg,
        legacyButtonBg || DEFAULT_FORM_STYLES.buttonBackgroundColor
      ),
      buttonBackgroundColorOpacity: clampOpacity(
        firstSetOpacity(source.buttonBackgroundColorOpacity, source.button_background_color_opacity)
      ),
      buttonTextColor: normalizeFormColor(source.buttonTextColor || source.button_text_color, DEFAULT_FORM_STYLES.buttonTextColor),
      buttonTextColorOpacity: clampOpacity(firstSetOpacity(source.buttonTextColorOpacity, source.button_text_color_opacity)),
      buttonTextSize: cssSize(source.buttonTextSize || source.button_text_size, DEFAULT_FORM_STYLES.buttonTextSize),
      buttonTextWeight: weight(source.buttonTextWeight || source.button_text_weight),
      buttonAlign: align(source.buttonAlign || source.button_align, DEFAULT_FORM_STYLES.buttonAlign),
      buttonWidth: buttonWidth(source.buttonWidth || source.button_width),
      labelAlign: align(source.labelAlign || source.label_align, DEFAULT_FORM_STYLES.labelAlign),
      fieldAlign: align(source.fieldAlign || source.field_align, DEFAULT_FORM_STYLES.fieldAlign),
      fieldWidth: cssSize(source.fieldWidth || source.field_width, DEFAULT_FORM_STYLES.fieldWidth),
      backgroundColor: normalizeFormColor(source.backgroundColor || source.background_color, DEFAULT_FORM_STYLES.backgroundColor),
      backgroundColorOpacity: clampOpacity(firstSetOpacity(source.backgroundColorOpacity, source.background_color_opacity)),
      borderSize: cssSize(source.borderSize || source.border_size, DEFAULT_FORM_STYLES.borderSize),
      borderColor: normalizeFormColor(source.borderColor || source.border_color, DEFAULT_FORM_STYLES.borderColor),
      borderColorOpacity: clampOpacity(firstSetOpacity(source.borderColorOpacity, source.border_color_opacity)),
      borderRadius: cssSize(source.borderRadius || source.border_radius, DEFAULT_FORM_STYLES.borderRadius),
      padding: cssSize(source.padding, DEFAULT_FORM_STYLES.padding),
      margin: cssSize(source.margin, DEFAULT_FORM_STYLES.margin),
    };
  }

  function publicFormFields(fields) {
    return (Array.isArray(fields) ? fields : [])
      .filter((field) => safeText(field?.key) && safeText(field.key) !== CRM_FORM_STYLES_META_KEY);
  }

  function formAlignToJustify(align) {
    if (align === 'center') return 'center';
    if (align === 'right') return 'end';
    return 'start';
  }

  function formWeightToCss(weight) {
    const num = Number.parseInt(String(weight || DEFAULT_FORM_STYLES.buttonTextWeight), 10);
    const clamped = Math.min(10, Math.max(1, Number.isFinite(num) ? num : 7));
    return String(clamped * 100);
  }

  function formStylesToCssProperties(styles) {
    const normalized = normalizeFormStyles(styles);
    return {
      '--crm-form-width': normalized.fieldWidth,
      '--crm-form-heading-color': resolveFormColor(
        normalized.headingColor,
        normalized.headingColorOpacity,
        DEFAULT_FORM_STYLES.headingColor
      ),
      '--crm-form-label-align': normalized.labelAlign,
      '--crm-form-label-justify': formAlignToJustify(normalized.labelAlign),
      '--crm-form-field-justify': formAlignToJustify(normalized.fieldAlign),
      '--crm-form-button-bg': resolveFormColor(
        normalized.buttonBackgroundColor,
        normalized.buttonBackgroundColorOpacity,
        DEFAULT_FORM_STYLES.buttonBackgroundColor
      ),
      '--crm-form-button-color': resolveFormColor(
        normalized.buttonTextColor,
        normalized.buttonTextColorOpacity,
        DEFAULT_FORM_STYLES.buttonTextColor
      ),
      '--crm-form-button-size': normalized.buttonTextSize,
      '--crm-form-button-weight': formWeightToCss(normalized.buttonTextWeight),
      '--crm-form-button-justify': formAlignToJustify(normalized.buttonAlign),
      '--crm-form-button-width': normalized.buttonWidth,
      '--crm-form-background': resolveFormColor(
        normalized.backgroundColor,
        normalized.backgroundColorOpacity,
        DEFAULT_FORM_STYLES.backgroundColor
      ),
      '--crm-form-border-size': normalized.borderSize,
      '--crm-form-border-color': resolveFormColor(
        normalized.borderColor,
        normalized.borderColorOpacity,
        DEFAULT_FORM_STYLES.borderColor
      ),
      '--crm-form-border-radius': normalized.borderRadius,
      '--crm-form-padding': normalized.padding,
      '--crm-form-margin': normalized.margin,
    };
  }

  function formStyleAttr(styles) {
    return Object.entries(formStylesToCssProperties(styles))
      .map(([key, value]) => `${key}:${value}`)
      .join(';');
  }

  function formSubmitInlineStyle(styles) {
    const normalized = normalizeFormStyles(styles);
    const background = resolveFormColor(
      normalized.buttonBackgroundColor,
      normalized.buttonBackgroundColorOpacity,
      DEFAULT_FORM_STYLES.buttonBackgroundColor
    );
    return [
      `background:${background}`,
      `border-color:${background}`,
      `color:${resolveFormColor(
        normalized.buttonTextColor,
        normalized.buttonTextColorOpacity,
        DEFAULT_FORM_STYLES.buttonTextColor
      )}`,
      `font-size:${normalized.buttonTextSize}`,
      `font-weight:${formWeightToCss(normalized.buttonTextWeight)}`,
    ].join(';');
  }

  function legacyAccentFromStyles(styles) {
    const buttonColor = normalizeFormColor(styles.buttonBackgroundColor, DEFAULT_FORM_STYLES.buttonBackgroundColor);
    if (buttonColor === 'none' || isThemeColorToken(buttonColor)) {
      return THEME_COLOR_FALLBACKS['theme:accent'];
    }
    return buttonColor;
  }

  function readFormStylesFromEditor() {
    return normalizeFormStyles({
      headingColor: el('crmFormEditorHeadingColor')?.value,
      headingColorOpacity: el('crmFormEditorHeadingColorOpacity')?.value,
      buttonBackgroundColor: el('crmFormEditorButtonBgColor')?.value,
      buttonBackgroundColorOpacity: el('crmFormEditorButtonBgColorOpacity')?.value,
      buttonTextColor: el('crmFormEditorButtonTextColor')?.value,
      buttonTextColorOpacity: el('crmFormEditorButtonTextColorOpacity')?.value,
      buttonTextSize: el('crmFormEditorButtonTextSize')?.value,
      buttonTextWeight: el('crmFormEditorButtonTextWeight')?.value,
      buttonAlign: el('crmFormEditorButtonAlign')?.value,
      buttonWidth: el('crmFormEditorButtonWidth')?.value ? `${el('crmFormEditorButtonWidth').value}%` : undefined,
      labelAlign: el('crmFormEditorLabelAlign')?.value,
      fieldAlign: el('crmFormEditorFieldAlign')?.value,
      fieldWidth: el('crmFormEditorFieldWidth')?.value,
      backgroundColor: el('crmFormEditorBackgroundColor')?.value,
      backgroundColorOpacity: el('crmFormEditorBackgroundColorOpacity')?.value,
      borderColor: el('crmFormEditorBorderColor')?.value,
      borderColorOpacity: el('crmFormEditorBorderColorOpacity')?.value,
      borderSize: el('crmFormEditorBorderSize')?.value,
      borderRadius: el('crmFormEditorBorderRadius')?.value,
      padding: el('crmFormEditorPadding')?.value,
      margin: el('crmFormEditorMargin')?.value,
    });
  }

  function populateFormStylesEditor(form) {
    const styles = normalizeFormStyles(form?.styles, form?.accentColor);
    if (el('crmFormEditorHeadingColor')) el('crmFormEditorHeadingColor').value = styles.headingColor;
    if (el('crmFormEditorHeadingColorOpacity')) el('crmFormEditorHeadingColorOpacity').value = styles.headingColorOpacity;
    if (el('crmFormEditorButtonBgColor')) el('crmFormEditorButtonBgColor').value = styles.buttonBackgroundColor;
    if (el('crmFormEditorButtonBgColorOpacity')) el('crmFormEditorButtonBgColorOpacity').value = styles.buttonBackgroundColorOpacity;
    if (el('crmFormEditorButtonTextColor')) el('crmFormEditorButtonTextColor').value = styles.buttonTextColor;
    if (el('crmFormEditorButtonTextColorOpacity')) el('crmFormEditorButtonTextColorOpacity').value = styles.buttonTextColorOpacity;
    if (el('crmFormEditorButtonTextSize')) el('crmFormEditorButtonTextSize').value = styles.buttonTextSize;
    if (el('crmFormEditorButtonTextWeight')) el('crmFormEditorButtonTextWeight').value = styles.buttonTextWeight;
    if (el('crmFormEditorButtonAlign')) el('crmFormEditorButtonAlign').value = styles.buttonAlign;
    if (el('crmFormEditorButtonWidth')) {
      const widthMatch = String(styles.buttonWidth || '').match(/^(\d+)/);
      el('crmFormEditorButtonWidth').value = widthMatch ? widthMatch[1] : '100';
      syncFormButtonWidthUI('crmFormEditorButtonWidth');
    }
    if (el('crmFormEditorLabelAlign')) el('crmFormEditorLabelAlign').value = styles.labelAlign;
    if (el('crmFormEditorFieldAlign')) el('crmFormEditorFieldAlign').value = styles.fieldAlign;
    if (el('crmFormEditorFieldWidth')) el('crmFormEditorFieldWidth').value = styles.fieldWidth;
    if (el('crmFormEditorBackgroundColor')) el('crmFormEditorBackgroundColor').value = styles.backgroundColor;
    if (el('crmFormEditorBackgroundColorOpacity')) el('crmFormEditorBackgroundColorOpacity').value = styles.backgroundColorOpacity;
    if (el('crmFormEditorBorderColor')) el('crmFormEditorBorderColor').value = styles.borderColor;
    if (el('crmFormEditorBorderColorOpacity')) el('crmFormEditorBorderColorOpacity').value = styles.borderColorOpacity;
    if (el('crmFormEditorBorderSize')) el('crmFormEditorBorderSize').value = styles.borderSize;
    if (el('crmFormEditorBorderRadius')) el('crmFormEditorBorderRadius').value = styles.borderRadius;
    if (el('crmFormEditorPadding')) el('crmFormEditorPadding').value = styles.padding;
    if (el('crmFormEditorMargin')) el('crmFormEditorMargin').value = styles.margin;
    syncAllFormColorPickers();
  }

  function syncFormColorOpacityUI(opacityInputId) {
    const input = el(opacityInputId);
    const display = document.querySelector(`[data-crm-opacity-display="${opacityInputId}"]`);
    if (!input || !display) return;
    display.textContent = `${clampOpacity(input.value)}%`;
  }

  function syncFormButtonWidthUI(widthInputId) {
    const input = el(widthInputId);
    const display = document.querySelector(`[data-crm-width-display="${widthInputId}"]`);
    if (!input || !display) return;
    const num = Number.parseInt(String(input.value || '100'), 10);
    const clamped = Number.isFinite(num) ? Math.min(100, Math.max(50, num)) : 100;
    display.textContent = `${clamped}%`;
  }

  function syncFormColorPickerUI(inputId) {
    const input = el(inputId);
    const group = document.querySelector(`[data-crm-color-input="${inputId}"] .crm-form-color-options`);
    if (!input || !group) return;
    const value = safeText(input.value).toLowerCase();
    group.querySelectorAll('.crm-form-color-swatch').forEach((btn) => {
      btn.classList.toggle('is-selected', safeText(btn.dataset.color).toLowerCase() === value);
    });
    const control = document.querySelector(`[data-crm-color-input="${inputId}"]`);
    const opacityInputId = control?.dataset.crmColorOpacityInput;
    if (opacityInputId) syncFormColorOpacityUI(opacityInputId);
    renderStandardColorField(inputId);
  }

  /**
   * The platform's standard theme colour field on a CRM colour control
   * (task 86bbzxg9c): one swatch button that opens the Builder's picker —
   * the theme colours as one-click links, a custom colour, opacity, and Clear.
   *
   * The picker speaks hex; this form stores THEME LINKS (`theme:primary`) so a
   * form keeps following its theme. So a chosen colour equal to a theme swatch
   * is saved as that swatch's token, anything else as hex, and Clear as 'none'.
   * Without the builder bundle the old swatch row stays as the fallback.
   */
  /** What the picker shows for a saved value: a theme link as its colour, 'none' as nothing. */
  function pickerColorForSaved(saved, swatches) {
    const value = safeText(saved).toLowerCase();
    if (!value || value === 'none') return '';
    if (isThemeColorToken(value)) {
      const entry = (swatches || []).find((item) => item.token === value);
      return safeText(entry?.hex || THEME_COLOR_FALLBACKS[value]).toLowerCase();
    }
    return value;
  }

  /** What is saved for a picked colour: the theme link when it IS a theme colour, else the hex. */
  function savedValueForPicked(hex, swatches) {
    const chosen = safeText(hex).toLowerCase();
    const match = (swatches || []).find((item) => safeText(item.hex).toLowerCase() === chosen);
    return match ? match.token : chosen;
  }

  /**
   * What the swatch button should SHOW for a saved colour and opacity
   * (SC-866). The shared picker paints its button with the bare hex, so a
   * white background, a cleared one and a half-see-through one all looked like
   * the same white square — on a white page, with a faint outline, which is
   * why Background Color read as having no control at all. The CRM editor
   * paints this fill over a checkerboard instead, so see-through shows.
   */
  function swatchFillForSaved(saved, opacity, swatches) {
    const hex = pickerColorForSaved(saved, swatches);
    if (!/^#[0-9a-f]{3}([0-9a-f]{3})?$/i.test(hex)) return 'transparent';
    const alpha = Number.parseInt(clampOpacity(opacity), 10);
    const { r, g, b } = hexToRgb(hex);
    return `rgba(${r}, ${g}, ${b}, ${alpha / 100})`;
  }

  function renderStandardColorField(inputId) {
    const bridge = window.ThemeColorFieldReact;
    const control = document.querySelector(`[data-crm-color-input="${inputId}"]`);
    const input = el(inputId);
    if (!bridge || typeof bridge.mount !== 'function' || !control || !input) return;

    let host = control.querySelector('.crm-form-standard-color');
    if (!host) {
      host = document.createElement('div');
      host.className = 'crm-form-standard-color builder-react-root';
      control.insertBefore(host, control.firstChild);
      control.classList.add('has-standard-picker');
    }

    const swatches = buildFormThemeColorSwatches(formEditorThemePalette, formEditorThemeTypography);
    const commit = (value) => {
      input.value = value;
      input.dispatchEvent(new Event('change', { bubbles: true }));
      syncFormColorPickerUI(inputId);
    };
    const opacityInputId = control.dataset.crmColorOpacityInput;
    const opacityInput = opacityInputId ? el(opacityInputId) : null;
    const label = control.querySelector('.crm-form-color-options')?.getAttribute('aria-label') || 'Choose color';
    host.style.setProperty(
      '--crm-swatch-fill',
      swatchFillForSaved(input.value, opacityInput ? opacityInput.value : '100', swatches)
    );

    bridge.mount(host, {
      value: pickerColorForSaved(input.value, swatches),
      fallback: '#ffffff',
      dialogLabel: label,
      themeColors: swatches.map((item) => ({ label: item.label, hex: item.hex })),
      opacity: opacityInput ? Number.parseInt(opacityInput.value || '100', 10) : undefined,
      onChange: (hex) => commit(savedValueForPicked(hex, swatches)),
      onChangeOpacity: opacityInput ? (next) => {
        opacityInput.value = String(next);
        opacityInput.dispatchEvent(new Event('input', { bubbles: true }));
        opacityInput.dispatchEvent(new Event('change', { bubbles: true }));
        syncFormColorPickerUI(inputId);
      } : undefined,
      onClear: () => commit('none'),
    });
  }

  function syncAllFormColorPickers() {
    FORM_COLOR_CONTROL_IDS.forEach(syncFormColorPickerUI);
  }

  function bindFormColorPickers() {
    document.querySelectorAll('.crm-form-color-control').forEach((control) => {
      if (control.dataset.crmColorBound === '1') return;
      control.dataset.crmColorBound = '1';
      const inputId = control.dataset.crmColorInput;
      const opacityInputId = control.dataset.crmColorOpacityInput;
      control.querySelectorAll('.crm-form-color-swatch').forEach((btn) => {
        btn.addEventListener('click', () => {
          const input = el(inputId);
          if (!input) return;
          input.value = btn.dataset.color || '';
          syncFormColorPickerUI(inputId);
          input.dispatchEvent(new Event('change', { bubbles: true }));
        });
      });
      const opacityInput = opacityInputId ? el(opacityInputId) : null;
      if (opacityInput && opacityInput.dataset.crmOpacityBound !== '1') {
        opacityInput.dataset.crmOpacityBound = '1';
        opacityInput.addEventListener('input', () => {
          syncFormColorOpacityUI(opacityInputId);
        });
      }
    });
  }

  const EMAIL_FIELD_ROW = {
    key: 'email',
    label: 'Email Address',
    type: 'email',
    required: true,
    options: [],
    format: '',
    enabled: true,
    isCustom: false,
    locked: true,
  };

  const FIELD_TYPE_OPTIONS = [
    { value: 'text', label: 'Text Field' },
    { value: 'email', label: 'Email' },
    { value: 'tel', label: 'Phone' },
    { value: 'url', label: 'URL' },
    { value: 'number', label: 'Number' },
    { value: 'textarea', label: 'Textarea' },
    { value: 'select', label: 'Dropdown list (choose one)' },
    { value: 'multiselect', label: 'Dropdown list (choose several)' },
    { value: 'radio', label: 'Choose one' },
    { value: 'checkboxes', label: 'Choose several' },
    { value: 'boolean', label: 'Binary' },
    { value: 'date', label: 'Date' },
  ];

  function stripMetaCustomFields(customFields) {
    return (Array.isArray(customFields) ? customFields : [])
      .filter((f) => safeText(f?.key) && safeText(f.key) !== CRM_META_KEY);
  }

  function getFieldOrderMeta(config) {
    const meta = (Array.isArray(config?.customFields) ? config.customFields : [])
      .find((f) => safeText(f?.key) === CRM_META_KEY);
    return Array.isArray(meta?.order) ? meta.order.map((key) => safeText(key)).filter(Boolean) : [];
  }

  function fieldRowFromStandard(def, overrides = {}) {
    return {
      key: def.key,
      label: def.label,
      type: def.type,
      required: false,
      options: [],
      format: '',
      enabled: false,
      isCustom: false,
      locked: false,
      ...overrides,
    };
  }

  function enrichFieldRow(row) {
    if (!row) return null;
    const std = STANDARD_FIELDS.find((s) => s.key === row.key);
    const next = { ...row };
    if (std && !next.isCustom) {
      next.label = next.label || std.label;
      if (!next.type) next.type = std.type;
    }
    if (next.key === 'email') {
      next.locked = true;
      next.enabled = true;
      next.type = 'email';
      next.required = true;
      next.isCustom = false;
    }
    return next;
  }

  function buildFieldCatalogRows(config, defaultEnabledStd) {
    const overrides = new Map(
      stripMetaCustomFields(config?.customFields).map((f) => [f.key, enrichFieldRow({ ...f, isCustom: !STANDARD_FIELDS.some((s) => s.key === f.key) && f.key !== 'email' })])
    );
    const enabledStd = new Set(
      Array.isArray(config?.standardFields)
        ? config.standardFields
        : (defaultEnabledStd || ['first_name', 'last_name', 'phone'])
    );
    const byKey = new Map();

    byKey.set('email', enrichFieldRow({ ...EMAIL_FIELD_ROW }));

    STANDARD_FIELDS.forEach((std) => {
      const override = overrides.get(std.key) || {};
      byKey.set(std.key, enrichFieldRow(fieldRowFromStandard(std, {
        enabled: enabledStd.has(std.key),
        ...override,
        isCustom: false,
      })));
    });

    stripMetaCustomFields(config?.customFields).forEach((custom) => {
      if (byKey.has(custom.key)) {
        const existing = byKey.get(custom.key);
        byKey.set(custom.key, enrichFieldRow({ ...existing, ...custom, isCustom: existing.isCustom }));
        return;
      }
      byKey.set(custom.key, enrichFieldRow({
        ...custom,
        enabled: true,
        isCustom: true,
        locked: false,
      }));
    });

    const savedOrder = getFieldOrderMeta(config);
    const rows = [];
    const used = new Set();

    savedOrder.forEach((key) => {
      if (!byKey.has(key) || used.has(key)) return;
      rows.push(byKey.get(key));
      used.add(key);
    });

    ['email', ...STANDARD_FIELDS.map((s) => s.key)].forEach((key) => {
      if (used.has(key) || !byKey.has(key)) return;
      rows.push(byKey.get(key));
      used.add(key);
    });

    byKey.forEach((row, key) => {
      if (used.has(key)) return;
      rows.push(row);
    });

    return rows;
  }

  function serializeFieldRows(rows) {
    const order = rows.map((row) => row.key);
    const standardFields = [];
    const customFields = [];

    rows.forEach((row) => {
      if (!row.enabled || row.key === 'email') return;
      if (row.isCustom) {
        customFields.push({
          key: row.key,
          label: row.label,
          type: row.type,
          required: Boolean(row.required),
          options: Array.isArray(row.options) ? row.options : [],
          format: safeText(row.format),
        });
        return;
      }
      standardFields.push(row.key);
      const std = STANDARD_FIELDS.find((s) => s.key === row.key);
      const hasOverride = std && (
        row.type !== std.type
        || row.required
        || row.format
        || (row.options && row.options.length)
      );
      if (hasOverride) {
        customFields.push({
          key: row.key,
          label: row.label,
          type: row.type,
          required: Boolean(row.required),
          options: Array.isArray(row.options) ? row.options : [],
          format: safeText(row.format),
        });
      }
    });

    customFields.push({ key: CRM_META_KEY, order });
    return { standardFields, customFields };
  }

  function safeText(value) {
    return String(value || '').trim();
  }

  // All fields the config has enabled (standard + custom), ordered
  function allConfigFields(config) {
    if (!config) return [];
    return buildFieldCatalogRows(config)
      .filter((f) => f.enabled)
      .map((f) => ({
        key: f.key,
        label: f.label,
        type: f.type,
        required: Boolean(f.required),
        options: f.options || [],
        format: f.format || '',
      }));
  }

  // ── Standard field definitions ──────────────────────────────────────────────
  const STANDARD_FIELDS = [
    { key: 'first_name',  label: 'First Name',       type: 'text'     },
    { key: 'last_name',   label: 'Last Name',        type: 'text'     },
    { key: 'phone',       label: 'Phone Number',     type: 'tel'      },
    { key: 'company',     label: 'Company',          type: 'text'     },
    { key: 'job_title',   label: 'Job Title',        type: 'text'     },
    { key: 'city',        label: 'City',             type: 'text'     },
    { key: 'state',       label: 'State / Province', type: 'text'     },
    { key: 'zip',         label: 'Zip / Postal Code',type: 'text'     },
    { key: 'country',     label: 'Country',          type: 'text'     },
    { key: 'website',     label: 'Website',          type: 'url'      },
    { key: 'notes',       label: 'Notes',            type: 'textarea' },
    { key: 'source',      label: 'Source',           type: 'text'     },
    { key: 'tags',        label: 'Tags',             type: 'text'     },
  ];

  // ── DOM helpers ─────────────────────────────────────────────────────────────
  function el(id) { return document.getElementById(id); }

  function showPanel(panelId) {
    ['crmContactsPanel', 'crmFormsPanel', 'crmFieldsPanel', 'crmActivityPanel', 'crmPipelinePanel', 'crmTasksPanel', 'crmFindPanel', 'crmImportPanel'].forEach((id) => {
      const p = el(id);
      if (p) p.classList.toggle('hidden', id !== panelId);
    });
    window.dispatchEvent(new CustomEvent('crm:panel-shown', { detail: { panelId } }));
    document.querySelectorAll('.crm-tab-btn').forEach((btn) => {
      const tab = btn.dataset.crmTab;
      const isActive = (
        (tab === 'contacts' && panelId === 'crmContactsPanel') ||
        (tab === 'forms'    && panelId === 'crmFormsPanel')    ||
        (tab === 'fields'   && panelId === 'crmFieldsPanel')   ||
        (tab === 'activity' && panelId === 'crmActivityPanel') ||
        (tab === 'pipeline' && panelId === 'crmPipelinePanel') ||
        (tab === 'tasks'    && panelId === 'crmTasksPanel') ||
        (tab === 'find'     && panelId === 'crmFindPanel') ||
        (tab === 'import'   && panelId === 'crmImportPanel')
      );
      btn.classList.toggle('active', isActive);
      btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
    });
  }

  function fieldTypeOptionsMarkup(selectedType) {
    return FIELD_TYPE_OPTIONS.map((opt) => (
      `<option value="${opt.value}"${opt.value === selectedType ? ' selected' : ''}>${opt.label}</option>`
    )).join('');
  }

  function fieldDetailsMarkup(row, index) {
    const parts = [];
    if (row.isCustom) {
      parts.push(`
        <label class="crm-field-detail-item crm-field-detail-grow">
          <span class="meta">Label</span>
          <input type="text" data-field-label="${index}" value="${escHtml(row.label)}" />
        </label>
        <span class="meta">${escHtml(row.key)}</span>
      `);
    }
    if (row.key !== 'email') {
      parts.push(`
        <label class="crm-field-detail-item">
          <input type="checkbox" data-field-required="${index}" ${row.required ? 'checked' : ''} />
          Required
        </label>
      `);
    }
    if (row.type === 'select' || row.type === 'multiselect' || row.type === 'radio' || row.type === 'checkboxes') {
      parts.push(`
        <label class="crm-field-detail-item crm-field-detail-grow">
          <span class="meta">Options</span>
          <input type="text" data-field-options="${index}" value="${escHtml((row.options || []).join(', '))}" placeholder="Option one, Option two" />
        </label>
      `);
    }
    if (row.type === 'tel' || row.type === 'text' || row.type === 'number') {
      parts.push(`
        <label class="crm-field-detail-item crm-field-detail-grow">
          <span class="meta">Format Hint</span>
          <input type="text" data-field-format="${index}" value="${escHtml(row.format || '')}" placeholder="${row.type === 'tel' ? 'e.g. (555) 555-5555' : 'Optional display hint'}" />
        </label>
      `);
    }
    if (row.isCustom) {
      parts.push(`<button type="button" class="btn tiny-btn icon-btn icon-btn-danger crm-field-remove-btn" data-field-remove="${index}" title="Remove Field" aria-label="Remove Field"><span class="icon-btn-glyph"><svg viewBox="0 0 24 24" aria-hidden="true">${App.ACTION_ICONS.delete}</svg></span></button>`);
    }
    return `<div class="crm-field-config-details">${parts.join('')}</div>`;
  }

  function fieldConfigRowMarkup(row, index) {
    const locked = Boolean(row.locked);
    const fieldCol = locked
      ? `<div class="crm-field-config-name"><strong>${escHtml(row.label)}</strong><span class="meta">Always captured</span></div>`
      : `<div class="crm-field-config-col-field"><input type="checkbox" id="crmFieldEnabled_${index}" data-field-enabled="${index}" ${row.enabled ? 'checked' : ''} /><label class="crm-field-label-text" for="crmFieldEnabled_${index}">${escHtml(row.label)}</label></div>`;
    const handle = locked
      ? `<span class="crm-field-drag-handle is-locked" aria-hidden="true">::</span>`
      : `<div class="crm-field-drag-handle" data-field-drag="${index}" draggable="true" aria-label="Reorder field">::</div>`;
    return `
      <div class="crm-field-config-row${row.enabled ? '' : ' is-disabled'}" data-field-index="${index}">
        ${handle}
        ${locked ? `<div class="crm-field-config-col-field">${fieldCol}</div>` : fieldCol}
        <div class="crm-field-config-col-type">
          <select data-field-type="${index}" aria-label="Type for ${escHtml(row.label)}"${locked ? ' disabled' : ''}>${fieldTypeOptionsMarkup(row.type)}</select>
        </div>
        ${fieldDetailsMarkup(row, index)}
      </div>
    `;
  }

  function syncFieldRowsFromDom(rows, list) {
    const scope = list || document;
    rows.forEach((row, index) => {
      const enabledInput = scope.querySelector(`[data-field-enabled="${index}"]`);
      const typeInput = scope.querySelector(`[data-field-type="${index}"]`);
      const requiredInput = scope.querySelector(`[data-field-required="${index}"]`);
      const optionsInput = scope.querySelector(`[data-field-options="${index}"]`);
      const formatInput = scope.querySelector(`[data-field-format="${index}"]`);
      const labelInput = scope.querySelector(`[data-field-label="${index}"]`);
      if (enabledInput && row.key !== 'email') row.enabled = enabledInput.checked;
      if (typeInput && row.key !== 'email') row.type = typeInput.value || row.type;
      if (requiredInput && row.key !== 'email') row.required = requiredInput.checked;
      if (optionsInput) row.options = optionsInput.value.split(',').map((part) => part.trim()).filter(Boolean);
      if (formatInput) row.format = formatInput.value.trim();
      if (labelInput) row.label = labelInput.value.trim() || row.label;
    });
    return rows;
  }

  function renderFieldConfigTable(listId, rows, onChange) {
    const list = el(listId);
    if (!list) return;
    list.innerHTML = rows.map((row, index) => fieldConfigRowMarkup(row, index)).join('');
    bindFieldConfigTable(list, rows, onChange);
  }

  function bindFieldConfigTable(list, rows, onChange) {
    if (!list) return;

    list.querySelectorAll('[data-field-enabled], [data-field-type]').forEach((input) => {
      input.addEventListener('change', () => {
        syncFieldRowsFromDom(rows, list);
        onChange(rows);
      });
    });
    list.querySelectorAll('[data-field-required], [data-field-options], [data-field-format], [data-field-label]').forEach((input) => {
      input.addEventListener('input', () => syncFieldRowsFromDom(rows, list));
      input.addEventListener('change', () => syncFieldRowsFromDom(rows, list));
    });
    list.querySelectorAll('[data-field-remove]').forEach((btn) => {
      btn.addEventListener('click', () => {
        syncFieldRowsFromDom(rows, list);
        rows.splice(Number(btn.dataset.fieldRemove), 1);
        onChange(rows);
      });
    });

    list.querySelectorAll('[data-field-drag]').forEach((handle) => {
      handle.addEventListener('dragstart', (event) => {
        const index = Number(handle.dataset.fieldDrag);
        fieldConfigDragIndex = index;
        handle.closest('.crm-field-config-row')?.classList.add('is-dragging');
        if (event.dataTransfer) {
          event.dataTransfer.effectAllowed = 'move';
          event.dataTransfer.setData('text/plain', String(index));
        }
        event.stopPropagation();
      });
      handle.addEventListener('dragend', () => {
        fieldConfigDragIndex = null;
        list.querySelectorAll('.crm-field-config-row').forEach((node) => {
          node.classList.remove('is-drag-over', 'is-dragging');
        });
      });
    });

    list.querySelectorAll('.crm-field-config-row').forEach((rowEl) => {
      rowEl.addEventListener('dragover', (event) => {
        event.preventDefault();
        const index = Number(rowEl.dataset.fieldIndex);
        if (fieldConfigDragIndex === null || fieldConfigDragIndex === index) return;
        rowEl.classList.add('is-drag-over');
        if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
      });
      rowEl.addEventListener('dragleave', () => rowEl.classList.remove('is-drag-over'));
      rowEl.addEventListener('drop', (event) => {
        event.preventDefault();
        rowEl.classList.remove('is-drag-over');
        const index = Number(rowEl.dataset.fieldIndex);
        if (fieldConfigDragIndex === null || fieldConfigDragIndex === index) return;
        syncFieldRowsFromDom(rows, list);
        const [moved] = rows.splice(fieldConfigDragIndex, 1);
        const insertIndex = fieldConfigDragIndex < index ? index - 1 : index;
        rows.splice(insertIndex, 0, moved);
        fieldConfigDragIndex = null;
        onChange(rows);
      });
    });
  }

  function addCustomFieldRow(rows) {
    rows.push({
      key: `custom_${Date.now().toString(36)}`,
      label: 'Custom Field',
      type: 'text',
      required: false,
      options: [],
      format: '',
      enabled: true,
      isCustom: true,
      locked: false,
    });
  }

  function sanitizeCustomFieldKey(label, existingKeys) {
    let key = safeText(label).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'custom_field';
    if (key === 'email') key = 'custom_email';
    let candidate = key;
    let suffix = 2;
    while (existingKeys.has(candidate)) {
      candidate = `${key}_${suffix}`;
      suffix += 1;
    }
    return candidate;
  }

  function rerenderConfigFieldRows(rows) {
    configFieldRows = rows;
    renderFieldConfigTable('crmFieldConfigRows', configFieldRows, rerenderConfigFieldRows);
  }

  function rerenderSetupFieldRows(rows) {
    setupFieldRows = rows;
    renderFieldConfigTable('crmSetupFieldRows', setupFieldRows, rerenderSetupFieldRows);
  }

  // ── Load / render ────────────────────────────────────────────────────────────
  async function loadPage() {
    const generation = ++loadPageGeneration;
    const read = App.ui.loadStart('load:CRM settings');
    try {
      const res = await api('/api/crm/configs');
      const configs = App.normalizeApiArray(res, 'configs');
      currentConfig = configs.length ? configs[0] : null;
      App.ui.loadOk(read);
    } catch (err) {
      if (!App.ui.loadFailed(read, `CRM load failed: ${err.message}`)) notify(`CRM load failed: ${err.message}`, true);
      currentConfig = null;
    }
    if (generation !== loadPageGeneration) return;
    renderPage();
  }

  function openActiveCrmTab() {
    if (activeCrmTab === 'forms') openFormsView();
    else if (activeCrmTab === 'fields') openFieldsView();
    else if (activeCrmTab === 'activity') openActivityView();
    else if (activeCrmTab === 'pipeline') openPipelineView();
    else if (activeCrmTab === 'tasks') openTasksView();
    else if (activeCrmTab === 'find') openFindView();
    else if (activeCrmTab === 'import') openImportView();
    else openContactsView();
  }

  function renderPage() {
    const emptyState = el('crmEmptyState');
    const activeState = el('crmActiveState');
    if (!emptyState || !activeState) return;

    if (!currentConfig) {
      emptyState.classList.remove('hidden');
      activeState.classList.add('hidden');
      return;
    }

    emptyState.classList.add('hidden');
    activeState.classList.remove('hidden');

    const title = el('crmActiveTitle');
    if (title) title.textContent = currentConfig.name || 'CRM';

    const actions = el('crmActiveActions');
    if (actions) {
      actions.innerHTML = `
        <button type="button" class="btn" id="crmSettingsBtn">Settings</button>
      `;
      el('crmSettingsBtn')?.addEventListener('click', openFieldsView);
    }

    // Wire tab buttons
    document.querySelectorAll('.crm-tab-btn').forEach((btn) => {
      btn.onclick = () => {
        const tab = btn.dataset.crmTab;
        if (tab === 'contacts') {
          activeCrmTab = 'contacts';
          openContactsView();
        } else if (tab === 'forms') {
          activeCrmTab = 'forms';
          openFormsView();
        } else if (tab === 'fields') {
          activeCrmTab = 'fields';
          openFieldsView();
        } else if (tab === 'activity') {
          activeCrmTab = 'activity';
          openActivityView();
        } else if (tab === 'pipeline') {
          activeCrmTab = 'pipeline';
          openPipelineView();
        } else if (tab === 'tasks') {
          activeCrmTab = 'tasks';
          openTasksView();
        } else if (tab === 'find') {
          activeCrmTab = 'find';
          openFindView();
        } else if (tab === 'import') {
          activeCrmTab = 'import';
          openImportView();
        }
      };
    });

    openActiveCrmTab();
  }

  // ── Contacts view ───────────────────────────────────────────────────────────
  async function openContactsView() {
    activeCrmTab = 'contacts';
    showPanel('crmContactsPanel');

    const btn = el('crmAddContactBtn');
    if (btn) btn.onclick = () => openAddEditContact(null);

    if (!currentConfig) return;

    try {
      const res = await api(`/api/crm/contacts?configId=${encodeURIComponent(currentConfig.id)}`);
      currentContacts = App.normalizeApiArray(res, 'contacts');
    } catch (err) {
      notify(`Failed to load contacts: ${err.message}`, true);
      currentContacts = [];
    }

    renderContactsTable();
  }

  const crmContactsSort = { key: null, dir: 'asc' };
  let crmContactsSearchBound = false;

  function crmContactCellValue(c, key) {
    if (key === '__source') return c.source || '';
    if (key === '__added') return c.createdAt || '';
    return key === 'email' ? (c.email || '') : (c.data?.[key] || '');
  }

  function renderContactsTable() {
    const head = el('crmContactsTableHead');
    const body = el('crmContactsTableBody');
    if (!head || !body) return;

    const fields = allConfigFields(currentConfig).slice(0, 6);
    const columns = fields.map((f) => ({ key: f.key, label: f.label }))
      .concat([{ key: '__source', label: 'Source' }, { key: '__added', label: 'Added' }]);

    const searchEl = el('crmContactsSearch');
    if (searchEl && !crmContactsSearchBound) {
      crmContactsSearchBound = true;
      searchEl.addEventListener('input', () => renderContactsTable());
    }
    const needle = String(searchEl?.value || '').trim().toLowerCase();

    // Headings: a real button per column (Alphire UX 8.7); rebuilt only
    // when the columns change so keyboard focus survives a sort.
    const colsKey = columns.map((c) => c.key).join(',');
    if (head.dataset.renderedCols !== colsKey) {
      head.dataset.renderedCols = colsKey;
      head.textContent = '';
      const tr = document.createElement('tr');
      columns.forEach((col) => {
        const th = document.createElement('th');
        th.dataset.sortKey = col.key;
        th.addEventListener('click', () => {
          if (crmContactsSort.key === col.key) crmContactsSort.dir = crmContactsSort.dir === 'asc' ? 'desc' : 'asc';
          else { crmContactsSort.key = col.key; crmContactsSort.dir = 'asc'; }
          renderContactsTable();
        });
        tr.appendChild(th);
      });
      const actionsTh = document.createElement('th');
      actionsTh.className = 'actions-col';
      actionsTh.textContent = 'Actions';
      tr.appendChild(actionsTh);
      head.appendChild(tr);
    }
    columns.forEach((col) => {
      const th = Array.from(head.querySelectorAll('th')).find((c) => c.dataset.sortKey === col.key);
      if (th) App.setSortHeader(th, col.label, crmContactsSort.key === col.key ? crmContactsSort.dir : null);
    });

    body.textContent = '';
    if (!currentContacts.length) {
      body.innerHTML = `<tr><td colspan="${columns.length + 1}" class="table-empty-cell">No contacts yet. Add one or set up a form to start capturing leads.</td></tr>`;
      return;
    }

    let rows = currentContacts.slice();
    if (needle) {
      // Search what the cell shows (the Added date as written on screen),
      // not the raw timestamp, which sort still uses.
      const shownText = (c, key) => (key === '__added'
        ? (c.createdAt ? new Date(c.createdAt).toLocaleDateString() : '')
        : String(crmContactCellValue(c, key)));
      rows = rows.filter((c) => columns.some((col) => shownText(c, col.key).toLowerCase().includes(needle)));
    }
    if (crmContactsSort.key) {
      rows.sort((a, b) => App.compareSortValues(crmContactCellValue(a, crmContactsSort.key), crmContactCellValue(b, crmContactsSort.key), crmContactsSort.dir));
    }
    if (!rows.length) {
      body.innerHTML = `<tr><td colspan="${columns.length + 1}" class="table-empty-cell">No contacts match "${escHtml(needle)}".</td></tr>`;
      return;
    }

    rows.forEach((c) => {
      const tr = document.createElement('tr');
      fields.forEach((f) => {
        const td = document.createElement('td');
        td.textContent = String(crmContactCellValue(c, f.key));
        tr.appendChild(td);
      });
      const sourceTd = document.createElement('td');
      sourceTd.textContent = c.source || '';
      tr.appendChild(sourceTd);
      const addedTd = document.createElement('td');
      addedTd.textContent = c.createdAt ? new Date(c.createdAt).toLocaleDateString() : '—';
      tr.appendChild(addedTd);
      const actionsTd = document.createElement('td');
      actionsTd.className = 'actions-col';
      App.appendTableActions(actionsTd, [
        App.makeIconButton('edit', 'Edit contact', () => openAddEditContact(c)),
        App.makeIconButton('delete', 'Delete contact', () => deleteContact(c.id), { danger: true }),
      ]);
      tr.appendChild(actionsTd);
      body.appendChild(tr);
    });
  }

  function openAddEditContact(contact) {
    editingContactId = contact ? contact.id : null;
    const titleEl = el('crmContactPageTitle');
    if (titleEl) {
      titleEl.textContent = `${contact ? 'Edit' : 'Add'} Contact`;
    }

    const fields = allConfigFields(currentConfig);
    const fieldsContainer = el('crmContactFormFields');
    if (fieldsContainer) {
      fieldsContainer.innerHTML = fields.map((f) => {
        const val = f.key === 'email'
          ? escHtml(contact?.email || '')
          : escHtml(String(contact?.data?.[f.key] || ''));
        // A contact's answers can be a sentence or a list, so they get the long width;
        // a number gets the short one and First/Last Name keep the default short box.
        const widthClass = f.type === 'number' ? 'field-w-short'
          : (['text', 'select', 'radio', 'checkboxes', 'multiselect'].includes(f.type) && f.key !== 'first_name' && f.key !== 'last_name') ? 'field-w-long'
          : '';
        const inputHtml = f.type === 'textarea'
          ? `<textarea id="crmCtField_${escHtml(f.key)}" name="${escHtml(f.key)}" rows="3">${val}</textarea>`
          : `<input id="crmCtField_${escHtml(f.key)}" name="${escHtml(f.key)}" type="${escHtml(f.type)}"${widthClass ? ` class="${widthClass}"` : ''} value="${val}" />`;
        return `<div class="form-field-above"><label for="crmCtField_${escHtml(f.key)}">${escHtml(f.label)}</label>${inputHtml}</div>`;
      }).join('');
    }

    const cancelBtn = el('crmContactCancelBtn');
    if (cancelBtn) cancelBtn.onclick = () => { openPage(); };

    const form = el('crmContactForm');
    if (form) {
      form.onsubmit = async (e) => {
        e.preventDefault();
        await saveContact(fields);
      };
    }

    setActivePage('crmAddEditContactPage');
    // The timeline panel (components/crm-timeline) is a React island; tell it which contact is open.
    window.dispatchEvent(new CustomEvent('crm:contact-opened', { detail: { contactId: contact ? contact.id : null } }));
  }

  async function saveContact(fields) {
    const email = el('crmCtField_email')?.value.trim().toLowerCase() || null;
    const data = {};
    fields.forEach((f) => {
      if (f.key === 'email') return;
      const input = el(`crmCtField_${f.key}`);
      if (input) data[f.key] = input.value.trim();
    });

    try {
      if (editingContactId) {
        await api(`/api/crm/contacts/${encodeURIComponent(editingContactId)}`, {
          method: 'PUT',
          body: JSON.stringify({ email, data }),
        });
        notify('Contact updated.');
      } else {
        await api('/api/crm/contacts', {
          method: 'POST',
          body: JSON.stringify({ crmConfigId: currentConfig.id, email, data, source: 'manual' }),
        });
        notify('Contact added.');
      }
      openPage();
    } catch (err) {
      notify(err.message || 'Failed to save contact.', true);
    }
  }

  async function deleteContact(id) {
    const contact = currentContacts.find((c) => c.id === id);
    const contactName = (contact && (contact.email || contact.name || contact.fullName)) || 'this contact';
    if (!(await App.components.confirmDialog({ title: 'Delete contact', message: `Delete ${contactName}? This cannot be undone.`, confirmLabel: 'Delete contact' }))) return;
    try {
      await api(`/api/crm/contacts/${encodeURIComponent(id)}`, { method: 'DELETE' });
      notify('Contact deleted.');
      await openContactsView();
    } catch (err) {
      notify(err.message || 'Failed to delete contact.', true);
    }
  }

  // ── Forms view ──────────────────────────────────────────────────────────────
  async function openFormsView() {
    activeCrmTab = 'forms';
    showPanel('crmFormsPanel');
    showFormsListView();

    const btn = el('crmCreateFormBtn');
    if (btn) btn.onclick = () => openFormEditor(null);

    if (!currentConfig) return;

    try {
      const res = await api(`/api/crm/forms?configId=${encodeURIComponent(currentConfig.id)}`);
      currentForms = App.normalizeApiArray(res, 'forms');
    } catch (err) {
      notify(`Failed to load forms: ${err.message}`, true);
      currentForms = [];
    }

    renderFormsList();
  }

  function renderFormsList() {
    const container = el('crmFormsList');
    if (!container) return;

    if (!currentForms.length) {
      container.innerHTML = `<p class="meta" style="margin-top:1rem;">No forms yet. Create one to generate an embed code for any page.</p>`;
      return;
    }

    container.innerHTML = currentForms.map((f) => `
      <div class="card" style="padding:1rem 1.25rem; margin-bottom:0.75rem;">
        <div style="display:flex; align-items:center; justify-content:space-between; gap:1rem; flex-wrap:wrap;">
          <div>
            <strong style="font-size:1.05rem;">${escHtml(f.name)}</strong>
            ${f.heading ? `<span class="meta" style="margin-left:0.5rem;">— ${escHtml(f.heading)}</span>` : ''}
            <div class="meta" style="margin-top:0.2rem;">${f.fields.length} field${f.fields.length !== 1 ? 's' : ''} · Submit: "${escHtml(f.submitLabel)}" · ${escHtml(submissionCountLabel(f.submissionCount))}</div>
          </div>
          <div style="display:flex; gap:0.5rem; flex-shrink:0;">
            <button class="btn btn-sm" data-view-submissions="${escHtml(f.id)}">Submissions</button>
            <button class="btn btn-sm" data-view-embed="${escHtml(f.id)}">Embed Code</button>
            <span data-form-row-icons="${escHtml(f.id)}"></span>
          </div>
        </div>
      </div>
    `).join('');

    container.querySelectorAll('[data-view-submissions]').forEach((btn) => {
      btn.onclick = () => {
        const form = currentForms.find((f) => f.id === btn.dataset.viewSubmissions);
        if (form) openFormSubmissions(form);
      };
    });
    container.querySelectorAll('[data-view-embed]').forEach((btn) => {
      btn.onclick = () => {
        const form = currentForms.find((f) => f.id === btn.dataset.viewEmbed);
        if (form) openFormEmbedModal(form);
      };
    });
    container.querySelectorAll('[data-form-row-icons]').forEach((slot) => {
      const form = currentForms.find((f) => f.id === slot.dataset.formRowIcons);
      if (!form) return;
      App.appendTableActions(slot, [
        App.makeIconButton('edit', 'Edit form', () => openFormEditor(form)),
        App.makeIconButton('delete', 'Delete form', () => deleteForm(form.id), { danger: true }),
      ]);
    });
  }

  // ── Form submissions (86bcx1858) ────────────────────────────────────────────
  // A count the server could not read arrives as null and says so, rather than
  // reading as "0 submissions" (CLAUDE.md landmine 17).
  function submissionCountLabel(count) {
    if (count === null || count === undefined) return 'submissions could not be counted';
    return `${count} submission${count === 1 ? '' : 's'}`;
  }

  function showFormsListView() {
    el('crmFormsList')?.classList.remove('hidden');
    el('crmCreateFormBtn')?.closest('.page-heading-actions')?.classList.remove('hidden');
    el('crmFormSubmissionsView')?.classList.add('hidden');
  }

  function formatSubmissionDate(value) {
    const date = new Date(value || '');
    return Number.isNaN(date.getTime()) ? '' : date.toLocaleString();
  }

  function submissionFieldsMarkup(form, data) {
    const labels = new Map((form.fields || []).map((f) => [f.key, f.label || f.key]));
    const entries = Object.entries(data || {}).filter(([, value]) => String(value ?? '').trim());
    if (!entries.length) return '<span class="meta">(no other fields)</span>';
    return entries.map(([key, value]) => `<div><strong>${escHtml(labels.get(key) || key)}:</strong> ${escHtml(String(value))}</div>`).join('');
  }

  async function openFormSubmissions(form) {
    const view = el('crmFormSubmissionsView');
    const body = el('crmFormSubmissionsBody');
    if (!view || !body) return;
    el('crmFormsList')?.classList.add('hidden');
    el('crmCreateFormBtn')?.closest('.page-heading-actions')?.classList.add('hidden');
    view.classList.remove('hidden');
    const back = el('crmFormSubmissionsBackBtn');
    if (back) back.onclick = () => showFormsListView();
    const title = el('crmFormSubmissionsTitle');
    if (title) title.textContent = `Submissions: ${form.name || 'Form'}`;
    body.innerHTML = '<p class="meta">Loading submissions…</p>';

    let rows;
    try {
      const res = await api(`/api/crm/forms/${encodeURIComponent(form.id)}/submissions`);
      rows = App.normalizeApiArray(res, 'submissions');
    } catch (err) {
      body.innerHTML = `<p class="meta">Could not load this form's submissions: ${escHtml(err.message || 'unknown error')}</p>`;
      return;
    }
    if (!rows.length) {
      body.innerHTML = `<p class="meta">No submissions to "${escHtml(form.name || 'this form')}" yet. Submissions are kept from the day this list was added; earlier ones are only in Contacts.</p>`;
      return;
    }
    body.innerHTML = `
      <p style="margin:0 0 0.75rem;"><button type="button" class="btn" id="crmFormSubmissionsCsvBtn">Download CSV (${rows.length})</button></p>
      <div class="table-wrap">
        <table class="data-table">
          <thead><tr><th>Date</th><th>Email</th><th>Page</th><th>Fields</th></tr></thead>
          <tbody>
            ${rows.map((row) => `
              <tr>
                <td class="cell-nowrap">${escHtml(formatSubmissionDate(row.createdAt))}</td>
                <td>${escHtml(row.email || '—')}</td>
                <td>${escHtml(row.pageUrl || '—')}</td>
                <td>${submissionFieldsMarkup(form, row.data)}</td>
              </tr>`).join('')}
          </tbody>
        </table>
      </div>`;
    const csvBtn = el('crmFormSubmissionsCsvBtn');
    if (csvBtn) csvBtn.onclick = () => downloadSubmissionsCsv(form, rows);
  }

  // Everything the screen lists, as a spreadsheet file (SC-1088).
  function csvCell(value) {
    const t = String(value ?? '');
    // A leading = + - @ would run as a formula in a spreadsheet.
    const safe = /^[=+\-@\t\r]/.test(t) ? `'${t}` : t;
    return `"${safe.replace(/"/g, '""')}"`;
  }
  function downloadSubmissionsCsv(form, rows) {
    const keys = [];
    rows.forEach((row) => Object.keys(row.data || {}).forEach((k) => { if (!keys.includes(k)) keys.push(k); }));
    const labels = new Map((form.fields || []).map((f) => [f.key, f.label || f.key]));
    const head = ['Date', 'Email', 'Page', ...keys.map((k) => labels.get(k) || k)];
    const lines = [head, ...rows.map((row) => [row.createdAt, row.email || '', row.pageUrl || '', ...keys.map((k) => (row.data || {})[k] ?? '')])];
    const csv = lines.map((line) => line.map(csvCell).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${String(form.name || 'form').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'form'}-submissions.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // ── After submit: show the message or go to a page (86bcwy44f) ──────────────
  // ── …and who on the team is alerted, under what subject (86bcx188j) ─────────
  function pagePath(page) {
    const slug = safeText(page?.slug).replace(/^\/+/, '');
    return `/${slug}`;
  }

  // The choice is a page (stored by id, its address looked up when a visitor
  // submits) OR a typed address — never both, so the two can't disagree and a
  // rename can't strand the form on a copied address (86bcxmq23).
  function syncFormHandlingVisibility() {
    const choice = el('crmFormEditorAfterSubmit')?.value;
    el('crmFormEditorRedirectPageFields')?.classList.toggle('hidden', choice !== 'page');
    el('crmFormEditorRedirectUrlFields')?.classList.toggle('hidden', choice !== 'url');
    const confirm = Boolean(el('crmFormEditorConfirmEnabled')?.checked);
    el('crmFormEditorConfirmFields')?.classList.toggle('hidden', !confirm);
  }

  function populateFormHandlingEditor(form) {
    const h = (form && form.handling && typeof form.handling === 'object') ? form.handling : {};
    // A form saved before 86bcxmq23 may carry both a page and a copied
    // address; the page wins, as it does on the server.
    const pageId = safeText(h.redirectPageId);
    const choice = h.afterSubmit !== 'redirect' ? 'message' : (pageId ? 'page' : 'url');
    const pageSelect = el('crmFormEditorRedirectPage');
    let pageMissing = false;
    if (pageSelect) {
      const pages = (Array.isArray(formEditorPages) ? formEditorPages : [])
        .filter((page) => page && page.id)
        .sort((a, b) => safeText(a.name || a.pageName || a.slug).localeCompare(safeText(b.name || b.pageName || b.slug)));
      pageSelect.innerHTML = '<option value="">Choose a page…</option>' + pages.map((page) => (
        `<option value="${escHtml(page.id)}">${escHtml(safeText(page.name || page.pageName) || pagePath(page))} (${escHtml(pagePath(page))})</option>`
      )).join('');
      const listed = pages.some((page) => String(page.id) === pageId);
      pageSelect.value = listed ? pageId : '';
      pageMissing = Boolean(pageId) && !listed && form?.redirectPageMissing === true;
      pageSelect.onchange = () => {
        el('crmFormEditorRedirectPageMissing')?.classList.add('hidden');
      };
    }
    el('crmFormEditorRedirectPageMissing')?.classList.toggle('hidden', !pageMissing);
    if (el('crmFormEditorAfterSubmit')) el('crmFormEditorAfterSubmit').value = choice;
    if (el('crmFormEditorRedirectUrl')) el('crmFormEditorRedirectUrl').value = pageId ? '' : (h.redirectUrl || '');
    if (el('crmFormEditorAlertEmails')) el('crmFormEditorAlertEmails').value = (Array.isArray(h.alertEmails) ? h.alertEmails : []).join(', ');
    if (el('crmFormEditorAlertSubject')) el('crmFormEditorAlertSubject').value = h.alertSubject || '';
    // Visitor confirmation email (86bcx18bg).
    if (el('crmFormEditorConfirmEnabled')) el('crmFormEditorConfirmEnabled').checked = h.confirmationEnabled === true;
    if (el('crmFormEditorConfirmSubject')) el('crmFormEditorConfirmSubject').value = h.confirmationSubject || '';
    if (el('crmFormEditorConfirmBody')) el('crmFormEditorConfirmBody').value = h.confirmationBody || '';
    const afterSelect = el('crmFormEditorAfterSubmit');
    if (afterSelect) afterSelect.onchange = syncFormHandlingVisibility;
    const confirmBox = el('crmFormEditorConfirmEnabled');
    if (confirmBox) {
      confirmBox.onchange = () => {
        const hasEmail = syncFormEditorFieldRowsFromDom().some((row) => row.selected && String(row.key || '').toLowerCase() === 'email');
        if (confirmBox.checked && !hasEmail) {
          confirmBox.checked = false;
          notify('Add the Email field to this form first — without it there is no address to send the confirmation to.', true);
        }
        syncFormHandlingVisibility();
      };
    }
    syncFormHandlingVisibility();
  }

  /** Returns the settings, or a string naming what is wrong with them. */
  function readFormHandlingFromEditor(fields) {
    const choice = el('crmFormEditorAfterSubmit')?.value;
    const afterSubmit = choice === 'page' || choice === 'url' ? 'redirect' : 'message';
    // Only one kind is kept: a page id OR a typed address, never both. While
    // "Show the success message" is chosen, whichever was filled in is kept so
    // switching back later does not lose it — the page first.
    const pickedPage = el('crmFormEditorRedirectPage')?.value || '';
    const typedUrl = el('crmFormEditorRedirectUrl')?.value.trim() || '';
    const redirectPageId = choice === 'page' || (choice === 'message' && pickedPage) ? pickedPage : '';
    const redirectUrl = redirectPageId || choice === 'page' ? '' : typedUrl;
    if (choice === 'page' && !redirectPageId) {
      return 'After submit is set to "Go to a page on this site" — choose the page.';
    }
    if (choice === 'url' && !redirectUrl) {
      return 'After submit is set to "Go to a web address" — type the address.';
    }
    if (redirectUrl && !/^\/(?![\/\\])/.test(redirectUrl) && !/^https?:\/\//i.test(redirectUrl)) {
      return 'The After submit address must start with "/" (a page on this site) or "https://".';
    }
    // Team alerts (86bcx188j). A typo here would otherwise be dropped on save
    // and the form would quietly alert the project list instead — say which.
    const alertParts = (el('crmFormEditorAlertEmails')?.value || '').split(/[\s,;]+/).map((part) => part.trim()).filter(Boolean);
    const badAlert = alertParts.filter((part) => !/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(part));
    if (badAlert.length) {
      return `"${badAlert[0]}" is not an email address — fix it in Alert These Addresses, or clear the field to use the Contact Alert Email from Settings.`;
    }
    const confirmationEnabled = Boolean(el('crmFormEditorConfirmEnabled')?.checked);
    const hasEmail = (fields || []).some((field) => String(field.key || '').toLowerCase() === 'email');
    if (confirmationEnabled && !hasEmail) {
      return 'This form has no Email field, so it cannot email the visitor a confirmation. Add the Email field or turn the confirmation off.';
    }
    return {
      afterSubmit,
      redirectUrl,
      redirectPageId,
      alertEmails: alertParts,
      alertSubject: el('crmFormEditorAlertSubject')?.value.trim() || '',
      confirmationEnabled,
      confirmationSubject: el('crmFormEditorConfirmSubject')?.value.trim() || '',
      confirmationBody: el('crmFormEditorConfirmBody')?.value || '',
    };
  }

  function buildFormEditorFieldRows(allFields, form) {
    if (!form) {
      return allFields.map((f) => ({ ...f, selected: true }));
    }
    const byKey = new Map(allFields.map((f) => [f.key, f]));
    const ordered = [];
    (publicFormFields(form.fields)).forEach((ff) => {
      const field = byKey.get(ff.key);
      if (field) ordered.push({ ...field, selected: true });
    });
    allFields.forEach((f) => {
      if (!ordered.some((row) => row.key === f.key)) {
        ordered.push({ ...f, selected: false });
      }
    });
    return ordered;
  }

  function syncFormEditorFieldRowsFromDom(list) {
    const scope = list || el('crmFormEditorFields');
    if (!scope) return formEditorFieldRows;
    formEditorFieldRows.forEach((row, index) => {
      const enabledInput = scope.querySelector(`[data-form-field-enabled="${index}"]`);
      if (enabledInput) row.selected = enabledInput.checked;
    });
    return formEditorFieldRows;
  }

  function formEditorFieldRowMarkup(row, index) {
    return `
      <div class="crm-form-editor-field-row${row.selected ? '' : ' is-unchecked'}" data-form-field-index="${index}">
        <div class="crm-field-drag-handle" data-form-field-drag="${index}" draggable="true" aria-label="Reorder field">::</div>
        <input type="checkbox" id="crmFormField_${index}" data-form-field-enabled="${index}" ${row.selected ? 'checked' : ''} />
        <label class="crm-form-editor-field-label" for="crmFormField_${index}">${escHtml(row.label)}</label>
      </div>
    `;
  }

  function renderFormEditorFieldList() {
    const list = el('crmFormEditorFields');
    if (!list) return;
    list.innerHTML = formEditorFieldRows.map((row, index) => formEditorFieldRowMarkup(row, index)).join('');
    bindFormEditorFieldList(list);
  }

  function bindFormEditorFieldList(list) {
    if (!list) return;

    list.querySelectorAll('[data-form-field-enabled]').forEach((input) => {
      input.addEventListener('change', () => {
        syncFormEditorFieldRowsFromDom(list);
        renderFormEditorFieldList();
        renderFormEditorPreview();
      });
    });

    list.querySelectorAll('[data-form-field-drag]').forEach((handle) => {
      handle.addEventListener('dragstart', (event) => {
        formEditorDragIndex = Number(handle.dataset.formFieldDrag);
        handle.closest('.crm-form-editor-field-row')?.classList.add('is-dragging');
        if (event.dataTransfer) {
          event.dataTransfer.effectAllowed = 'move';
          event.dataTransfer.setData('text/plain', String(formEditorDragIndex));
        }
        event.stopPropagation();
      });
      handle.addEventListener('dragend', () => {
        formEditorDragIndex = null;
        list.querySelectorAll('.crm-form-editor-field-row').forEach((node) => {
          node.classList.remove('is-drag-over', 'is-dragging');
        });
      });
    });

    list.querySelectorAll('.crm-form-editor-field-row').forEach((rowEl) => {
      rowEl.addEventListener('dragover', (event) => {
        event.preventDefault();
        const index = Number(rowEl.dataset.formFieldIndex);
        if (formEditorDragIndex === null || formEditorDragIndex === index) return;
        rowEl.classList.add('is-drag-over');
        if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
      });
      rowEl.addEventListener('dragleave', () => rowEl.classList.remove('is-drag-over'));
      rowEl.addEventListener('drop', (event) => {
        event.preventDefault();
        rowEl.classList.remove('is-drag-over');
        const index = Number(rowEl.dataset.formFieldIndex);
        if (formEditorDragIndex === null || formEditorDragIndex === index) return;
        syncFormEditorFieldRowsFromDom(list);
        const [moved] = formEditorFieldRows.splice(formEditorDragIndex, 1);
        const insertIndex = formEditorDragIndex < index ? index - 1 : index;
        formEditorFieldRows.splice(insertIndex, 0, moved);
        formEditorDragIndex = null;
        renderFormEditorFieldList();
        renderFormEditorPreview();
      });
    });
  }

  // Choose one (`radio`), Choose several (`checkboxes`) and Dropdown list
  // (choose several) (`multiselect`, task 86bcynpyf) are each a GROUP of
  // choices read from the field's Options. Before task 86bcyqzhv the preview
  // pane and the embed code knew none of them and drew a blank text box.
  function isChoiceGroupFieldType(type) {
    return type === 'radio' || type === 'checkboxes' || type === 'multiselect';
  }

  function configuredFieldOptions(field) {
    return (Array.isArray(field?.options) ? field.options : [])
      .map((opt) => String(opt ?? '').trim())
      .filter(Boolean);
  }

  function previewFieldInputMarkup(field) {
    if (field.type === 'textarea') {
      return `<textarea readonly tabindex="-1" aria-label="${escHtml(field.label || field.key || 'Field')}"></textarea>`;
    }
    if (field.type === 'select') {
      const options = (field.options || []).length
        ? field.options.map((opt) => `<option>${escHtml(opt)}</option>`).join('')
        : '<option>Option one</option><option>Option two</option>';
      return `<select disabled tabindex="-1" aria-label="${escHtml(field.label || field.key || 'Field')}">${options}</select>`;
    }
    if (isChoiceGroupFieldType(field.type)) {
      // Same sample the Builder canvas shows for a field with no options yet.
      const configured = configuredFieldOptions(field);
      const options = configured.length ? configured : ['Option one', 'Option two'];
      const inputType = field.type === 'radio' ? 'radio' : 'checkbox';
      return `<span class="crm-form-preview-choices">${options.map((opt) => `
        <label class="crm-form-preview-choice"><input type="${inputType}" disabled tabindex="-1" /> <span>${escHtml(opt)}</span></label>`).join('')}
      </span>`;
    }
    const inputType = field.type === 'boolean' ? 'checkbox' : (field.type || 'text');
    if (inputType === 'checkbox') {
      return `<input type="checkbox" disabled tabindex="-1" aria-label="${escHtml(field.label || field.key || 'Field')}" />`;
    }
    return `<input type="${escHtml(inputType)}" readonly tabindex="-1" aria-label="${escHtml(field.label || field.key || 'Field')}" />`;
  }

  function renderFormEditorPreview() {
    const preview = el('crmFormEditorPreview');
    if (!preview) return;

    applyFormEditorPreviewThemeVars();
    syncFormEditorFieldRowsFromDom();
    const heading = el('crmFormEditorHeading')?.value.trim() || '';
    const submitLabel = el('crmFormEditorSubmitLabel')?.value.trim() || 'Submit';
    const styles = readFormStylesFromEditor();
    const selectedFields = formEditorFieldRows.filter((row) => row.selected);

    if (!selectedFields.length) {
      preview.innerHTML = '<p class="crm-form-preview-empty">Select at least one field to preview the form.</p>';
      return;
    }

    preview.innerHTML = `
      <div class="crm-form-preview-shell" style="${formStyleAttr(styles)}">
        <div class="crm-form-preview-form" style="width:${escHtml(styles.fieldWidth)};max-width:100%;">
          ${heading ? `<div class="crm-form-preview-heading">${escHtml(heading)}</div>` : ''}
          ${selectedFields.map((field) => `
            <span class="crm-form-preview-label">${escHtml(field.label)}</span>
            ${previewFieldInputMarkup(field)}
          `).join('')}
          <button type="button" class="crm-form-preview-submit" style="${formSubmitInlineStyle(styles)}">${escHtml(submitLabel)}</button>
        </div>
      </div>
    `;
  }

  function wireFormEditorPreviewUpdates() {
    FORM_STYLE_EDITOR_IDS.forEach((id) => {
      const node = el(id);
      if (!node || node.dataset.crmPreviewBound === '1') return;
      node.dataset.crmPreviewBound = '1';
      node.addEventListener('input', renderFormEditorPreview);
      node.addEventListener('change', renderFormEditorPreview);
    });
    const buttonWidth = el('crmFormEditorButtonWidth');
    if (buttonWidth && buttonWidth.dataset.crmWidthBound !== '1') {
      buttonWidth.dataset.crmWidthBound = '1';
      buttonWidth.addEventListener('input', () => {
        syncFormButtonWidthUI('crmFormEditorButtonWidth');
      });
    }
  }

  function getSavedEditorFormRecord() {
    if (!editingFormId) return null;
    if (savedEditorForm?.id === editingFormId) return savedEditorForm;
    return currentForms.find((f) => f.id === editingFormId) || null;
  }

  function openFormEmbedModal(form) {
    if (!App.components || typeof App.components.Modal !== 'function') {
      notify('Modal component unavailable.', true);
      return;
    }
    if (!form?.id) {
      notify('Save the form first to generate embed code.', true);
      return;
    }

    const body = document.createElement('div');
    const idRow = document.createElement('div');
    idRow.className = 'crm-embed-modal-id-row';
    const idCode = document.createElement('code');
    idCode.textContent = form.id;
    const copyIdBtn = document.createElement('button');
    copyIdBtn.type = 'button';
    copyIdBtn.className = 'btn';
    copyIdBtn.textContent = 'Copy ID';
    copyIdBtn.onclick = () => {
      navigator.clipboard?.writeText(form.id).catch(() => {});
      notify('Form ID copied.');
    };
    idRow.appendChild(idCode);
    idRow.appendChild(copyIdBtn);

    const idHelp = document.createElement('p');
    idHelp.className = 'meta';
    idHelp.style.marginBottom = '0.75rem';
    idHelp.innerHTML = 'Paste this Form ID into a <strong>CRM module</strong> in the Builder.';

    const codeLabel = document.createElement('h4');
    codeLabel.textContent = 'Embed Code';
    codeLabel.style.margin = '0 0 0.35rem';

    const textarea = document.createElement('textarea');
    textarea.setAttribute('aria-label', 'Embed code');
    textarea.className = 'crm-embed-modal-code';
    textarea.readOnly = true;
    textarea.value = buildEmbedCode(form);

    body.appendChild(idHelp);
    body.appendChild(idRow);
    body.appendChild(codeLabel);
    body.appendChild(textarea);

    const modal = App.components.Modal({
      title: 'Embed Code',
      body,
      dialogClass: 'crm-embed-modal',
      actions: [
        {
          label: 'Copy Embed Code',
          onClick: () => {
            textarea.select();
            navigator.clipboard?.writeText(textarea.value).catch(() => {
              document.execCommand('copy');
            });
            notify('Embed code copied.');
          },
        },
        { label: 'Close', primary: true, onClick: () => modal.close() },
      ],
    });
    modal.open();
  }

  // One field of the embed code. A choice group carries its options as real
  // choices (task 86bcyqzhv); a choice group with no options is left out, the
  // same rule the live Builder form follows, because a visitor could never
  // answer it. Dropdown list (choose several) embeds as tick boxes — plain
  // HTML has no dropdown of tick boxes, and a tick-box group is the honest
  // equivalent.
  function embedFieldMarkup(f) {
    const req = f.required ? ' required' : '';
    if (isChoiceGroupFieldType(f.type)) {
      const options = configuredFieldOptions(f);
      if (!options.length) return '';
      const several = f.type !== 'radio';
      const groupAttrs = several
        ? ` data-crm-several="${f.key}"${f.required ? ' data-crm-needs-one="1"' : ''}`
        : '';
      const choices = options.map((opt, i) => `    <label class="crm-embed-choice"><input type="${several ? 'checkbox' : 'radio'}" name="${f.key}" id="crmf_${f.key}_${i}" value="${escHtml(opt)}"${req} /><span>${escHtml(opt)}</span></label>`).join('\n');
      return `  <div class="crm-embed-field" role="${several ? 'group' : 'radiogroup'}" aria-labelledby="crmf_${f.key}_label"><span id="crmf_${f.key}_label">${escHtml(f.label)}</span>\n  <div class="crm-embed-choices"${groupAttrs}>\n${choices}\n  </div></div>`;
    }
    const inputEl = f.type === 'textarea'
      ? `<textarea name="${f.key}" id="crmf_${f.key}"${req}></textarea>`
      : f.type === 'select'
        ? `<select name="${f.key}" id="crmf_${f.key}"${req}><option value="">Select…</option>${configuredFieldOptions(f).map((opt) => `<option value="${escHtml(opt)}">${escHtml(opt)}</option>`).join('')}</select>`
        : `<input type="${f.type === 'boolean' ? 'checkbox' : escHtml(f.type || 'text')}" name="${f.key}" id="crmf_${f.key}"${req} />`;
    return `  <label class="crm-embed-field" for="crmf_${f.key}"><span>${escHtml(f.label)}</span>${inputEl}</label>`;
  }

  function buildEmbedCode(form) {
    if (!form?.id) return '';
    const origin = window.location.origin;
    const configId = currentConfig?.id || '';
    const projectId = (typeof App.projectContext?.getSessionProjectId === 'function')
      ? App.projectContext.getSessionProjectId()
      : (App.state?.currentProjectId || '');
    const styles = normalizeFormStyles(form.styles, form.accentColor);
    const fields = publicFormFields(form.fields);
    const labelJustify = formAlignToJustify(styles.labelAlign);
    const fieldJustify = formAlignToJustify(styles.fieldAlign);
    const buttonJustify = formAlignToJustify(styles.buttonAlign);
    const headingColor = resolveFormColor(styles.headingColor, styles.headingColorOpacity, DEFAULT_FORM_STYLES.headingColor);
    const backgroundColor = resolveFormColor(styles.backgroundColor, styles.backgroundColorOpacity, DEFAULT_FORM_STYLES.backgroundColor);
    const borderColor = resolveFormColor(styles.borderColor, styles.borderColorOpacity, DEFAULT_FORM_STYLES.borderColor);
    const buttonBackgroundColor = resolveFormColor(
      styles.buttonBackgroundColor,
      styles.buttonBackgroundColorOpacity,
      DEFAULT_FORM_STYLES.buttonBackgroundColor
    );
    const buttonTextColor = resolveFormColor(
      styles.buttonTextColor,
      styles.buttonTextColorOpacity,
      DEFAULT_FORM_STYLES.buttonTextColor
    );
    const themeVars = buildFormThemePaletteVars(formEditorThemePalette, formEditorThemeTypography);
    const themeVarCss = Object.entries(themeVars).map(([key, value]) => `${key}:${value}`).join(';');
    const fieldHtml = fields.map(embedFieldMarkup).filter(Boolean).join('\n');
    const hasChoiceGroup = fields.some((f) => isChoiceGroupFieldType(f.type) && configuredFieldOptions(f).length);
    const choiceCss = hasChoiceGroup
      ? `\n.crm-embed-choices{grid-column:2;justify-self:${fieldJustify};display:flex;flex-direction:column;gap:6px;font-weight:400}\n.crm-embed-choice{display:inline-flex;align-items:center;gap:8px;cursor:pointer}\n.crm-embed-field .crm-embed-choice input{width:auto;min-height:0;margin:0;padding:0}`
      : '';

    return `<!-- CRM Form: ${escHtml(form.name)} -->
<style>
.crm-embed-shell{width:100%;max-width:100%;font-family:sans-serif;text-align:left;margin:${escHtml(styles.margin)};${themeVarCss}}
.crm-embed-heading,.crm-embed-form{width:${escHtml(styles.fieldWidth)};max-width:100%;text-align:${escHtml(styles.labelAlign)}}
.crm-embed-heading{margin:0 0 0.85rem;padding:0;font-size:1.35rem;font-weight:800;color:${escHtml(headingColor)}}
.crm-embed-form{display:grid;grid-template-columns:minmax(120px,38%) minmax(0,1fr);column-gap:8px;row-gap:12px;background:${escHtml(backgroundColor)};border:${escHtml(styles.borderSize)} solid ${escHtml(borderColor)};padding:${escHtml(styles.padding)};border-radius:${escHtml(styles.borderRadius)};box-sizing:border-box}
.crm-embed-field{display:contents;color:#18324a;font-weight:700}
.crm-embed-field>span{grid-column:1;justify-self:${labelJustify};align-self:start;text-align:${escHtml(styles.labelAlign)}}
.crm-embed-field input,.crm-embed-field textarea,.crm-embed-field select{grid-column:2;justify-self:${fieldJustify};width:100%;min-height:42px;padding:10px 12px;border:1px solid #cbd5e1;border-radius:8px;box-sizing:border-box;font:inherit}${choiceCss}
.crm-embed-submit{grid-column:2;justify-self:${buttonJustify};width:${escHtml(styles.buttonWidth)};max-width:100%;white-space:nowrap;padding:0.6rem 1.5rem;border:none;border-radius:8px;background:${escHtml(buttonBackgroundColor)};color:${escHtml(buttonTextColor)};font-size:${escHtml(styles.buttonTextSize)};font-weight:${formWeightToCss(styles.buttonTextWeight)};cursor:pointer}
</style>
<div class="crm-embed-shell">
${form.heading ? `  <div class="crm-embed-heading">${escHtml(form.heading)}</div>\n` : ''}
<form id="crmForm_${form.id}" class="crm-embed-form">
  <input type="hidden" name="crmConfigId" value="${configId}" />
  <input type="hidden" name="projectId" value="${projectId}" />
  <input type="hidden" name="_trap" value="" aria-hidden="true" style="display:none;" />
${fieldHtml}
  <button type="submit" class="crm-embed-submit">${escHtml(form.submitLabel || 'Submit')}</button>
  <p id="crmMsg_${form.id}" style="grid-column:1/-1;margin:0.5rem 0 0;"></p>
</form>
</div>
<script>
(function(){
  var form=document.getElementById('crmForm_${form.id}');
  var msg=document.getElementById('crmMsg_${form.id}');
  if(!form)return;
  // A required "choose several" group: every box stays required until one is
  // ticked, so the browser blocks an empty answer and lets any single tick through.
  var groups=form.querySelectorAll('[data-crm-needs-one]');
  Array.prototype.forEach.call(groups,function(g){
    var boxes=g.querySelectorAll('input[type=checkbox]');
    var sync=function(){var any=Array.prototype.some.call(boxes,function(b){return b.checked;});Array.prototype.forEach.call(boxes,function(b){b.required=!any;});};
    Array.prototype.forEach.call(boxes,function(b){b.addEventListener('change',sync);});
    form.addEventListener('reset',function(){setTimeout(sync,0);});
  });
  // Page-visit stamp: fetched as the form appears, sent with the answers. Never
  // blocks a send: with no stamp the form goes without one.
  var stamp,busy=false;
  function wait(ms){return new Promise(function(done){setTimeout(done,ms);});}
  function getStamp(){
    var asked=fetch('${origin}/api/crm/form-stamp',{cache:'no-store'}).then(function(r){return r.json();}).then(function(b){var v=b&&(b.stamp||(b.data&&b.data.stamp));return v?{v:v,at:Date.now()}:null;}).catch(function(){return null;});
    stamp=Promise.race([asked,wait(5000).then(function(){return null;})]);
    return stamp; }
  function readyStamp(){
    return stamp.then(function(s){return !s||Date.now()-s.at>5*60*60*1000?getStamp():s;}).then(function(s){
      if(!s)return '';
      return wait(Math.max(0,3500-(Date.now()-s.at))).then(function(){return s.v;});
    }); }
  getStamp();
  form.addEventListener('submit',function(e){
    e.preventDefault();
    if(busy)return;
    busy=true;
    var data={};
    new FormData(form).forEach(function(v,k){
      if(form.querySelector('[data-crm-several="'+k+'"]')){(data[k]=data[k]||[]).push(v);}
      else{data[k]=v;}
    });
    function post(){
      return readyStamp().then(function(v){
        return fetch('${origin}/api/crm/contact-submit',{
          method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({crmConfigId:data.crmConfigId,crm_form_id:'${escHtml(form.id)}',projectId:data.projectId,_trap:data._trap||'',_stamp:v,email:data.email||'',data:data,source:'form',pageUrl:location.pathname+location.search})
        });
      }).then(function(r){return r.json().then(function(b){if(!r.ok)throw new Error('submit failed');return b;});});
    }
    // An expired stamp means nothing was saved: get a new one and send once more.
    post().then(function(b){
      if(!b||!b.stampExpired)return b;
      getStamp();
      return post().then(function(again){if(again&&again.stampExpired)throw new Error('submit refused');return again;});
    }).then(function(b){
      busy=false;
      var go=b&&(b.redirectUrl||(b.data&&b.data.redirectUrl));
      // Same rule as the live module: a same-site path or an http(s) address.
      // No regex here — this sits inside a template literal, which eats backslashes.
      var c1=go?go.charAt(1):'';
      if(go&&((go.charAt(0)==='/'&&c1!=='/'&&c1!==String.fromCharCode(92))||go.indexOf('https://')===0||go.indexOf('http://')===0)){window.location.assign(go);return;}
      if(msg)msg.textContent='${escHtml(form.successMessage || 'Thank you!')}';
      form.reset();
    }).catch(function(){busy=false;if(msg)msg.textContent='${escHtml(form.errorMessage || 'Something went wrong.')}';});
  });
})();
<\/script>`;
  }

  async function openFormEditor(form) {
    editingFormId = form ? form.id : null;
    savedEditorForm = form ? { ...form } : null;

    if (editingFormId) {
      try {
        const res = await api(`/api/crm/forms/${encodeURIComponent(editingFormId)}`);
        const fresh = res.form || res.data || null;
        if (fresh?.id) {
          form = fresh;
          savedEditorForm = fresh;
        }
      } catch {
        // Fall back to the list copy when a direct fetch is unavailable.
      }
    }

    const titleEl = el('crmFormEditorTitle');
    if (titleEl) {
      titleEl.textContent = `${form ? 'Edit' : 'Create'} Form`;
    }

    if (el('crmFormEditorName'))        el('crmFormEditorName').value       = form?.name || '';
    if (el('crmFormEditorHeading'))     el('crmFormEditorHeading').value    = form?.heading || '';
    if (el('crmFormEditorSubmitLabel')) el('crmFormEditorSubmitLabel').value = form?.submitLabel || 'Submit';
    if (el('crmFormEditorSuccessMsg'))  el('crmFormEditorSuccessMsg').value  = form?.successMessage || 'Thank you! Your information has been saved.';
    if (el('crmFormEditorErrorMsg'))    el('crmFormEditorErrorMsg').value    = form?.errorMessage || 'Something went wrong. Please try again.';
    await loadFormEditorTheme();
    populateFormHandlingEditor(form);
    populateFormStylesEditor(form);
    bindFormColorPickers();

    const allFields = allConfigFields(currentConfig);
    formEditorFieldRows = buildFormEditorFieldRows(allFields, form);
    renderFormEditorFieldList();
    wireFormEditorPreviewUpdates();
    renderFormEditorPreview();

    const cancelBtn = el('crmFormEditorCancelBtn');
    if (cancelBtn) cancelBtn.onclick = () => openPage();

    const embedBtn = el('crmFormEmbedCodeBtn');
    if (embedBtn) {
      embedBtn.onclick = () => {
        const saved = getSavedEditorFormRecord();
        if (!saved) {
          notify('Save the form first to generate embed code.', true);
          return;
        }
        openFormEmbedModal(saved);
      };
    }

    const editorForm = el('crmFormEditorForm');
    if (editorForm) {
      editorForm.onsubmit = async (e) => {
        e.preventDefault();
        await saveForm();
      };
    }

    formEditorReady = true;
    setActivePage('crmFormEditorPage');
    // The form's id in the address, so a reload reopens THIS form rather than
    // a bare page. setActivePage writes "#page=…" and drops extra keys, so this
    // comes after it.
    if (editingFormId) {
      try {
        window.history.replaceState(window.history.state, '', `#page=crmFormEditorPage&crmForm=${encodeURIComponent(editingFormId)}`);
      } catch (_) { /* the editor works without it; only a reload loses the form */ }
    }
  }

  /** Open the editor from the address alone — a reload, a pasted link, Back. */
  async function openFormEditorFromAddress() {
    if (!currentConfig) {
      try {
        const res = await api('/api/crm/configs');
        const configs = App.normalizeApiArray(res, 'configs');
        currentConfig = configs.length ? configs[0] : null;
      } catch (_) {
        currentConfig = null;
      }
    }
    if (!currentConfig) {
      notify('Set up the CRM before editing forms.', true);
      openPage();
      return;
    }
    const formId = typeof App.readHashParam === 'function' ? App.readHashParam('crmForm') : '';
    if (!formId) {
      await openFormEditor(null);
      return;
    }
    try {
      const res = await api(`/api/crm/forms/${encodeURIComponent(formId)}`);
      const form = res.form || res.data || null;
      if (form?.id) {
        await openFormEditor(form);
        return;
      }
    } catch (_) { /* reported below */ }
    notify('That form could not be found — it may have been deleted.', true);
    activeCrmTab = 'forms';
    openPage();
  }

  async function saveForm() {
    const name = el('crmFormEditorName')?.value.trim() || '';
    if (!name) { notify('Form name is required.', true); return; }

    syncFormEditorFieldRowsFromDom();
    // `options` travels with the field. Without it a dropdown reaches the
    // published page with nothing to choose, the module leaves the field out,
    // and the question is silently never asked — while this save reports
    // success. The rows already carry the config's options (allConfigFields).
    const fields = formEditorFieldRows
      .filter((row) => row.selected)
      .map((row) => ({
        key: row.key,
        label: row.label,
        type: row.type,
        required: Boolean(row.required),
        options: Array.isArray(row.options) ? row.options : [],
      }));

    if (!fields.length) {
      notify('Select at least one field for this form.', true);
      return;
    }

    const handling = readFormHandlingFromEditor(fields);
    if (typeof handling === 'string') { notify(handling, true); return; }

    const styles = readFormStylesFromEditor();
    const payload = {
      crmConfigId: currentConfig.id,
      name,
      heading: el('crmFormEditorHeading')?.value.trim() || '',
      submitLabel: el('crmFormEditorSubmitLabel')?.value.trim() || 'Submit',
      successMessage: el('crmFormEditorSuccessMsg')?.value.trim() || 'Thank you! Your information has been saved.',
      errorMessage: el('crmFormEditorErrorMsg')?.value.trim() || 'Something went wrong. Please try again.',
      accentColor: legacyAccentFromStyles(styles),
      styles,
      fields,
      handling,
    };

    try {
      let saved;
      if (editingFormId) {
        const res = await api(`/api/crm/forms/${encodeURIComponent(editingFormId)}`, {
          method: 'PUT', body: JSON.stringify(payload),
        });
        saved = res.form || res.data || res;
        notify('Form saved.');
      } else {
        const res = await api('/api/crm/forms', {
          method: 'POST', body: JSON.stringify(payload),
        });
        saved = res.form || res.data || res;
        editingFormId = saved?.id || null;
        notify('Form created.');
        // From here on this is an existing form. Without its id in the address
        // a reload reopened a blank "Create Form" with every colour at its
        // default, which read as the saved colours being lost (86bcgcnkw).
        if (editingFormId) {
          const titleEl = el('crmFormEditorTitle');
          if (titleEl) {
            titleEl.textContent = 'Edit Form';
          }
          try {
            window.history.replaceState(window.history.state, '', `#page=crmFormEditorPage&crmForm=${encodeURIComponent(editingFormId)}`);
          } catch (_) { /* only a reload loses the form */ }
        }
      }
      if (saved) {
        savedEditorForm = saved;
        const idx = currentForms.findIndex((f) => f.id === saved.id);
        if (idx >= 0) currentForms[idx] = saved;
        else currentForms.unshift(saved);

        if (editingFormId) {
          try {
            const verify = await api(`/api/crm/forms/${encodeURIComponent(editingFormId)}`);
            const verified = verify.form || verify.data || null;
            if (verified?.styles && typeof verified.styles === 'object') {
              savedEditorForm = verified;
              if (idx >= 0) currentForms[idx] = verified;
              populateFormStylesEditor(verified);
              renderFormEditorPreview();
            }
          } catch {
            // Keep save response when verification fetch fails.
          }
        } else if (saved?.styles && typeof saved.styles === 'object') {
          populateFormStylesEditor(saved);
          renderFormEditorPreview();
        }
      }
    } catch (err) {
      notify(err.message || 'Failed to save form.', true);
    }
  }

  async function deleteForm(id) {
    const form = currentForms.find((f) => f.id === id);
    const held = Number(form?.submissionCount);
    const formName = (form && form.name) ? `"${form.name}"` : 'this form';
    let withSubmissions = false;
    if (held > 500) {
      notify(`This form has ${held} submissions, more than the 500 that can be downloaded at once, so it cannot be deleted.`, true);
      return;
    }
    if (held > 0) {
      // SC-1088: submissions can only be read through the form, so they go
      // with it. Say so, and point at the download first.
      const noun = held === 1 ? 'submission' : 'submissions';
      if (!(await App.components.confirmDialog({ title: 'Delete form and submissions', message: `${formName} has ${held} ${noun}. Deleting the form deletes them too, and this cannot be undone.\n\nPress Cancel, open Submissions and use Download CSV first if you want a copy.\n\nDelete ${formName} and its ${held} ${noun}?`, confirmLabel: `Delete form and ${held} ${noun}` }))) return;
      withSubmissions = true;
    } else {
      const countNote = form && form.submissionCount === null
        ? ' Its submissions could not be counted just now; the server will refuse if it holds any.'
        : '';
      if (!(await App.components.confirmDialog({ title: 'Delete form', message: `Delete ${formName}? It has no submissions. This cannot be undone.${countNote}`, confirmLabel: 'Delete form' }))) return;
    }
    try {
      await api(`/api/crm/forms/${encodeURIComponent(id)}${withSubmissions ? '?withSubmissions=1' : ''}`, { method: 'DELETE' });
      notify('Form deleted.');
      await openFormsView();
    } catch (err) {
      notify(err.message || 'Failed to delete form.', true);
    }
  }

  // ── Activity view (React island; the panel only needs to be shown) ─────────
  function openActivityView() {
    activeCrmTab = 'activity';
    showPanel('crmActivityPanel');
  }

  // ── Pipeline view (React island; tell it which CRM list is open) ──────────
  function openPipelineView() {
    activeCrmTab = 'pipeline';
    showPanel('crmPipelinePanel');
    window.dispatchEvent(new CustomEvent('crm:pipeline-opened', { detail: { configId: currentConfig ? currentConfig.id : null } }));
  }

  // ── Follow-ups view (React island; tell it which CRM list is open) ───────
  function openTasksView() {
    activeCrmTab = 'tasks';
    showPanel('crmTasksPanel');
    window.dispatchEvent(new CustomEvent('crm:tasks-opened', { detail: { configId: currentConfig ? currentConfig.id : null } }));
  }

  // ── Find view (React island; tell it which CRM list is open) ─────────────
  function openFindView() {
    activeCrmTab = 'find';
    showPanel('crmFindPanel');
    window.dispatchEvent(new CustomEvent('crm:find-opened', { detail: { configId: currentConfig ? currentConfig.id : null } }));
  }

  // ── Import & merge view (React island; tell it which CRM list is open) ──
  function openImportView() {
    activeCrmTab = 'import';
    showPanel('crmImportPanel');
    window.dispatchEvent(new CustomEvent('crm:import-opened', { detail: { configId: currentConfig ? currentConfig.id : null } }));
  }

  // ── Fields config view ───────────────────────────────────────────────────────
  function openFieldsView() {
    activeCrmTab = 'fields';
    showPanel('crmFieldsPanel');
    configFieldRows = buildFieldCatalogRows(currentConfig);
    renderFieldConfigTable('crmFieldConfigRows', configFieldRows, rerenderConfigFieldRows);

    const addBtn = el('crmAddCustomFieldBtn');
    if (addBtn) {
      addBtn.onclick = () => {
        syncFieldRowsFromDom(configFieldRows, el('crmFieldConfigRows'));
        addCustomFieldRow(configFieldRows);
        rerenderConfigFieldRows(configFieldRows);
      };
    }

    const form = el('crmFieldConfigForm');
    if (form) {
      form.onsubmit = async (e) => {
        e.preventDefault();
        await saveFieldConfig();
      };
    }
  }

  async function saveFieldConfig() {
    syncFieldRowsFromDom(configFieldRows, el('crmFieldConfigRows'));
    configFieldRows.forEach((row) => {
      if (!row.isCustom) return;
      const keys = new Set(configFieldRows.filter((item) => item !== row).map((item) => item.key));
      if (!safeText(row.key) || row.key.startsWith('custom_')) {
        row.key = sanitizeCustomFieldKey(row.label, keys);
      }
    });
    const payload = serializeFieldRows(configFieldRows);
    try {
      const res = await api(`/api/crm/configs/${encodeURIComponent(currentConfig.id)}`, {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
      currentConfig = res.config || res.data || currentConfig;
      notify('Field configuration saved.');
      openContactsView();
    } catch (err) {
      notify(err.message || 'Failed to save field configuration.', true);
    }
  }

  // ── Setup page ───────────────────────────────────────────────────────────────
  function openSetupPage() {
    setupFieldRows = buildFieldCatalogRows(null, ['first_name', 'last_name', 'phone']);
    renderFieldConfigTable('crmSetupFieldRows', setupFieldRows, rerenderSetupFieldRows);

    const addBtn = el('crmSetupAddCustomFieldBtn');
    if (addBtn) {
      addBtn.onclick = () => {
        syncFieldRowsFromDom(setupFieldRows, el('crmSetupFieldRows'));
        addCustomFieldRow(setupFieldRows);
        rerenderSetupFieldRows(setupFieldRows);
      };
    }

    const cancelBtn = el('crmSetupCancelBtn');
    if (cancelBtn) cancelBtn.onclick = () => setActivePage('crmPage');

    const form = el('crmSetupForm');
    if (form) {
      form.onsubmit = async (e) => {
        e.preventDefault();
        await generateCrm();
      };
    }

    setActivePage('crmSetupPage');
  }

  async function generateCrm() {
    const name = el('crmSetupName')?.value.trim() || 'CRM';
    syncFieldRowsFromDom(setupFieldRows, el('crmSetupFieldRows'));
    setupFieldRows.forEach((row) => {
      if (!row.isCustom) return;
      const keys = new Set(setupFieldRows.filter((item) => item !== row).map((item) => item.key));
      if (!safeText(row.key) || row.key.startsWith('custom_')) {
        row.key = sanitizeCustomFieldKey(row.label, keys);
      }
    });
    const payload = serializeFieldRows(setupFieldRows);

    try {
      const res = await api('/api/crm/configs', {
        method: 'POST',
        body: JSON.stringify({ name, ...payload }),
      });
      currentConfig = res.config || res.data || null;
      notify(`CRM "${name}" generated.`);
      setActivePage('crmPage');
      renderPage();
      openContactsView();
    } catch (err) {
      notify(err.message || 'Failed to generate CRM.', true);
    }
  }

  // ── Public navigation helpers ────────────────────────────────────────────────
  function openPage() {
    setActivePage('crmPage');
    loadPage();
  }

  // ── Utility ──────────────────────────────────────────────────────────────────
  function escHtml(str) {
    return String(str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  // ── Init ─────────────────────────────────────────────────────────────────────
  function init() {
    // Wire "Set Up CRM" button
    const setupBtn = el('crmOpenSetupBtn');
    if (setupBtn) setupBtn.onclick = openSetupPage;
    bindFormColorPickers();
  }

  // Run init after DOM ready
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  return {
    manifest: {
      id: 'crm',
      label: 'CRM',
      pageId: 'crmPage',
      pagePrefixes: ['crm'],
    },
    onPageActivated(targetPageId) {
      if (targetPageId === 'crmFormEditorPage') {
        if (!formEditorReady) return openFormEditorFromAddress();
        return undefined;
      }
      if (targetPageId === 'crmPage') {
        formEditorReady = false;
        if (!currentConfig) {
          loadPage();
          return;
        }
        renderPage();
      }
    },
    openPage,
    openSetupPage,
    openContactsView: () => { activeCrmTab = 'contacts'; setActivePage('crmPage'); loadPage().then(() => openContactsView()); },
    openFormsView:    () => { activeCrmTab = 'forms'; setActivePage('crmPage'); loadPage().then(() => openFormsView()); },
    openFieldsView:   () => { activeCrmTab = 'fields'; setActivePage('crmPage'); loadPage().then(() => openFieldsView()); },
    init,
  };
})();
