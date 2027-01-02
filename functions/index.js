const { onDocumentWritten } = require("firebase-functions/v2/firestore");
const { defineSecret } = require("firebase-functions/params");
const logger = require("firebase-functions/logger");
const admin = require("firebase-admin");
const crypto = require("crypto");

admin.initializeApp();

const META_CAPI_ACCESS_TOKEN = defineSecret("META_CAPI_ACCESS_TOKEN");

exports.sendMetaPurchaseEvent = onDocumentWritten(
  {
    document: "salesOrders/{orderId}",
    database: "ai-studio-53e52a01-a8d6-4019-9f99-16eb3032e0f7",
    // Sama dengan yang sudah ter-deploy; tanpa ini deploy bisa membuat salinan di us-central1.
    region: "asia-east1",
    secrets: [META_CAPI_ACCESS_TOKEN]
  },
  async (event) => {
    const change = event.data;
    const snap = change && change.after;
    if (!snap || !snap.exists) {
      logger.info("Dokumen dihapus / tidak ada data, dilewati.");
      return;
    }

    const orderData = snap.data();
    const orderId = event.params.orderId;

    // Jalan hanya saat order dibuat, atau saat orderType BARU berubah jadi "Meta Ads"
    // (mis. diisi belakangan). Edit lain, termasuk update flag kita sendiri, diabaikan.
    const beforeType = change.before && change.before.exists
      ? String(change.before.data().orderType || "").trim()
      : null;
    if (beforeType === "Meta Ads") {
      return;
    }

    // 1. ERROR HANDLING & IDEMPOTENCY: Cek apakah sudah pernah dikirim
    if (orderData.sudahDikirimKeMeta === true) {
      logger.info(`Skipped - order [${orderId}] sudah dikirim ke Meta sebelumnya.`);
      return;
    }

    // 2. FILTER LOGIC: Hanya proses untuk Meta Ads
    const rawOrderType = orderData.orderType || "";
    if (rawOrderType.trim() !== "Meta Ads") {
      logger.info(`Skipped - bukan Meta Ads. OrderType: "${rawOrderType}"`);
      return;
    }

    // Pesanan kangenbukuindo.com: Purchase-nya sudah dikirim oleh website
    if (orderData.websiteOrder) {
      logger.info(`Skipped - order [${orderId}] dari website.`);
      return;
    }

    // 3. NORMALISASI NOMOR TELEPON
    let phHash = null;
    let rawPhone = orderData.phoneNumber || "";
    // Hapus semua karakter non-digit
    let cleanPhone = rawPhone.replace(/\D/g, "");
    
    if (cleanPhone) {
      // Kalau diawali "09" dan panjang 10 digit, ubah ke format E.164 Taiwan
      if (cleanPhone.startsWith("09") && cleanPhone.length === 10) {
        cleanPhone = "886" + cleanPhone.substring(1);
        
        // HASHING dengan SHA-256
        phHash = crypto.createHash("sha256").update(cleanPhone).digest("hex");
      } else {
        logger.warn(`Nomor telepon tidak standar untuk di-hash: ${rawPhone}`);
        // Tetap lanjutkan proses tanpa field ph
      }
    }

    // 4. KONVERSI NILAI
    const totalPriceCents = orderData.totalPrice || 0;
    const valueTWD = totalPriceCents / 100;

    // 5. ORDER ID
    const metaOrderId = orderData.orderNumber || orderData.orderCode || orderId;

    // 6. EVENT TIME
    // Cari orderDate atau createdAt. Firestore Timestamp punya properti _seconds atau method toDate()
    let eventTimeSeconds = Math.floor(Date.now() / 1000); // fallback
    const rawDate = orderData.orderDate || orderData.createdAt;
    
    if (rawDate) {
      if (typeof rawDate.toDate === 'function') {
        eventTimeSeconds = Math.floor(rawDate.toDate().getTime() / 1000);
      } else if (rawDate._seconds) {
        eventTimeSeconds = rawDate._seconds;
      } else if (rawDate.seconds) {
        eventTimeSeconds = rawDate.seconds;
      }
    }

    // 7. SUSUN PAYLOAD
    const userData = {};
    if (phHash) {
      userData.ph = [phHash];
    }

    // Generate unique event_id untuk deduplication
    const eventId = `purchase_${metaOrderId}_${Date.now()}`;

    const payload = {
      data: [
        {
          event_name: "Purchase",
          event_time: eventTimeSeconds,
          event_id: eventId,
          action_source: "website",
          event_source_url: "https://kangenbukuindo.com",
          user_data: userData,
          custom_data: {
            currency: "TWD",
            value: valueTWD,
            order_id: metaOrderId
          }
        }
      ]
    };

    // 8. KIRIM via HTTPS POST
    const pixelId = "685632207744047";
    const accessToken = META_CAPI_ACCESS_TOKEN.value();
    const url = `https://graph.facebook.com/v21.0/${pixelId}/events?access_token=${accessToken}`;

    try {
      const response = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify(payload)
      });

      const result = await response.json();

      if (!response.ok) {
        logger.error(`Gagal kirim ke Meta untuk order [${orderId}]:`, {
          status: response.status,
          statusText: response.statusText,
          result: JSON.stringify(result)
        });
        return; // Jangan throw error supaya tidak retry berulang
      }

      logger.info(`Berhasil kirim Purchase untuk order [${orderId}]`, result);

      // 9. UPDATE DOKUMEN (Idempotency)
      await snap.ref.update({
        sudahDikirimKeMeta: true,
        dikirimKeMetaAt: admin.firestore.FieldValue.serverTimestamp()
      });

    } catch (error) {
      logger.error(`Error saat proses kirim ke Meta untuk order [${orderId}]:`, error);
    }
  }
);

