// Report files in the Nyati format: a printable page (for PDF), an Excel workbook and a Word document (made on the server,
// in the uploaded format when there is one). A report is { title, subtitle, view, period, generated_on, record_count, wide,
// sections: [{ heading, paragraphs: [], table: { head: [], rows: [[]] } }] }.
import JSZip from 'jszip';

export const NYATI = { navy: '#023b77', teal: '#039583', zebra: '#f1f5f9', line: '#c9d3de', muted: '#5b6676' };
export const LOGO_URL = '/images/nyati%20logo.avif';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const fileBase = (r) => (r.title.replace(/[^\w -]+/g, '').trim().replace(/\s+/g, '-') || 'report') + '-' + new Date().toISOString().slice(0, 10);

const CSS = `@page{size:A4 ${'{{orient}}'};margin:14mm 12mm}*{-webkit-print-color-adjust:exact;print-color-adjust:exact}
body{font-family:Calibri,Arial,Helvetica,sans-serif;color:#192230;margin:0;font-size:11px;line-height:1.4}
.hdr{display:flex;align-items:center;gap:16px;border-bottom:3px solid ${NYATI.navy};padding-bottom:10px;margin-bottom:6px}
.hdr img{height:44px}.hdr h1{font-size:20px;color:${NYATI.navy};margin:0}.hdr .sub{color:${NYATI.teal};font-size:12.5px;margin-top:2px}
.meta{color:${NYATI.muted};font-size:10.5px;margin:0 0 12px}
h2{font-size:13.5px;color:${NYATI.navy};border-bottom:1.5px solid ${NYATI.teal};padding-bottom:3px;margin:18px 0 6px;page-break-after:avoid}
p{margin:4px 0}table{border-collapse:collapse;width:100%;margin:6px 0 10px}
th{background:${NYATI.navy};color:#fff;font-weight:600;text-align:left;padding:5px 6px;border:1px solid ${NYATI.navy}}
td{padding:4px 6px;border:1px solid ${NYATI.line};vertical-align:top}tr:nth-child(even) td{background:${NYATI.zebra}}thead{display:table-header-group}tr{page-break-inside:avoid}
.foot{margin-top:18px;color:${NYATI.muted};font-size:9.5px;border-top:1px solid ${NYATI.line};padding-top:6px}`;

