// Bingkai desktop untuk jendela Invoice dan Import Excel Sales Orders. Isi faktur dan aturan impor tetap dari SalesTab.
import React from 'react';
import { createPortal } from 'react-dom';
import { Download, FileSpreadsheet, Printer, Upload, X } from 'lucide-react';
import { ActionWindow } from './ActionWindow';
import './SmallWindows.css';

/** Jendela invoice: kepala dengan Simpan PDF, Cetak, dan tutup; faktur putih di atas latar krem. Esc ditangani SalesTab. */
export const InvoiceFrame: React.FC<{
  code: string;
  onPdf: () => void;
  onPrint: () => void;
  onClose: () => void;
  children: React.ReactNode;
}> = ({ code, onPdf, onPrint, onClose, children }) => createPortal(
  <div
    className="kbi-sd-theme kbi-sd-scrim kbi-sd-inv-scrim"
    onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
  >
    <section className="kbi-sd-act kbi-sd-inv" role="dialog" aria-modal="true" aria-labelledby="kbi-sd-inv-title" style={{ width: 760 }}>
      <div className="kbi-sd-act__head kbi-sd-inv__head no-print-section">
        <h2 id="kbi-sd-inv-title">Invoice {code}</h2>
        <div className="kbi-sd-inv__tools">
          <button type="button" className="kbi-sd-btn" onClick={onPdf}><Download size={15} /> Simpan PDF</button>
          <button type="button" className="kbi-sd-btn kbi-sd-btn--solid" onClick={onPrint}><Printer size={15} /> Cetak</button>
          <button type="button" className="kbi-sd-btn kbi-sd-btn--icon kbi-sd-ship__x" aria-label="Tutup" onClick={onClose}><X size={18} /></button>
        </div>
      </div>
      <div className="kbi-sd-inv__scroll">
        <div className="kbi-sd-inv__paper">{children}</div>
      </div>
    </section>
  </div>,
  document.body,
);

/** Jendela Import Excel: unduh template, pilih atau tarik file, lalu Import. */
export const ImportWindow: React.FC<{
  fileName: string | null;
  onTemplate: () => void;
  onPick: () => void;
  onImport: () => void;
  onClose: () => void;
  /** File yang dilepas di kotak putus-putus */
  onDropFile?: (file: File) => void;
}> = ({ fileName, onTemplate, onPick, onImport, onClose, onDropFile }) => {
  const [over, setOver] = React.useState(false);
  const [badFile, setBadFile] = React.useState(false);
  return (
    <ActionWindow
      tone="blue"
      icon={<Upload size={19} />}
      title="Import orderan dari Excel"
      sub="Tambah banyak order sekaligus dari file .xlsx, .xls, atau .csv."
      width={520}
      onClose={onClose}
      foot={<>
        <button type="button" className="kbi-sd-btn" onClick={onClose}>Batal</button>
        <button type="button" className="kbi-sd-btn kbi-sd-btn--solid" onClick={onImport} disabled={!fileName}>Import</button>
      </>}
    >
      <div className="kbi-sd-imp__step">
        <span className="kbi-sd-imp__n">1</span>
        <div className="kbi-sd-imp__text">
          <b>Unduh template</b>
          <span>Tab Marketplace, Direct, Reseller</span>
        </div>
        <button type="button" className="kbi-sd-btn" onClick={onTemplate}><FileSpreadsheet size={15} /> Unduh</button>
      </div>
      <div className="kbi-sd-imp__step kbi-sd-imp__step--col">
        <div className="kbi-sd-imp__row">
          <span className="kbi-sd-imp__n">2</span>
          <div className="kbi-sd-imp__text"><b>Pilih file yang sudah diisi</b></div>
        </div>
        <div
          className="kbi-sd-imp__drop"
          data-over={over || undefined}
          data-filled={fileName ? '' : undefined}
          role="button"
          tabIndex={0}
          onClick={onPick}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick(); } }}
          onDragOver={(e) => { e.preventDefault(); setOver(true); }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setOver(false);
            const f = e.dataTransfer.files?.[0];
            if (!f) return;
            if (/\.(xlsx|xls|csv)$/i.test(f.name)) { setBadFile(false); onDropFile?.(f); } else setBadFile(true);
          }}
        >
          <FileSpreadsheet size={26} aria-hidden="true" />
          <span>Tarik file .xlsx, .xls, atau .csv ke sini, atau <u>pilih file</u></span>
          {fileName && <b className="kbi-sd-imp__file">{fileName}</b>}
          {badFile && <span className="kbi-sd-imp__bad">Hanya file .xlsx, .xls, atau .csv</span>}
        </div>
      </div>
    </ActionWindow>
  );
};
