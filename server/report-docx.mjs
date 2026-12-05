// Word (.docx) output for the Reports tab. With no uploaded format the report uses the Nyati default (navy and teal, the
// logo when the browser sends one). With an uploaded format, its {{placeholders}} are filled and the report body goes where
// {{report_body}} is (or at the end of the document when the format has no such marker); the format keeps its own
// letterhead, header, footer and page set-up.
import JSZip from 'jszip';
import { openDocx, fillDocx, xmlEncode } from './docx.mjs';

const NAVY = '023B77', TEAL = '039583', ZEBRA = 'F1F5F9', LINE = 'C9D3DE', MUTED = '5B6676';
export const TEMPLATE_FIELDS = {
  report_title: 'Report title', report_subtitle: 'Subtitle', view: 'Company or project the report covers', period: 'Reporting period',
  generated_on: 'Date and time it was generated', generated_by: 'Who generated it', record_count: 'Number of records', report_body: 'Where the report itself goes (summary, tables)',
};
const BODY_MARK = 'ZZREPORTBODYZZ';

const t = (text) => `<w:t xml:space="preserve">${xmlEncode(text).replace(/\r?\n/g, '</w:t><w:br/><w:t xml:space="preserve">')}</w:t>`;
const run = (text, o = {}) => `<w:r><w:rPr>${o.bold ? '<w:b/>' : ''}${o.color ? `<w:color w:val="${o.color}"/>` : ''}${o.size ? `<w:sz w:val="${o.size}"/><w:szCs w:val="${o.size}"/>` : ''}</w:rPr>${t(text)}</w:r>`;
const para = (text, o = {}) => `<w:p><w:pPr>${o.keep ? '<w:keepNext/>' : ''}<w:spacing w:before="${o.before ?? 0}" w:after="${o.after ?? 100}"/>${o.border ? `<w:pBdr><w:bottom w:val="single" w:sz="8" w:space="2" w:color="${o.border}"/></w:pBdr>` : ''}${o.align ? `<w:jc w:val="${o.align}"/>` : ''}</w:pPr>${text ? run(text, o) : ''}</w:p>`;

function table(head, rows, width) {
  const n = head.length || 1, w = Math.floor(width / n);
  const cell = (text, o = {}) => `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/>${o.fill ? `<w:shd w:val="clear" w:color="auto" w:fill="${o.fill}"/>` : ''}</w:tcPr>${para(String(text ?? ''), { after: 0, size: 17, bold: o.bold, color: o.color })}</w:tc>`;
  const borders = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((b) => `<w:${b} w:val="single" w:sz="4" w:space="0" w:color="${LINE}"/>`).join('');
  return `<w:tbl><w:tblPr><w:tblW w:w="${width}" w:type="dxa"/><w:tblBorders>${borders}</w:tblBorders><w:tblCellMar><w:top w:w="40" w:type="dxa"/><w:left w:w="80" w:type="dxa"/><w:bottom w:w="40" w:type="dxa"/><w:right w:w="80" w:type="dxa"/></w:tblCellMar></w:tblPr>`
    + `<w:tr><w:trPr><w:tblHeader/></w:trPr>${head.map((h) => cell(h, { fill: NAVY, color: 'FFFFFF', bold: true })).join('')}</w:tr>`
    + rows.map((r, i) => `<w:tr><w:trPr><w:cantSplit/></w:trPr>${head.map((_, c) => cell(r[c], { fill: i % 2 ? ZEBRA : null })).join('')}</w:tr>`).join('')
    + `</w:tbl>${para('', { after: 120 })}`;
}

/** The report's own content: sections of paragraphs and tables. */
function bodyXml(report, width) {
  const out = [];
  for (const s of report.sections || []) {
    if (s.heading) out.push(para(s.heading, { bold: true, size: 24, color: NAVY, before: 200, after: 80, border: TEAL, keep: true }));
    for (const p of s.paragraphs || []) out.push(para(p, { size: 19 }));
    if (s.table && s.table.head && s.table.head.length) out.push(table(s.table.head, s.table.rows || [], width));
  }
  return out.join('');
}

