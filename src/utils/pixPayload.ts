import QRCode from 'qrcode';
import { MONETIZATION_CONFIG } from '../config/monetization';

export interface PixPayloadOptions {
  pixKey?: string;
  merchantName?: string;
  merchantCity?: string;
  amount?: number | null;
  txId?: string;
}

export interface QrMatrixSvgData {
  size: number;
  quietZone: number;
  viewBox: string;
  pathData: string;
}

/**
 * Validates Brazilian CPF check digits so 11-digit mobile numbers (e.g. 37998589863)
 * are never confused with CPFs when normalizing PIX keys.
 */
function isValidCpf(digits: string): boolean {
  if (!/^\d{11}$/.test(digits) || /^(\d)\1{10}$/.test(digits)) return false;

  let sum = 0;
  for (let i = 0; i < 9; i++) {
    sum += Number(digits[i]) * (10 - i);
  }
  let rem = (sum * 10) % 11;
  if (rem === 10) rem = 0;
  if (rem !== Number(digits[9])) return false;

  sum = 0;
  for (let i = 0; i < 10; i++) {
    sum += Number(digits[i]) * (11 - i);
  }
  rem = (sum * 10) % 11;
  if (rem === 10) rem = 0;
  return rem === Number(digits[10]);
}

/**
 * Sanitizes a PIX key according to Banco Central BR Code rules:
 * - Email: trimmed lowercase
 * - EVP UUID: trimmed lowercase
 * - E.164 phone starting with "+": "+" + digits
 * - 14 digits: CNPJ
 * - 11 digits: valid CPF stays as 11 digits; otherwise treated as Brazilian mobile (+55...)
 * - 10 digits: Brazilian landline (+55...)
 */
export function sanitizePixKey(rawKey: string): string {
  const trimmed = rawKey.trim();
  if (!trimmed) return '';

  // Email key
  if (trimmed.includes('@')) {
    return trimmed.toLowerCase();
  }

  // EVP (random UUID v4 key)
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(trimmed)) {
    return trimmed.toLowerCase();
  }

  // Explicit international phone number (+55...)
  if (trimmed.startsWith('+')) {
    const digits = trimmed.replace(/\D/g, '');
    return `+${digits}`;
  }

  // Formatted phone/CPF/CNPJ containing only digits and punctuation
  if (/^[\d\s().-]+$/.test(trimmed)) {
    const digits = trimmed.replace(/\D/g, '');
    if (digits.length === 14) return digits; // CNPJ
    if (digits.length === 11) {
      if (isValidCpf(digits)) return digits; // CPF
      return `+55${digits}`; // Brazilian mobile phone (DDD + 9 digits)
    }
    if (digits.length === 10) {
      return `+55${digits}`; // Brazilian landline phone
    }
    if (digits.length === 13 && digits.startsWith('55')) {
      return `+${digits}`;
    }
    return digits;
  }

  return trimmed;
}

/**
 * Normalizes EMV merchant name/city fields to uppercase ASCII without diacritics.
 */
export function normalizeEmvText(value: string, maxLength: number): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9\s.-]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase()
    .slice(0, maxLength);
}

/**
 * Normalizes BR Code Additional Data Field TxID (alphanumeric only, max 25 chars).
 */
export function normalizeTxId(txId: string): string {
  const cleaned = txId
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]/g, '')
    .toUpperCase()
    .slice(0, 25);
  return cleaned || 'LABCUT2026';
}

/**
 * Formats an EMVCo Tag-Length-Value (TLV) field.
 */
export function formatTlv(id: string, value: string): string {
  const len = String(value.length).padStart(2, '0');
  return `${id}${len}${value}`;
}

/**
 * Exact CRC16-CCITT (polynomial 0x1021, initial value 0xFFFF, no final XOR)
 * required by Banco Central BR Code EMVCo specification (field 6304).
 */
