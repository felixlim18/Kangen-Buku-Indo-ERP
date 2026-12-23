# Salah Kirim di Sales Orders

Tanggal: 2026-12-23
Status: alur disetujui Felix lewat diskusi. Mockup: https://claude.ai/artifact/JtM8SpZ3S7nqLvR6iXHsMu. Belum ada kode.
Dasar kode: main 387989c, yang sudah berisi PR 16 (aturan baru ongkir, perlengkapan, dan komisi partner).

Contoh yang dipakai di seluruh dokumen: SO `#S261223001`, pembeli membayar NT$ 300 untuk **Buku A** (modal 120), tetapi yang terkirim **Buku B** (modal 100). Ongkir kirim ulang 60.

## 1. Masalah

Kalau buku yang terkirim salah, sekarang tidak ada cara mencatatnya. Stok A dan B sama-sama salah, buku pengganti harus dibuatkan order manual, dan tidak terlihat hubungannya dengan order pertama.

## 2. Aturan utama

1. **Total SO induk tidak pernah berubah.** Angkanya harus tetap cocok dengan uang yang diterima, Piutang, COD, dan pencairan platform.
2. SO induk tidak diubah menjadi GIFT, karena penjualan NT$ 300 akan hilang. SO induk tetap penjualan biasa, hanya diberi label.
3. Buku yang benar-benar terkirim wajib dipilih. Tanpa itu stok A dan B tetap salah.
4. Satu buku hanya memotong stok dan modal satu kali, di SO tempat buku itu benar-benar keluar.

## 3. Jendela Salah Kirim

Tombolnya ada di menu baris dan panel samping SO **Dikirim** dan **Selesai**, desktop dan HP.

1. **Seharusnya dikirim**: centang buku dari isi SO, jumlahnya bisa diatur.
2. **Yang terkirim**: kolomnya kosong dan Felix mengetik judulnya sendiri. **Tidak ada rekomendasi buku**; hasil dari katalog baru muncul setelah ada yang diketik. Boleh lebih dari satu judul, jumlahnya bisa diatur. Tombol simpan mati sampai ada buku yang dipilih.
3. **Buku yang terkirim diapakan?** Jadikan gift, Minta dikembalikan, atau Dibeli pembeli.
4. Kolom **Setelah disimpan** menunjukkan SO yang akan dibuat, labelnya, dan totalnya, sebelum tombol ditekan.

| Pilihan | Buku B (terkirim) | Buku A (seharusnya) |
|---|---|---|
| Jadikan gift | Baris "Gratis" di SO induk | SO baru `-KU`, NT$ 0 |
| Minta dikembalikan | SO baru `-SK`, lalu masuk Return | SO baru `-KU`, NT$ 0 |
| Dibeli pembeli | Menggantikan Buku A di SO induk | SO baru `-BL`, berbayar, boleh tidak dibuat |

Kalau SO masih Dikirim dan bayarnya COD, jendela mengingatkan: uangnya belum diterima, jadi pastikan paket pertama sudah diambil pembeli.

## 4. Nomor dan label

| Akhiran | Arti | Contoh |
|---|---|---|
| `-SK` | Salah kirim, buku yang harus kembali | `#S261223001-SK` |
| `-KU` | Kirim ulang, gratis | `#S261223001-KU` |
| `-BL` | Beli lagi, penjualan baru | `#S261223001-BL` |

- Kejadian berikutnya di SO yang sama memakai angka: `-KU2`, `-SK2`.
- Nomor tidak berubah walaupun pilihannya diganti. Mencari `S261223001` menampilkan semuanya.
- Label SO induk: **Ada gift**, **Menunggu buku kembali** (menjadi **Buku sudah kembali**), atau **Buku diganti**.
- Panel tiap SO menunjukkan SO lain yang terkait, dan bisa diklik.
- Riwayat mencatat kalimat biasa, mis. "Salah kirim: Buku B dijadikan gift, Buku A dikirim ulang lewat #S261223001-KU".

## 5. Pilihan 1: Jadikan gift

- Buku B masuk ke SO induk sebagai baris **Gratis**. Modalnya masuk 5310 Beban Hadiah Pelanggan.
- Baris Buku A di SO induk bertuliskan "Dikirim lewat -KU". Harga 300 tetap di sini.
- Stok B berkurang sekarang. Stok A kembali dulu, lalu berkurang lagi waktu `-KU` dikemas.

## 6. Pilihan 2: Minta dikembalikan