// ---------------------------------------------------------------------------
// Sinkron role ERP -> custom claim Firebase Auth
//
// Aturan Firebase Storage tidak bisa membaca Firestore database bernama (ini
// bukan "(default)"), jadi siapa owner/staff disampaikan lewat custom claim
// `role` di token login. Sumber kebenarannya tetap /authorizedUsers/{email}
// (Manajemen User). Claim diisi saat dokumen itu berubah dan saat akun baru
// pertama kali login.
// ---------------------------------------------------------------------------
const functionsV1 = require("firebase-functions/v1");
const { getFirestore } = require("firebase-admin/firestore");

const ERP_DATABASE = "ai-studio-53e52a01-a8d6-4019-9f99-16eb3032e0f7";

const erpRoleFrom = (data) =>
  data && data.status !== "nonaktif" && ["owner", "staff"].includes(data.role) ? data.role : null;

async function applyRoleClaim(user, role) {
  const current = user.customClaims || {};
  if ((current.role || null) === role) return false;
  const next = { ...current };
  if (role) next.role = role; else delete next.role;
  await admin.auth().setCustomUserClaims(user.uid, next);
  // Akses dicabut / diturunkan -> paksa login ulang supaya token lama tak terpakai.
  if (!role || current.role === "owner") await admin.auth().revokeRefreshTokens(user.uid);
  return true;
}

exports.syncErpRoleClaims = onDocumentWritten(
  { document: "authorizedUsers/{email}", database: ERP_DATABASE, region: "asia-east1" },
  async (event) => {
    const email = String(event.params.email || "").toLowerCase();
    const role = erpRoleFrom(event.data && event.data.after && event.data.after.data());
    let user;
    try {
      user = await admin.auth().getUserByEmail(email);
    } catch (err) {
      if (err.code === "auth/user-not-found") return; // diisi saat akun pertama login
      throw err;
    }
    if (await applyRoleClaim(user, role)) {
      logger.info(`Claim role ${email} -> ${role || "(dihapus)"}`);
    }
  }
);

