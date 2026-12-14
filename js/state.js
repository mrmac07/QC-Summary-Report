(function (global) {
  'use strict';
  const QC = global.QC || (global.QC = {});

  const SETTINGS_KEY = 'qc_summary_settings_v6';
  const LEGACY_V5_KEY = 'qc_summary_settings_v5';
  const LEGACY_V3_KEY = 'qc_summary_settings_v3';

  const IMAGE_PRESETS = {
    compact: { label: 'Compact (1000px — smallest EML)', maxDim: 1000, quality: 0.78 },
    standard: { label: 'Standard (1400px — balanced)', maxDim: 1400, quality: 0.84 },
    hd: { label: 'HD (1920px — highest detail)', maxDim: 1920, quality: 0.88 }
  };

  const DEFAULT_SETTINGS = {
    theme: 'emerald',
    to: 'johnn@anbros.com.sg, opa@anbros.com.sg, Priya@anbros.com.sg',
    cc: 'Cuthbert.yuen@anbros.com.sg, kaisze.wong@anbros.com.sg, pioneerproduction@anbros.com.sg, pioneerquality@anbros.com.sg, TuasQualityGroup@anbros.com.sg',
    woPrefix: 'PRD26-0',
    temp1: '275',
    temp2: '240',
    tempLimit: '230 - 275',
    codes: ['CC030', 'CT018', 'CC035'],
    prodPrefixes: ['GOLDLEAF', 'AMPEC', 'NO. 0'],
    lotPrefixes: ['REG', 'ZER', 'WZO'],
    imagePreset: 'standard',
    emlWarnMB: 15
  };

  const THEME_COLORS = {
    emerald: '#0d4a45',
    ocean: '#0f2942',
    indigo: '#1e1b4b',
    stone: '#451a03',
    graphite: '#111827',
    obsidian: '#0c111b'
  };

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function fmtDateDot(iso) {
    if (!iso) return '';
    const parts = String(iso).split('-');
    if (parts.length !== 3) return iso;
    return `${parts[2]}.${parts[1]}.${parts[0]}`;
  }

  function todayISO() {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }

  function nowTime12h() {
    const d = new Date();
    let h = d.getHours();
    const m = String(d.getMinutes()).padStart(2, '0');
    const ap = h >= 12 ? 'PM' : 'AM';
    h = h % 12 || 12;
    return `${String(h).padStart(2, '0')}:${m} ${ap}`;
  }

  function loadSettings() {
    try {
      const raw6 = localStorage.getItem(SETTINGS_KEY);
      if (raw6) {
        const parsed = sanitizeSettings(JSON.parse(raw6));
        if (!parsed.to && !parsed.cc) {
          parsed.to = DEFAULT_SETTINGS.to;
          parsed.cc = DEFAULT_SETTINGS.cc;
          localStorage.setItem(SETTINGS_KEY, JSON.stringify(parsed));
        }
        return parsed;
      }
      const raw5 = localStorage.getItem(LEGACY_V5_KEY);
      if (raw5) {
        const migrated = sanitizeSettings(JSON.parse(raw5));
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(migrated));
        return migrated;
      }
      const raw3 = localStorage.getItem(LEGACY_V3_KEY);
      if (raw3) {
        const parsed = JSON.parse(raw3);
        if (parsed.theme === 'midnight') parsed.theme = 'obsidian';
        if (parsed.theme === 'amber') parsed.theme = 'stone';
        if (parsed.theme === 'rose') parsed.theme = 'graphite';
        const migrated = sanitizeSettings(parsed);
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(migrated));
        return migrated;
      }
    } catch {}
    return { ...DEFAULT_SETTINGS, codes: [...DEFAULT_SETTINGS.codes], prodPrefixes: [...DEFAULT_SETTINGS.prodPrefixes], lotPrefixes: [...DEFAULT_SETTINGS.lotPrefixes] };
  }

  function sanitizeSettings(obj) {
    const s = { ...DEFAULT_SETTINGS, ...(obj || {}) };
    if (!THEME_COLORS[s.theme]) s.theme = 'emerald';
    if (!IMAGE_PRESETS[s.imagePreset]) s.imagePreset = 'standard';
    s.emlWarnMB = Math.max(2, Math.min(50, Number(s.emlWarnMB) || 15));
    s.codes = Array.isArray(s.codes) ? s.codes.map(String).filter(Boolean) : [...DEFAULT_SETTINGS.codes];
    s.prodPrefixes = Array.isArray(s.prodPrefixes) ? s.prodPrefixes.map(String).filter(Boolean) : [...DEFAULT_SETTINGS.prodPrefixes];
    s.lotPrefixes = Array.isArray(s.lotPrefixes) ? s.lotPrefixes.map(String).filter(Boolean) : [...DEFAULT_SETTINGS.lotPrefixes];
    s.woPrefix = String(s.woPrefix || 'PRD26-0').trim() || 'PRD26-0';
    s.temp1 = String(s.temp1 || '275').trim() || '275';
    s.temp2 = String(s.temp2 || '240').trim() || '240';
    s.tempLimit = String(s.tempLimit || '230 - 275').trim() || '230 - 275';
    s.to = String(s.to || '').trim();
    s.cc = String(s.cc || '').trim();
    return s;
  }

  function saveSettingsToStorage(settings) {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(sanitizeSettings(settings)));
    } catch (e) {
      console.warn('Settings save error', e);
    }
  }

  function applyTheme(t) {
    const theme = THEME_COLORS[t] ? t : 'emerald';
    if (typeof document !== 'undefined') {
      document.documentElement.setAttribute('data-theme', theme);
      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute('content', THEME_COLORS[theme]);
    }
    return theme;
  }

  // ================= INDEXEDDB STORAGE =================
  const DB_NAME = 'QCSummaryReportDB_v3';
  const STORE_NAME = 'appState';
  const MAX_HISTORY = 14;
  let dbPromise = null;

  function openDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = e => {
        if (!e.target.result.objectStoreNames.contains(STORE_NAME)) {
          e.target.result.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = e => resolve(e.target.result);
      req.onerror = e => reject(e.target.error);
    });
    return dbPromise;
  }

  async function idbSet(key, val) {
    try {
      const db = await openDB();
      return new Promise((res, rej) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put(val, key);
        tx.oncomplete = () => res();
        tx.onerror = e => rej(e.target.error);
      });
    } catch (e) { console.warn('IDB save err', e); }
  }

  async function idbGet(key) {
    try {
      const db = await openDB();
      return new Promise((res, rej) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(key);
        req.onsuccess = () => res(req.result);
        req.onerror = e => rej(e.target.error);
      });
    } catch { return null; }
  }

  async function loadHistory() {
    const list = await idbGet('reportHistory');
    return Array.isArray(list) ? list : [];
  }

  async function saveSnapshotToHistory(reportState, label) {
    const history = await loadHistory();
    const clone = JSON.parse(JSON.stringify(reportState));
    const totalPhotos = countAllPhotos(clone).assigned;
    const woCount = (clone.activeLines[1] ? (clone.line1 || []).length : 0) +
                    (clone.activeLines[2] ? (clone.line2 || []).length : 0);
    const entry = {
      id: 'hist_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
      savedAt: new Date().toISOString(),
      label: label || 'Saved snapshot',
      date: clone.date,
      shift: clone.shift,
      woCount,
      photoCount: totalPhotos,
      estBytes: estimateEMLBytes(clone),
      state: clone
    };
    // Deduplicate identical date+shift+label within 30s if auto-saved
    const filtered = history.filter(h => !(h.date === entry.date && h.shift === entry.shift && h.label === entry.label && (Date.now() - new Date(h.savedAt).getTime() < 30000)));
    filtered.unshift(entry);
    const trimmed = filtered.slice(0, MAX_HISTORY);
    await idbSet('reportHistory', trimmed);
    return trimmed;
  }

  async function deleteHistoryEntry(id) {
    const history = await loadHistory();
    const next = history.filter(h => h.id !== id);
    await idbSet('reportHistory', next);
    return next;
  }

  // ================= STATE FACTORY & HELPERS =================
  function createEmptyWO(settings) {
    const defProd = ((settings && settings.prodPrefixes && settings.prodPrefixes[0]) || 'GOLDLEAF') + ' ';
    const defLot = (settings && settings.lotPrefixes && settings.lotPrefixes[0]) || 'REG';
    return {
      id: 'wo_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
      woNo: (settings && settings.woPrefix) || 'PRD26-0',
      code: '',
      prodLeft: defProd,
      prodRight: defProd,
      rightEdited: false,
      lotNo: defLot,
      batches: [{ start: '', end: '' }],
      weight: '25 kgs',
      fgRemark: 'No Abnormalities found',
      collapsed: false,
      tray: [],
      photos: { sealing: [], weight: [], stencil: [], paper: [] }
    };
  }

  function defaultSifterSummary(activeLines) {
    const a1 = !!(activeLines && activeLines[1]);
    const a2 = !!(activeLines && activeLines[2]);
    if (a1 && a2) return 'Line 1 & 2 mesh condition physically checked; no abnormalities found';
    if (a1) return 'Line 1 mesh condition physically checked; no abnormalities found';
    if (a2) return 'Line 2 mesh condition physically checked; no abnormalities found';
    return 'Mesh condition physically checked; no abnormalities found';
  }

  function createDefaultState(settings) {
    const s = settings || DEFAULT_SETTINGS;
    return {
      date: todayISO(),
      shift: 'DAY',
      to: s.to,
      cc: s.cc,
      activeLines: { 1: true, 2: true },
      highlights: 'Nil',
      ops: {
        batching: [s.woPrefix],
        weighing: [s.woPrefix],
        labelling: []
      },
      sifter: {
        summary: defaultSifterSummary({ 1: true, 2: true }),
        summaryEdited: false,
        t1: '08:00 AM',
        t2: '08:05 AM'
      },
      md: {
        l1: { ok: '✓', rej: 'NIL', re5: 'NIL', rem: 'NIL', tot: 'NIL' },
        l2: { ok: '✓', rej: 'NIL', re5: 'NIL', rem: 'NIL', tot: 'NIL' }
      },
      sealing: {
        t1: s.temp1,
        t2: s.temp2,
        limit: s.tempLimit
      },
      line1: [createEmptyWO(s)],
      line2: [createEmptyWO(s)]
    };
  }

  function carryOverState(prevState, settings) {
    const next = createDefaultState(settings);
    next.date = todayISO();
    next.shift = prevState.shift === 'DAY' ? 'NIGHT' : 'DAY';
    const swap = t => next.shift === 'DAY' ? t.replace(/PM/gi, 'AM') : t.replace(/AM/gi, 'PM');
    next.sifter.t1 = swap(next.sifter.t1);
    next.sifter.t2 = swap(next.sifter.t2);
    next.activeLines = { 1: !!prevState.activeLines[1], 2: !!prevState.activeLines[2] };
    next.sifter.summary = defaultSifterSummary(next.activeLines);
    next.to = prevState.to !== undefined ? prevState.to : settings.to;
    next.cc = prevState.cc !== undefined ? prevState.cc : settings.cc;
    next.sealing = { ...prevState.sealing };

    const cloneWO = wo => ({
      ...createEmptyWO(settings),
      woNo: wo.woNo || settings.woPrefix,
      code: wo.code || '',
      prodLeft: wo.prodLeft || '',
      prodRight: wo.prodRight || wo.prodLeft || '',
      rightEdited: !!wo.rightEdited,
      lotNo: wo.lotNo || '',
      batches: [{ start: '', end: '' }],
      weight: wo.weight || '25 kgs',
      fgRemark: wo.fgRemark || 'No Abnormalities found',
      collapsed: false,
      tray: [],
      photos: { sealing: [], weight: [], stencil: [], paper: [] }
    });

    next.line1 = (prevState.line1 && prevState.line1.length) ? prevState.line1.map(cloneWO) : [createEmptyWO(settings)];
    next.line2 = (prevState.line2 && prevState.line2.length) ? prevState.line2.map(cloneWO) : [createEmptyWO(settings)];
    return next;
  }

  function normalizeLoadedState(saved, settings) {
    const base = createDefaultState(settings);
    const st = { ...base, ...saved };
    if (st.to === undefined || (!st.to && !st.cc && (settings.to || settings.cc))) {
      st.to = settings.to;
      st.cc = settings.cc;
    }
    if (st.cc === undefined) st.cc = settings.cc;
    st.activeLines = { 1: st.activeLines ? !!st.activeLines[1] : true, 2: st.activeLines ? !!st.activeLines[2] : true };
    st.sifter = { ...base.sifter, ...(st.sifter || {}) };
    st.md = {
      l1: { ...base.md.l1, ...((st.md && st.md.l1) || {}) },
      l2: { ...base.md.l2, ...((st.md && st.md.l2) || {}) }
    };
    st.sealing = { ...base.sealing, ...(st.sealing || {}) };
    st.ops = { ...base.ops, ...(st.ops || {}) };
    ['line1', 'line2'].forEach(lk => {
      st[lk] = (Array.isArray(st[lk]) && st[lk].length ? st[lk] : [createEmptyWO(settings)]).map(wo => ({
        ...createEmptyWO(settings),
        ...wo,
        batches: (Array.isArray(wo.batches) && wo.batches.length) ? wo.batches : [{ start: '', end: '' }],
        tray: Array.isArray(wo.tray) ? wo.tray : [],
        photos: {
          sealing: (wo.photos && Array.isArray(wo.photos.sealing)) ? wo.photos.sealing : [],
          weight: (wo.photos && Array.isArray(wo.photos.weight)) ? wo.photos.weight : [],
          stencil: (wo.photos && Array.isArray(wo.photos.stencil)) ? wo.photos.stencil : [],
          paper: (wo.photos && Array.isArray(wo.photos.paper)) ? wo.photos.paper : []
        }
      }));
    });
    return st;
  }

  // ================= BATCH & SAMPLE FORMATTING =================
  function formatBatchNum(val) {
    const s = (val || '').trim().toUpperCase();
    if (!s) return '';
    if (/^\d+$/.test(s)) return 'B' + s.padStart(3, '0');
    const m = s.match(/^B(\d+)$/);
    if (m) return 'B' + m[1].padStart(3, '0');
    return s;
  }

  function formatBatchRanges(wo) {
    const parts = [];
    (wo.batches || []).forEach(b => {
      const s = formatBatchNum(b.start);
      const e = formatBatchNum(b.end);
      if (s && e) parts.push(`${s} \u2013 ${e}`);
      else if (s) parts.push(s);
      else if (e) parts.push(e);
    });
    return parts.join(', ');
  }

  function formatFGSampleLine(wo) {
    const lot = (wo.lotNo || '').trim();
    const ranges = formatBatchRanges(wo);
    const rem = (wo.fgRemark || 'No Abnormalities found').trim();
    if (!lot && !ranges) return '';
    const left = ranges ? `${lot}${ranges}` : lot;
    return `${left} \u2013 ${rem}`;
  }

  // ================= FAST O(N) EML SIZE ESTIMATION =================
  function countAllPhotos(reportState) {
    let assigned = 0;
    let tray = 0;
    [1, 2].forEach(n => {
      if (!reportState.activeLines || !reportState.activeLines[n]) return;
      (reportState['line' + n] || []).forEach(wo => {
        tray += (wo.tray || []).length;
        ['sealing', 'weight', 'stencil', 'paper'].forEach(sec => {
          assigned += ((wo.photos && wo.photos[sec]) || []).length;
        });
      });
    });
    return { assigned, tray };
  }

  function dataUrlBase64Bytes(dataUrl) {
    if (!dataUrl || typeof dataUrl !== 'string') return 0;
    const comma = dataUrl.indexOf(',');
    const b64Len = comma === -1 ? dataUrl.length : dataUrl.length - comma - 1;
    // Account for 76-char CRLF MIME wrapping (+2 bytes per 76 chars) + part header (~220 bytes)
    return b64Len + Math.ceil(b64Len / 76) * 2 + 220;
  }

  function estimateEMLBytes(reportState) {
    // Base MIME envelope + base64-encoded HTML tables (~17 KB)
    let bytes = 17500;
    [1, 2].forEach(n => {
      if (!reportState.activeLines || !reportState.activeLines[n]) return;
      (reportState['line' + n] || []).forEach(wo => {
        bytes += 650;
        ['sealing', 'weight', 'stencil', 'paper'].forEach(sec => {
          ((wo.photos && wo.photos[sec]) || []).forEach(p => {
            bytes += dataUrlBase64Bytes(p.dataUrl);
          });
        });
      });
    });
    return bytes;
  }

  function formatBytes(bytes) {
    if (bytes >= 1048576) return (bytes / 1048576).toFixed(2) + ' MB';
    return Math.max(1, Math.round(bytes / 1024)) + ' KB';
  }

  // ================= VALIDATION ENGINE =================
  function parseTempLimit(limitStr) {
    const m = String(limitStr || '').match(/(-?\d+(?:\.\d+)?)\s*(?:-|to|–|—)\s*(-?\d+(?:\.\d+)?)/i);
    if (!m) return null;
    const min = parseFloat(m[1]);
    const max = parseFloat(m[2]);
    if (isNaN(min) || isNaN(max)) return null;
    return { min: Math.min(min, max), max: Math.max(min, max) };
  }

  function isTempOutOfRange(valStr, limitStr) {
    const range = parseTempLimit(limitStr);
    if (!range) return false;
    const num = parseFloat(String(valStr || '').replace(/[^\d.-]/g, ''));
    if (isNaN(num)) return false;
    return num < range.min || num > range.max;
  }

  function validateReport(reportState, settings) {
    const issues = [];
    const s = settings || DEFAULT_SETTINGS;
    const actList = [];
    if (reportState.activeLines[1]) actList.push(1);
    if (reportState.activeLines[2]) actList.push(2);

    if (!(reportState.to || '').trim()) {
      issues.push({ severity: 'warn', text: 'No "To" email recipients configured.', tab: 'general', focusId: 'reportTo', openRecip: true });
    }

    const estBytes = estimateEMLBytes(reportState);
    const warnLimit = (s.emlWarnMB || 15) * 1048576;
    if (estBytes > warnLimit) {
      issues.push({
        severity: 'high',
        text: `Estimated EML size (${formatBytes(estBytes)}) exceeds your ${s.emlWarnMB} MB warning limit. Consider switching Image Quality to Compact in Settings.`,
        tab: 'general',
        openSettings: true
      });
    }

    actList.forEach(n => {
      const md = reportState.md['l' + n];
      if (md && md.ok === 'x' && (!md.rem || md.rem.trim().toUpperCase() === 'NIL')) {
        issues.push({
          severity: 'high',
          text: `Line ${n} Metal Detector is marked "x Fail" with no Remarks.`,
          tab: 'general',
          focusId: `md${n}-rem`
        });
      }

      const tempVal = reportState.sealing['t' + n];
      if (isTempOutOfRange(tempVal, reportState.sealing.limit)) {
        issues.push({
          severity: 'high',
          text: `Line ${n} Sealing Temp (${tempVal}°C) is outside limit (${reportState.sealing.limit}°C).`,
          tab: 'general',
          focusId: `sealTemp${n}`
        });
      }

      const wos = reportState['line' + n] || [];
      wos.forEach((wo, idx) => {
        const tag = `Line ${n} W/O #${idx + 1}`;
        const woNo = (wo.woNo || '').trim();
        if (!woNo || woNo === s.woPrefix) {
          issues.push({ severity: 'warn', text: `${tag}: Work Order number looks incomplete ("${woNo || 'empty'}").`, tab: 'line' + n, woIdx: idx });
        }
        const prod = (wo.prodLeft || '').trim();
        const isJustPrefix = (s.prodPrefixes || []).some(p => p.trim().toUpperCase() === prod.toUpperCase());
        if (!prod || isJustPrefix) {
          issues.push({ severity: 'warn', text: `${tag}: Product name looks incomplete ("${prod || 'empty'}").`, tab: 'line' + n, woIdx: idx });
        }
        const lot = (wo.lotNo || '').trim();
        if (!lot || !/\d/.test(lot)) {
          issues.push({ severity: 'warn', text: `${tag}: Lot number is missing digits ("${lot || 'empty'}").`, tab: 'line' + n, woIdx: idx });
        }
        if ((wo.tray || []).length > 0) {
          issues.push({
            severity: 'high',
            text: `${tag}: ${wo.tray.length} photo(s) are still in the Unassigned Tray and won't be included in the email!`,
            tab: 'line' + n,
            woIdx: idx
          });
        }
        const missingSecs = ['sealing', 'weight', 'stencil', 'paper'].filter(sec => !(wo.photos[sec] && wo.photos[sec].length));
        if (missingSecs.length === 4) {
          issues.push({ severity: 'warn', text: `${tag}: No photos attached in any section.`, tab: 'line' + n, woIdx: idx });
        }
      });
    });

    return issues;
  }

  Object.assign(QC, {
    IMAGE_PRESETS,
    DEFAULT_SETTINGS,
    THEME_COLORS,
    esc,
    fmtDateDot,
    todayISO,
    nowTime12h,
    loadSettings,
    sanitizeSettings,
    saveSettingsToStorage,
    applyTheme,
    idbSet,
    idbGet,
    loadHistory,
    saveSnapshotToHistory,
    deleteHistoryEntry,
    createEmptyWO,
    defaultSifterSummary,
    createDefaultState,
    carryOverState,
    normalizeLoadedState,
    formatBatchNum,
    formatBatchRanges,
    formatFGSampleLine,
    countAllPhotos,
    dataUrlBase64Bytes,
    estimateEMLBytes,
    formatBytes,
    parseTempLimit,
    isTempOutOfRange,
    validateReport
  });

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = QC;
  }
})(typeof window !== 'undefined' ? window : globalThis);
