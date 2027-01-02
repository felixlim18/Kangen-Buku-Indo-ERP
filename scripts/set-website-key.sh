#!/usr/bin/env bash
# Buat kunci baru untuk sambungan kangenbukuindo.com (src/server/website-order.ts), simpan ke Firebase Secret Manager, lalu salin ke clipboard.
# Kuncinya tidak tampil di layar. Dijalankan lagi = kunci lama berhenti berlaku setelah websiteOrder dan cancelWebsiteOrder di-deploy ulang.
# Pakai: npm run website:setup
set -euo pipefail
cd "$(dirname "$0")/.."

KEY=$(openssl rand -hex 32)
printf %s "$KEY" | firebase functions:secrets:set WEBSITE_ORDER_KEY --data-file=-
printf "define( 'KBI_ERP_KUNCI', '%s' );" "$KEY" | pbcopy
echo "✅ Kunci tersimpan. Baris untuk wp-config.php sudah disalin: tempel di atas tulisan \"That's all, stop editing\"."
