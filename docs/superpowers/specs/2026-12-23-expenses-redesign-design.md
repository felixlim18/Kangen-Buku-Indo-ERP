# Desain ulang Expenses, Perlengkapan, dan Partner

Disetujui Felix 2026-12-23 lewat mockup. Lima tab lama diganti; koleksi dan bentuk data lama tetap dibaca.

## Menu
- Expenses berisi tiga sub tab: Iklan, Ongkir Transfer, Beban Lainnya. Di HP ketiganya juga jadi tombol di atas halaman.
- Perlengkapan dan Partner jadi menu sendiri, izinnya tetap `perlengkapan` dan `financial.partners`.
- Menu Perlengkapan memakai angka jumlah barang yang hampir habis; Dashboard menampilkan pengingat yang sama.

## Iklan (`adsPurchases`)
Satu tabel per bulan: belanja, order, omset, laba kotor, sisa sesudah iklan. Order dihitung kalau sumbernya ada di daftar sumber iklan (Pengaturan).
Laba kotor hanya dari order yang sudah dikirim, karena modal buku baru tercatat waktu dikirim. Bulan yang punya order iklan tapi belanjanya kosong diberi peringatan,
kecuali ditandai "memang tidak beriklan" (`settings/expenses.noAds`).

## Ongkir Transfer (`ongkosKirim`)
Daftar yang belum dibayar dihitung langsung dari Sales Orders: bayar Transfer, sudah dikirim, belum punya catatan ongkir terbayar. Tidak ada yang ditulis saat halaman dibuka.
Batas mulai: saklar ongkir paling awal di `settings/ongkir_platform_config`; kalau tidak ada, 30 hari terakhir. Saklar per platform dihapus dari Pengaturan.
Bayar banyak order sekaligus = satu jurnal (Dr 5230). Nilai 0 = tanpa ongkir. Pembayaran bisa dibatalkan.

## Beban Lainnya (`bebanLainnya`)
Formulir selalu terbuka, daftar per bulan, dan kartu "Tiap bulan" (`settings/expenses.monthly`). Akun tetap 5500 seperti agen LINE.

## Perlengkapan (`perlengkapanItems`, `perlengkapanPurchases`)
- Beli beberapa barang sekaligus; tiap barang satu dokumen dan satu jurnal (Dr 1130). "Sudah di tangan" langsung menambah stok.
- Isi paket (`settings/supplyPack`): barang yang selalu ikut, dan bubble wrap menurut jumlah buku. Selama dokumen ini belum disimpan, tidak ada stok yang dipotong.
- Dikirim: stok dipotong sekali per order (`salesOrders.suppliesUsed`), jurnal Dr akun kategori / Cr 1130, `refType: supplies_used`. Dikembalikan ke Dikemas/Pending: stok dan jurnal kembali.
  Gagal memotong tidak pernah menggagalkan pengiriman; order yang terlewat (mis. dikirim lewat LINE) disusulkan saat aplikasi dibuka.
- Hitung stok: selisih kurang jadi beban, selisih lebih mengurangi beban yang sama (dulu masuk Pendapatan).

## Partner (`partners`, `paymentBatches`)
Aturan: persen dari penjualan, nominal per order atau per buku, dan bagi hasil buku tertentu dengan persennya sendiri. Berlaku untuk order yang komisinya belum dibayar.
Lunas ditentukan per partner dari `paymentBatches`, bukan dari `dibayar` di order. Bayar = satu jurnal (Dr 5320) dan bukti PDF.

## Aturan bersama
Uang dalam sen NT$. Bayar dari Cash Rupiah memakai kurs bulan transaksi dan mencatat Rupiahnya di baris kas. Bulan yang sudah ditutup tidak bisa diubah.
