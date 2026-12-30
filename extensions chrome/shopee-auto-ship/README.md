# KBI Auto 出貨 (Shopee & iOPEN Mall)

Extension Chrome untuk tombol **Action**, **Action Semua**, dan **Print Resi** di modal *Proses Massal Pesanan Dikemas*
(baris platform **Shopee** dan **IopenMall**). Nomor resi yang didapat otomatis masuk kolom Nomor Resi dan tersimpan.

## Action Semua: 3 tab sekaligus, tanpa refresh
Maks **3 order sekaligus per platform**, masing-masing di **tab kerja sendiri** (latar belakang) yang dipakai ulang:
- **Shopee**: order berikutnya langsung dicari di halaman 我的銷售 yang sudah terbuka, **tanpa refresh**.
  Kalau pencarian di halaman itu gagal, halaman di-refresh sekali lalu dicoba lagi.
- **iOPEN Mall**: halaman dimuat ulang per order (pencariannya lewat URL), tapi tab-nya tetap sama.
- Kalau halaman selesai dimuat tapi bukan daftar order (mis. halaman login), order langsung dilaporkan gagal.
- Pesan gagal menyertakan lama proses, mis. `[34 dtk, halaman dimuat 1x]` / `[12 dtk, tanpa refresh]`.
- Tab kerja tertutup sendiri setelah 1 menit tidak dipakai.

## Shopee (seller.shopee.tw)
1. Buka 我的銷售 di tab kerja latar belakang (sekali; order berikutnya memakai halaman yang sama).
2. Klik tab **全部** dulu, lalu isi 訂單編號 di kolom pencarian, klik hasil di dropdown.
3. Klik 安排出貨 (atau 查看物流 kalau sudah pernah diatur).
4. Kalau muncul dialog 申請寄件編號 → klik tombol itu (lalu 確認 bila ada).
5. Ambil nomor resi dari dialog 查看寄件編號.

## Cek pelunasan (halaman Piutang Usaha)
Tombol **Cek Shopee** / **Cek iOPEN** / **Cek FamilyMart** / **Cek FamiStore** (per baris) dan **Cek Pelunasan** dengan pilihan
Semua / Shopee / iOPEN Mall / FamilyMart / FamiStore
(semua order platform itu yang berstatus *Belum Dibayar*). Kalau nominal sama dengan sisa outstanding ERP, ERP langsung
memposting pelunasan (akun 1101 Cash: NTD); kalau berbeda, baris ditandai selisihnya dan tidak diposting.

### Shopee
1. Di tab kerja Shopee: 我的銷售 → 全部 → 訂單編號 = nomor order → buka detail order.
2. 訂單歷史 harus berisi **款項已完成轉帳**. Kalau belum ada → berhenti, baris ditandai "Belum 款項已完成轉帳".
3. Baca nominal **原始訂單進帳**. Kalau tidak sama dengan sisa outstanding ERP → tidak diposting, baris ditandai selisihnya.
4. Kalau sama → ERP langsung memposting pelunasan (akun 1101 Cash: NTD) dengan tanggal 款項已完成轉帳.

### iOPEN Mall
1. Di tab kerja iOPEN: 帳務管理 → 對帳單. Daftar 對帳單 6 bulan terakhir diambil sekali (dipakai ulang 10 menit), lalu tiap
   對帳單詳情 dibaca sekali dengan jeda; yang sudah 匯款成功 disimpan. Halaman tidak dibuka ulang per order, karena iOPEN
   membatasi permintaan (HTTP 429, halaman tampil polos tanpa CSS). Kalau kena 429, berhenti dulu 5 menit.
2. Order harus ada di 對帳單 berstatus **匯款成功**. Kalau belum (匯款中 / belum masuk 對帳單) → baris ditandai statusnya.
3. **撥款金額** di baris order itu dibandingkan dengan sisa outstanding ERP.
4. Kalau 撥款金額 lebih kecil hanya karena biaya iOPEN yang belum tercatat di SO (mis. 金流手續費 2,5%), dan 訂單金額 sama
   dengan yang dibayar pembeli di ERP, selisihnya dicatat ke Beban Biaya Platform lalu pelunasan diposting sebesar 撥款金額.
5. Tanggal posting = 匯款時間 對帳單.

