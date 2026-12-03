// التشفير: بصمة الملفات، حماية الرمز، تشفير النسخ الاحتياطية (AES-256-GCM)

const enc = new TextEncoder();

export function bytesToHex(buf) {
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < b.length; i++) s += b[i].toString(16).padStart(2, '0');
  return s;
}

export function hexToBytes(hex) {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
  return out;
}

export function randomBytes(n) {
  const b = new Uint8Array(n);
  crypto.getRandomValues(b);
  return b;
}

export async function sha256(data) {
  const bytes = typeof data === 'string' ? enc.encode(data) : data;
  return bytesToHex(await crypto.subtle.digest('SHA-256', bytes));
}

async function pbkdf2Bits(secret, salt, iterations, bits = 256) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations, hash: 'SHA-256' }, key, bits));
}

/** تجزئة رمز القفل (لا يُحفظ الرمز نفسه أبدًا) */
export async function hashPin(pin, saltHex, iterations = 120000) {
  const salt = saltHex ? hexToBytes(saltHex) : randomBytes(16);
  const bits = await pbkdf2Bits(String(pin), salt, iterations);
  return { hash: bytesToHex(bits), salt: bytesToHex(salt), iterations };
}

export async function verifyPin(pin, rec) {
  if (!rec || !rec.hash) return false;
  const h = await hashPin(pin, rec.salt, rec.iterations || 120000);
  // مقارنة بزمن ثابت تقريبًا
  let diff = 0;
  for (let i = 0; i < h.hash.length; i++) diff |= h.hash.charCodeAt(i) ^ rec.hash.charCodeAt(i);
  return diff === 0 && h.hash.length === rec.hash.length;
}

async function aesKey(password, salt, iterations) {
  const bits = await pbkdf2Bits(password, salt, iterations);
  return crypto.subtle.importKey('raw', bits, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

const MAGIC = 'DAFTAR-ENC-1';

/** تشفير بيانات بكلمة سر. الناتج: سطر تعريف + رأس JSON + البيانات المشفرة */
export async function encryptWithPassword(bytes, password, meta = {}) {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const iterations = 210000;
  const key = await aesKey(password, salt, iterations);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, bytes));
  const header = JSON.stringify({ v: 1, kdf: 'PBKDF2-SHA256', iterations, salt: bytesToHex(salt), iv: bytesToHex(iv), ...meta });
  const head = enc.encode(`${MAGIC}\n${header}\n`);
  const out = new Uint8Array(head.length + ct.length);
  out.set(head, 0);
  out.set(ct, head.length);
  return out;
}

/** قراءة رأس الملف المشفر دون فك التشفير */
export function readEncryptedHeader(bytes) {
  const max = Math.min(bytes.length, 8192);
  const text = new TextDecoder().decode(bytes.subarray(0, max));
  if (!text.startsWith(MAGIC + '\n')) return null;
  const nl = text.indexOf('\n', MAGIC.length + 1);
  if (nl < 0) return null;
  try {
    const header = JSON.parse(text.slice(MAGIC.length + 1, nl));
    const offset = enc.encode(text.slice(0, nl + 1)).length;
    return { header, offset };
  } catch (_) {
    return null;
  }
}

export async function decryptWithPassword(bytes, password) {
  const h = readEncryptedHeader(bytes);
  if (!h) throw new Error('الملف ليس نسخة احتياطية مشفّرة من هذا التطبيق');
  const key = await aesKey(password, hexToBytes(h.header.salt), h.header.iterations);
  try {
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: hexToBytes(h.header.iv) }, key, bytes.subarray(h.offset));
    return { bytes: new Uint8Array(pt), header: h.header };
  } catch (_) {
    const err = new Error('كلمة السر غير صحيحة أو الملف تالف');
    err.code = 'BAD_PASSWORD';
    throw err;
  }
}

// تحويلات base64
export function bytesToBase64(bytes) {
  let s = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) s += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  return btoa(s);
}

export function base64ToBytes(b64) {
  const clean = b64.indexOf(',') >= 0 && b64.startsWith('data:') ? b64.split(',')[1] : b64;
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
