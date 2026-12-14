(function (global) {
  'use strict';
  const QC = global.QC || (global.QC = {});

  function sanitizeHeaderAddresses(raw) {
    if (!raw) return '';
    return String(raw)
      .replace(/[\r\n]+/g, ', ')
      .split(/[,;]+/)
      .map(s => s.trim())
      .filter(Boolean)
      .join(', ');
  }

  function utf8ToBase64(str) {
    const bytes = new TextEncoder().encode(str);
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  }

  function encodeMimeHeader(str) {
    const clean = String(str || '').replace(/[\r\n]+/g, ' ').trim();
    if (/^[\x20-\x7E]*$/.test(clean)) return clean;
    return `=?UTF-8?B?${utf8ToBase64(clean)}?=`;
  }

  function rfc2822Date(d) {
    const dt = d || new Date();
    return dt.toUTCString().replace('GMT', '+0000');
  }

  function buildReport(state, settings, forEML) {
    const esc = QC.esc;
    const dateDot = QC.fmtDateDot(state.date);
    const shiftWord = state.shift === 'DAY' ? 'Day' : 'Night';
    const shiftUpper = state.shift === 'DAY' ? 'DAY SHIFT' : 'NIGHT SHIFT';
    const subject = `QC DAILY SUMMARY REPORT (${shiftUpper}) - (${dateDot}) OPRP & CCP VERIFICATION`;
    const toStr = sanitizeHeaderAddresses(state.to !== undefined ? state.to : (settings && settings.to));
    const ccStr = sanitizeHeaderAddresses(state.cc !== undefined ? state.cc : (settings && settings.cc));

    const attachments = [];
    let imgCounter = 1;
    const imgSrc = (dataUrl) => {
      if (!forEML) return dataUrl;
      const cid = `img${String(imgCounter++).padStart(3, '0')}@qcreport`;
      const comma = (dataUrl || '').indexOf(',');
      const b64 = comma === -1 ? '' : dataUrl.slice(comma + 1);
      attachments.push({ cid, b64, name: cid.split('@')[0] + '.jpg' });
      return `cid:${cid}`;
    };

    const F_BASE = `font-family:'Times New Roman',serif; font-size:13pt;`;
    const F = `${F_BASE} color:#242424; line-height:1.5;`;
    const TD = `border:1px solid #000; padding:2px 7px; text-align:center; ${F_BASE} color:#242424; line-height:1.05;`;
    const TH = `border:1px solid #000; padding:6px 8px; text-align:center; font-weight:bold; ${F_BASE} color:#242424; line-height:1.25;`;

    const active1 = !!(state.activeLines && state.activeLines[1]);
    const active2 = !!(state.activeLines && state.activeLines[2]);
    const actList = [];
    if (active1) actList.push(1);
    if (active2) actList.push(2);

    // 1. Batching, Weighing and Labelling
    const woPrefix = (settings && settings.woPrefix) || 'PRD26-0';
    const opLines = [];
    const cleanOps = arr => (arr || []).map(s => String(s || '').trim()).filter(s => s && s !== woPrefix);
    const bArr = cleanOps(state.ops && state.ops.batching);
    const wArr = cleanOps(state.ops && state.ops.weighing);
    const lArr = cleanOps(state.ops && state.ops.labelling);
    if (bArr.length) opLines.push(`Batching is done for work order: ${esc(bArr.join(', '))}`);
    if (wArr.length) opLines.push(`Weighing is done for work order: ${esc(wArr.join(', '))}`);
    if (lArr.length) opLines.push(`Labelling is done for work order: ${esc(lArr.join(', '))}`);
    const opHtml = opLines.length
      ? `<ul style="margin:6px 0 12px 24px; padding-left:18px;">${opLines.map(l => `<li style="margin:2px 0; ${F}">${l}</li>`).join('')}</ul>`
      : `<ul style="margin:6px 0 12px 24px; padding-left:18px;"><li style="margin:2px 0; ${F}">Nil</li></ul>`;

    // 2. Sifter Mesh Checking rows (respects activeLines!)
    const sifterRows = actList.map(n => `
      <tr>
        <td style="${TD} font-weight:bold;">${n}</td>
        <td style="${TD}">${esc((state.sifter && state.sifter['t' + n]) || '')}</td>
        <td style="${TD}">✓</td>
      </tr>`).join('');

    // 3. MD rows
    const mdRows = actList.map(n => {
      const m = state.md['l' + n];
      return `<tr>
        <td style="${TD} font-weight:bold;">${n}</td>
        <td style="${TD}">${esc(m.ok)}</td>
        <td style="${TD}">${esc(m.rej)}</td>
        <td style="${TD}">${esc(m.re5)}</td>
        <td style="${TD}">${esc(m.rem)}</td>
        <td style="${TD}">${esc(m.tot)}</td>
      </tr>`;
    }).join('');

    // 4. Sealing Temp rows
    const sealTempRows = actList.map(n => `
      <tr>
        <td style="${TD} font-weight:bold;">${n}</td>
        <td style="${TD} font-weight:bold;">${esc(state.sealing['t' + n])}</td>
        <td style="${TD} font-weight:bold;">${esc(state.sealing.limit)}</td>
      </tr>`).join('');

    // 4b. Sealing Description table
    const sealDescRows = actList.map(n => {
      const wos = state['line' + n] || [];
      if (!wos.length) return '';
      return wos.map((wo, wi) => {
        const codeStr = (wo.code || '').trim() ? ` (${esc(wo.code.trim())})` : '';
        const lotStr = (wo.lotNo || '').trim() ? `${esc(wo.lotNo.trim())}B ...` : '';
        const descHtml = `<div style="text-align:left; line-height:1.25;">
          <div style="white-space:nowrap;">W/O: ${esc((wo.woNo || '').trim())}${codeStr}</div>
          <div>${esc((wo.prodLeft || '').trim())}</div>
          ${lotStr ? `<div style="white-space:nowrap;">${lotStr}</div>` : ''}
        </div>`;
        const photoHtml = (wo.photos.sealing || []).map(p =>
          `<div style="margin:4px 0;"><img src="${imgSrc(p.dataUrl)}" width="330" style="max-width:330px; height:auto; display:block; margin:0 auto;"></div>`
        ).join('') || '&nbsp;';
        const pr = (wo.prodRight || wo.prodLeft || '').trim();
        const remHtml = `<div style="text-align:left; line-height:1.25;">Sealing machine and seal condition during <b>${esc(pr)}</b> production is good.</div>`;
        const lineCell = wi === 0
          ? `<td rowspan="${wos.length}" style="${TD} font-weight:bold; vertical-align:middle; width:72px;">LINE ${n}</td>`
          : '';
        return `<tr>
          ${lineCell}
          <td style="${TD} text-align:left; vertical-align:middle; width:235px; padding:4px 8px;">${descHtml}</td>
          <td style="${TD} text-align:center; vertical-align:middle; width:348px; padding:4px 6px;">${photoHtml}</td>
          <td style="${TD} text-align:left; vertical-align:middle; width:265px; padding:4px 8px;">${remHtml}</td>
        </tr>`;
      }).join('');
    }).join('');

    // 5. FG Samples rows
    const fgRows = actList.map(n => {
      const lines = (state['line' + n] || []).map(QC.formatFGSampleLine).filter(Boolean);
      return `<tr>
        <td style="${TD} font-weight:bold; width:75px; vertical-align:middle;">${n}</td>
        <td style="${TD} padding:3px 12px; vertical-align:middle; white-space:nowrap;">${lines.length ? lines.map(l => `<div style="white-space:nowrap; line-height:1.15;">${esc(l)}</div>`).join('') : 'Nil'}</td>
      </tr>`;
    }).join('');

    // Side-by-Side W/O Photo Tables
    const buildSideBySidePhotos = (lineNum, sec, color) => {
      const wosWithPhotos = (state['line' + lineNum] || []).filter(wo => (wo.photos[sec] || []).length > 0);
      if (!wosWithPhotos.length) return '';
      const hdrCells = wosWithPhotos.map(wo => {
        const lbl = esc((wo.lotNo || '').trim() || (wo.woNo || '').trim());
        return `<td style="${F_BASE} padding:4px 8px; text-align:center; font-weight:bold; color:${color};"><span style="color:${color};">${lbl}</span></td>`;
      }).join('');
      const imgCells = wosWithPhotos.map(wo => {
        const width = sec === 'weight' ? 250 : 195;
        const stack = wo.photos[sec].map(p =>
          `<div style="margin-bottom:8px;"><img src="${imgSrc(p.dataUrl)}" width="${width}" style="max-width:${width}px; height:auto; display:block; margin:0 auto;"></div>`
        ).join('');
        return `<td style="padding:4px 8px; text-align:center; vertical-align:top;">${stack}</td>`;
      }).join('');
      return `<table border="0" cellspacing="0" cellpadding="0" style="border-collapse:collapse; margin:6px 0 14px 12px;">
        <tr>${hdrCells}</tr><tr>${imgCells}</tr>
      </table>`;
    };

    // 6. FG Net Weight
    const weightHtml = actList.map(n => {
      const wts = [...new Set((state['line' + n] || []).map(w => (w.weight || '25 kgs').trim()).filter(Boolean))];
      const wtTxt = wts.length ? wts.join(' / ') : '25 kgs';
      return `<ul style="margin:6px 0 6px 24px; padding-left:18px;"><li style="${F}">Line ${n} random bags net weight are within ${esc(wtTxt)}.</li></ul>`
        + buildSideBySidePhotos(n, 'weight', '#EE0000');
    }).join('');

    // 7. Stencilling
    const stencilHtml = actList.map(n => {
      const wosWithPhotos = (state['line' + n] || []).filter(wo => (wo.photos.stencil || []).length > 0);
      if (!wosWithPhotos.length) {
        return `<ul style="margin:6px 0 6px 24px; padding-left:18px;"><li style="font-weight:bold; ${F}">Line ${n} stencilling</li></ul>`;
      }
      const rows = wosWithPhotos.map(wo => {
        const lbl = esc((wo.lotNo || '').trim() || (wo.woNo || '').trim());
        const imgs = wo.photos.stencil.map(p =>
          `<div style="margin:6px 0;"><img src="${imgSrc(p.dataUrl)}" width="680" style="max-width:680px; height:auto; display:block; margin:0 auto;"></div>`
        ).join('');
        return `<tr><td style="${F_BASE} padding:8px 6px 2px 6px; text-align:center; font-weight:bold; color:#EE0000;"><span style="color:#EE0000;">${lbl}</span></td></tr>
                <tr><td style="padding:2px 6px 10px 6px; text-align:center;">${imgs}</td></tr>`;
      }).join('');
      return `<ul style="margin:8px 0 4px 24px; padding-left:18px;"><li style="font-weight:bold; ${F}">Line ${n} stencilling</li></ul>
        <table border="0" cellspacing="0" cellpadding="0" style="border-collapse:collapse; margin:4px 0 12px 16px; width:720px;">${rows}</table>`;
    }).join('');

    // 8. Paper Bag Code & Lot No.
    const paperHtml = actList.map(n =>
      `<ul style="margin:8px 0 4px 24px; padding-left:18px;"><li style="${F}">Line ${n} Paper bag code and Lot No.:</li></ul>`
      + buildSideBySidePhotos(n, 'paper', '#00B0F0')
    ).join('');

    const hlLines = (state.highlights || 'Nil').split('\n').map(s => s.trim()).filter(Boolean);
    const hlHtml = `<ul style="margin:4px 0 12px 24px; padding-left:18px;">${(hlLines.length ? hlLines : ['Nil']).map(h => `<li style="margin:2px 0; ${F}">${esc(h)}</li>`).join('')}</ul>`;

    const bodyInner = `
<div style="${F}">
  <p style="margin:0 0 12px 0; font-weight:bold; color:#000; line-height:1.5;">Dear Sirs,</p>
  <p style="margin:0 0 8px 0; line-height:1.5;">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;Please be informed that, ${shiftWord} shift (${dateDot}) quality checking highlights on:</p>
  <ol start="1" type="1" style="margin:6px 0 10px 54pt; padding-left:18pt; font-weight:bold; line-height:1.5;">
    <li style="margin:2px 0;">Batching &amp; Weighing (OPRP1)</li>
    <li style="margin:2px 0;">Sifter Mesh</li>
    <li style="margin:2px 0;">Metal Detector (CCP2) for passing the finished goods,</li>
    <li style="margin:2px 0;">Sealing Conditions (OPRP3)</li>
    <li style="margin:2px 0;">Finished Goods Samples</li>
    <li style="margin:2px 0;">FG Weight and Average net weight,</li>
    <li style="margin:2px 0;">Stencilling</li>
    <li style="margin:2px 0;">Paper bag code and Lot no.</li>
  </ol>
  <p style="margin:0 0 14px 18pt; line-height:1.5;">Are verified.</p>

  <p style="margin:10px 0 4px 0; font-weight:bold; font-family:Calibri,Arial,sans-serif; color:#000; line-height:1.5;">HIGHLIGHTS:</p>
  ${hlHtml}

  <ol start="1" type="1" style="margin:12px 0 0 18pt; padding-left:18pt; line-height:1.5;">
    <li style="margin-bottom:14px;">
      <p style="margin:0 0 6px 0; font-weight:bold; line-height:1.5;"><u>Batching, Weighing and Labelling:</u></p>
      ${opHtml}
    </li>

    <li style="margin-bottom:14px;">
      <p style="margin:0 0 6px 0; font-weight:bold; line-height:1.5;"><u>Sifter mesh checking on shift start:</u></p>
      <ul style="margin:4px 0 8px 24px; padding-left:18px;"><li style="${F}">${esc((state.sifter && state.sifter.summary) || '')}</li></ul>
      <table border="0" cellspacing="0" cellpadding="0" style="border-collapse:collapse; margin:6px 0 12px 12px;">
        <tr><th style="${TH} width:65px;">Line</th><th style="${TH} width:110px;">Time</th><th style="${TH} width:130px;">IF Checked - ✓</th></tr>
        ${sifterRows}
      </table>
    </li>

    <li style="margin-bottom:14px;">
      <p style="margin:0 0 6px 0; font-weight:bold; line-height:1.5;"><u>Metal Detector (CCP2):</u></p>
      <table border="0" cellspacing="0" cellpadding="0" style="border-collapse:collapse; margin:6px 0 12px 12px;">
        <tr>
          <th style="${TH} width:60px;">Line</th>
          <th style="${TH} width:110px;">Functioning properly?<br>( ✓ / x )</th>
          <th style="${TH} width:110px;">Qty of bags rejected by MD</th>
          <th style="${TH} width:155px;">Qty of bags rejected after repassing 5x through both lines' MD</th>
          <th style="${TH} width:85px;">Remarks</th>
          <th style="${TH} width:105px;">Total bags rejected</th>
        </tr>
        ${mdRows}
      </table>
    </li>

    <li style="margin-bottom:14px;">
      <p style="margin:0 0 6px 0; font-weight:bold; line-height:1.5;"><u>Sealing Conditions (OPRP3):</u></p>
      <p style="margin:4px 0 8px 12px; line-height:1.5;">Below are the results for your kind review.</p>
      <table border="0" cellspacing="0" cellpadding="0" style="border-collapse:collapse; margin:6px 0 0 12px;">
        <tr>
          <th style="${TH} width:65px;">Line</th>
          <th style="${TH} width:175px;">Actual Temperature (°C)</th>
          <th style="${TH} width:175px;">Temperature Limit (°C)</th>
        </tr>
        ${sealTempRows}
      </table>
      <p style="margin:0; line-height:1.5;">&nbsp;</p>
      <table border="0" cellspacing="0" cellpadding="0" style="border-collapse:collapse; margin:0 0 14px 12px; width:900px;">
        <tr>
          <th colspan="2" style="${TH}">DESCRIPTION</th>
          <th style="${TH}">SEALING DESCRIPTIONS</th>
          <th style="${TH}">REMARKS</th>
        </tr>
        ${sealDescRows}
      </table>
    </li>

    <li style="margin-bottom:14px;">
      <p style="margin:0 0 6px 0; font-weight:bold; line-height:1.5;"><u>Finished Goods Samples (Odour, Colour, Texture – Inspection):</u></p>
      <table border="0" cellspacing="0" cellpadding="0" style="border-collapse:collapse; margin:6px 0 12px 12px; min-width:680px;">
        <tr><th style="${TH} width:75px;">Line</th><th style="${TH} min-width:605px;">Remarks</th></tr>
        ${fgRows}
      </table>
    </li>

    <li style="margin-bottom:14px;">
      <p style="margin:0 0 6px 0; font-weight:bold; line-height:1.5;"><u>FG Net Weight:</u></p>
      ${weightHtml}
    </li>

    <li style="margin-bottom:14px;">
      <p style="margin:0 0 6px 0; font-weight:bold; line-height:1.5;"><u>Stencilling:</u></p>
      ${stencilHtml}
    </li>

    <li style="margin-bottom:14px;">
      <p style="margin:0 0 6px 0; font-weight:bold; line-height:1.5;"><u>Paper Bag Code and Lot No.:</u></p>
      ${paperHtml}
    </li>
  </ol>

  <p style="margin:18px 0 0 0; font-weight:bold; font-family:Calibri,Arial,sans-serif; color:#000; line-height:1.5;">Thank You,</p>
</div>`;

    const fullHtml = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(subject)}</title></head><body style="background:#ffffff; margin:16px;">${bodyInner}</body></html>`;
    return { subject, toStr, ccStr, bodyInner, fullHtml, attachments };
  }

  function buildEMLString(state, settings) {
    const { subject, toStr, ccStr, fullHtml, attachments } = buildReport(state, settings, true);
    const boundary = '----=_QC_REPORT_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
    const wrap76 = s => s.replace(/.{1,76}/g, '$&\r\n');
    const htmlB64 = wrap76(utf8ToBase64(fullHtml));

    let eml = `MIME-Version: 1.0\r\n`;
    eml += `Date: ${rfc2822Date()}\r\n`;
    if (toStr) eml += `To: ${toStr}\r\n`;
    if (ccStr) eml += `Cc: ${ccStr}\r\n`;
    eml += `Subject: ${encodeMimeHeader(subject)}\r\n`;
    eml += `X-Unsent: 1\r\n`;
    eml += `Content-Type: multipart/related; boundary="${boundary}"\r\n\r\n`;
    eml += `--${boundary}\r\n`;
    eml += `Content-Type: text/html; charset="utf-8"\r\n`;
    eml += `Content-Transfer-Encoding: base64\r\n\r\n`;
    eml += `${htmlB64}\r\n`;

    attachments.forEach(a => {
      eml += `--${boundary}\r\n`;
      eml += `Content-Type: image/jpeg; name="${a.name}"\r\n`;
      eml += `Content-ID: <${a.cid}>\r\n`;
      eml += `Content-Transfer-Encoding: base64\r\n`;
      eml += `Content-Disposition: inline; filename="${a.name}"\r\n\r\n`;
      eml += `${wrap76(a.b64)}\r\n`;
    });

    eml += `--${boundary}--\r\n`;
    const fileName = `QC_Summary_${state.shift}_${QC.fmtDateDot(state.date)}.eml`;
    return { eml, fileName, subject };
  }

  function canWebShareEML() {
    try {
      if (typeof navigator === 'undefined' || !navigator.share || !navigator.canShare) return false;
      const testFile = new File(['test'], 'test.eml', { type: 'message/rfc822' });
      return navigator.canShare({ files: [testFile] });
    } catch {
      return false;
    }
  }

  function printReport(state, settings) {
    const { subject, toStr, ccStr, bodyInner } = buildReport(state, settings, false);
    const esc = QC.esc;
    const win = window.open('', '_blank');
    if (!win) return false;
    const hdr = `
      <div style="border:1px solid #cbd5e1; background:#f8fafc; padding:10px 14px; margin-bottom:16px; font-family:sans-serif; font-size:12px; line-height:1.5;">
        <div><strong>Subject:</strong> ${esc(subject)}</div>
        ${toStr ? `<div><strong>To:</strong> ${esc(toStr)}</div>` : ''}
        ${ccStr ? `<div><strong>Cc:</strong> ${esc(ccStr)}</div>` : ''}
      </div>`;
    win.document.open();
    win.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(subject)}</title>
      <style>@media print { @page { margin: 12mm; } body { margin: 0; } } body { background:#fff; margin:16px; }</style>
      </head><body>${hdr}${bodyInner}<script>window.onload=function(){setTimeout(function(){window.print();},250);};<\/script></body></html>`);
    win.document.close();
    return true;
  }

  Object.assign(QC, {
    sanitizeHeaderAddresses,
    utf8ToBase64,
    encodeMimeHeader,
    buildReport,
    buildEMLString,
    canWebShareEML,
    printReport
  });

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = QC;
  }
})(typeof window !== 'undefined' ? window : globalThis);
