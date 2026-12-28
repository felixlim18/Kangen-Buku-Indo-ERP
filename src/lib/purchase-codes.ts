// Nomor PO yang tampil di layar. Tanpa Firestore, supaya server (src/server/duet-read.ts) memakai aturan yang sama.

/**
 * Recalculates and sanitizes all PO numbers on every load, converting legacy/invalid numbers dynamically.
 * Guaranteed stable and deterministic as it relies on timestamps/IDs.
 */
export function sanitizePurchaseOrders(rawList: any[]): any[] {
  const getPoDateStr = (po: any): string => {
    let dateObj: Date;
    if (po.purchaseDate && po.purchaseDate.seconds) {
      dateObj = new Date(po.purchaseDate.seconds * 1000);
    } else if (po.createdAt && po.createdAt.seconds) {
      dateObj = new Date(po.createdAt.seconds * 1000);
    } else {
      dateObj = new Date();
    }
    const yy = String(dateObj.getFullYear()).slice(-2);
    const mm = String(dateObj.getMonth() + 1).padStart(2, '0');
    const dd = String(dateObj.getDate()).padStart(2, '0');
    return `${yy}${mm}${dd}`;
  };

  // Sort list oldest first to determine deterministic order of legacy entries
  const sortedRaw = [...rawList].sort((a, b) => {
    const timeA = a.purchaseDate?.seconds || a.createdAt?.seconds || 0;
    const timeB = b.purchaseDate?.seconds || b.createdAt?.seconds || 0;
    if (timeA !== timeB) return timeA - timeB;
    return a.id.localeCompare(b.id);
  });

  // Group by YYMMDD
  const dateGroups: Record<string, any[]> = {};
  sortedRaw.forEach(po => {
    const dateStr = getPoDateStr(po);
    if (!dateGroups[dateStr]) dateGroups[dateStr] = [];
    dateGroups[dateStr].push(po);
  });

  // For each group, assign or resolve PO numbers
  const finalMap: Record<string, string> = {};

  Object.entries(dateGroups).forEach(([dateStr, group]) => {
    // 1. Identify already valid system PO codes (POYYMMDDXX) and their sequences
    const reservedSequences = new Set<number>();
    const needsGeneration: any[] = [];

    group.forEach(po => {
      const code = po.purchaseCode;
      const match = code ? /^PO(\d{6})(\d{2,})$/.exec(code) : null;
      if (match && match[1] === dateStr) {
        const seq = parseInt(match[2], 10);
        reservedSequences.add(seq);
        finalMap[po.id] = code;
      } else {
        needsGeneration.push(po);
      }
    });

    // 2. Assign sequence numbers to entries that need generation
    let nextSeq = 1;
    needsGeneration.forEach(po => {
      while (reservedSequences.has(nextSeq)) {
        nextSeq++;
      }
      const seqStr = String(nextSeq).padStart(2, '0');
      const generatedCode = `PO${dateStr}${seqStr}`;
      finalMap[po.id] = generatedCode;
      reservedSequences.add(nextSeq);
    });
  });

  // Map back to original list preserving original order
  return rawList.map(po => ({
    ...po,
    purchaseCode: finalMap[po.id] || po.purchaseCode
  }));
}