const fieldValues = (r) => ({
  report_title: r.title, report_subtitle: r.subtitle || '', view: r.view || '', period: r.period || '', generated_on: r.generated_on || '', generated_by: r.generated_by || '',
  record_count: String(r.record_count ?? ''),
});

/** The Nyati default format. `logo` is a PNG (Buffer) or null. */
export async function defaultReportDocx(report, logo) {
  const landscape = (report.wide ?? false);
  const pageW = landscape ? 16838 : 11906, pageH = landscape ? 11906 : 16838, margin = 1000, width = pageW - 2 * margin;
  const v = fieldValues(report);
  const logoXml = logo ? `<w:p><w:pPr><w:spacing w:after="80"/></w:pPr><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="1440000" cy="${Math.round(1440000 * (report.logo_ratio || 0.4))}"/><wp:docPr id="1" name="Nyati logo"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="1" name="logo.png"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rIdLogo"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="1440000" cy="${Math.round(1440000 * (report.logo_ratio || 0.4))}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>` : '';
  const head = logoXml
    + para(v.report_title, { bold: true, size: 36, color: NAVY, after: 40 })
    + (v.report_subtitle ? para(v.report_subtitle, { size: 21, color: TEAL, after: 40 }) : '')
    + para([v.view, v.period && 'Period: ' + v.period, `${v.record_count} records`, `Generated ${v.generated_on}${v.generated_by ? ' by ' + v.generated_by : ''}`].filter(Boolean).join('  ·  '), { size: 17, color: MUTED, after: 160, border: NAVY });
  const footer = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:ftr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">${para('Nyati Compliance Tracker  ·  ' + v.report_title + '  ·  operational summary, not legal advice', { size: 15, color: MUTED, align: 'center', after: 0 })}</w:ftr>`;
  const zip = new JSZip();
  zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/></Types>');
  zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  zip.file('word/_rels/document.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rIdFtr" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>${logo ? '<Relationship Id="rIdLogo" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/logo.png"/>' : ''}</Relationships>`);
  zip.file('word/styles.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Mangal"/><w:sz w:val="20"/><w:szCs w:val="20"/><w:lang w:val="en-IN"/></w:rPr></w:rPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style></w:styles>');
  zip.file('word/footer1.xml', footer);
  if (logo) zip.file('word/media/logo.png', logo);
  zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><w:body>${head}${bodyXml(report, width)}<w:sectPr><w:footerReference w:type="default" r:id="rIdFtr"/><w:pgSz w:w="${pageW}" w:h="${pageH}"${landscape ? ' w:orient="landscape"' : ''}/><w:pgMar w:top="900" w:right="${margin}" w:bottom="900" w:left="${margin}" w:header="500" w:footer="400" w:gutter="0"/></w:sectPr></w:body></w:document>`);
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

/** Fill an uploaded format. */
export async function templateReportDocx(template, report) {
  const v = fieldValues(report);
  const filled = await fillDocx(template, (k) => (k === 'report_body' ? BODY_MARK : Object.hasOwn(v, k) ? v[k] : null));
  const zip = await openDocx(filled);
  let xml = await zip.file('word/document.xml').async('string');
  // Usable width: the page width less its margins, read from the format's own page set-up.
  const pg = /<w:pgSz[^>]*w:w="(\d+)"/.exec(xml), ml = /<w:pgMar[^>]*w:left="(\d+)"/.exec(xml), mr = /<w:pgMar[^>]*w:right="(\d+)"/.exec(xml);
  const width = Math.max(4000, (pg ? +pg[1] : 11906) - (ml ? +ml[1] : 1440) - (mr ? +mr[1] : 1440));
  const body = bodyXml(report, width);
  const paraWithMark = new RegExp(`<w:p(?:\\s[^>]*)?>(?:(?!<w:p[\\s>]).)*?${BODY_MARK}[\\s\\S]*?</w:p>`, 's');
  if (xml.includes(BODY_MARK)) xml = xml.replace(paraWithMark, () => body).split(BODY_MARK).join('');
  else xml = xml.replace(/(<w:sectPr[\s\S]*?<\/w:sectPr>\s*<\/w:body>)/, `${body}$1`);
  zip.file('word/document.xml', xml);
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}
