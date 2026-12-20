import { useState, useEffect } from 'react';
import { doc, onSnapshot, setDoc } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import { requireOnline } from './settings-store';

export interface BrandingSettings {
  logoUrl: string;
  iconUrl?: string;
  namaUsaha: string;
  alamat: string;
  kontak: string;
  // Shown in Rincian Sales Order for "Post Office" orders, so the buyer can be told where to transfer.
  rekeningPribadi?: string;
}

export const DEFAULT_BRANDING: BrandingSettings = {
  logoUrl: '',
  iconUrl: '',
  namaUsaha: 'KangenBukuIndo',
  alamat: '',
  kontak: ''
};

export interface LineSettings {
  channelAccessToken: string;
  channelSecret: string;
  ownerUserId: string;
  resellerUserId: string;
  notifyOwnerNewOrder: boolean;
  notifyResellerNewOrder: boolean;
  notifyReadyToShip?: boolean; // card "SO siap dikirim" ke owner (Cloud Function notifyReadyToShip)
  notifyReturn?: boolean; // card "SO dikembalikan" saat SO jadi Return (Cloud Function notifyReturnOnWrite)
  notifyIopenAutoOrder?: boolean; // hasil Auto Order iOPEN (Cloud Function notifyIopenAutoOrderOnWrite)
  notifyDailyOrderReport?: boolean; // laporan jumlah orderan kemarin jam 08:00 (Cloud Function dailyOrderReport)
  enabled: boolean;
}

export const DEFAULT_LINE_SETTINGS: LineSettings = {
  channelAccessToken: '',
  channelSecret: '',
  ownerUserId: '',
  resellerUserId: '',
  notifyOwnerNewOrder: true,
  notifyResellerNewOrder: true,
  enabled: true
};

const LOCAL_BRANDING_KEY = 'kbi_branding_settings_v1';
const LOCAL_LINE_SETTINGS_KEY = 'kbi_line_settings_v1';

// Token & secret LINE tidak pernah disimpan di localStorage (dulu tersalin ke
// browser setiap staff). Salinan lama yang masih berisi secret dibersihkan di sini.
const withoutLineSecrets = (s: LineSettings): LineSettings =>
  ({ ...s, channelAccessToken: '', channelSecret: '' });

export function getStoredLineSettings(): LineSettings {
  if (typeof window === 'undefined') return DEFAULT_LINE_SETTINGS;
  try {
    const raw = localStorage.getItem(LOCAL_LINE_SETTINGS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed.channelAccessToken || parsed.channelSecret) {
        localStorage.setItem(LOCAL_LINE_SETTINGS_KEY, JSON.stringify(withoutLineSecrets(parsed)));
      }
      return withoutLineSecrets({ ...DEFAULT_LINE_SETTINGS, ...parsed });
    }
  } catch (e) {
    console.warn('Failed to parse local line settings:', e);
  }
  return DEFAULT_LINE_SETTINGS;
}

export function getStoredBranding(): BrandingSettings {
  if (typeof window === 'undefined') return DEFAULT_BRANDING;
  try {
    const raw = localStorage.getItem(LOCAL_BRANDING_KEY);
    if (raw) {
      return { ...DEFAULT_BRANDING, ...JSON.parse(raw) };
    }
  } catch (e) {
    console.warn('Failed to parse local branding settings:', e);
  }
  return DEFAULT_BRANDING;
}

/** Alamat dan kontak untuk invoice dan laporan. Contoh isian lama ("09xx-xxx") tidak ikut dicetak. */
export const brandLines = (b: BrandingSettings): string[] =>
  [b.alamat, b.kontak].map((v) => (v || '').trim()).filter((v) => v && !/x{3}/i.test(v));

export function useSettings() {
  const [branding, setBranding] = useState<BrandingSettings>(getStoredBranding);
  const [lineSettings, setLineSettings] = useState<LineSettings>(getStoredLineSettings);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    // Listen to Firestore branding
    const unsubBranding = onSnapshot(doc(db, 'settings', 'branding'), (snap) => {
      const cached = snap.metadata.fromCache;
      if (snap.exists()) {
        const data = snap.data() as BrandingSettings;
        const merged = { ...DEFAULT_BRANDING, ...data };
        setBranding(merged);
        localStorage.setItem(LOCAL_BRANDING_KEY, JSON.stringify(merged));
      } else if (!cached) {
        // Belum pernah diisi. Jawaban dari cache tidak dipercaya: saat offline, isian asli bisa tertimpa.
        setDoc(doc(db, 'settings', 'branding'), DEFAULT_BRANDING).catch(() => {});
      }
      setLoading(false);
    }, (err) => {
      handleFirestoreError(err, OperationType.GET, 'settings/branding');
      setLoading(false);
    });

    // Listen to Firestore line_settings
    const unsubLine = onSnapshot(doc(db, 'settings', 'line'), (snap) => {
      const cached = snap.metadata.fromCache;
      if (snap.exists()) {
        const data = snap.data() as LineSettings;
        const merged = { ...DEFAULT_LINE_SETTINGS, ...data };
        setLineSettings(merged);
        localStorage.setItem(LOCAL_LINE_SETTINGS_KEY, JSON.stringify(withoutLineSecrets(merged)));
      } else if (!cached) {
        setDoc(doc(db, 'settings', 'line'), DEFAULT_LINE_SETTINGS).catch(() => {});
      }
    }, (err: any) => {
      // settings/line hanya bisa dibaca owner; untuk staff ini memang ditolak.
      if (err?.code === 'permission-denied') return;
      handleFirestoreError(err, OperationType.GET, 'settings/line');
    });

    return () => {
      unsubBranding();
      unsubLine();
    };
  }, []);

  // Dynamically update browser favicon when iconUrl or logoUrl changes
  useEffect(() => {
    const iconToUse = branding.iconUrl || branding.logoUrl;
    if (iconToUse) {
      let link: HTMLLinkElement | null = document.querySelector("link[rel*='icon']");
      if (!link) {
        link = document.createElement('link');
        link.rel = 'icon';
        document.head.appendChild(link);
      }
      link.href = iconToUse;
    }
  }, [branding.iconUrl, branding.logoUrl]);

  // Keduanya hanya menulis kolom yang berubah dan melempar error kalau gagal; layar ikut berubah lewat onSnapshot di atas.
  const save = async (id: 'branding' | 'line', changes: object) => {
    requireOnline();
    await setDoc(doc(db, 'settings', id), changes, { merge: true });
  };
  const saveBranding = (changes: Partial<BrandingSettings>) => save('branding', changes);
  const saveLineSettings = (changes: Partial<LineSettings>) => save('line', changes);

  return { branding, lineSettings, loading, saveBranding, saveLineSettings };
}