export function computeCrc16Ccitt(payload: string): string {
  let crc = 0xffff;
  for (let i = 0; i < payload.length; i++) {
    crc ^= (payload.charCodeAt(i) & 0xff) << 8;
    for (let bit = 0; bit < 8; bit++) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

/**
 * Builds a complete, bank-compatible static PIX BR Code (EMVCo + CRC16-CCITT) string.
 * Omits field 54 whenever `amount` is null, undefined, NaN, or <= 0.
 */
export function buildPixPayload(options: PixPayloadOptions = {}): string {
  const pixKey = sanitizePixKey(options.pixKey ?? MONETIZATION_CONFIG.PIX_KEY);
  const merchantName = normalizeEmvText(
    options.merchantName ?? MONETIZATION_CONFIG.PIX_MERCHANT_NAME,
    25
  );
  const merchantCity = normalizeEmvText(
    options.merchantCity ?? MONETIZATION_CONFIG.PIX_MERCHANT_CITY,
    15
  );
  const txId = normalizeTxId(options.txId ?? MONETIZATION_CONFIG.PIX_TXID);

  // Field 26: Merchant Account Information (GUI + PIX Key)
  const merchantAccountInfo = formatTlv('00', 'br.gov.bcb.pix') + formatTlv('01', pixKey);

  // Field 62: Additional Data Field Template (TxID)
  const additionalData = formatTlv('05', txId);

  const parts: string[] = [
    formatTlv('00', '01'), // Payload Format Indicator
    formatTlv('26', merchantAccountInfo), // Merchant Account Information
    formatTlv('52', '0000'), // Merchant Category Code
    formatTlv('53', '986'), // Transaction Currency (BRL)
  ];

  // Field 54: Transaction Amount (omitted if null / 0 / invalid)
  if (
    typeof options.amount === 'number' &&
    Number.isFinite(options.amount) &&
    options.amount > 0
  ) {
    parts.push(formatTlv('54', options.amount.toFixed(2)));
  }

  parts.push(
    formatTlv('58', 'BR'), // Country Code
    formatTlv('59', merchantName), // Merchant Name
    formatTlv('60', merchantCity), // Merchant City
    formatTlv('62', additionalData) // Additional Data Field
  );

  const payloadWithoutCrc = `${parts.join('')}6304`;
  const crc = computeCrc16Ccitt(payloadWithoutCrc);
  return `${payloadWithoutCrc}${crc}`;
}

/**
 * Verifies that an EMV BR Code string terminates with a valid `6304XXXX` CRC16-CCITT checksum.
 */
export function verifyPixPayloadCrc(payload: string): boolean {
  if (payload.length < 12) return false;
  const tagAndLen = payload.slice(-8, -4);
  if (tagAndLen !== '6304') return false;
  const body = payload.slice(0, -4);
  const providedCrc = payload.slice(-4).toUpperCase();
  return computeCrc16Ccitt(body) === providedCrc;
}

/**
 * Synchronously compiles a PIX payload into pure inline SVG vector path geometry.
 * Zero `dangerouslySetInnerHTML`, zero Data URLs, and 100% CSP-compliant.
 */
export function buildQrSvgData(payload: string, quietZone = 2): QrMatrixSvgData {
  const qr = QRCode.create(payload, { errorCorrectionLevel: 'M' });
  const size = qr.modules.size;
  const total = size + quietZone * 2;
  const segments: string[] = [];

  for (let row = 0; row < size; row++) {
    let runStart = -1;
    for (let col = 0; col <= size; col++) {
      const isDark = col < size && Boolean(qr.modules.get(row, col));
      if (isDark && runStart === -1) {
        runStart = col;
      } else if (!isDark && runStart !== -1) {
        const runLen = col - runStart;
        segments.push(`M${runStart + quietZone} ${row + quietZone}h${runLen}v1h-${runLen}z`);
        runStart = -1;
      }
    }
  }

  return {
    size,
    quietZone,
    viewBox: `0 0 ${total} ${total}`,
    pathData: segments.join(''),
  };
}
