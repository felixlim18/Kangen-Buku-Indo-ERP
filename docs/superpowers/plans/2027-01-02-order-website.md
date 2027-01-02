# Order website masuk ke ERP: rencana kerja

Rancangan: `docs/superpowers/specs/2027-01-02-order-website-design.md`. Dikerjakan di `feat/order-website`.

- [ ] 1. `src/lib/website-order.ts` + `scripts/test-website-order.ts`: pesanan jadi draft, pencocokan buku, keadaan batal, teks peringatan.
- [ ] 2. `src/server/website-order.ts` + `scripts/emulator/test-website-order.ts`: tanda tangan, simpan sekali, foto, batal dua arah.
- [ ] 3. `functions/index.js`, `firebase.json`, `scripts/set-website-key.sh`: `websiteOrder`, `cancelWebsiteOrder`, kunci, Meta tidak dobel.
- [ ] 4. Sales Orders: label, nomor, pencarian, peringatan, Batalkan order, Website ID diingat.
- [ ] 5. Tema website `inc/erp.php`: antrean, percobaan ulang, halaman pengaturan, penerima pembatalan. Sumbernya di folder `website/` (tidak masuk git).
- [ ] 6. Tes penuh, build, lihat di browser, PR draft. Tayang hanya sesudah Felix setuju.