### FamilyMart 店到店取貨付款
Order non-Shopee/iOPEN dengan resi FamilyMart (11 digit angka), dicari lewat nomor resi (寄件編號):
1. Buka fmec.famiport.com.tw/FP_Entrance/QueryPay (harus sudah login); isinya iframe www.fami.life/C2C.
2. 訂單／匯款查詢 → 多筆查詢 → 訂單成立日, 89 hari terakhir (batas situs 90 hari) → 搜尋.
   Hasil pencarian dipakai ulang 5 menit, jadi Cek Semua hanya mencari sekali.
3. Kartu dengan 寄件編號 = resi: 匯款狀態 harus **匯款成功(YYYY/MM/DD)** → tanggal posting.
4. **金額** di 明細 dibandingkan dengan sisa outstanding ERP.
Order yang 訂單成立日-nya lebih dari 90 hari lalu tidak ketemu (ditandai), cek manual.

### FamiStore 好賣+
Order dengan nomor FamiStore (mis. L26C2709N6). Tidak lewat 訂單／匯款查詢 FamilyMart, karena order 好賣+ tidak ada di sana:
1. Buka 賣家訂單 di famistore.famiport.com.tw (harus sudah login), cari 訂單編號, lalu buka rincian ordernya.
2. 撥款資訊: 匯款狀態 harus **撥款成功**; 執行日期 = tanggal posting. Selain itu dianggap belum cair (預計撥款日 ikut ditampilkan).
3. **付款金額** (yang dibayar pembeli di toko) dibandingkan dengan sisa outstanding ERP.
Ongkir seller dan 跨行匯費 NT$ 10 dipotong 好賣+ per pencairan, bukan per order. Sesudah order terakhir dicek, ERP meminta
pencairan yang belum dicatat (`FAMISTORE_PAYOUTS`): 帳務管理 → 賣家帳務, baris **匯款成功**. Ongkir = 代收金額 − 對帳金額 − 跨行匯費,
dibagi per order dari 看詳情 (賣家寄件運費). ERP mencatatnya di Ongkir Transfer dan Beban Lainnya (src/lib/famistore-payout.ts).

### Biaya transfer iOPEN (跨行匯費)
iOPEN memotong 跨行匯費 NT$ 10 sekali per 對帳單 (beberapa order sekaligus), bukan per order. Sesudah order terakhir dicek, ERP meminta
pencairan yang belum dicatat (`IOPEN_PAYOUTS`): daftar 對帳單, baris **匯款成功**, dari daftar yang sama dengan cek pelunasan jadi biasanya
tanpa permintaan baru. ERP mencatatnya di Beban Lainnya, satu per 對帳單編號 (src/lib/iopen-payout.ts).

Cek pelunasan tetap satu per satu per platform, di tab kerja yang sama dengan Action (安排出貨 / 取寄件編號).

## Cek pelunasan otomatis sekali sehari (auto-check-bg.js)
- 2 menit sesudah Chrome menyala, lalu tiap 30 menit: kalau hari ini (waktu Taiwan) belum dicek, extension membuka ERP
  di tab latar belakang dengan `?kbiAutoCheck=<id>`. Kalau tidak ada jendela Chrome, dibuka di jendela kecil sendiri.
- ERP (`src/lib/auto-payment-check.tsx`) menunggu login, mengambil semua piutang yang belum lunas dari platform yang
  didukung extension, lalu menjalankan antrean **Cek pelunasan** yang sama dengan tombolnya (termasuk potongan per pencairan).
- **Berhasil** (boleh ada yang belum cair atau jumlahnya beda): tab ERP ditutup, tanpa kabar.
- **Gagal** (ada order yang gagal dicek, potongan gagal dicatat, ERP belum login, ERP tidak mulai dalam 5 menit, belum
  selesai dalam 45 menit, atau tab ERP ditutup): tab ERP dibiarkan terbuka dan muncul popup Chrome dengan tombol **Ulangi**.
  Popup ditekan = tab ERP itu ditampilkan. Sesudah gagal, extension tidak mencoba sendiri lagi hari itu.
- Satu kali per hari dihitung saat cek selesai (berhasil atau gagal). Chrome ditutup di tengah cek = dicoba lagi saat Chrome menyala.
- Chrome harus terbuka: laptop menyala tanpa Chrome tidak menjalankan apa pun.