export function reportHtml(r) {
  const meta = [r.view, r.period && 'Period: ' + r.period, `${r.record_count} records`, `Generated ${r.generated_on}${r.generated_by ? ' by ' + r.generated_by : ''}`].filter(Boolean).map(esc).join(' &nbsp;·&nbsp; ');
  const body = (r.sections || []).map((s) => `${s.heading ? `<h2>${esc(s.heading)}</h2>` : ''}${(s.paragraphs || []).map((p) => `<p>${esc(p)}</p>`).join('')}${s.table && s.table.head.length
    ? `<table><thead><tr>${s.table.head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${s.table.rows.length ? s.table.rows.map((row) => `<tr>${s.table.head.map((_, i) => `<td>${esc(row[i]).replace(/\n/g, '<br>')}</td>`).join('')}</tr>`).join('') : `<tr><td colspan="${s.table.head.length}">None</td></tr>`}</tbody></table>` : ''}`).join('');
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(r.title)}</title><style>${CSS.replace('{{orient}}', r.wide ? 'landscape' : 'portrait')}</style></head><body>
<div class="hdr"><img src="${location.origin + LOGO_URL}" alt="Nyati"><div><h1>${esc(r.title)}</h1>${r.subtitle ? `<div class="sub">${esc(r.subtitle)}</div>` : ''}</div></div>
<p class="meta">${meta}</p>${body}<div class="foot">Nyati Compliance Tracker · operational summary generated from the compliance records; not legal advice.</div></body></html>`;
}

/** Print the report (the browser's print window offers "Save as PDF"). */
export function printReport(r) {
  const f = document.createElement('iframe'); f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;'; document.body.appendChild(f);
  f.contentDocument.open(); f.contentDocument.write(reportHtml(r)); f.contentDocument.close();
  const go = () => { f.contentWindow.focus(); f.contentWindow.print(); setTimeout(() => f.remove(), 3000); };
  const img = f.contentDocument.querySelector('img');
  if (img && !img.complete) { img.onload = img.onerror = () => setTimeout(go, 50); setTimeout(go, 2500); } else setTimeout(go, 250);
}

/* ---------- Excel (.xlsx) ---------- */
const xesc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
const colName = (i) => { let s = ''; i++; while (i) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };
// Styles: 0 normal, 1 title, 2 subtitle, 3 header, 4 cell (wrapped), 5 cell on the shaded row, 6 section heading, 7 muted note
const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<fonts count="6"><font><sz val="10"/><name val="Calibri"/></font><font><b/><sz val="16"/><color rgb="FF023B77"/><name val="Calibri"/></font><font><sz val="11"/><color rgb="FF039583"/><name val="Calibri"/></font><font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><b/><sz val="12"/><color rgb="FF023B77"/><name val="Calibri"/></font><font><i/><sz val="9"/><color rgb="FF5B6676"/><name val="Calibri"/></font></fonts>
<fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF023B77"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF1F5F9"/></patternFill></fill></fills>
<borders count="2"><border/><border><left style="thin"><color rgb="FFC9D3DE"/></left><right style="thin"><color rgb="FFC9D3DE"/></right><top style="thin"><color rgb="FFC9D3DE"/></top><bottom style="thin"><color rgb="FFC9D3DE"/></bottom></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="8"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="0" fontId="3" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf><xf numFmtId="0" fontId="0" fillId="3" borderId="1" xfId="0" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf><xf numFmtId="0" fontId="4" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="0" fontId="5" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs></styleSheet>`;

function sheetXml(rows, widths, freezeRow) {
  const cells = rows.map((r, ri) => `<row r="${ri + 1}">${r.cells.map((v, ci) => `<c r="${colName(ci)}${ri + 1}" s="${r.style}" t="inlineStr"><is><t xml:space="preserve">${xesc(v)}</t></is></c>`).join('')}</row>`).join('');
  const pane = freezeRow ? `<sheetViews><sheetView workbookViewId="0"><pane ySplit="${freezeRow}" topLeftCell="A${freezeRow + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>` : '';
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${pane}<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>${cells}</sheetData><pageSetup orientation="landscape" fitToWidth="1" fitToHeight="0"/></worksheet>`;
}

/** One sheet per section with a table; a first "Summary" sheet with the title and the section text. */
export async function reportXlsx(r) {
  const sheets = [];
  const head = [{ style: 1, cells: [r.title] }, { style: 2, cells: [r.subtitle || ''] }, { style: 7, cells: [[r.view, r.period && 'Period: ' + r.period, `${r.record_count} records`, 'Generated ' + r.generated_on].filter(Boolean).join('  ·  ')] }, { style: 0, cells: [] }];
  const summary = [...head];
  for (const s of r.sections || []) {
    if (s.table && s.table.head.length && s.inline) {
      // Small tables (the summary counts) stay on the Summary sheet.
      summary.push({ style: 6, cells: [s.heading || ''] }, ...(s.paragraphs || []).map((p) => ({ style: 0, cells: [p] })), { style: 3, cells: s.table.head },
        ...s.table.rows.map((row, i) => ({ style: i % 2 ? 5 : 4, cells: s.table.head.map((_, c) => row[c] ?? '') })), { style: 0, cells: [] });
    } else if (s.table && s.table.head.length) {
      const rows = [...head, ...(s.heading ? [{ style: 6, cells: [s.heading] }] : []), { style: 3, cells: s.table.head }, ...s.table.rows.map((row, i) => ({ style: i % 2 ? 5 : 4, cells: s.table.head.map((_, c) => row[c] ?? '') }))];
      const widths = s.table.head.map((h, c) => Math.min(60, Math.max(10, String(h).length + 2, ...s.table.rows.slice(0, 200).map((row) => Math.min(60, String(row[c] ?? '').length * 0.9)))));
      sheets.push({ name: (s.heading || 'Records').replace(/[\\/*?:[\]]/g, ' ').slice(0, 31), xml: sheetXml(rows, widths, rows.length - s.table.rows.length) });
      summary.push({ style: 6, cells: [s.heading || 'Records'] }, { style: 0, cells: [`${s.table.rows.length} rows — see the “${(s.heading || 'Records').slice(0, 31)}” sheet`] });
    } else {
      summary.push({ style: 6, cells: [s.heading || ''] }, ...(s.paragraphs || []).map((p) => ({ style: 0, cells: [p] })));
    }
  }
  sheets.unshift({ name: 'Summary', xml: sheetXml(summary, [60, 14], 0) });
  const seen = new Set(); for (const s of sheets) { let n = s.name, i = 2; while (seen.has(n.toLowerCase())) n = s.name.slice(0, 28) + ' ' + i++; s.name = n; seen.add(n.toLowerCase()); }
  const zip = new JSZip();
  zip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`);
  zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>');
  zip.file('xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((s, i) => `<sheet name="${xesc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`);
  zip.file('xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`);
  zip.file('xl/styles.xml', STYLES);
  sheets.forEach((s, i) => zip.file(`xl/worksheets/sheet${i + 1}.xml`, s.xml));
  return zip.generateAsync({ type: 'blob', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

/** The logo as a PNG data URL (the stored logo is AVIF, which Word cannot show). Null if the browser cannot draw it. */
export function logoPng() {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const scale = Math.min(1, 600 / img.naturalWidth), c = document.createElement('canvas');
        c.width = Math.round(img.naturalWidth * scale); c.height = Math.round(img.naturalHeight * scale);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        resolve({ data: c.toDataURL('image/png'), ratio: c.height / c.width });
      } catch { resolve(null); }
    };
    img.onerror = () => resolve(null);
    img.src = LOGO_URL;
  });
}

export function saveBlob(name, blob) {
  const url = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** Word file from the server: the uploaded format if there is one, otherwise the Nyati default. */
export async function reportDocx(r, { useDefault = false } = {}) {
  const logo = await logoPng();
  const res = await fetch('/api/reports/docx', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...r, use_default: useDefault, logo_png: logo && logo.data, logo_ratio: logo && logo.ratio }) });
  if (res.status === 401) { location.href = '/login.html'; return; }
  if (!res.ok) { const j = await res.json().catch(() => ({})); throw new Error(j.error || 'Could not make the Word file.'); }
  saveBlob(fileBase(r) + '.docx', await res.blob());
}