- SO `-SK` berisi Buku B, tampil di **Pending**, grup baru **Menunggu resi return**.
- Sesudah **nomor order** dan **resi return** diisi, `-SK` pindah sendiri ke **Return**. Lalu "Sudah diambil" seperti biasa: masuk stok, atau rusak.
- `-SK` tidak punya tombol Kemas, tidak ikut Auto Kemas, dan tidak menyisihkan stok, karena bukunya sudah di luar.
- Centang **Catat ongkir return** kalau ongkirnya ditanggung toko. Setelah resi diisi, `-SK` muncul di Ongkir Transfer.

## 7. SO kirim ulang `-KU` (pilihan 1 dan 2)

- Data pembeli, telepon, dan toko tujuan disalin. **Nomor order dikosongkan**, karena nomor lama akan mengambil resi dan label lama.
- Total NT$ 0. Kolom **Bayar** tidak bisa diubah dan bertuliskan "Tidak ditagih, kirim ulang".
- Selebihnya seperti order biasa. Kalau stok A kosong, masuk Menunggu stok sendiri.
- **Ongkir:** muncul di Expenses, Ongkir Transfer begitu `-KU` Dikirim, dan nominalnya diisi Felix. Tidak ada catatan yang ditulis lebih awal; itu cara kerja halaman baru di PR 16.
  Aturan "hanya order Transfer" ditambah satu pengecualian: `-KU` selalu masuk, walaupun SO induknya COD.

## 8. Pilihan 3: Dibeli pembeli

Buku B menggantikan Buku A di SO induk. Stok dan modalnya ikut Buku B, dan stok Buku A kembali.

**Buat SO untuk Buku A** (centang, awalnya menyala):
- `-BL` adalah penjualan baru: COD atau Transfer bisa dipilih, ongkir dan Auto Order iOPEN normal, dan dihitung sebagai order baru. Transfer masuk grup Menunggu transfer.
- Matikan kalau pembeli hanya mau Buku B, atau memesan Buku A lagi lewat Shopee (kalau tidak, ordernya dobel sesudah Tarik Shopee).
- Kalau dimatikan, SO tetap satu dan tidak ada ongkir baru. Tombol **Buat SO Buku A** tetap ada di panel kalau pembeli berubah pikiran.

### Kalau harganya berbeda

**Sama (300).** Langsung diganti.

**Buku B lebih mahal (350).** Selisih 50, pilih salah satu:

| Pilihan | Yang dicatat |
|---|---|
| Ditanggung toko | Buku B 350, diskon 50 dengan catatan otomatis yang bisa diubah: "Salah kirim: Buku B (350) dijual seharga Buku A (300)". Total 300 |
| Pembeli transfer kekurangannya | Buku B 350, "Dibayar terpisah" 50, total 300. Ada **Tambahan bayar** NT$ 50 (bagian 9) |
| Ditagih di SO Buku A | Hanya kalau `-BL` dibuat. `-BL` = Buku A 300 + baris "Kekurangan Buku B" 50 = 350 |

Kalau pembeli hanya mau menambah sebagian, mis. 30, sisanya 20 otomatis menjadi diskon.

**Buku B lebih murah (250).**

| Keadaan | Yang dicatat |
|---|---|
| `-BL` dibuat | Buku B dicatat 300 di SO induk. `-BL` mendapat diskon 50, total 250. Pembeli membayar 550 untuk dua buku |
| Tanpa `-BL`, Tetap 300 | Pembeli setuju. Buku B dicatat 300 |
| Tanpa `-BL`, Kembalikan 50 | Uang keluar dari Kas sebesar 50, mengurangi penjualan SO ini. Total SO tetap 300 |

## 9. Tambahan bayar

Uang yang ditransfer pembeli untuk selisih harga. Bukan diskon, dan tidak dicampur ke pembayaran SO induk.

- **Di SO induk:** Buku B 350, Dibayar terpisah −50, Total 300. Di bawahnya: Tambahan bayar NT$ 50, status **Menunggu** atau **Lunas**.
- **Dicatat di Penerimaan Transfer** sebagai tagihan sendiri: "#S261223001 · Tambahan bayar Buku B · NT$ 50", tombol **Terima**. Bisa juga dari Sales Orders lewat tombol **Terima tambahan NT$ 50**. Jendelanya sama dengan Terima transfer: masuk ke Cash NTD atau Rupiah, uang yang masuk, tanggal, catatan.
- Centang **Uangnya sudah masuk** di jendela Salah Kirim kalau transfernya sudah diterima waktu itu juga.
- Tetap muncul walaupun SO induknya COD atau sudah Selesai. SO induk tidak ikut tertahan.
- Kalau pembeli akhirnya tidak membayar, tekan **Jadikan diskon**.
- Piutang tetap 300. Laporan penjualan menghitung 350 sesudah tambahannya diterima.

