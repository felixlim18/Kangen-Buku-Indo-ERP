# Order website masuk ke ERP

Tanggal: 2027-01-02. Status: disetujui Felix 2027-01-02.

## Tujuan

Setiap pesanan baru di kangenbukuindo.com otomatis menjadi draft di Sales Orders dengan label **Orderan Website**. Felix atau admin memeriksanya, lalu menekan Konfirmasi.

Pembatalan berlaku dua arah. Di luar tahap ini: stok, harga, resi, dan status kirim dari ERP ke website; pesanan lama; pesan LINE.

## Alur

1. Checkout selesai. Tema memasukkan nomor pesanan ke antrean Action Scheduler (bawaan WooCommerce). Checkout tidak menunggu ERP.
2. Antrean mengirim isi pesanan ke `/api/website/order`. Biasanya dalam sekitar satu menit, tergantung antrean WordPress.
3. Cloud Function baru `websiteOrder` memeriksa tanda tangan, mencocokkan buku, lalu membuat draft.
4. Website mencatat kode SO di catatan pesanan WooCommerce.

Isi pesanan dibaca saat dikirim, bukan saat masuk antrean, jadi kiriman ulang selalu membawa keadaan terbaru.

## Isi draft

| Data website | Kolom ERP |
| --- | --- |
| ID dan nomor pesanan | `websiteOrder: { id, number }` (kolom baru) |
| Tanggal pesanan | `orderDate` |
| Nama penerima | `customerName`, `customerPlatformName` |
| Nomor HP | `phoneNumber` |
| WhatsApp | `customerNote`, kalau diisi |
| 7-Eleven / FamilyMart / rumah | `pickupLogistics`, memakai nama opsi yang ada di Pengaturan |
| Nama dan kode toko, atau alamat | `pickupDetails` |
| Foto fapiao atau alamat | Storage `sales-photos/`, lalu `addressPhotoUrl` |
| COD / transfer bank | `paymentMethod`; transfer masuk sebagai belum lunas |
| Buku, jumlah, harga sebelum promo | `items`, `subtotal` |
| Semua potongan kupon | `discount`, nama kupon di `discountNote` |
| Total yang dilihat pembeli | `totalPrice` |

Nilai tetap: `platformChannel: 'Website'`, `buyerType: 'langsung'`, `status: 'draft'`, `isDraft: true`, `createdBy: 'website'`.

Tiga aturan penting:

- **`orderNumber` dikosongkan.** Kolom itu dipakai untuk nomor iOPEN/marketplace; kalau diisi nomor website, pembuatan resi dan Auto Order iOPEN terganggu.
- **`orderType` dikosongkan.** Nilai "Meta Ads" membuat ERP mengirim Purchase ke Meta, padahal website sudah mengirimnya sendiri. Kalau admin mengisinya dengan "Meta Ads", order yang punya `websiteOrder` tetap tidak dikirim.
- **Promo ERP tidak dipasang otomatis.** Harga dan potongan mengikuti yang disetujui pembeli. Promo ERP hanya dipakai kalau dipilih sendiri di form.

Kalau total website tidak sama dengan subtotal dikurangi potongan, draft tetap dibuat dan selisihnya ditulis di catatan.

## Mencocokkan buku

1. `websiteId` di katalog sama dengan ID variasi, ID produk, atau SKU. Produk bervariasi tidak dicocokkan lewat ID produk induk saja, supaya ukuran atau warna tidak tertukar.
2. Kalau tidak ada, judul yang persis sama dan hanya satu. Tidak memakai tebakan judul mirip.
3. Kalau tetap tidak ada, buku masuk sebagai "Belum cocok dengan katalog" dengan judul dan harga website.

Saat buku itu dicocokkan manual dan disimpan, ID website diingat di katalog kalau Website ID buku tersebut masih kosong.

## Tampilan di ERP

- Label **Orderan Website** dan nomornya (misalnya `#14301`) di baris, kartu HP, dan rincian.
- Nomor pesanan website bisa dicari.
- Draft selalu dibuka di form dulu sebelum Konfirmasi, seperti draft dari chat LINE.
- Kalau dibatalkan sesudah dikonfirmasi: peringatan merah "Dibatalkan pembeli di website".

## Pembatalan

### Dari website ke ERP

- Masih draft dan belum menerima uang: SO menjadi Dibatalkan.
- Sudah dikonfirmasi: status, stok, dan jurnal tidak disentuh. Hanya peringatan yang muncul, lalu orang yang memutuskan.
- Belum pernah masuk ERP: tidak dibuat.

