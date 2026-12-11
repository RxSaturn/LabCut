import { MONETIZATION_CONFIG } from '../config/monetization';
import { quotaManager } from './quotaManager';

export type RewardedAdAttemptResult =
  | {
      mode: 'gpt';
      granted: true;
      sessionToken: string;
    }
  | {
      mode: 'gpt';
      granted: false;
      reason: 'dismissed_early';
    }
  | {
      mode: 'fallback';
      reason: 'unconfigured' | 'blocked_or_timeout' | 'no_inventory';
    };

interface GptRewardedSlot {
  addService: (service: unknown) => GptRewardedSlot;
}

interface GptRewardedReadyEvent {
  slot: GptRewardedSlot;
  makeRewardedVisible: () => void;
}

interface GptPubAdsService {
  addEventListener: (eventType: string, listener: (event: unknown) => void) => void;
  removeEventListener?: (eventType: string, listener: (event: unknown) => void) => void;
}

interface GoogleTagApi {
  cmd: Array<() => void>;
  apiReady?: boolean;
  enums?: {
    OutOfPageFormat?: {
      REWARDED?: number;
    };
  };
  defineOutOfPageSlot?: (adUnitPath: string, format: number) => GptRewardedSlot | null;
  pubads?: () => GptPubAdsService;
  enableServices?: () => void;
  display?: (slot: GptRewardedSlot) => void;
  destroySlots?: (slots?: GptRewardedSlot[]) => void;
}

declare global {
  interface Window {
    googletag?: GoogleTagApi;
  }
}

const GPT_TIMEOUT_MS = 3500;

/**
 * Mode 1 Adapter — Google Publisher Tag (GPT Rewarded Web).
 * Attempts to display a real GPT out-of-page rewarded slot ONLY when `GAM_REWARDED_AD_UNIT`
 * is configured and `window.googletag` loads without CSP/AdBlock interference within 3.5s.
 * Never throws: any block, empty fill, or timeout degrades cleanly to Mode 2 (`fallback`).
 */
export async function attemptGptRewardedAd(): Promise<RewardedAdAttemptResult> {
  const adUnit = MONETIZATION_CONFIG.GAM_REWARDED_AD_UNIT;
  if (!adUnit || typeof window === 'undefined') {
    return { mode: 'fallback', reason: 'unconfigured' };
  }

  // Wait briefly if googletag was already embedded on the host page; never crash on CSP blocks
  if (!window.googletag || !window.googletag.apiReady) {
    return { mode: 'fallback', reason: 'blocked_or_timeout' };
  }

  return new Promise<RewardedAdAttemptResult>((resolve) => {
    let settled = false;
    let rewardGranted = false;
    let slot: GptRewardedSlot | null = null;

    const finish = (result: RewardedAdAttemptResult) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      try {
        if (slot && window.googletag?.destroySlots) {
          window.googletag.destroySlots([slot]);
        }
      } catch {
        // Ignore slot teardown issues
      }
      resolve(result);
    };

    const timer = window.setTimeout(() => {
      finish({ mode: 'fallback', reason: 'blocked_or_timeout' });
    }, GPT_TIMEOUT_MS);

    try {
      const gpt = window.googletag!;
      gpt.cmd = gpt.cmd || [];
      gpt.cmd.push(() => {
        try {
          const rewardedFormat = gpt.enums?.OutOfPageFormat?.REWARDED;
          if (
            rewardedFormat === undefined ||
            !gpt.defineOutOfPageSlot ||
            !gpt.pubads ||
            !gpt.display
          ) {
            finish({ mode: 'fallback', reason: 'blocked_or_timeout' });
            return;
          }

          slot = gpt.defineOutOfPageSlot(adUnit, rewardedFormat);
          if (!slot) {
            finish({ mode: 'fallback', reason: 'no_inventory' });
            return;
          }

          const pubads = gpt.pubads();
          slot.addService(pubads);

          pubads.addEventListener('rewardedSlotReady', (evt) => {
            const readyEvt = evt as GptRewardedReadyEvent;
            if (readyEvt.slot !== slot) return;
            window.clearTimeout(timer);
            readyEvt.makeRewardedVisible();
          });

          pubads.addEventListener('rewardedSlotGranted', (evt) => {
            const grantEvt = evt as { slot?: GptRewardedSlot };
            if (grantEvt.slot !== slot) return;
            rewardGranted = true;
          });

          pubads.addEventListener('rewardedSlotClosed', (evt) => {
            const closeEvt = evt as { slot?: GptRewardedSlot };
            if (closeEvt.slot !== slot) return;
            if (rewardGranted) {
              const sessionToken = quotaManager.issueAdSessionToken();
              finish({ mode: 'gpt', granted: true, sessionToken });
            } else {
              finish({ mode: 'gpt', granted: false, reason: 'dismissed_early' });
            }
          });

          pubads.addEventListener('slotRenderEnded', (evt) => {
            const renderEvt = evt as { slot?: GptRewardedSlot; isEmpty?: boolean };
            if (renderEvt.slot === slot && renderEvt.isEmpty) {
              finish({ mode: 'fallback', reason: 'no_inventory' });
            }
          });

          gpt.enableServices?.();
          gpt.display(slot);
        } catch {
          finish({ mode: 'fallback', reason: 'blocked_or_timeout' });
        }
      });
    } catch {
      finish({ mode: 'fallback', reason: 'blocked_or_timeout' });
    }
  });
}

/**
 * Mode 2 Verification — Native Anti-AdBlock / Interactive Sponsor (15s visible dwell).
 * Issues a single-use session token ONLY when real visible elapsed time reaches >= 15000ms.
 */
export function claimNativeSponsorToken(elapsedVisibleMs: number): string | null {
  if (!Number.isFinite(elapsedVisibleMs) || elapsedVisibleMs < MONETIZATION_CONFIG.REWARD_AD_FALLBACK_MS) {
    return null;
  }
  return quotaManager.issueAdSessionToken();
}
