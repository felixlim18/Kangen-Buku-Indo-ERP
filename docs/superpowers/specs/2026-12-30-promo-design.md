# Tab Promo dan diskon yang tersambung ke SO

Disetujui Felix 2026-12-30 lewat mockup (https://claude.ai/artifact/KHfSYareyKWqjWnNkZHCQi) ditambah saran 1, 2, 3, 4, 6, 7, 8.
Saran 5 (CS AI membaca promo) tidak dikerjakan.

## Data
- Koleksi `promos`: nama, jenis, aturan, buku (`all` atau daftar id), tanggal mulai dan sampai, pembeli, otomatis, batas order, sekali per pembeli, dihentikan.
- SO: `promoId`, `promoName`, `promoCents`. `promoCents` adalah BAGIAN dari `discount`, jadi total, jurnal, iOPEN, piutang, dan laporan lama tidak berubah cara hitungnya.
- Baris buku SO: `promoPerUnit` (sen, boleh pecahan) dan `promoFree` (jumlah yang gratis). Per unit supaya tetap benar kalau SO dikirim sebagian.
- Jumlah pemakaian dihitung dari SO, tanpa penghitung terpisah: order batal dan return mengembalikan kuota dengan sendirinya.

## Jenis
Potongan harga, Beli banyak (bertingkat), Kelipatan buku, Minimal belanja, Paket buku, Hadiah buku (beli N gratis M: yang termurah atau judul tertentu).
Potongan promo dibulatkan ke NT$ utuh. Buku gratis, tagihan salah kirim, dan buku yang pindah ke SO lain tidak ikut dihitung.

### Kelipatan buku (`multi`, ditambahkan 2026-12-30)
Tiap `setQty` buku dipotong `setCents`, berlaku kelipatan: potongan = (jumlah buku yang ikut dibagi N, dibulatkan ke bawah) x X.
- Judul boleh sama atau dicampur dari daftar buku yang ikut. Harga nego tetap dapat, karena syaratnya jumlah buku.
- Potongan dibagi ke semua baris yang ikut menurut harganya, dan tidak melebihi harga bukunya.
- `value` selalu disimpan 0. ERP versi lama yang masih terbuka membaca jenis yang tidak dikenal sebagai Potongan harga, jadi dengan 0 tidak ada potongan yang salah.
- Cek rugi: persen terburuk = X / (N x harga termurah di daftar) per jenis pembeli, paling besar 100%, diterapkan ke harga tiap buku.
- Isian: N minimal 2, X lebih dari 0, X tidak melebihi N x harga termurah untuk semua jenis pembeli yang dipilih.
- `firestore.rules` tidak berubah: pengaman ruginya tetap lewat `lossBooks`.

### Harga minimal per buku (`minPriceCents`, ditambahkan 2026-12-30)
Isian yang boleh dikosongkan: buku ikut promo hanya kalau harga satuannya (`unitPrice` di order, sebelum potongan promo) sama dengan atau di atas harga itu. 0 = semua harga ikut, dan promo lama tanpa field ini tetap sama hasilnya.
- Buku di bawah harga minimal dianggap tidak ikut: tidak dihitung jumlahnya dan tidak dapat bagian potongan. Buku lain di order yang sama tetap dihitung.
- Tidak berlaku untuk Paket buku (disimpan 0). Judul hadiah yang dipilih khusus tidak perlu memenuhinya.
- Cek rugi, harga termurah, dan pemeriksaan isian hanya memakai buku yang memenuhi syarat, per jenis pembeli. Laju penjualan juga tidak menghitung buku di bawah harga itu.
- ERP versi lama belum mengenal aturan ini dan masih memotong buku murah, jadi semua perangkat harus dimuat ulang sebelum promonya dibuat.
- `firestore.rules` tidak berubah.

## Di SO
- Satu order satu promo. Order baru: promo otomatis dengan potongan terbesar terpasang sendiri, bisa diganti atau dikosongkan. "Diskon" tetap ada untuk potongan manual, ditambahkan di luar promo.
- Order lama: promo tidak pernah dipasang sendiri. Kalau isinya tidak berubah, potongannya tetap seperti waktu disimpan, walaupun promonya sudah diubah atau dihentikan.
- Order lama yang isi atau jenis pembelinya berubah: promonya dihitung ulang dengan aturan promo sekarang, tanpa melihat tanggal dan kuota. Kalau potongannya berubah atau hilang, muncul konfirmasi sebelum disimpan.
- Order yang sudah diproses terkunci seperti sekarang.

## Komisi
Persen penjualan dan bagi hasil dihitung dari harga sesudah promo; hadiah promo tidak dihitung sebagai buku untuk komisi per buku.
Bagi hasil dengan harga sepakat tidak berubah. Diskon manual tidak mengurangi komisi, sama seperti sebelumnya.

## Pengaman rugi
Tiap buku dicek pada diskon terbesar yang mungkin, di harga terendah dari pembeli yang dipilih, dibanding modal rata-rata.
Promo dengan buku rugi hanya bisa disimpan owner (juga di firestore.rules lewat `lossBooks`). Admin tetap bisa menghentikannya.

## Stok lama
Buku yang ada di gudang, tidak terjual 90 hari, tidak baru datang (60 hari), dan belum ikut promo. Dipilih lalu dibuka di jendela Buat promo.

## Laporan
Penjualan: kartu Hasil promo berisi SO, penjualan, diskon, laba kotor, dan buku terjual per hari sebelum dibanding selama promo.

## Batasan
Dua admin yang menyimpan order terakhir dari kuota pada detik yang sama bisa melewati kuota satu order.