exports.syncErpRoleOnSignup = functionsV1.auth.user().onCreate(async (user) => {
  if (!user.email) return;
  const snap = await getFirestore(ERP_DATABASE).doc(`authorizedUsers/${user.email.toLowerCase()}`).get();
  const role = erpRoleFrom(snap.exists ? snap.data() : null);
  if (role && (await applyRoleClaim(user, role))) {
    logger.info(`Claim role ${user.email} -> ${role} (akun baru)`);
  }
});

// Webhook LINE + agent pencatat biaya (Freight In / Beban Lain-lain).
// Server Express (server.ts) hanya jalan lokal dan Hosting hanya file statis, jadi di production
// /api/line/webhook di-rewrite ke fungsi ini (firebase.json). Handler-nya src/server/line.ts,
// di-bundle ke ./lineWebhook.js oleh `npm run build:functions` (otomatis saat predeploy).
// Secret: firebase functions:secrets:set LINE_CHANNEL_SECRET dan GEMINI_API_KEY.
// Channel Access Token dibaca dari settings/line (Pengaturan -> Integrasi LINE).
const { onRequest } = require("firebase-functions/v2/https");
const LINE_CHANNEL_SECRET = defineSecret("LINE_CHANNEL_SECRET");
const GEMINI_API_KEY = defineSecret("GEMINI_API_KEY");

const LINE_CS_CHANNEL_SECRET = defineSecret("LINE_CS_CHANNEL_SECRET");
const LINE_CS_CHANNEL_ACCESS_TOKEN = defineSecret("LINE_CS_CHANNEL_ACCESS_TOKEN");

exports.lineWebhook = onRequest(
  // LINE_CS_CHANNEL_ACCESS_TOKEN: tombol "Kirim" draft CS mengirim balasan lewat bot CS.
  { region: "asia-east1", secrets: [LINE_CHANNEL_SECRET, GEMINI_API_KEY, LINE_CS_CHANNEL_ACCESS_TOKEN], timeoutSeconds: 120, memory: "512MiB", invoker: "public" },
  // req.rawBody disediakan Cloud Functions; dipakai verifikasi signature LINE.
  (req, res) => require("./lineWebhook").lineWebhookHandler(req, res),
);

// Webhook LINE OA "Kangenbukuindo CS": AI membuat draft balasan chat pelanggan, owner menyetujui
// lewat bot ERP (src/server/csAgent.ts). Secret: npm run line-cs:setup & npm run anthropic:setup.
const ANTHROPIC_API_KEY = defineSecret("ANTHROPIC_API_KEY");
exports.lineCsWebhook = onRequest(
  { region: "asia-east1", secrets: [LINE_CS_CHANNEL_SECRET, LINE_CS_CHANNEL_ACCESS_TOKEN, ANTHROPIC_API_KEY], timeoutSeconds: 120, memory: "512MiB", invoker: "public" },
  (req, res) => require("./lineWebhook").lineCsWebhookHandler(req, res),
);

// Tab "CS AI" di ERP (khusus owner): latihan chat dengan agent CS & buat usulan pelajaran sekarang.
// Hosting me-rewrite /api/cs/** ke fungsi ini (firebase.json).
exports.csAdmin = onRequest(
  { region: "asia-east1", secrets: [ANTHROPIC_API_KEY], timeoutSeconds: 120, memory: "512MiB", invoker: "public" },
  (req, res) => require("./lineWebhook").csAdminHandler(req, res),
);

// Endpoint ERP yang dulu hanya ada di server Cloud Run: import PO, kategori AI, notifikasi &
// tes LINE (src/server/erpApi.ts). Hosting me-rewrite path-nya ke fungsi ini (firebase.json),
// jadi fitur ini jalan di web.app. Login ERP diperiksa di handler (Firebase ID token).
exports.erpApi = onRequest(
  { region: "asia-east1", secrets: [GEMINI_API_KEY], timeoutSeconds: 300, memory: "1GiB", invoker: "public" },
  (req, res) => require("./lineWebhook").erpApiApp(req, res),
);