## iOPEN Mall (sales.iopenmall.tw, toko 050497)
1. Buka 新訂單 (tab 待出貨) dengan pencarian 訂單編號 = nomor order.
2. Klik 取寄件編號 → halaman 已成功產生寄件編號 → ambil nomor resinya.
3. Kalau order sudah tidak ada di 待出貨 (nomor sudah pernah diambil), nomor resi dibaca dari tab 出貨中.

## Resi 7-ELEVEN & FamilyMart untuk order yang bukan COD
Tombol **Ambil** juga muncul di order 7-ELEVEN dan FamilyMart yang tidak ditagih di toko: transfer, kirim ulang (-KU), dan sisa kirim NT$ 0.
Nomor order tetap kosong; hanya nomor resi yang diisi.

1. Isi **Pengaturan > Pengirim resi** sekali (nama, HP, email, nomor toko retur).
2. FamilyMart: login akun FamiPort di Chrome yang sama. 7-ELEVEN tidak perlu login.
3. Klik **Ambil**. Extension membuka situs kirim di tab baru, mencari toko tujuan dan toko retur, mengisi data dari SO, mencentang
   syarat situsnya, lalu membuat resi. Order dikerjakan satu per satu.
4. Setelah semua selesai, tab label ditampilkan bergiliran dan dialog cetaknya terbuka, dengan judul buku di bawah label.

Data dibandingkan lagi dengan SO sebelum tombol terakhir. Toko harus cocok persis; kalau tidak, resi tidak dibuat dan alasannya tampil di baris order.
Kalau ada gangguan setelah tombol terakhir, hasilnya "mungkin sudah terbuat": cek dulu di situsnya, karena menekan Ambil dua kali membuat resi baru.
File: `transfer-resi-bg.js` (urutan kerja), `transfer-resi.js` (langkah per halaman).

## Print Resi (tombol di header modal)
Mencetak label untuk order di modal yang Nomor Resi-nya sudah terisi. Dialog cetak Chrome tetap muncul:
tekan **Print / Enter** di setiap dialog (extension tidak bisa menekan tombol itu).
1. Shopee 蝦皮店到店: 批次出貨 → 下載出貨文件 → 已處理 · 出貨天數 全部 → centang order modal →
   寄件單 + 熱感列印 → 下載所選文件 → 列印出貨文件.
2. Shopee 7-ELEVEN: sama, tanpa 熱感列印 → halaman 7-11 交貨便服務單 → cetak.
3. Shopee 全家 (resi 11 angka): sama, tanpa 熱感列印 (物流方式 kode 8) → halaman 全家店到店寄件單 → cetak.
4. Shopee 萊爾富 (resi mis. 6SWK24101238): sama, tanpa 熱感列印 (物流方式 kode 25) → PDF label → halaman label extension → cetak.
5. iOPEN Mall: 訂單批次作業 → 出貨中 → centang order modal → 列印超商標籤 → 列印寄件標籤(單排) → cetak.
6. FamiStore (全家 好賣+; hanya order dengan Platform Order "FamiStore", bukan FamilyMart):
   famistore.famiport.com.tw 賣家訂單 → klik 全部 → pencarian 訂單編號 per order → ID internal order dibaca dari checkbox kartunya
   → halaman label 列印寄件標籤 semua order itu sekaligus → ditata ulang seperti Shopee 全家 → cetak ([famistore.js](famistore.js)).
   Tombol **Action** FamiStore di modal baru tampilan saja (belum berfungsi).

Semuanya berjalan **bersamaan** di tab latar belakang di sebelah tab ERP (tidak saling menunggu).
Tab yang dialog cetaknya siap ditampilkan; kalau ada dialog lain yang masih terbuka, tab berikutnya
ditampilkan setelah dialog itu selesai. Halaman cetak dibuka di tab itu (bukan popup), jadi tidak perlu
mengizinkan pop-up. Tab label 7-11, 全家 & iOPEN tertutup sendiri setelah dialog cetak selesai.

