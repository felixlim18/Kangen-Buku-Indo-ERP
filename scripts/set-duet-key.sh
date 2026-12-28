#!/usr/bin/env bash
# Buat kunci baru untuk sambungan Claude Duet (src/server/duet.ts), simpan ke Firebase Secret Manager, lalu salin ke clipboard.
# Kuncinya tidak tampil di layar. Dijalankan lagi = kunci lama berhenti berlaku setelah fungsi duetMcp di-deploy ulang.
# Pakai: npm run duet:setup
set -euo pipefail
cd "$(dirname "$0")/.."

KEY=$(openssl rand -hex 32)
printf %s "$KEY" | firebase functions:secrets:set DUET_API_KEY --data-file=-
printf %s "$KEY" | pbcopy
echo "✅ Kunci tersimpan dan sudah disalin. Tempel di Claude: Customize > Connectors > Add custom connector > API key (Authorization: Bearer)."
