# Salah Kirim: rencana pengerjaan

Spec: `docs/superpowers/specs/2026-12-23-salah-kirim-design.md`. Mockup disetujui Felix 2026-12-23.
Dikerjakan langsung di satu sesi, branch `feat/salah-kirim` (dari main 387989c). Tidak ada push, PR, atau deploy sebelum Felix meminta.

**Tujuan:** mencatat buku yang salah terkirim tanpa mengubah total SO induk, dengan stok, modal, dan uang yang benar.

**Cara kerja:** satu modul murni menghasilkan *rencana* (baris SO induk, SO baru, tagihan). Jendela menampilkan rencana itu dan modul Firestore menulis rencana yang sama, jadi yang dilihat selalu sama dengan yang dicatat.

## Aturan yang berlaku di semua langkah

- Uang dalam sen NT$. `totalPrice` SO induk tidak pernah berubah.
- Jurnal lama tidak disentuh. Tiap perubahan isi SO induk membuat satu jurnal `sales_order_wrong_ship` bertanggal hari ini, sebesar selisih isi sebelum dan sesudah.
- Baris yang tidak keluar dari SO ini memakai `markedTertinggal` (sudah disaring di kemas, kirim, stok, laporan) ditambah `sentVia` atau `chargeOnly`. Tidak pernah `markedRefund`.
- `-SK` disimpan berstatus `shipped`, tampil di Pending. `-KU` dan `-SK` memakai `paymentMethod: 'Transfer'`, `paymentStatus: 'paid'`, total 0, sehingga tidak masuk Piutang atau iOPEN.
- Teks layar mengikuti mockup. Tidak ada rekomendasi buku.

## Keputusan teknis di luar spec

| Hal | Keputusan |
|---|---|
| SO sudah Selesai | `completedItems` menyimpan isi waktu Selesai. Laporan nilai stok memakai itu ditambah `stockMoves` di jurnal koreksi, supaya tetap sama dengan buku besar |
| Selesai lalu dikoreksi | Kembali ke Dikirim ditolak sampai Salah Kirim dibatalkan |
| Beberapa kejadian di satu SO | `wrongShip` = yang terakhir, sebelumnya di `wrongShipHistory`. Hanya yang terakhir bisa diganti atau dibatalkan |
| Beberapa buku dicatat seharga Buku A | Selisihnya dibagi ke harga tiap buku, bukan baris "Penyesuaian harga", supaya subtotal selalu sama dengan jumlah barisnya |
| "Uangnya sudah masuk" dan "Kembalikan" | Sesudah simpan, jendela uangnya langsung terbuka (kas, tanggal, jumlah) |
| Induk dari Shopee | `-KU` dan `-BL` menjadi order langsung, karena telepon dan alamatnya harus diisi |
| Salah kirim pada `-KU` | Bisa gift atau return. Dibeli tidak bisa, karena harganya ada di SO induk |
| Komisi partner | Ditulis kecil di `ownedItems`, supaya mudah digabung dengan branch perbaikan komisi `claude/lucid-grothendieck-6f43b0` |

## Data (`src/types.ts`)

- Item: `sentVia?: string`, `fromWrongShip?: boolean`, `replaces?: string`, `chargeOnly?: boolean`
- SO: `wrongShip?`, `wrongShipHistory?`, `wrongShipOf?: { id, code, role }`, `discountNote?`, `separateCents?`, `extraBills?`, `completedItems?`, `returnShipping?`

## Langkah

### 1. Logika murni
- [ ] `src/lib/wrong-ship.ts`: `planWrongShip`, `planBuyAgain`, `moveBetween`, `moveLines`, `changeBlock`, `cancelBlock`, `billLines`, `returnBlock`, `freeCode`, `reportItems`, label
- [ ] `scripts/test-wrong-ship.ts`: semua pilihan × lebih mahal, sama, lebih murah × Dikirim, Selesai. Tiap kasus: total induk tetap, jurnal seimbang, batal mengembalikan nol

### 2. Penulisan Firestore
- [ ] `src/lib/wrong-ship-posting.ts`: `saveWrongShip`, `changeWrongShip`, `cancelWrongShip`, `createBuyAgain`, `saveReturnResi`, `receiveExtra`, `refundExtra`, `undoMoney`, `billToDiscount`
- [ ] `db-helpers.ts`: Selesai membaca saldo 1202 utuh dan memindahkan uang selisih dari 2110 ke 4100; penjagaan waktu status dibalik
- [ ] `perpetual-inventory.ts`: `completedItems` dan `stockMoves`
- [ ] `scripts/emulator/test-wrong-ship.ts`: tiap pilihan, Dikirim dan Selesai, lalu Batalkan

### 3. Layar
- [ ] `sales-queue.ts`, `sales-row-view.ts`, `order-detail.ts`: grup Menunggu resi return, label, tombol
- [ ] `WrongShipWindow.tsx`, `WrongShipSmall.tsx`, `WrongShipPanel.tsx`, dipasang di desktop dan HP
- [ ] Form order: Bayar `-KU` terkunci
- [ ] Penerimaan Transfer: baris Tambahan bayar

### 4. Penyesuaian
- [ ] Ongkir, perlengkapan, komisi, laporan, pembeli tidak ambil, iOPEN, LINE, checklist, stok barang rusak

### 5. Pemeriksaan
- [ ] Semua `scripts/test-*.ts`, `npm run lint`, `npm run build`, tes emulator, lalu tiap jendela dibuka di aplikasi dengan data contoh