// Sambungan untuk Claude Duet (src/server/duet.ts): lihat isian bulanan yang belum lengkap dan catat Beban Lainnya.
// Secret: npm run duet:setup. Hosting me-rewrite /api/duet/mcp ke fungsi ini (firebase.json).
const DUET_API_KEY = defineSecret("DUET_API_KEY");
exports.duetMcp = onRequest(
  { region: "asia-east1", secrets: [DUET_API_KEY], timeoutSeconds: 60, memory: "1GiB", maxInstances: 2, invoker: "public" },
  (req, res) => require("./lineWebhook").duetApp(req, res),
);

// Pesanan kangenbukuindo.com (src/server/website-order.ts): pesanan baru jadi SO draft, dan pembatalan di ERP diteruskan ke website.
// Kunci: npm run website:setup, lalu tempel yang sama di wp-config.php. Hosting me-rewrite /api/website/order ke websiteOrder.
const WEBSITE_ORDER_KEY = defineSecret("WEBSITE_ORDER_KEY");
exports.websiteOrder = onRequest(
  { region: "asia-east1", secrets: [WEBSITE_ORDER_KEY], timeoutSeconds: 60, memory: "512MiB", maxInstances: 3, invoker: "public" },
  (req, res) => require("./lineWebhook").websiteOrderHandler(req, res),
);
// retry: website yang sedang tidak bisa dihubungi dicoba lagi otomatis, paling lama 24 jam.
exports.cancelWebsiteOrder = onDocumentWritten(
  { document: "salesOrders/{orderId}", database: ERP_DATABASE, region: "asia-east1", secrets: [WEBSITE_ORDER_KEY], timeoutSeconds: 60, memory: "256MiB", retry: true },
  async (event) => {
    const before = event.data && event.data.before && event.data.before.exists ? event.data.before.data() : null;
    const after = event.data && event.data.after && event.data.after.exists ? event.data.after.data() : null;
    if (!after || !after.websiteOrder || after.status !== "cancelled") return;
    const result = await require("./lineWebhook").cancelWebsiteOrder(event.params.orderId, before, after);
    if (result) logger.info(`Batal di website: ${event.params.orderId} ${result}`);
  },
);

// Card "SO siap dikirim" ke owner LINE (src/server/shipAgent.ts): SO Pending yang stoknya cukup,
// sudah waktunya kirim dan (kalau Transfer) sudah lunas. Dikirim langsung saat SO baru jadi Pending,
// lalu dicek ulang tiap 30 menit (24 jam) untuk SO yang baru siap belakangan. Tiap SO paling banyak
// sekali per hari; tombol di card dilayani lineWebhook. Ketik "siap kirim" di LINE untuk melihat semuanya.
const { onSchedule } = require("firebase-functions/v2/scheduler");

exports.notifyReadyToShip = onSchedule(
  { schedule: "every 30 minutes", timeZone: "Asia/Taipei", region: "asia-east1", timeoutSeconds: 120, memory: "512MiB" },
  async () => {
    const { sent } = await require("./lineWebhook").notifyReadyToShip();
    if (sent) logger.info(`Card SO siap kirim terkirim: ${sent}`);
  },
);

exports.notifyReadyToShipOnWrite = onDocumentWritten(
  { document: "salesOrders/{orderId}", database: ERP_DATABASE, region: "asia-east1", timeoutSeconds: 120, memory: "512MiB" },
  async (event) => {
    const { isShipCandidate, notifyReadyToShip } = require("./lineWebhook");
    const before = event.data && event.data.before && event.data.before.exists ? event.data.before.data() : null;
    const after = event.data && event.data.after && event.data.after.exists ? event.data.after.data() : null;
    // Hanya saat SO BARU memenuhi syarat (dibuat, draft jadi Pending, tanggal/pembayaran diubah);
    // edit lain pada SO yang sudah memenuhi syarat (mis. nomor order dari LINE) dilewati.
    if (!after || !isShipCandidate(after) || (before && isShipCandidate(before))) return;
    const { sent } = await notifyReadyToShip({ orderId: event.params.orderId });
    if (sent) logger.info(`Card SO siap kirim langsung: ${event.params.orderId}`);
  },
);

