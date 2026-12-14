(function (global) {
  'use strict';
  const QC = global.QC || (global.QC = {});

  function readFileAsDataURL(file) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(fr.result);
      fr.onerror = () => reject(new Error('Could not read file: ' + (file && file.name ? file.name : 'unknown')));
      fr.readAsDataURL(file);
    });
  }

  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const im = new Image();
      im.onload = () => resolve(im);
      im.onerror = () => reject(new Error('Unsupported or corrupted image file'));
      im.src = src;
    });
  }

  async function compressImage(dataUrl, maxDim, quality) {
    const im = await loadImage(dataUrl);
    let w = im.width, h = im.height;
    if (w > maxDim || h > maxDim) {
      if (w >= h) { h = Math.round(h * maxDim / w); w = maxDim; }
      else { w = Math.round(w * maxDim / h); h = maxDim; }
    }
    const c = document.createElement('canvas');
    c.width = Math.max(1, w);
    c.height = Math.max(1, h);
    c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', quality);
  }

  async function renderPhotoWithCrop(origUrl, cropMeta, maxDim, quality) {
    const im = await loadImage(origUrl);
    const rot90 = (cropMeta && cropMeta.rot90) || 0;
    const angle = (cropMeta && cropMeta.angle) || 0;
    const totalRad = (rot90 + angle) * Math.PI / 180;
    const sin = Math.abs(Math.sin(totalRad)), cos = Math.abs(Math.cos(totalRad));
    const fullW = Math.max(1, Math.round(im.width * cos + im.height * sin));
    const fullH = Math.max(1, Math.round(im.width * sin + im.height * cos));

    const fullC = document.createElement('canvas');
    fullC.width = fullW;
    fullC.height = fullH;
    const fctx = fullC.getContext('2d');
    fctx.translate(fullW / 2, fullH / 2);
    fctx.rotate(totalRad);
    fctx.drawImage(im, -im.width / 2, -im.height / 2);

    const rx = cropMeta && typeof cropMeta.rx === 'number' ? cropMeta.rx : 0;
    const ry = cropMeta && typeof cropMeta.ry === 'number' ? cropMeta.ry : 0;
    const rw = cropMeta && typeof cropMeta.rw === 'number' ? cropMeta.rw : 1;
    const rh = cropMeta && typeof cropMeta.rh === 'number' ? cropMeta.rh : 1;

    const cx = Math.max(0, Math.round(rx * fullW));
    const cy = Math.max(0, Math.round(ry * fullH));
    const cw = Math.max(10, Math.min(fullW - cx, Math.round(rw * fullW)));
    const ch = Math.max(10, Math.min(fullH - cy, Math.round(rh * fullH)));

    let outW = cw, outH = ch;
    if (outW > maxDim || outH > maxDim) {
      if (outW >= outH) { outH = Math.round(outH * maxDim / outW); outW = maxDim; }
      else { outW = Math.round(outW * maxDim / outH); outH = maxDim; }
    }
    const outC = document.createElement('canvas');
    outC.width = Math.max(1, outW);
    outC.height = Math.max(1, outH);
    outC.getContext('2d').drawImage(fullC, cx, cy, cw, ch, 0, 0, outC.width, outC.height);
    return outC.toDataURL('image/jpeg', quality);
  }

  // ================= NON-DESTRUCTIVE CROP EDITOR CONTROLLER =================
  let cropTarget = null; // { kind: 'section'|'tray', lineNum, idx, sec?, pi?, ti?, item }
  let cropImg = null;
  let cropRot90 = 0;
  let cropAngle = 0;
  let cropRect = { x: 0, y: 0, w: 0, h: 0 };
  let dispW = 0, dispH = 0;
  let onCropDoneCb = null;

  function syncCropBoxDOM() {
    const b = document.getElementById('cropBox');
    if (!b) return;
    b.style.left = cropRect.x + 'px';
    b.style.top = cropRect.y + 'px';
    b.style.width = cropRect.w + 'px';
    b.style.height = cropRect.h + 'px';
  }

  function drawCropCanvas(boxMode) {
    if (!cropImg) return;
    const stage = document.getElementById('cropStage');
    const maxW = Math.max(200, stage.clientWidth - 56);
    const maxH = Math.max(180, stage.clientHeight - 48);
    const rad = (cropRot90 + cropAngle) * Math.PI / 180;
    const sin = Math.abs(Math.sin(rad)), cos = Math.abs(Math.cos(rad));
    const rotW = cropImg.width * cos + cropImg.height * sin;
    const rotH = cropImg.width * sin + cropImg.height * cos;
    const scale = Math.min(maxW / rotW, maxH / rotH);
    dispW = Math.max(60, Math.round(rotW * scale));
    dispH = Math.max(60, Math.round(rotH * scale));

    const canvas = document.getElementById('cropCanvas');
    canvas.width = dispW;
    canvas.height = dispH;
    canvas.style.width = dispW + 'px';
    canvas.style.height = dispH + 'px';

    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, dispW, dispH);
    ctx.save();
    ctx.translate(dispW / 2, dispH / 2);
    ctx.rotate(rad);
    ctx.drawImage(cropImg, -cropImg.width * scale / 2, -cropImg.height * scale / 2, cropImg.width * scale, cropImg.height * scale);
    ctx.restore();

    if (boxMode === 'reset') {
      cropRect = { x: 0, y: 0, w: dispW, h: dispH };
    } else if (boxMode && typeof boxMode === 'object') {
      const x = Math.max(0, Math.min(dispW - 36, Math.round((boxMode.rx || 0) * dispW)));
      const y = Math.max(0, Math.min(dispH - 36, Math.round((boxMode.ry || 0) * dispH)));
      const w = Math.max(36, Math.min(dispW - x, Math.round((boxMode.rw || 1) * dispW)));
      const h = Math.max(36, Math.min(dispH - y, Math.round((boxMode.rh || 1) * dispH)));
      cropRect = { x, y, w, h };
    } else {
      cropRect.x = Math.max(0, Math.min(cropRect.x, dispW - 36));
      cropRect.y = Math.max(0, Math.min(cropRect.y, dispH - 36));
      cropRect.w = Math.max(36, Math.min(cropRect.w, dispW - cropRect.x));
      cropRect.h = Math.max(36, Math.min(cropRect.h, dispH - cropRect.y));
    }
    syncCropBoxDOM();
  }

  async function openCropEditor(target, pushModalFn, onDone) {
    const item = target.item;
    if (!item) return;
    cropTarget = target;
    onCropDoneCb = onDone;
    try {
      cropImg = await loadImage(item.origUrl || item.dataUrl);
    } catch {
      if (QC.showToast) QC.showToast('Unable to load image for cropping');
      return;
    }
    const meta = item.cropMeta || null;
    cropRot90 = meta ? (meta.rot90 || 0) : 0;
    cropAngle = meta ? (meta.angle || 0) : 0;
    const angleEl = document.getElementById('cropAngle');
    const valEl = document.getElementById('cropAngleVal');
    if (angleEl) angleEl.value = cropAngle;
    if (valEl) valEl.textContent = cropAngle.toFixed(1) + '°';

    const modal = document.getElementById('cropModal');
    if (!modal.classList.contains('open')) {
      modal.classList.add('open');
      if (pushModalFn) pushModalFn('crop');
    }
    requestAnimationFrame(() => {
      if (meta && typeof meta.rw === 'number') drawCropCanvas(meta);
      else drawCropCanvas('reset');
    });
  }

  function onCropAngleChange(v) {
    cropAngle = parseFloat(v) || 0;
    const valEl = document.getElementById('cropAngleVal');
    if (valEl) valEl.textContent = cropAngle.toFixed(1) + '°';
    drawCropCanvas(false);
  }

  function rotateCrop90(delta) {
    cropRot90 = ((cropRot90 + delta) % 360 + 360) % 360;
    drawCropCanvas('reset');
  }

  function resetCropEditor() {
    cropRot90 = 0;
    cropAngle = 0;
    const angleEl = document.getElementById('cropAngle');
    const valEl = document.getElementById('cropAngleVal');
    if (angleEl) angleEl.value = 0;
    if (valEl) valEl.textContent = '0.0°';
    drawCropCanvas('reset');
  }

  async function applyCropEditor(settings) {
    if (!cropImg || !cropTarget) return;
    const preset = QC.IMAGE_PRESETS[(settings && settings.imagePreset) || 'standard'] || QC.IMAGE_PRESETS.standard;
    const cropMeta = {
      rot90: cropRot90,
      angle: cropAngle,
      rx: dispW ? cropRect.x / dispW : 0,
      ry: dispH ? cropRect.y / dispH : 0,
      rw: dispW ? cropRect.w / dispW : 1,
      rh: dispH ? cropRect.h / dispH : 1
    };
    const origUrl = cropTarget.item.origUrl || cropTarget.item.dataUrl;
    const finalUrl = await renderPhotoWithCrop(origUrl, cropMeta, preset.maxDim, preset.quality);
    cropTarget.item.dataUrl = finalUrl;
    cropTarget.item.cropMeta = cropMeta;
    if (onCropDoneCb) onCropDoneCb(cropTarget);
  }

  function initCropDrag() {
    const box = document.getElementById('cropBox');
    if (!box) return;
    let dragMode = null, sx = 0, sy = 0, orig = null;

    box.addEventListener('pointerdown', e => {
      e.preventDefault();
      dragMode = (e.target && e.target.dataset && e.target.dataset.dir) || 'move';
      sx = e.clientX;
      sy = e.clientY;
      orig = { ...cropRect };
      try { box.setPointerCapture(e.pointerId); } catch {}
    });

    box.addEventListener('pointermove', e => {
      if (!dragMode) return;
      const dx = e.clientX - sx, dy = e.clientY - sy;
      const minS = 36;
      let { x, y, w, h } = orig;
      if (dragMode === 'move') {
        x = Math.max(0, Math.min(dispW - w, x + dx));
        y = Math.max(0, Math.min(dispH - h, y + dy));
      } else {
        if (dragMode.includes('e')) w = Math.max(minS, Math.min(dispW - x, w + dx));
        if (dragMode.includes('s')) h = Math.max(minS, Math.min(dispH - y, h + dy));
        if (dragMode.includes('w')) {
          const nx = Math.max(0, Math.min(x + w - minS, x + dx));
          w = w + (x - nx);
          x = nx;
        }
        if (dragMode.includes('n')) {
          const ny = Math.max(0, Math.min(y + h - minS, y + dy));
          h = h + (y - ny);
          y = ny;
        }
      }
      cropRect = { x, y, w, h };
      syncCropBoxDOM();
    });

    box.addEventListener('pointerup', () => { dragMode = null; });
    box.addEventListener('pointercancel', () => { dragMode = null; });

    window.addEventListener('resize', () => {
      const modal = document.getElementById('cropModal');
      if (modal && modal.classList.contains('open')) drawCropCanvas(false);
    });
  }

  Object.assign(QC, {
    readFileAsDataURL,
    loadImage,
    compressImage,
    renderPhotoWithCrop,
    openCropEditor,
    onCropAngleChange,
    rotateCrop90,
    resetCropEditor,
    applyCropEditor,
    initCropDrag
  });

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = QC;
  }
})(typeof window !== 'undefined' ? window : globalThis);
