// Mobile Physio Privat – Verschlüsselung (PBKDF2-SHA256 + AES-GCM 256).
// Gleiches Prinzip wie die FaSt-App: Schlüssel nur im Arbeitsspeicher,
// nicht exportierbar; auf dem Gerät liegt nur der verschlüsselte Datenstand.

export const ITERATIONEN = 600000;
const enc = new TextEncoder();
const dec = new TextDecoder();

export function zufall(n) {
  return crypto.getRandomValues(new Uint8Array(n));
}

export function b64(bytes) {
  let s = "";
  const b = new Uint8Array(bytes);
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
  return btoa(s);
}

export function unb64(text) {
  const s = atob(text);
  const b = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
  return b;
}

export async function schluesselAusPin(pin, salt, iter = ITERATIONEN) {
  if (!crypto || !crypto.subtle) throw new Error("nicht_unterstuetzt");
  const basis = await crypto.subtle.importKey("raw", enc.encode(String(pin).normalize("NFC")), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations: iter },
    basis,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

// Umschlag: { v, salt, iter, iv, ct } (alles Base64). Zusatzdaten binden den Zweck.
export async function verschluesseln(key, salt, iter, objekt, zweck) {
  const iv = zufall(12);
  const daten = enc.encode(JSON.stringify(objekt));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: enc.encode(zweck) }, key, daten);
  return { v: 1, zweck, salt: b64(salt), iter, iv: b64(iv), ct: b64(ct) };
}

export async function entschluesseln(key, umschlag) {
  const klar = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: unb64(umschlag.iv), additionalData: enc.encode(umschlag.zweck) },
    key,
    unb64(umschlag.ct)
  );
  return JSON.parse(dec.decode(klar));
}

// Öffnet einen Umschlag nur mit PIN (Backup-Import). Wirft bei falscher PIN.
export async function oeffnenMitPin(umschlag, pin) {
  const salt = unb64(umschlag.salt);
  const key = await schluesselAusPin(pin, salt, umschlag.iter);
  const daten = await entschluesseln(key, umschlag);
  return { daten, key, salt, iter: umschlag.iter };
}