### Judul buku di bawah label (semua jenis label)
Di bawah setiap label (蝦皮店到店, 7-ELEVEN, 全家, iOPEN) dicetak **judul buku dari ERP**, kecil dan bernomor (1., 2., 3., …),
satu baris per buku: judul terlalu panjang dipotong "…", jumlahnya `1x` / `2x` / … tebal di kanan dan selalu terlihat,
lebih dari 8 buku: 7 judul + "… +N buku lain". Label mengecil secukupnya supaya tetap 1 halaman.
Judul diambil dari item Sales Order di modal *Proses Massal Pesanan Dikemas* (tanpa barang tertinggal / refund) saat modal
dibuka; label dicocokkan lewat nomor order atau nomor resi yang tertulis di label. Order di luar modal (dicetak dari
tombol resi Sales Orders atau langsung di Shopee) memakai judul semua order yang belum selesai: setiap halaman label
memintanya ke tab ERP yang terbuka (halaman apa pun, harus sudah login), dan ERP juga mengirimnya saat Sales Orders terbuka. Order yang tidak ada di ERP tidak diberi judul. Kode bersama: [label-books.js](label-books.js).

### Label 蝦皮店到店: penuh 4x6 in
PDF 熱感列印 dari Shopee hanya mengisi pojok kiri atas kertas A6. [awb-layout.js](awb-layout.js) membaca PDF itu dengan
pdf.js ([vendor/pdfjs](vendor/pdfjs)), memotong tiap label dan menampilkannya penuh di kertas 4x6 in + judul buku. Cetak
lewat ERP mencetak halaman yang sudah ditata ini (tombol 列印出貨文件 juga diarahkan ke sini). Kalau penataan gagal
(mis. 一般列印 / A4), PDF asli Shopee yang dicetak seperti biasa.

### Label 7-ELEVEN & iOPEN: 1 label per halaman
Halaman 7-11 交貨便服務單 dan halaman cetak iOPEN (st711_c2c_od_print.php, template 7-11 yang sama) otomatis disusun ulang
menjadi 1 label per halaman, kertas 100x150 mm ([711-label-layout.js](711-label-layout.js)), diurutkan mengikuti modal ERP
(iOPEN membuat label dengan urutannya sendiri; label di luar modal ke belakang). Ini berlaku juga saat
下載所選文件 ditekan manual di Shopee: dialog cetak terbuka sendiri, tekan **Print**. Ukuran kertas & besar label diatur
di konstanta awal file itu.

Label tunggal dari situs 交貨便 (order 7-11 yang dibayar transfer; tombol 顯示交貨便服務單, `PrintC2CPinCode.aspx`) ditata sama:
judul buku di bawah label, lalu dialog cetak terbuka sendiri. Order ini tidak punya nomor order, jadi judulnya dicocokkan lewat
nomor resi: simpan dulu resinya di Sales Order, baru tekan 顯示交貨便服務單.

### Label 全家 (FamilyMart): 1 label per halaman
Halaman 全家店到店寄件單 berisi satu gambar per lembar A4 (sampai 4 label dengan garis potong).
[familymart-label-layout.js](familymart-label-layout.js) langsung menata ulang begitu gambar dimuat (tampilan layar = hasil cetak):
- bingkai tiap label (termasuk baris bawah lembar A4) dicari dan dipotong ke halaman sendiri, kertas 4x6 in. Saat cetak ukurannya mengikuti area kertas,
  jadi setelan Scale / Margins apa pun tetap 1 label per halaman, dan elemen lain halaman disembunyikan (tanpa halaman kosong);
- QR digambar ulang sebagai vektor: lebar modul tepat 4 titik printer 203 dpi, jadi ukurannya sama di semua label (±24,5 mm;
  asli ±21 mm), ruang putih 4 modul (minimal 2,5 kalau sempit), tidak menabrak teks, garis atau barcode. Bagian hitamnya
  ditipiskan 1 titik per sisi karena D520 melebarkannya saat cetak, jadi di layar QR memang tampak lebih tipis. QR baru dipakai hanya kalau
  isinya terbaca sama persis dengan QR asli; kalau tidak, QR asli dibiarkan. Berlaku untuk semua label di lembar A4,
  termasuk label yang posisinya bergeser setengah piksel (modul dibaca dari piksel tengahnya);
- halaman diurutkan mengikuti modal ERP: nomor order Shopee dibaca dari isi QR. Label yang tidak ada di modal ke belakang.
- judul buku dari ERP di bawah label (lihat di atas).

