# Desain ulang Accounting Suite

Disetujui Felix 2026-12-24 lewat mockup "Desain baru Accounting Suite". Tujuh sub tab lama jadi empat. Koleksi dan bentuk data lama tetap dibaca.

## Menu
- Accounting Suite berisi: Laporan Keuangan, Modal, Utang, Gaji. Di HP keempatnya juga jadi tombol di atas halaman.
- Izin tetap: `financial` untuk semuanya, `financial.payroll` untuk Gaji. Angka di menu Gaji = jumlah bulan lalu yang belum dibayar.

## Laporan Keuangan
Satu pilihan bulan untuk Laba Rugi, Neraca, dan Arus Kas. Bulan berjalan dihitung sampai hari ini, pembandingnya bulan sebelumnya penuh.
Istilah memakai istilah baku; penjelasan sederhana ada di kartu rincian saat barisnya diklik.
- Laba Rugi: beban gaji dan iklan yang biasanya ada tetapi kosong ditulis "Belum dicatat". Bulan yang ditandai tidak beriklan (`settings/expenses.noAds`) tidak diperingatkan.
- Neraca: akun 2100 dipecah menurut jurnalnya menjadi pinjaman pemilik, pinjaman orang lain, utang usaha, dan penyesuaian kurs, sehingga jumlahnya selalu sama dengan buku besar.
- Arus Kas: tiap jurnal kas masuk satu kelompok menurut jenisnya. Pinjaman masuk aktivitas pendanaan (dulu tercampur dengan penerimaan pelanggan). Perubahan nilai Kas Rupiah karena kurs berdiri sendiri.
- Pemeriksaan: jurnal yang debit dan kreditnya tidak sama disebut nomornya. Dulu Test 1 membandingkan angka dengan dirinya sendiri.

## Modal
Per bulan: modal awal, laba, setoran, prive, modal akhir, dalam NT$. Setoran dan prive Rupiah memakai kurs transaksinya; Rupiahnya terlihat di rincian.
Tombol Uang masuk (pinjaman atau setoran modal) dan Ambil uang (bayar pinjaman Felix atau prive). Pilihan awal Ambil uang: bayar pinjaman, selama masih ada pinjaman.

## Utang
Kelompok Utang Rupiah, Utang NT$ (keduanya pinjaman dari Felix), Penjual dan orang lain, Sudah lunas.
- Tiap pinjaman dihitung dalam mata uang aslinya. `loans.amountPaidIDR` (baru) menyimpan Rupiah yang sudah dibayar; pinjaman lama dihitung sebanding dari `amountPaid`.
- Bisa dibayar dari kas mana pun. Kalau mata uangnya berbeda dipakai kurs yang diisi di jendela. Utang turun sebesar nilai bukunya; beda dengan uang yang keluar masuk 4210.
- Baris 2100 hanya membawa jumlah Rupiah kalau utangnya Rupiah, supaya revaluasi tutup buku benar. (Dulu terbalik di dua kasus campuran.)
- Satu pembayaran bisa untuk beberapa pinjaman, terlama dulu; satu jurnal per pinjaman supaya bisa dibatalkan satu per satu.
- Beda sampai NT$ 1 pada pembayaran lintas mata uang dianggap lunas.
- Pinjaman hanya bisa dihapus kalau belum pernah dibayar.
- Jendela di halaman ini tidak memuat pilihan Prive.

## Gaji
Kalender 12 bulan per karyawan. Pilih beberapa bulan, bayar sekaligus. Beban dicatat di hari terakhir bulannya (bulan berjalan: hari ini).
Daftar karyawan di `payroll/config_karyawan`, bukan `settings`, karena `settings` bisa dibaca semua staf. Selama belum ada, daftarnya diambil dari gaji terakhir yang tercatat.

## Aturan bersama
Uang dalam sen NT$, Rupiah utuh. Bulan yang sudah ditutup diperiksa ke `periodClosings`, bukan localStorage. Semua simpanan dicatat di Kegiatan user. Koleksi `cashFlow` tidak ditulis lagi karena tidak ada yang membacanya.

## Susunan kode
- `lib/accounting.ts` laporan dan modal per bulan; `lib/debts.ts` utang dan pembagian pembayaran; `lib/payroll.ts` kalender gaji. Ketiganya tanpa Firestore, diuji `scripts/test-accounting.ts`.
- `lib/accounting-posting.ts` semua simpanan, diuji `scripts/emulator/test-accounting-posting.ts`.
- `components/accounting/*` layar. `FinancialTab`, `FinancialReports`, `PriveTab`, `PiutangUtangTab` dihapus; pembuat PDF pindah ke `lib/report-pdf.ts`.
