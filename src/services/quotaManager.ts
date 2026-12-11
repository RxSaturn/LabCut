import { MONETIZATION_CONFIG } from '../config/monetization';

const LOCAL_STORAGE_KEY = 'labcut_daily_quota_v1';
const IDB_NAME = 'labcut_quota_db';
const IDB_STORE = 'daily_quota';
const IDB_RECORD_KEY = 'current';
const BROADCAST_CHANNEL_NAME = 'labcut_quota_sync';
const INTEGRITY_SALT = 'LabCut::v1.0::QuotaGuard::9f3c7e2b';

export interface StoredQuotaRecord {
  date: string;
  used: number;
  bonusAdsWatched: number;
  checksum: string;
}

export interface QuotaSnapshot {
  date: string;
  used: number;
  limit: number;
  remaining: number;
  bonusAdsWatched: number;
  maxAdsPerDay: number;
  adsRemaining: number;
  canWatchMoreAds: boolean;
}

export interface QuotaCheckResult {
  allowed: boolean;
  requested: number;
  remaining: number;
  shortfall: number;
  snapshot: QuotaSnapshot;
}

export interface GrantRewardResult {
  granted: boolean;
  addedDownloads: number;
  reason?: 'invalid_token' | 'daily_ad_cap_reached';
  snapshot: QuotaSnapshot;
}

/**
 * Returns local calendar date formatted as YYYY-MM-DD so quota renews at local midnight.
 */
export function getLocalDateKey(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getClientFingerprint(): string {
  try {
    const tz =
      typeof Intl !== 'undefined' && Intl.DateTimeFormat
        ? Intl.DateTimeFormat().resolvedOptions().timeZone || 'local'
        : 'local';
    const sw = typeof window !== 'undefined' && window.screen ? window.screen.width : 0;
    const sh = typeof window !== 'undefined' && window.screen ? window.screen.height : 0;
    const dpr = typeof window !== 'undefined' ? Math.round((window.devicePixelRatio || 1) * 10) : 10;
    return `${tz}|${sw}x${sh}|${dpr}`;
  } catch {
    return 'local|0x0|10';
  }
}

/**
 * Deterministic dual-lane FNV-1a 64-bit hex signature with internal salt + lightweight
 * device/timezone fingerprint to detect casual DevTools manual JSON tampering.
 */
export function computeQuotaChecksum(
  date: string,
  used: number,
  bonusAdsWatched: number
): string {
  const payload = `${INTEGRITY_SALT}|${getClientFingerprint()}|${date}|u:${used}|b:${bonusAdsWatched}`;
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < payload.length; i++) {
    const ch = payload.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= ch ^ ((i * 31) & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

function createSignedRecord(
  date: string,
  used: number,
  bonusAdsWatched: number
): StoredQuotaRecord {
  const safeAds = Math.max(0, Math.min(MONETIZATION_CONFIG.MAX_ADS_PER_DAY, Math.floor(bonusAdsWatched)));
  const safeUsed = Math.max(0, Math.floor(used));
  return {
    date,
    used: safeUsed,
    bonusAdsWatched: safeAds,
    checksum: computeQuotaChecksum(date, safeUsed, safeAds),
  };
}

function validateRecord(
  raw: unknown,
  today: string
): { status: 'missing' | 'stale' | 'valid' | 'tampered'; record?: StoredQuotaRecord } {
  if (!raw || typeof raw !== 'object') return { status: 'missing' };
  const candidate = raw as Partial<StoredQuotaRecord>;
  if (typeof candidate.date !== 'string') return { status: 'tampered' };
  if (candidate.date !== today) return { status: 'stale' };

  if (
    typeof candidate.used !== 'number' ||
    !Number.isFinite(candidate.used) ||
    candidate.used < 0 ||
    typeof candidate.bonusAdsWatched !== 'number' ||
    !Number.isFinite(candidate.bonusAdsWatched) ||
    candidate.bonusAdsWatched < 0 ||
    candidate.bonusAdsWatched > MONETIZATION_CONFIG.MAX_ADS_PER_DAY ||
    typeof candidate.checksum !== 'string'
  ) {
    return { status: 'tampered' };
  }

  const expected = computeQuotaChecksum(candidate.date, candidate.used, candidate.bonusAdsWatched);
  if (candidate.checksum !== expected) {
    return { status: 'tampered' };
  }

  return {
    status: 'valid',
    record: {
      date: candidate.date,
      used: Math.floor(candidate.used),
      bonusAdsWatched: Math.floor(candidate.bonusAdsWatched),
      checksum: candidate.checksum,
    },
  };
}

function readLocalStorageRaw(): { present: boolean; parsed: unknown; corrupt: boolean } {
  if (typeof localStorage === 'undefined') {
    return { present: false, parsed: null, corrupt: false };
  }
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (raw === null) return { present: false, parsed: null, corrupt: false };
    return { present: true, parsed: JSON.parse(raw), corrupt: false };
  } catch {
    return { present: true, parsed: null, corrupt: true };
  }
}

function writeLocalStorageRecord(record: StoredQuotaRecord): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(record));
  } catch {
    // Storage quota or private browsing restriction
  }
}

function openQuotaDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const request = indexedDB.open(IDB_NAME, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function readIdbRaw(): Promise<{ present: boolean; parsed: unknown }> {
  const db = await openQuotaDb();
  if (!db) return { present: false, parsed: null };
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const req = store.get(IDB_RECORD_KEY);
      req.onsuccess = () => {
        const val = req.result;
        db.close();
        resolve({ present: val !== undefined, parsed: val ?? null });
      };
      req.onerror = () => {
        db.close();
        resolve({ present: false, parsed: null });
      };
    } catch {
      db.close();
      resolve({ present: false, parsed: null });
    }
  });
}

async function writeIdbRecord(record: StoredQuotaRecord): Promise<void> {
  const db = await openQuotaDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(record, IDB_RECORD_KEY);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

function recordToSnapshot(record: StoredQuotaRecord): QuotaSnapshot {
  const limit =
    MONETIZATION_CONFIG.DAILY_BASE_LIMIT +
    record.bonusAdsWatched * MONETIZATION_CONFIG.REWARD_AD_BONUS;
  const remaining = Math.max(0, limit - record.used);
  const adsRemaining = Math.max(0, MONETIZATION_CONFIG.MAX_ADS_PER_DAY - record.bonusAdsWatched);
  return {
    date: record.date,
    used: record.used,
    limit,
    remaining,
    bonusAdsWatched: record.bonusAdsWatched,
    maxAdsPerDay: MONETIZATION_CONFIG.MAX_ADS_PER_DAY,
    adsRemaining,
    canWatchMoreAds: adsRemaining > 0,
  };
}

class QuotaManager {
  private currentRecord: StoredQuotaRecord;
  private listeners = new Set<(snapshot: QuotaSnapshot) => void>();
  private validRewardTokens = new Set<string>();
  private channel: BroadcastChannel | null = null;
  private initialized = false;

  constructor() {
    const today = getLocalDateKey();
    const ls = readLocalStorageRaw();
    if (ls.corrupt) {
      this.currentRecord = createSignedRecord(today, MONETIZATION_CONFIG.DAILY_BASE_LIMIT, 0);
    } else {
      const validated = validateRecord(ls.parsed, today);
      if (validated.status === 'tampered') {
        this.currentRecord = createSignedRecord(today, MONETIZATION_CONFIG.DAILY_BASE_LIMIT, 0);
      } else if (validated.status === 'valid' && validated.record) {
        this.currentRecord = validated.record;
      } else {
        this.currentRecord = createSignedRecord(today, 0, 0);
      }
    }
  }

  private ensureCrossTabSync(): void {
    if (this.initialized || typeof window === 'undefined') return;
    this.initialized = true;

    if (typeof BroadcastChannel !== 'undefined') {
      try {
        this.channel = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
        this.channel.onmessage = () => {
          void this.syncFromStorage();
        };
      } catch {
        this.channel = null;
      }
    }

    window.addEventListener('storage', (event) => {
      if (event.key === LOCAL_STORAGE_KEY || event.key === null) {
        void this.syncFromStorage();
      }
    });
  }

  private emit(): void {
    const snap = this.getSnapshot();
    for (const listener of this.listeners) {
      listener(snap);
    }
  }

  private broadcast(): void {
    try {
      this.channel?.postMessage({ type: 'QUOTA_UPDATED', ts: Date.now() });
    } catch {
      // Ignore closed channel
    }
  }

  private async persistAndNotify(record: StoredQuotaRecord): Promise<void> {
    this.currentRecord = record;
    writeLocalStorageRecord(record);
    await writeIdbRecord(record);
    this.emit();
    this.broadcast();
  }

  /**
   * Reconciles localStorage + IndexedDB for today's local date.
   * Always enforces the highest `used` count across stores and penalizes manual tampering.
   */
  public async syncFromStorage(): Promise<QuotaSnapshot> {
    this.ensureCrossTabSync();
    const today = getLocalDateKey();

    const lsRaw = readLocalStorageRaw();
    const idbRaw = await readIdbRaw();

    const lsState: {
      status: 'missing' | 'stale' | 'valid' | 'tampered';
      record?: StoredQuotaRecord;
    } = lsRaw.corrupt ? { status: 'tampered' } : validateRecord(lsRaw.parsed, today);
    const idbState = validateRecord(idbRaw.parsed, today);

    let nextRecord: StoredQuotaRecord;

    if (lsState.status === 'tampered' || idbState.status === 'tampered') {
      // Tampering detected in DevTools -> assume daily base quota exhausted for today
      const highestKnownUsed = Math.max(
        MONETIZATION_CONFIG.DAILY_BASE_LIMIT,
        lsState.record?.used ?? 0,
        idbState.record?.used ?? 0
      );
      nextRecord = createSignedRecord(today, highestKnownUsed, 0);
    } else {
      const candidates: StoredQuotaRecord[] = [];
      if (lsState.status === 'valid' && lsState.record) candidates.push(lsState.record);
      if (idbState.status === 'valid' && idbState.record) candidates.push(idbState.record);

      if (candidates.length === 0) {
        nextRecord = createSignedRecord(today, 0, 0);
      } else {
        // Highest `used` always wins so clearing only localStorage cannot reset daily quota
        const maxUsed = Math.max(...candidates.map((c) => c.used));
        const maxBonusAds = Math.max(...candidates.map((c) => c.bonusAdsWatched));
        nextRecord = createSignedRecord(today, maxUsed, maxBonusAds);
      }
    }

    const changed =
      this.currentRecord.date !== nextRecord.date ||
      this.currentRecord.used !== nextRecord.used ||
      this.currentRecord.bonusAdsWatched !== nextRecord.bonusAdsWatched ||
      this.currentRecord.checksum !== nextRecord.checksum;

    this.currentRecord = nextRecord;

    // Mirror reconciled record into both stores whenever either store is missing/stale/diverged
    const lsNeedsMirror =
      !lsRaw.present ||
      lsState.status !== 'valid' ||
      lsState.record?.used !== nextRecord.used ||
      lsState.record?.bonusAdsWatched !== nextRecord.bonusAdsWatched;
    const idbNeedsMirror =
      !idbRaw.present ||
      idbState.status !== 'valid' ||
      idbState.record?.used !== nextRecord.used ||
      idbState.record?.bonusAdsWatched !== nextRecord.bonusAdsWatched;

    if (lsNeedsMirror) writeLocalStorageRecord(nextRecord);
    if (idbNeedsMirror) await writeIdbRecord(nextRecord);
    if (changed) this.emit();

    return recordToSnapshot(nextRecord);
  }

  public getSnapshot(): QuotaSnapshot {
    const today = getLocalDateKey();
    if (this.currentRecord.date !== today) {
      this.currentRecord = createSignedRecord(today, 0, 0);
    }
    return recordToSnapshot(this.currentRecord);
  }

  public subscribe(listener: (snapshot: QuotaSnapshot) => void): () => void {
    this.ensureCrossTabSync();
    this.listeners.add(listener);
    void this.syncFromStorage();
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * Checks whether `count` images can be downloaded after syncing both stores.
   */
  public async canDownload(count: number): Promise<QuotaCheckResult> {
    const requested = Math.max(1, Math.floor(count));
    const snapshot = await this.syncFromStorage();
    const allowed = snapshot.remaining >= requested;
    return {
      allowed,
      requested,
      remaining: snapshot.remaining,
      shortfall: Math.max(0, requested - snapshot.remaining),
      snapshot,
    };
  }

  /**
   * Debits `count` downloaded images atomically across both stores and notifies all open tabs.
   */
  public async consumeDownloads(count: number): Promise<QuotaSnapshot> {
    const amount = Math.max(1, Math.floor(count));
    const snap = await this.syncFromStorage();
    const nextRecord = createSignedRecord(snap.date, snap.used + amount, snap.bonusAdsWatched);
    await this.persistAndNotify(nextRecord);
    return recordToSnapshot(nextRecord);
  }

  /**
   * Issues a single-use in-memory reward session token after verified ad completion.
   */
  public issueAdSessionToken(): string {
    const token =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `ad_${Date.now()}_${Math.random().toString(36).slice(2)}`;
    this.validRewardTokens.add(token);
    return token;
  }

  /**
   * Validates and consumes a one-time session token to grant +REWARD_AD_BONUS downloads today.
   */
  public async grantAdReward(sessionToken: string): Promise<GrantRewardResult> {
    const snap = await this.syncFromStorage();
    if (!sessionToken || !this.validRewardTokens.has(sessionToken)) {
      return {
        granted: false,
        addedDownloads: 0,
        reason: 'invalid_token',
        snapshot: snap,
      };
    }

    this.validRewardTokens.delete(sessionToken);

    if (snap.bonusAdsWatched >= MONETIZATION_CONFIG.MAX_ADS_PER_DAY) {
      return {
        granted: false,
        addedDownloads: 0,
        reason: 'daily_ad_cap_reached',
        snapshot: snap,
      };
    }

    const nextRecord = createSignedRecord(snap.date, snap.used, snap.bonusAdsWatched + 1);
    await this.persistAndNotify(nextRecord);
    return {
      granted: true,
      addedDownloads: MONETIZATION_CONFIG.REWARD_AD_BONUS,
      snapshot: recordToSnapshot(nextRecord),
    };
  }
}

export const quotaManager = new QuotaManager();
