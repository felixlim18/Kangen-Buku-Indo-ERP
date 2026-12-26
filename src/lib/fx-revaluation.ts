// Hitungan revaluasi kurs saat tutup periode. Murni, tanpa Firestore.
import { dateOf } from './bank-kas';

/**
 * Pos moneter dalam Rupiah yang direvaluasi saat tutup periode (IAS 21): kas Rupiah dan utang dalam Rupiah.
 * Persediaan, freight, biaya dibayar dimuka, modal, pendapatan & beban adalah pos non-moneter / sudah terealisasi
 * dan tetap memakai kurs historis.
 */
export const FX_MONETARY_ACCOUNT_CODES = ['1102', '2100'];

/** Penyesuaian tiap akun di akhir bulan `periodId` (YYYY-MM), dari semua jurnal sampai bulan itu */
export function calculateFxRevaluations(
  journalEntries: any[],
  latestExchangeRate: number,
  periodId: string,
  monetaryCodes: string[] = FX_MONETARY_ACCOUNT_CODES
) {
  // 1. Filter entries up to the end of the period
  // We include any entries that fall in or before the closing month.
  // We EXCLUDE the current period's FX revaluation entry if it exists, to avoid circular calculations.
  const targetYearMonthVal = periodId; // "YYYY-MM"
  
  const filteredEntries = journalEntries.filter(entry => {
    const entryPeriodId = dateOf(entry.date).slice(0, 7);
    if (!entryPeriodId) return false;
    // Include if entry's month/year is <= the target periodId
    if (entryPeriodId > targetYearMonthVal) return false;
    // Exclude the current month's FX entry
    if (entry.id === `JU-FX-${periodId}`) return false;
    return true;
  });

  // 2. Compute running NT$ book balance and underlying IDR balance per account
  const accountBalances: Record<string, {
    account: string;
    accountCode: string;
    totalNTDDebit: number;
    totalNTDCredit: number;
    totalNTDFromIDRDebit: number;
    totalNTDFromIDRCredit: number;
    totalIDRDebit: number;
    totalIDRCredit: number;
    hasIdrPostings: boolean;
  }> = {};

  filteredEntries.forEach(entry => {
    if (!entry.lines) return;
    // Revaluasi sebelumnya (tutup periode / Revaluasi Kurs Bank & Kas) sudah mengubah nilai NT$ porsi Rupiah. Ikut
    // dihitung supaya penyesuaian bulan berikutnya hanya selisih baru, bukan dihitung ulang dari kurs historis (dobel).
    // Pembalik otomatis dari Bank & Kas (tanggal 1 bulan berikutnya) juga, kalau tidak penyesuaiannya terhitung dua kali.
    const isRevaluation = entry.isFxRevaluation === true || entry.refType === 'Revaluasi Kurs' || entry.refType === 'Auto-Reversal Kurs';
    entry.lines.forEach((line: any) => {
      const code = String(line.accountCode || '');
      if (!monetaryCodes.includes(code)) return;
      const accName = code;
      if (!accountBalances[accName]) {
        accountBalances[accName] = {
          account: line.account || accName,
          accountCode: line.accountCode || '',
          totalNTDDebit: 0,
          totalNTDCredit: 0,
          totalNTDFromIDRDebit: 0,
          totalNTDFromIDRCredit: 0,
          totalIDRDebit: 0,
          totalIDRCredit: 0,
          hasIdrPostings: false
        };
      }
      
      const b = accountBalances[accName];
      b.totalNTDDebit += line.debit || 0;
      b.totalNTDCredit += line.credit || 0;
      
      if (line.originalCurrency === 'IDR') {
        b.hasIdrPostings = true;
        b.totalIDRDebit += line.originalDebitIDR || 0;
        b.totalIDRCredit += line.originalCreditIDR || 0;
        b.totalNTDFromIDRDebit += line.debit || 0;
        b.totalNTDFromIDRCredit += line.credit || 0;
      } else if (isRevaluation) {
        b.totalNTDFromIDRDebit += line.debit || 0;
        b.totalNTDFromIDRCredit += line.credit || 0;
      }
    });
  });

  // 3. For all in-scope accounts (has IDR postings), calculate FX adjustment
  const adjustments: {
    account: string;
    accountCode: string;
    currentNTDCents: number;
    netIDR: number;
    revaluedNTDCents: number;
    adjustmentCents: number;
  }[] = [];

  Object.values(accountBalances).forEach(b => {
    if (!b.hasIdrPostings) return;
    
    // Net Debit in NTD cents for the entire account
    const currentNTDCents = b.totalNTDDebit - b.totalNTDCredit;
    // Net Debit in NTD cents for the IDR portion
    const netNTDFromIDRCents = b.totalNTDFromIDRDebit - b.totalNTDFromIDRCredit;
    // Net Debit in IDR
    const netIDR = b.totalIDRDebit - b.totalIDRCredit;
    // Revalued IDR portion Net Debit in NTD cents
    const revaluedNTDFromIDRCents = Math.round((netIDR / latestExchangeRate) * 100);
    // Adjustment to apply to debit side (revalued IDR portion - historical recorded IDR portion)
    const adjustmentCents = revaluedNTDFromIDRCents - netNTDFromIDRCents;
    // New total balance for the entire account
    const revaluedNTDCents = currentNTDCents + adjustmentCents;
    
    if (adjustmentCents !== 0) {
      adjustments.push({
        account: b.account,
        accountCode: b.accountCode,
        currentNTDCents,
        netIDR,
        revaluedNTDCents,
        adjustmentCents
      });
    }
  });

  return adjustments;
}
