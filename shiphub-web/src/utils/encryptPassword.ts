import { getPublicKey } from "@/api/auth-api";

let cachedKey: CryptoKey | null = null;

async function getServerKey(): Promise<CryptoKey> {
  if (cachedKey) return cachedKey;
  const { publicKey } = await getPublicKey();
  
  const b64 = publicKey.replace(/-----(BEGIN|END) PUBLIC KEY-----|\s/g, '');
  const der = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
  cachedKey = await crypto.subtle.importKey(
    'spki', der, { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['encrypt'],
  );
  return cachedKey;
}

export async function encryptPassword(password: string): Promise<string> {
  const key = await getServerKey();
  const data = new TextEncoder().encode(JSON.stringify({ password, ts: Date.now() }));
  const encrypted = await crypto.subtle.encrypt({ name: 'RSA-OAEP' }, key, data);
  return btoa(String.fromCharCode(...new Uint8Array(encrypted)));
}