## 10. Berubah pikiran

| Perubahan | Kapan boleh |
|---|---|
| Gift menjadi Return | Kapan saja. `-KU` tidak berubah. Baris Gratis dihapus, `-SK` dibuat |
| Return menjadi Gift | Sebelum Buku B ditandai "Sudah diambil". `-SK` dibatalkan, Buku B masuk SO induk sebagai Gratis |
| Dari atau ke Dibeli | Selama SO Buku A masih Pending, dan uang yang sudah diterima atau dikembalikan sudah dibatalkan dulu |
| Batalkan Salah Kirim | Selama SO Buku A masih Pending, Buku B belum ditandai "Sudah diambil", dan uang selisih sudah dibatalkan. Semua kembali seperti semula |

- `-KU` dari Dikemas ke Pending memakai tombol revert yang sudah ada.
- Kalau tidak boleh, tombolnya tetap terlihat dan menjelaskan alasannya, mis. "Buku A sudah dikemas. Kembalikan #S261223001-KU ke Pending dulu."
- SO induk tidak bisa dikembalikan ke Dikemas atau dihapus selama Salah Kirim masih aktif. Batalkan Salah Kirim dulu.
- Kalau paket pertama ternyata tidak diambil dan SO induk ditandai Return, yang kembali ke stok Buku B, bukan Buku A. Tambahan bayar yang sudah diterima harus dikembalikan dulu. Untuk pilihan Minta dikembalikan, Return di induk ditolak karena Buku B sudah diurus di `-SK`.
- Bulan yang sudah ditutup: perubahan yang menghapus jurnal ditolak, sama seperti sekarang.

## 11. Jurnal

Kalau SO induk **masih Dikirim**, buku dipindah antara 1201 (gudang) dan 1202 (dalam pengiriman). Waktu Selesai, modalnya dihitung dari buku yang benar.
Kalau SO induk **sudah Selesai**, jurnal lama tidak disentuh. Dibuat jurnal koreksi bertanggal hari ini.

| Kejadian | Induk masih Dikirim | Induk sudah Selesai |
|---|---|---|
| Buku A batal keluar | D 1201 120 / K 1202 120 | D 1201 120 / K 5100 120 |
| B jadi gift | D 1202 100 / K 1201 100, menjadi 5310 waktu Selesai | D 5310 100 / K 1201 100 |
| B dibeli | D 1202 100 / K 1201 100, menjadi 5100 waktu Selesai | D 5100 100 / K 1201 100 |
| B harus kembali (`-SK`) | D 1202 100 / K 1201 100, atas nama `-SK` | sama |
| `-SK` sudah diambil | D 1201 100 / K 1202 100. Kalau rusak, memakai jurnal rusak yang sudah ada | sama |
| `-KU` dikirim, lalu Selesai | D 1202 120 / K 1201 120, lalu D 5100 120 / K 1202 120 | sama |
| Tambahan 50 diterima | D Kas 50 / K 2110 50. Waktu Selesai: D 2110 / K 4100 | D Kas 50 / K 4100 50 |
| Kembalikan 50 | D 2110 50 / K Kas 50. Waktu Selesai: D 4100 / K 2110 | D 4100 50 / K Kas 50 |

Ongkir memakai 5230 seperti biasa, waktu dibayar.

Untung dari contoh di atas, sebelum perlengkapan:

| Pilihan | Hitungan | Sisa |
|---|---|---|
| Gift | 300 − 120 − 100 − 60 | 20 |
| Return, bukunya kembali bagus | 300 − 120 − 60 | 120, dikurangi ongkir return kalau ada |
| Dibeli, harga sama, tanpa `-BL` | 300 − 100 | 200 |

## 12. Yang harus dicegah

| Risiko | Pencegahan |
|---|---|
| Modal dan stok Buku A terpotong dua kali | Baris A di induk ditandai sudah dipindah, modalnya nol di induk |
| `-SK` ikut Kemas, Auto Kemas, checklist, atau perlengkapan | Dikecualikan. Penyusul stok perlengkapan juga melewati `-SK` |
| Auto Order iOPEN mengambil `-SK` atau `-KU` lalu gagal karena total 0 | Keduanya dikecualikan |
| Resi atau label lama ikut terpakai | Nomor order dan resi tidak disalin |
| Pembeli dicap "pernah tidak ambil paket" | Return `-SK` tidak dihitung |
| Laporan menghitung 3 order | `-SK` dan `-KU` tidak menambah jumlah order. `-BL` dihitung baru |
| Laporan refund ikut naik | Baris A tidak memakai tanda refund yang dipakai Kirim sebagian |
| Laporan diskon ikut naik karena Tambahan bayar | Disimpan terpisah dari diskon |
| Piutang mengira tagihan tinggal 250 | Disimpan terpisah dari `amountPaid`, yang juga dikosongkan waktu COD Selesai |
| Pesan LINE "Tidak diambil" terkirim untuk `-SK` | `-SK` tidak mengirim pesan itu |
| Komisi partner hilang | Komisi Buku A tetap dihitung dari harga 300 di SO induk, sekali. `-KU` tidak punya komisi |

