/**
 * Centralized client-side configuration for PIX donations, author links,
 * daily download quota, rewarded ads, and controlled download hold timing.
 */
export const MONETIZATION_CONFIG = {
  /** PIX key (accepts CPF, CNPJ, email, +55 phone, or EVP random key) */
  PIX_KEY: (import.meta.env.VITE_PIX_KEY as string | undefined)?.trim() || '+5537998589863',

  /** Merchant name normalized to uppercase ASCII (max 25 chars per EMV BR Code) */
  PIX_MERCHANT_NAME: 'HENRIQUE AUGUSTO',

  /** Merchant city normalized to uppercase ASCII (max 15 chars per EMV BR Code) */
  PIX_MERCHANT_CITY: 'BAMBUI',

  /** Alphanumeric transaction identifier (max 25 chars, no spaces) */
  PIX_TXID: 'LABCUT2026',

  /** Author GitHub profile URL */
  GITHUB_URL:
    (import.meta.env.VITE_GITHUB_URL as string | undefined)?.trim() || 'https://github.com/RxSaturn',

  /** Author LinkedIn profile URL */
  LINKEDIN_URL:
    (import.meta.env.VITE_LINKEDIN_URL as string | undefined)?.trim() ||
    'https://www.linkedin.com/in/henrique-fe',

  /** Free downloads included per local calendar day */
  DAILY_BASE_LIMIT: 10,

  /** Extra downloads unlocked per completed rewarded ad */
  REWARD_AD_BONUS: 15,

  /** Maximum rewarded ad claims per day (10 base + 3 * 15 = 55 downloads/day max) */
  MAX_ADS_PER_DAY: 3,

  /** Controlled download hold duration in ms after blob/ZIP preparation */
  DOWNLOAD_HOLD_MS: 6000,

  /** Visible dwell time required by the native interactive sponsor fallback modal */
  REWARD_AD_FALLBACK_MS: 15000,

  /** Optional Google Ad Manager (GPT) Rewarded Web slot path */
  GAM_REWARDED_AD_UNIT:
    (import.meta.env.VITE_GAM_REWARDED_AD_UNIT as string | undefined)?.trim() || '',
} as const;

export const MAX_DAILY_DOWNLOAD_LIMIT =
  MONETIZATION_CONFIG.DAILY_BASE_LIMIT +
  MONETIZATION_CONFIG.REWARD_AD_BONUS * MONETIZATION_CONFIG.MAX_ADS_PER_DAY;
