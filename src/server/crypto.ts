import crypto from 'node:crypto';

function resolveSessionSecret(): string {
  const configured = process.env.SESSION_SECRET?.trim();
  if (configured) return configured;

  const seedParts = [
    process.env.SQL_PASSWORD,
    process.env.OWNER_INITIAL_PASSWORD,
    process.env.SQL_DB_NAME,
    process.env.SQL_USER,
    process.env.SQL_HOST,
  ].filter((v): v is string => typeof v === 'string' && v.trim().length > 0);

  if (seedParts.length > 0) {
    return crypto
      .createHmac('sha256', 'coinpoll-session-key-v1')
      .update(seedParts.join('|'))
      .digest('hex');
  }

  return crypto.randomBytes(32).toString('hex');
}

const SESSION_SECRET = resolveSessionSecret();

export interface SessionPayload {
  userId: number;
  role: string;
  exp: number;
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16).toString('hex');
  const derivedKey = await new Promise<Buffer>((resolve, reject) => {
    crypto.scrypt(password, salt, 64, (err, key) => {
      if (err) reject(err);
      else resolve(key);
    });
  });
  return `${salt}:${derivedKey.toString('hex')}`;
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;

  const derivedKey = await new Promise<Buffer>((resolve, reject) => {
    crypto.scrypt(password, salt, 64, (err, key) => {
      if (err) reject(err);
      else resolve(key);
    });
  });

  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (expectedBuf.length !== derivedKey.length) return false;
  return crypto.timingSafeEqual(derivedKey, expectedBuf);
}

export function generateToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('hex');
}

export function signSessionToken(payload: SessionPayload): string {
  const data = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(data)
    .digest('base64url');
  return `${data}.${sig}`;
}

export function verifySessionToken(token: string): SessionPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [data, sig] = parts;
  if (!data || !sig) return null;

  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(data)
    .digest('base64url');

  const sigBuf = Buffer.from(sig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(data, 'base64url').toString('utf8')) as SessionPayload;
    if (!parsed || typeof parsed.userId !== 'number' || typeof parsed.exp !== 'number') {
      return null;
    }
    if (Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function isAtLeastAge(
  dobStr: string,
  minAge: number,
): { valid: boolean; reason?: string } {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dobStr)) {
    return { valid: false, reason: 'Date of birth must be in YYYY-MM-DD format.' };
  }
  const [y, m, d] = dobStr.split('-').map(Number);
  const dob = new Date(Date.UTC(y, m - 1, d));
  if (
    Number.isNaN(dob.getTime()) ||
    dob.getUTCFullYear() !== y ||
    dob.getUTCMonth() !== m - 1 ||
    dob.getUTCDate() !== d
  ) {
    return { valid: false, reason: 'Invalid date of birth.' };
  }

  const now = new Date();
  let age = now.getUTCFullYear() - y;
  const monthDiff = now.getUTCMonth() + 1 - m;
  if (monthDiff < 0 || (monthDiff === 0 && now.getUTCDate() < d)) {
    age--;
  }
  if (age < minAge) {
    return {
      valid: false,
      reason: `You must be at least ${minAge} years old to access this feature on CoinPoll.`,
    };
  }
  if (age > 120) {
    return { valid: false, reason: 'Please enter a valid date of birth.' };
  }
  return { valid: true };
}

export function isAtLeast13(dobStr: string): { valid: boolean; reason?: string } {
  return isAtLeastAge(dobStr, 13);
}

export function isAtLeast18(dobStr: string): { valid: boolean; reason?: string } {
  return isAtLeastAge(dobStr, 18);
}

const BLOCKED_WORDS = [
  'scamlink',
  'free-crypto-giveaway',
  'phishing',
  'slur1',
  'slur2',
  'kys',
];