// Laporan pagi ke owner LINE: jumlah orderan kemarin per channel (tanpa Cancelled & draft),
// lalu pengingat semua SO yang masih berstatus Return.
exports.dailyOrderReport = onSchedule(
  { schedule: "every day 08:00", timeZone: "Asia/Taipei", region: "asia-east1", timeoutSeconds: 120, memory: "512MiB" },
  async () => {
    const { sendDailyOrderReport, sendDailyReturnReminder } = require("./lineWebhook");
    // Dua kiriman terpisah: gagal satu tidak membatalkan yang lain.
    try {
      const r = await sendDailyOrderReport();
      if (r) logger.info(`Laporan orderan harian terkirim: ${r.total}`);
    } catch (err) {
      logger.error("Laporan orderan harian gagal:", err);
    }
    // Pengingat SO yang masih Return: card per SO, tiap pagi sampai SO itu Diambil.
    try {
      const ret = await sendDailyReturnReminder();
      if (ret) logger.info(`Pengingat SO return terkirim: ${ret.count}`);
    } catch (err) {
      logger.error("Pengingat SO return gagal:", err);
    }
  },
);

// Usulan pelajaran AI CS (src/server/csAgent.ts): tiap malam Claude membaca chat 24 jam terakhir dan
// mengusulkan maks 5 pelajaran ke owner LINE (Setujui/Ubah/Tolak). Hanya yang disetujui dipakai AI.
exports.csDailyLessons = onSchedule(
  { schedule: "every day 21:00", timeZone: "Asia/Taipei", region: "asia-east1", secrets: [ANTHROPIC_API_KEY], timeoutSeconds: 300, memory: "512MiB" },
  async () => {
    const { count } = await require("./lineWebhook").csDailyLessons();
    logger.info(`Usulan pelajaran AI CS: ${count}`);
  },
);

// Card "SO dikembalikan" ke owner LINE saat status SO baru berubah jadi returned (sekali per SO),
// dengan nomor order/resi dan tombol cek status sesuai ekspedisi.
exports.notifyReturnOnWrite = onDocumentWritten(
  { document: "salesOrders/{orderId}", database: ERP_DATABASE, region: "asia-east1", timeoutSeconds: 60, memory: "256MiB" },
  async (event) => {
    const before = event.data && event.data.before && event.data.before.exists ? event.data.before.data() : null;
    const after = event.data && event.data.after && event.data.after.exists ? event.data.after.data() : null;
    if (!after || after.status !== "returned" || (before && before.status === "returned")) return;
    if (await require("./lineWebhook").notifyReturn(event.params.orderId)) {
      logger.info(`Card SO return terkirim: ${event.params.orderId}`);
    }
  },
);

// Hasil Auto Order iOPEN (SO 7-Eleven COD dibuatkan order di iOPEN Mall oleh extension KBI lewat ERP):
// pesan ke owner LINE setiap kali satu percobaan selesai (berhasil / gagal / perlu dicek).
exports.notifyIopenAutoOrderOnWrite = onDocumentWritten(
  { document: "salesOrders/{orderId}", database: ERP_DATABASE, region: "asia-east1", timeoutSeconds: 60, memory: "256MiB" },
  async (event) => {
    const before = event.data && event.data.before && event.data.before.exists ? event.data.before.data() : null;
    const after = event.data && event.data.after && event.data.after.exists ? event.data.after.data() : null;
    const info = after && after.iopenAutoOrder;
    if (!info || !info.finishedAt || !["done", "failed", "unknown"].includes(info.state)) return;
    const prev = before && before.iopenAutoOrder;
    const ms = (t) => (t && typeof t.toMillis === "function" ? t.toMillis() : 0);
    if (prev && prev.state === info.state && ms(prev.finishedAt) === ms(info.finishedAt)) return;
    if (await require("./lineWebhook").notifyIopenAutoOrder({ id: event.params.orderId, ...after })) {
      logger.info(`Auto Order iOPEN dikabari: ${event.params.orderId} (${info.state})`);
    }
  },
);