**Temuan di luar fitur ini.** Sejak PR 16 tayang, komisi partner hanya menghitung buku yang keluar dari SO itu. Pada **Kirim sebagian** dengan pilihan "SO sisa 0 NTD", buku yang tertinggal tidak dihitung di SO awal dan harganya 0 di SO sisa, jadi komisinya hilang. Contoh hitungan dengan komisi 10%: dua buku masing-masing NT$ 300 seharusnya 60, terhitung 30. Pilihan "Harga dipisah" benar. Perbaikannya dikerjakan terpisah, lebih dulu dari fitur ini.

## 13. Rancangan teknis

**Data (`src/types.ts`)**
- Di SO induk: `wrongShip` berisi pilihan, buku seharusnya, buku terkirim beserta modalnya, cara menangani selisih, ID SO yang dibuat, tanggal, dan pembuatnya. Kejadian lama disimpan di `wrongShipHistory`.
- Di SO baru: `wrongShipOf: { id, code, role: 'sk' | 'ku' | 'bl' }`. Tidak memakai `parentOrderId`, supaya tidak tercampur aturan Kirim sebagian.
- Di baris buku: `sentVia` (kode SO yang mengirim) bersama `markedTertinggal`, tanpa `markedRefund`.
- `discountNote` untuk catatan diskon.
- `extraBills`: Tambahan bayar dan pengembalian selisih, masing-masing dengan nominal, status, tanggal, kas, dan ID jurnal.

**Modul**
- `src/lib/wrong-ship.ts`: logika murni. Rencana dari pilihan (SO apa, baris apa, total berapa), aturan selisih harga, baris jurnal, dan boleh tidaknya berubah pikiran beserta alasannya.
- `src/lib/wrong-ship-posting.ts`: satu transaksi Firestore untuk simpan, ganti pilihan, batalkan, isi resi return, dan terima atau kembalikan selisih. Stok diperiksa ulang di dalam transaksi.
- `src/components/sales/desktop/WrongShipWindow.tsx`: jendela utama. Jendela kecil lain mengikuti `ActionWindow`.

**Yang disesuaikan**
- `sales-queue.ts`, `sales-row-view.ts`, `order-detail.ts`: grup, label, tombol, dan urutan tahap.
- `db-helpers.ts`: Selesai membaca seluruh saldo 1202 milik SO, termasuk jurnal koreksi, bukan hanya jurnal kirim pertama. Pengembalian status memeriksa Salah Kirim.
- `inventory-utils.ts`: `-SK` disimpan sebagai sudah dikirim, sehingga stok B langsung berkurang, dan hanya tampil di Pending.
- `transfer-income.ts`, `transfer-posting.ts`, `IncomeWindows.tsx`: baris Tambahan bayar, juga untuk SO COD dan Selesai.
- `expense-list.ts` (Ongkir Transfer), `supplies-posting.ts`, `partner-commission.ts`, `report.ts`, `order-buyers.ts`, `iopen-order.ts`, dan notifikasi LINE, sesuai bagian 12.
- `firestore.rules`: kolom baru, dan siapa yang boleh menulisnya.

**Izin.** Salah Kirim memakai izin yang sama dengan Tandai return. Menerima atau mengembalikan uang memakai izin Penerimaan Transfer.

## 14. Urutan pengerjaan

1. Logika murni dan tesnya, semua kombinasi pilihan dan selisih harga.
2. Gift dan Return, `-SK`, `-KU`, grup Menunggu resi return.
3. Dibeli pembeli, `-BL`, dan selisih harga.
4. Tambahan bayar dan pengembalian selisih di Penerimaan Transfer.
5. Berubah pikiran dan pembatalan.
6. Ongkir, perlengkapan, komisi, laporan, iOPEN, LINE.
7. Tampilan HP.

**Pemeriksaan.** Tes logika di `scripts/test-wrong-ship.ts`. Uji emulator untuk tiap pilihan, SO Dikirim dan Selesai: saldo jurnal seimbang, stok A dan B benar, Batalkan mengembalikan semua angka persis seperti semula.
