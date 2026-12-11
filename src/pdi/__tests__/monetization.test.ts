import { beforeEach, describe, expect, it } from 'vitest';
import {
  buildPixPayload,
  buildQrSvgData,
  computeCrc16Ccitt,
  sanitizePixKey,
  verifyPixPayloadCrc,
} from '../../utils/pixPayload';
import { computeLogarithmicProgress } from '../../components/DownloadHoldModal';
import {
  computeQuotaChecksum,
  getLocalDateKey,
  quotaManager,
} from '../../services/quotaManager';
import { claimNativeSponsorToken } from '../../services/rewardedAdService';
import { MONETIZATION_CONFIG } from '../../config/monetization';

class MemoryStorage implements Storage {
  private map = new Map<string, string>();
  get length(): number {
    return this.map.size;
  }
  clear(): void {
    this.map.clear();
  }
  getItem(key: string): string | null {
    return this.map.has(key) ? this.map.get(key)! : null;
  }
  key(index: number): string | null {
    return Array.from(this.map.keys())[index] ?? null;
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  setItem(key: string, value: string): void {
    this.map.set(key, String(value));
  }
}

describe('PIX EMVCo BR Code Generator (pixPayload)', () => {
  it('sanitizes 11-digit BR mobile number (non-CPF) to E.164 +55 format while keeping valid CPF/email/UUID intact', () => {
    // 37998589863 is a Bambui/MG mobile number (not a valid CPF check digit) -> +5537998589863
    expect(sanitizePixKey('37998589863')).toBe('+5537998589863');
    expect(sanitizePixKey('(37) 99858-9863')).toBe('+5537998589863');
    expect(sanitizePixKey('+5537998589863')).toBe('+5537998589863');

    // Mathematically valid CPF (52998224725) stays 11 digits without +55
    expect(sanitizePixKey('529.982.247-25')).toBe('52998224725');

    // E-mail lowercased
    expect(sanitizePixKey('  Henrique@LabCut.dev ')).toBe('henrique@labcut.dev');

    // Random EVP UUID preserved
    const uuid = '123e4567-e89b-12d3-a456-426614174000';
    expect(sanitizePixKey(uuid)).toBe(uuid);
  });

  it('computes standard CRC16-CCITT (poly 0x1021, init 0xFFFF) matching EMVCo test vector', () => {
    // Classic CRC16-CCITT (FALSE) test vector for "123456789" === 0x29B1
    expect(computeCrc16Ccitt('123456789')).toBe('29B1');
  });

  it('builds valid EMVCo PIX payloads for R$ 2,50, R$ 5,00, custom amount, and open amount (omitting field 54)', () => {
    const p250 = buildPixPayload({ amount: 2.5 });
    expect(p250.startsWith('000201')).toBe(true);
    expect(p250).toContain('0014br.gov.bcb.pix');
    expect(p250).toContain('0114+5537998589863');
    expect(p250).toContain('52040000');
    expect(p250).toContain('5303986');
    expect(p250).toContain('54042.50');
    expect(p250).toContain('5802BR');
    expect(p250).toContain('5916HENRIQUE AUGUSTO');
    expect(p250).toContain('6006BAMBUI');
    expect(p250).toContain('62140510LABCUT2026');
    expect(verifyPixPayloadCrc(p250)).toBe(true);

    const p500 = buildPixPayload({ amount: 5.0 });
    expect(p500).toContain('54045.00');
    expect(verifyPixPayloadCrc(p500)).toBe(true);

    const pCustom = buildPixPayload({ amount: 42.75 });
    expect(pCustom).toContain('540542.75');
    expect(verifyPixPayloadCrc(pCustom)).toBe(true);

    const pOpen = buildPixPayload({ amount: null });
    expect(pOpen).not.toContain('530398654');
    expect(pOpen).toContain('53039865802BR');
    expect(verifyPixPayloadCrc(pOpen)).toBe(true);

    // Flipping any character must fail CRC verification
    const corrupted = `${p250.slice(0, -1)}${p250.endsWith('0') ? '1' : '0'}`;
    expect(verifyPixPayloadCrc(corrupted)).toBe(false);
  });

  it('generates CSP-safe inline SVG path geometry for QR codes without Data URLs', () => {
    const payload = buildPixPayload({ amount: 2.5 });
    const qr = buildQrSvgData(payload, 2);
    expect(qr.size).toBeGreaterThan(21);
    expect(qr.viewBox).toBe(`0 0 ${qr.size + 4} ${qr.size + 4}`);
    expect(qr.pathData).toMatch(/^M\d+ \d+h\d+v1h-\d+z/);
  });
});

describe('Logarithmic Download Hold Curve (+6s)', () => {
  it('accelerates early and eases monotonically to 100% at 6000ms', () => {
    const p0 = computeLogarithmicProgress(0, 6000);
    const p1500 = computeLogarithmicProgress(1500, 6000);
    const p3000 = computeLogarithmicProgress(3000, 6000);
    const p4500 = computeLogarithmicProgress(4500, 6000);
    const p6000 = computeLogarithmicProgress(6000, 6000);
    const pOver = computeLogarithmicProgress(9999, 6000);

    expect(p0).toBe(0);
    expect(p1500).toBeGreaterThan(54);
    expect(p1500).toBeLessThan(60);
    expect(p3000).toBeGreaterThan(76);
    expect(p3000).toBeLessThan(82);
    expect(p4500).toBeGreaterThan(89);
    expect(p4500).toBeLessThan(94);
    expect(p6000).toBe(100);
    expect(pOver).toBe(100);
  });
});

describe('Daily Quota Manager & Anti-Tampering', () => {
  const storage = new MemoryStorage();

  beforeEach(async () => {
    storage.clear();
    Object.defineProperty(globalThis, 'localStorage', {
      value: storage,
      configurable: true,
      writable: true,
    });
    await quotaManager.syncFromStorage();
  });

  it('starts with base daily limit (10), consumes counts accurately, and blocks shortfall', async () => {
    const initial = await quotaManager.syncFromStorage();
    expect(initial.limit).toBe(MONETIZATION_CONFIG.DAILY_BASE_LIMIT);
    expect(initial.remaining).toBe(10);

    const ok = await quotaManager.canDownload(4);
    expect(ok.allowed).toBe(true);
    expect(ok.shortfall).toBe(0);

    const afterConsume = await quotaManager.consumeDownloads(4);
    expect(afterConsume.used).toBe(4);
    expect(afterConsume.remaining).toBe(6);

    const blocked = await quotaManager.canDownload(7);
    expect(blocked.allowed).toBe(false);
    expect(blocked.shortfall).toBe(1);
  });

  it('enforces single-use reward tokens, grants +15 downloads, and caps at 3 rewarded ads per day (55 max)', async () => {
    // Rejects insufficient dwell time
    expect(claimNativeSponsorToken(14999)).toBeNull();

    // Grants 3 ads cleanly (+15 each = +45 bonus -> 55 total)
    for (let i = 1; i <= MONETIZATION_CONFIG.MAX_ADS_PER_DAY; i++) {
      const token = claimNativeSponsorToken(MONETIZATION_CONFIG.REWARD_AD_FALLBACK_MS);
      expect(token).toBeTruthy();

      const grant = await quotaManager.grantAdReward(token!);
      expect(grant.granted).toBe(true);
      expect(grant.addedDownloads).toBe(MONETIZATION_CONFIG.REWARD_AD_BONUS);
      expect(grant.snapshot.bonusAdsWatched).toBe(i);

      // Replaying the same token must fail
      const replay = await quotaManager.grantAdReward(token!);
      expect(replay.granted).toBe(false);
      expect(replay.reason).toBe('invalid_token');
    }

    const cappedSnapshot = await quotaManager.getSnapshot();
    expect(cappedSnapshot.limit).toBe(55);
    expect(cappedSnapshot.canWatchMoreAds).toBe(false);

    // 4th ad must be rejected by daily cap
    const fourthToken = claimNativeSponsorToken(MONETIZATION_CONFIG.REWARD_AD_FALLBACK_MS);
    const fourthGrant = await quotaManager.grantAdReward(fourthToken!);
    expect(fourthGrant.granted).toBe(false);
    expect(fourthGrant.reason).toBe('daily_ad_cap_reached');
  });

  it('detects manual localStorage JSON tampering and marks daily quota exhausted', async () => {
    const today = getLocalDateKey();
    const validSig = computeQuotaChecksum(today, 3, 0);
    expect(validSig).toHaveLength(16);

    // Simulate user editing localStorage manually to reset `used` to 0 with bogus checksum
    storage.setItem(
      'labcut_daily_quota_v1',
      JSON.stringify({
        date: today,
        used: 0,
        bonusAdsWatched: 0,
        checksum: 'deadbeef00000000',
      })
    );

    const afterTamper = await quotaManager.syncFromStorage();
    expect(afterTamper.remaining).toBe(0);
    expect(afterTamper.used).toBe(MONETIZATION_CONFIG.DAILY_BASE_LIMIT);
  });
});