export function filterContent(text: string): { ok: boolean; reason?: string } {
  const trimmed = text.trim();
  if (!trimmed) {
    return { ok: false, reason: 'Content cannot be empty.' };
  }
  const lower = trimmed.toLowerCase();
  for (const word of BLOCKED_WORDS) {
    if (lower.includes(word)) {
      return { ok: false, reason: 'Content violates CoinPoll community guidelines.' };
    }
  }
  const urlMatches = trimmed.match(/https?:\/\//gi);
  if (urlMatches && urlMatches.length > 2) {
    return { ok: false, reason: 'Too many links detected in a single message.' };
  }
  return { ok: true };
}

export function parsePositiveBigInt(raw: unknown): bigint | null {
  if (typeof raw === 'bigint') {
    return raw > 0n ? raw : null;
  }
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || !Number.isInteger(raw) || raw <= 0) return null;
    return BigInt(raw);
  }
  if (typeof raw === 'string') {
    const cleaned = raw.replace(/,/g, '').trim();
    if (!/^\d+$/.test(cleaned)) return null;
    try {
      const val = BigInt(cleaned);
      return val > 0n ? val : null;
    } catch {
      return null;
    }
  }
  return null;
}

export function calculateTransferTax(amount: bigint): bigint {
  // Exact 0.3% rounded up: ceil(amount * 0.003) = (amount * 3 + 999) / 1000
  return (amount * 3n + 999n) / 1000n;
}