Label tunggal dari situs kirim 全家 (order FamilyMart yang dibayar transfer; fmec.famiport.com.tw 單筆寄件 → tombol 列印寄件單,
iframe `ecfme.fme.com.tw`) ditata sama, lalu dialog cetak terbuka sendiri. Halaman label dikenali dari tombol 列印本頁, dan judul
buku dicocokkan lewat nomor resi (店到店編號, 11 angka) di isi QR, jadi resi harus sudah disimpan di SO **sebelum** 列印寄件單 ditekan.

Dibuka manual dari 下載所選文件 di Shopee: dialog cetak terbuka sendiri setelah penataan selesai, tekan **Print**.

### Label 萊爾富 (Hi-Life): susunan seperti kertas mesin toko
Shopee memberi PDF A4 yang susunannya beda dengan 寄取貨單 dari mesin Hi-Life. Tab PDF dialihkan background.js ke
[hilife-label.html](hilife-label.html) ([hilife-label-layout.js](hilife-label-layout.js)), yang membaca PDF dengan pdf.js lalu menyusunnya
seperti kertas mesin, 1 label per halaman 4x6 in + judul buku, urut mengikuti modal ERP:
- tetap 6 barcode + 1 QR dengan isi yang sama; barcode 16 / 18 karakter memakai Code 128 mode C seperti kertas mesin (lebih pendek; huruf di akhir, mis. `...850D`, mode B).
  Lebar garis kelipatan titik printer 203 dpi, tidak ikut mengecil saat ada judul buku;
- isi barcode dibaca dari garisnya dan harus sama dengan angka di bawahnya. Kalau tidak cocok, label asli Shopee yang dicetak;
- yang ada di PDF tapi tidak ada di kertas mesin tidak dicetak: 龍 (huruf wilayah), A, 1配, D11 022 901, 繳費期限.

### Label 全家 好賣+ (famistore): sama dengan Shopee 全家
好賣+ 賣家訂單 → 更多 → **列印寄件標籤** (atau centang beberapa order → 列印寄件標籤) membuka
api-dot.fami.life/orders/selected-tostore-labels. Isinya gambar 寄件單 全家 yang sama formatnya, hanya dipasang sebagai
background-image dari supersell-comm.fami.life (tanpa CORS), jadi gambarnya diambil lewat background.js lalu ditata ulang oleh
[familymart-label-layout.js](familymart-label-layout.js) persis seperti label Shopee 全家: 1 label per halaman 4x6 in, QR
digambar ulang, judul buku & urutan dari modal ERP. Isi QR hanya memuat nomor resi, jadi pasangan resi → nomor order
dibaca [famistore.js](famistore.js) dari kartu order 好賣+ saat Print Resi (resi di ERP yang salah tidak menghilangkan judul).
Label yang dibuka langsung dari 好賣+ dicocokkan lewat resi di ERP.
Dibuka manual: tekan tombol 列印 PRINT di atas halaman; lewat Print Resi ERP dialog cetak terbuka sendiri.
列印標籤與出貨單 / 列印出貨單 tidak diubah. Hanya label 常溫 (tempLevel normal temperature) yang dicetak lewat ERP.

### Urutan label mengikuti modal ERP
Setiap urutan modal *Proses Massal Pesanan Dikemas* berubah (termasuk lewat **Urutkan Pengiriman**), ERP mengirimnya ke
extension. Saat 下載所選文件 ditekan di Shopee, daftar order di permintaan `create_sd_jobs` disusun mengikuti urutan itu,
dan Shopee membuat label sesuai urutan daftar (蝦皮店到店, 7-ELEVEN, 全家, dll.). Order di luar modal ditaruh di belakang.

## Pasang / update
1. Buka `chrome://extensions`, aktifkan **Developer mode**.
2. **Load unpacked** → pilih folder `extensions chrome/shopee-auto-ship`
   (kalau sudah terpasang: klik tombol reload ↻ di kartu extension).
3. Pastikan sudah login Shopee Seller Center dan iOPEN Mall 賣家中心 di Chrome yang sama.
4. Refresh halaman ERP.

## Domain ERP
Extension aktif di `localhost`, `127.0.0.1`, `gen-lang-client-0501656267.web.app`, dan `.firebaseapp.com`.
Kalau ERP dibuka dari domain lain, tambahkan domain itu ke `content_scripts[0].matches` di `manifest.json`, lalu reload extension.
