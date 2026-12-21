// Unduhan Excel dan cetak PDF dari Stok & Value. Selalu berisi semua baris, bukan hanya yang tampil di layar.
import { loadXLSX } from './lazy-libs';

export interface Sheet { title: string; file: string; head: string[]; rows: (string | number)[][] }

export const saveExcel = async ({ title, file, head, rows }: Sheet): Promise<void> => {
  const XLSX = await loadXLSX();
  const ws = XLSX.utils.aoa_to_sheet([head, ...rows]);
  ws['!cols'] = head.map((h, i) => ({ wch: Math.min(60, Math.max(h.length, ...rows.slice(0, 500).map((r) => String(r[i] ?? '').length)) + 2) }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, title.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31));
  XLSX.writeFile(wb, `${file}.xlsx`);
};

const esc = (v: string | number) => String(v).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** Dicetak dari bingkai tersembunyi, karena halaman aplikasi sendiri hanya tercetak satu layar. */
export const printSheet = ({ title, file, head, rows }: Sheet): void => {
  const frame = document.createElement('iframe');
  frame.style.cssText = 'position:fixed;width:0;height:0;border:0';
  document.body.appendChild(frame);
  const doc = frame.contentDocument!, win = frame.contentWindow!;
  const cell = (tag: 'th' | 'td', v: string | number) => `<${tag}${typeof v === 'number' ? ' class="n"' : ''}>${esc(typeof v === 'number' ? v.toLocaleString('en-US') : v)}</${tag}>`;
  doc.open();
  doc.write(`<!doctype html><html lang="id"><head><meta charset="utf-8"><title>${esc(file)}</title><style>
@page{size:A4;margin:14mm 12mm}body{font:10px/1.4 Inter,system-ui,sans-serif;color:#111}h1{margin:0 0 10px;font-size:16px}
table{width:100%;border-collapse:collapse}th,td{padding:4px 6px;border-bottom:1px solid #ddd;text-align:left;vertical-align:top}thead{display:table-header-group}tr{break-inside:avoid}.n{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}
</style></head><body><h1>${esc(title)}</h1><table><thead><tr>${head.map((h, i) => `<th${typeof rows[0]?.[i] === 'number' ? ' class="n"' : ''}>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((v) => cell('td', v)).join('')}</tr>`).join('')}</tbody></table></body></html>`);
  doc.close();
  win.addEventListener('afterprint', () => setTimeout(() => frame.remove(), 500));
  setTimeout(() => { win.focus(); win.print(); }, 100);
};

/** Beberapa lembar dalam satu file Excel (menu Laporan) */
export const saveBook = async (file: string, sheets: Omit<Sheet, 'file'>[]): Promise<void> => {
  const XLSX = await loadXLSX();
  const wb = XLSX.utils.book_new();
  const used = new Set<string>();
  for (const { title, head, rows } of sheets) {
    const ws = XLSX.utils.aoa_to_sheet([head, ...rows]);
    ws['!cols'] = head.map((h, i) => ({ wch: Math.min(60, Math.max(h.length, ...rows.slice(0, 500).map((r) => String(r[i] ?? '').length)) + 2) }));
    let name = title.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31), n = 2;
    while (used.has(name)) name = `${title.slice(0, 28)} ${n++}`;
    used.add(name);
    XLSX.utils.book_append_sheet(wb, ws, name);
  }
  XLSX.writeFile(wb, `${file}.xlsx`);
};