export function validateSafeUrl(url: string): boolean {
  if (!url) return true;
  if (url.startsWith('/src/assets/images/')) return true;
  if (
    url.startsWith('data:image/png;base64,') ||
    url.startsWith('data:image/jpeg;base64,') ||
    url.startsWith('data:image/webp;base64,')
  ) {
    return url.length < 300_000;
  }
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

// ======================== SERVER-VERIFIED SVG CAPTCHA ========================
const CAPTCHA_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const usedCaptchaIds = new Map<string, number>();

function pruneExpiredCaptchas() {
  const now = Date.now();
  if (usedCaptchaIds.size < 200) return;
  for (const [id, exp] of usedCaptchaIds.entries()) {
    if (now > exp) usedCaptchaIds.delete(id);
  }
}

export function createCaptchaChallenge(): { captchaToken: string; imageDataUrl: string } {
  const length = 5;
  let code = '';
  for (let i = 0; i < length; i++) {
    code += CAPTCHA_ALPHABET[crypto.randomInt(0, CAPTCHA_ALPHABET.length)];
  }

  const id = generateToken(12);
  const exp = Date.now() + 5 * 60_000;
  const answerHash = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(`captcha:${id}:${code}`)
    .digest('hex');

  const payload = Buffer.from(JSON.stringify({ id, h: answerHash, exp }), 'utf8').toString(
    'base64url',
  );
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  const captchaToken = `${payload}.${sig}`;

  // Build distorted vector SVG so bots cannot trivially parse a flat string
  const palette = ['#A78BFA', '#60A5FA', '#34D399', '#F472B6', '#FBBF24'];
  const charNodes = code
    .split('')
    .map((ch, idx) => {
      const x = 24 + idx * 36 + crypto.randomInt(-3, 4);
      const y = 43 + crypto.randomInt(-5, 6);
      const rot = crypto.randomInt(-22, 23);
      const skew = crypto.randomInt(-10, 11);
      const color = palette[(idx + crypto.randomInt(0, palette.length)) % palette.length];
      return `<text x="${x}" y="${y}" fill="${color}" font-family="monospace" font-weight="800" font-size="28" transform="rotate(${rot} ${x} ${y}) skewX(${skew})">${ch}</text>`;
    })
    .join('');

  const lines = Array.from({ length: 5 }, (_, i) => {
    const x1 = crypto.randomInt(0, 40);
    const y1 = crypto.randomInt(8, 62);
    const cx = crypto.randomInt(70, 150);
    const cy = crypto.randomInt(5, 65);
    const x2 = crypto.randomInt(175, 220);
    const y2 = crypto.randomInt(8, 62);
    const stroke = i % 2 === 0 ? '#8B5CF6' : '#3B82F6';
    return `<path d="M${x1} ${y1} Q ${cx} ${cy} ${x2} ${y2}" stroke="${stroke}" stroke-opacity="0.45" stroke-width="1.6" fill="none" />`;
  }).join('');

  const dots = Array.from({ length: 18 }, () => {
    const cx = crypto.randomInt(6, 214);
    const cy = crypto.randomInt(6, 64);
    const r = (crypto.randomInt(10, 24) / 10).toFixed(1);
    return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="#94A3B8" fill-opacity="0.35" />`;
  }).join('');

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="220" height="70" viewBox="0 0 220 70">
    <rect width="220" height="70" rx="12" fill="#0F131D" />
    <rect x="1" y="1" width="218" height="68" rx="11" stroke="#334155" stroke-opacity="0.6" fill="none" />
    ${dots}
    ${lines}
    ${charNodes}
  </svg>`;

  const imageDataUrl = `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;
  return { captchaToken, imageDataUrl };
}

export function verifyCaptchaChallenge(captchaToken: unknown, userAnswer: unknown): boolean {
  if (typeof captchaToken !== 'string' || typeof userAnswer !== 'string') return false;
  const cleanAnswer = userAnswer.trim().toUpperCase();
  if (!cleanAnswer || cleanAnswer.length > 12) return false;

  const parts = captchaToken.split('.');
  if (parts.length !== 2) return false;
  const [payload, sig] = parts;
  if (!payload || !sig) return false;

  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payload)
    .digest('base64url');

  const sigBuf = Buffer.from(sig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expectedBuf.length) return false;
  if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) return false;

  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      id: string;
      h: string;
      exp: number;
    };
    if (!parsed || typeof parsed.id !== 'string' || typeof parsed.h !== 'string' || typeof parsed.exp !== 'number') {
      return false;
    }
    if (Date.now() > parsed.exp) return false;

    pruneExpiredCaptchas();
    // Single-use enforcement: mark ID consumed on first verification attempt
    if (usedCaptchaIds.has(parsed.id)) return false;
    usedCaptchaIds.set(parsed.id, parsed.exp);

    const candidateHash = crypto
      .createHmac('sha256', SESSION_SECRET)
      .update(`captcha:${parsed.id}:${cleanAnswer}`)
      .digest('hex');

    const candBuf = Buffer.from(candidateHash, 'hex');
    const expectedHashBuf = Buffer.from(parsed.h, 'hex');
    if (candBuf.length !== expectedHashBuf.length) return false;
    return crypto.timingSafeEqual(candBuf, expectedHashBuf);
  } catch {
    return false;
  }
}

// ======================== MULTI-ACCOUNT VAULT TOKEN ========================
export function signVaultToken(tokens: string[]): string {
  const uniqueTokens = tokens.slice(0, 6);
  const data = Buffer.from(JSON.stringify({ tokens: uniqueTokens }), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(`vault:${data}`).digest('base64url');
  return `${data}.${sig}`;
}

export function verifyVaultToken(rawToken: string): string[] {
  if (typeof rawToken !== 'string') return [];
  const parts = rawToken.split('.');
  if (parts.length !== 2) return [];
  const [data, sig] = parts;
  if (!data || !sig) return [];

  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(`vault:${data}`)
    .digest('base64url');

  const sigBuf = Buffer.from(sig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expectedBuf.length) return [];
  if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) return [];

  try {
    const parsed = JSON.parse(Buffer.from(data, 'base64url').toString('utf8')) as {
      tokens?: unknown[];
    };
    if (!parsed || !Array.isArray(parsed.tokens)) return [];
    return parsed.tokens.filter((t): t is string => typeof t === 'string').slice(0, 6);
  } catch {
    return [];
  }
}

