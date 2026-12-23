// Laporan keuangan jadi PDF A4: ditulis sebagai teks, jadi tajam dan bisa disalin. Isinya sama dengan yang di layar.
import type { Report, Span } from './accounting';
import { loadJsPDF } from './lazy-libs';
import { brandLines, getStoredBranding } from './use-settings';

/** Huruf bawaan PDF tidak punya tanda minus panjang */
const plain = (s: string) => s.replace(/−/g, '-').replace(/–/g, '-');
const amount = (cents: number) => { const v = Math.round(Math.abs(cents) / 100).toLocaleString('en-US'); return cents < 0 && v !== '0' ? `(${v})` : v === '0' ? '-' : v; };

export async function reportPdf(title: string, period: string, columns: [string, string], report: Report, prev: Span, file: string): Promise<void> {
  const JsPDF = await loadJsPDF(), pdf = new JsPDF({ unit: 'mm', format: 'a4' }), brand = getStoredBranding(), L = 18, R = 192, COL = [138, 166, R];
  let y = 20;
  const text = (s: string, x: number, o: { size?: number; bold?: boolean; right?: boolean; soft?: boolean } = {}) => {
    pdf.setFont('helvetica', o.bold ? 'bold' : 'normal'); pdf.setFontSize(o.size || 10); pdf.setTextColor(o.soft ? 95 : 15); pdf.text(plain(s), x, y, o.right ? { align: 'right' } : undefined);
  };
  const room = (h: number) => { if (y + h > 282) { pdf.addPage(); y = 20; } };
  const cells = (a: string, b: string, d: string, bold = false) => [a, b, d].forEach((v, i) => text(v, COL[i], { right: true, bold, soft: i > 0 && !bold }));
  text(brand.namaUsaha || 'KangenBukuIndo', L, { size: 14, bold: true }); y += 5;
  for (const l of brandLines(brand)) { text(l, L, { size: 9, soft: true }); y += 4; }
  y += 5; text(title, L, { size: 16, bold: true }); y += 5.5; text(`${period}. Dalam NT$.`, L, { size: 9.5, soft: true }); y += 9;
  for (const s of report.sections) {
    room(14 + s.rows.length * 6);
    text(s.title, L, { size: 11, bold: true });
    pdf.setFont('helvetica', 'normal'); [columns[0], columns[1], 'Selisih'].forEach((v, i) => text(v, COL[i], { size: 9, right: true, soft: true }));
    y += 2; pdf.setDrawColor(200); pdf.line(L, y, R, y); y += 5;
    for (const r of s.rows) { room(8); text(r.t, L + 2); cells(r.missA ? 'Belum dicatat' : amount(r.a), r.missB ? 'Belum dicatat' : amount(r.b), r.missA || r.missB ? '' : amount(r.a - r.b)); y += 6; }
    for (const t of s.sums) { room(9); pdf.line(L, y - 4, R, y - 4); y += 0.5; text(t.t, L, { bold: true }); cells(amount(t.a), amount(t.b), amount(t.a - t.b), true); y += 7; }
    y += 4;
  }
  if (report.note) { room(14); pdf.setFont('helvetica', 'normal'); pdf.setFontSize(9); for (const l of pdf.splitTextToSize(plain(`Catatan: ${report.note}`), R - L) as string[]) { text(l, L, { size: 9, soft: true }); y += 4.5; } }
  pdf.setProperties({ title: `${title} ${prev ? period : ''}` });
  pdf.save(file);
}
