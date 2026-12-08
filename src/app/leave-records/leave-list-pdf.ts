/**
 * The leave list as a landscape PDF report — every row the filters match,
 * not only the page on screen. Same header and colours as the single leave
 * document (leave-view/leave-pdf.ts). jsPDF is imported on demand.
 */

export interface LeaveListPdfModel {
  title: string;
  subtitle: string;            // what is in it: scope, filters
  generatedBy: string;
  head: string[];
  body: string[][];
  /** index of the Status column, coloured per value */
  statusCol: number;
  /** "Approved 12 · Pending 3 …" line under the header */
  summary: string;
}

type RGB = [number, number, number];
const TEAL: RGB = [19, 130, 113];
const DARK: RGB = [27, 42, 56];
const INK: RGB = [15, 23, 42];
const MUTED: RGB = [100, 116, 139];
const LINE: RGB = [226, 232, 240];
const SOFT: RGB = [248, 250, 252];

function statusColour(v: string): RGB {
  const s = v.toLowerCase();
  return s.startsWith('approved') ? [22, 163, 74] : s.startsWith('rejected') ? [220, 38, 38]
    : s.startsWith('cancel') ? MUTED : [217, 119, 6];
}

async function logoDataUrl(): Promise<string> {
  try {
    const r = await fetch('assets/images/Logo_LoginScreen.png');
    const b = await r.blob();
    return await new Promise<string>(res => {
      const fr = new FileReader();
      fr.onload = () => res(fr.result as string);
      fr.readAsDataURL(b);
    });
  } catch { return ''; }
}

export async function buildLeaveListPdf(m: LeaveListPdfModel): Promise<import('jspdf').jsPDF> {
  const [{ jsPDF }, autoTableMod, logo] = await Promise.all([import('jspdf'), import('jspdf-autotable'), logoDataUrl()]);
  const autoTable = autoTableMod.default;

  const pdf = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const pW = 297, pH = 210, margin = 10;

  // header (first page)
  pdf.setFillColor(...DARK); pdf.rect(0, 0, pW, 24, 'F');
  pdf.setFillColor(...TEAL); pdf.rect(0, 22.5, pW, 1.5, 'F');
  if (logo) { try { pdf.addImage(logo, 'PNG', margin, 4, 15, 13); } catch { /* no logo */ } }
  pdf.setFont('helvetica', 'bold'); pdf.setFontSize(11); pdf.setTextColor(255, 255, 255);
  pdf.text('AL ADRAK TRADING AND CONTRACTING LLC', margin + 19, 10);
  pdf.setFont('helvetica', 'normal'); pdf.setFontSize(8.5); pdf.setTextColor(165, 212, 206);
  pdf.text(m.title.toUpperCase(), margin + 19, 16);
  pdf.setFontSize(8); pdf.setTextColor(180, 220, 215);
  pdf.text(`${m.body.length} ${m.body.length === 1 ? 'record' : 'records'}`, pW - margin, 10, { align: 'right' });

  pdf.setFont('helvetica', 'normal'); pdf.setFontSize(8.5); pdf.setTextColor(...MUTED);
  pdf.text(m.subtitle, margin, 30);
  if (m.summary) { pdf.setFont('helvetica', 'bold'); pdf.setTextColor(...INK); pdf.text(m.summary, pW - margin, 30, { align: 'right' }); }

  autoTable(pdf, {
    startY: 34,
    margin: { left: margin, right: margin, bottom: 16, top: 14 },
    head: [m.head],
    body: m.body.length ? m.body : [[{ content: 'No records match these filters.', colSpan: m.head.length } as any]],
    styles: { font: 'helvetica', fontSize: 7.6, cellPadding: 1.8, textColor: INK, lineColor: LINE, lineWidth: 0.15, valign: 'top', overflow: 'linebreak' },
    headStyles: { fillColor: DARK, textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 7.4 },
    alternateRowStyles: { fillColor: SOFT },
    didParseCell: d => {
      if (d.section === 'body' && d.column.index === m.statusCol && typeof d.cell.raw === 'string') {
        d.cell.styles.fontStyle = 'bold';
        d.cell.styles.textColor = statusColour(d.cell.raw);
      }
    }
  });

  // footer + page numbers
  const total = pdf.getNumberOfPages();
  const stamp = `Generated ${new Date().toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}${m.generatedBy ? ' by ' + m.generatedBy : ''}`;
  for (let p = 1; p <= total; p++) {
    pdf.setPage(p);
    pdf.setDrawColor(...LINE); pdf.setLineWidth(0.2); pdf.line(margin, pH - 10, pW - margin, pH - 10);
    pdf.setFont('helvetica', 'normal'); pdf.setFontSize(7); pdf.setTextColor(...MUTED);
    pdf.text(m.title, margin, pH - 6);
    pdf.text(stamp, pW / 2, pH - 6, { align: 'center' });
    pdf.text(`Page ${p} of ${total}`, pW - margin, pH - 6, { align: 'right' });
  }
  return pdf;
}