### Dari ERP ke website

- SO yang punya `websiteOrder` berubah menjadi Dibatalkan, di tahap mana pun: trigger Firestore `cancelWebsiteOrder` mengirim pembatalan bertanda tangan HMAC ke website. Website mengubah pesanan menjadi Dibatalkan, mengembalikan stok dan kupon, dan mengirim email pembatalan ke pembeli.
- Jendela konfirmasi batal di ERP menyebut akibat ini: "Pesanan website #14301 ikut batal dan pembeli menerima email."
- Return tidak ikut membatalkan, termasuk saat bukunya sudah diambil kembali.
- Draft dan Pending yang belum dibayar selama ini hanya punya **Hapus order**. Untuk order website tombol itu diganti **Batalkan order**, supaya ordernya tetap tersimpan dan pembatalannya sampai ke website.
- Transfer yang sudah dibayar: pesanan ikut batal, tetapi uang tidak dikembalikan otomatis. ERP mengingatkan untuk mengembalikannya sendiri.
- Kalau SO sisa dari kirim sebagian masih berjalan, website tidak dibatalkan dan ERP memberi tahu alasannya.
- Pesanan website yang sudah Selesai atau Dikembalikan uangnya tidak diubah; ERP memberi peringatan.
- Pembatalan yang dibalik di ERP tidak menghidupkan pesanan website, karena pembeli sudah menerima email. ERP memberi peringatan.
- Hasilnya disimpan di `websiteOrder.cancelSync` (`waiting`, `done`, `failed`) dan tampil di rincian. Gagal dicoba lagi otomatis; kalau tetap gagal muncul tombol **Batalkan di website**.
- Tidak berputar: pembatalan yang berasal dari website ditandai `websiteOrder.cancelledBy: 'website'` dan tidak dikirim balik. Website yang menerima pesanan yang sudah batal menjawab berhasil tanpa mengirim email lagi.

## Keamanan dan gangguan

- Setiap kiriman memakai HMAC-SHA256 atas waktu dan isi. Tanda tangan salah atau lebih tua dari 5 menit ditolak. Kunci disimpan di Firebase Secret dan di `wp-config.php`, tidak di kode.
- ID dokumen `web_<id pesanan>` dan satu transaksi Firestore untuk nomor SO dan draft, jadi kiriman ganda tidak membuat dua SO.
- Gagal: dicoba lagi setelah 1 menit, 5 menit, 30 menit, 2 jam, 6 jam, dan 24 jam. Sesudah itu toko mendapat email, dan halaman pesanan WooCommerce punya tombol **Kirim ke ERP**.
- Foto gagal disimpan: draft tetap dibuat dengan catatan "Foto alamat ada di WooCommerce".
- Log tidak memuat nama, HP, alamat, atau foto.

## Bagian kode

- `src/lib/website-order.ts`: mengubah pesanan menjadi draft dan mencocokkan buku. Murni, tanpa Firebase.
- `src/server/website-order.ts`: tanda tangan, foto, transaksi, pembatalan.
- `functions/index.js`, `firebase.json`: fungsi dan alamatnya.
- Sales Orders: label, pencarian, peringatan, promo, dan mengingat Website ID.
- `website/kangen-buku-indo/inc/erp.php`: antrean, kiriman, percobaan ulang, tombol, dan penerima pembatalan.

Dikerjakan di worktree sendiri dari `main`. `feat/transfer-cod` sudah ada di `main` (9b75a4e).

## Pengujian

1. Tes otomatis: COD, transfer, tiga tujuan, promo, variasi, buku tidak cocok, selisih total.
2. Emulator: kiriman ganda, tanda tangan salah, foto gagal, batal dari kedua arah, sebelum dan sesudah Konfirmasi, tanpa berputar.
3. coba.kangenbukuindo.com mengirim dengan tanda `uji`. Fungsi memeriksa semuanya dan mengembalikan calon draft, tetapi tidak menyimpan apa pun di ERP.
4. Sesudah tayang: dua pesanan COD sungguhan dari Felix. Yang pertama diperiksa di ERP, lalu dibatalkan dari ERP dan dicek di website. Pesanan kedua dibatalkan dari website dan dicek di ERP.

## Urutan tayang

Fungsi dan ERP dulu, lalu tema. Pengiriman punya sakelar di WordPress dan awalnya mati. Mematikannya menghentikan kiriman tanpa mengganggu checkout. Hanya pesanan yang dibuat sesudah sakelar dinyalakan yang terkirim otomatis.
