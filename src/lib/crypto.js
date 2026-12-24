// 私密空间的加密
//
//   密码 / 恢复码 ──PBKDF2──▶ KEK ──解包──▶ DEK（AES-256-GCM）──▶ 私密内容
//
// 上锁状态下也要能往里存东西（老板键收起的标签页、访问记录），所以另有一对
// RSA-OAEP 密钥：公钥明文保存，私钥在私密内容里。上锁时用公钥「只进不出」。

const enc = new TextEncoder();
const dec = new TextDecoder();
export const PBKDF2_ITERATIONS = 600000;

export function toB64(buffer) {
  const bytes = new Uint8Array(buffer);
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}
export const fromB64 = text => Uint8Array.from(atob(text), c => c.charCodeAt(0));
export const randomB64 = size => toB64(crypto.getRandomValues(new Uint8Array(size)));

async function deriveKek(secret, saltB64, iterations) {
  const base = await crypto.subtle.importKey('raw', enc.encode(secret.normalize('NFKC')), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: fromB64(saltB64), iterations },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']
  );
}

export async function encryptBytes(key, bytes) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, bytes);
  return { iv: toB64(iv), data: toB64(data) };
}
export const decryptBytes = (key, box) =>
  crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(box.iv) }, key, fromB64(box.data));

export const encryptJson = (key, value) => encryptBytes(key, enc.encode(JSON.stringify(value)));
export const decryptJson = async (key, box) => JSON.parse(dec.decode(await decryptBytes(key, box)));

export const importDek = b64 => crypto.subtle.importKey('raw', fromB64(b64), 'AES-GCM', false, ['encrypt', 'decrypt']);

// 用密码（或恢复码）包一层 DEK
export async function wrapDek(dekB64, secret, iterations = PBKDF2_ITERATIONS) {
  const salt = randomB64(16);
  const kek = await deriveKek(secret, salt, iterations);
  return { salt, iterations, ...(await encryptBytes(kek, fromB64(dekB64))) };
}
export async function unwrapDek(wrap, secret) {
  const kek = await deriveKek(secret, wrap.salt, wrap.iterations);
  return toB64(await decryptBytes(kek, wrap)); // 密码错误时 AES-GCM 校验失败，会抛出异常
}

// 恢复码：20 个字符（100 位随机数），去掉容易看混的 I L O U
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export function newRecoveryCode() {
  const chars = [...crypto.getRandomValues(new Uint8Array(20))].map(b => ALPHABET[b & 31]);
  return chars.join('').replace(/(.{5})(?=.)/g, '$1-');
}
export const cleanRecoveryCode = code => String(code).toUpperCase()
  .replace(/O/g, '0').replace(/[IL]/g, '1').replace(/[^0-9A-Z]/g, '');

// 收件箱：公钥加密，只有解锁后才能读
const RSA = { name: 'RSA-OAEP', hash: 'SHA-256' };
export async function newInboxKeys() {
  const pair = await crypto.subtle.generateKey(
    { ...RSA, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, true, ['encrypt', 'decrypt']);
  return {
    publicKey: toB64(await crypto.subtle.exportKey('spki', pair.publicKey)),
    privateKey: toB64(await crypto.subtle.exportKey('pkcs8', pair.privateKey))
  };
}
export async function sealFor(publicKeyB64, value) {
  const pub = await crypto.subtle.importKey('spki', fromB64(publicKeyB64), RSA, false, ['encrypt']);
  const raw = crypto.getRandomValues(new Uint8Array(32));
  const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt']);
  return { key: toB64(await crypto.subtle.encrypt(RSA, pub, raw)), ...(await encryptJson(key, value)) };
}
export async function openSealed(privateKeyB64, boxes) {
  const priv = await crypto.subtle.importKey('pkcs8', fromB64(privateKeyB64), RSA, false, ['decrypt']);
  const values = [];
  for (const box of boxes) {
    try {
      const raw = await crypto.subtle.decrypt(RSA, priv, fromB64(box.key));
      const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt']);
      values.push(await decryptJson(key, box));
    } catch (error) {
      console.warn('有一条私密记录无法解密，已跳过', error);
    }
  }
  return values;
}

// 本机密钥：不可导出，存在 IndexedDB。用来加密「上锁时也必须读得到」的规则，
// 让直接翻看存储文件的人看不到明文网址。
function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('guiye', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('keys');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
const idb = (db, mode, run) => new Promise((resolve, reject) => {
  const req = run(db.transaction('keys', mode).objectStore('keys'));
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});
let deviceKeyPromise = null;
export function deviceKey() {
  deviceKeyPromise ||= (async () => {
    const db = await openDb();
    let key = await idb(db, 'readonly', s => s.get('device'));
    if (!key) {
      key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
      await idb(db, 'readwrite', s => s.put(key, 'device'));
    }
    db.close();
    return key;
  })().catch(error => { deviceKeyPromise = null; throw error; });
  return deviceKeyPromise;
}
