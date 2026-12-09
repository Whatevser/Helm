import { HostConnection } from '../types/cockpit';

const DB_NAME = 'helm_device_vault_v1';
const STORE_NAME = 'keys';
const KEY_ID = 'device_master_aes_gcm';
const STORAGE_CIPHER_KEY = 'helm_encrypted_hosts_v2';

function openVaultDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function getOrCreateDeviceKey(): Promise<CryptoKey> {
  const db = await openVaultDb();
  const existing = await new Promise<CryptoKey | undefined>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).get(KEY_ID);
    req.onsuccess = () => resolve(req.result as CryptoKey | undefined);
    req.onerror = () => reject(req.error);
  });

  if (existing) {
    db.close();
    return existing;
  }

  const generated = await crypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );

  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(generated, KEY_ID);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });

  db.close();
  return generated;
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

export async function saveHostsToVault(hosts: HostConnection[]): Promise<void> {
  if (typeof window === 'undefined') return;
  if (hosts.length === 0) {
    localStorage.removeItem(STORAGE_CIPHER_KEY);
    return;
  }

  const key = await getOrCreateDeviceKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(JSON.stringify(hosts));
  const cipherBuffer = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoded);

  const envelope = {
    v: 1,
    iv: bytesToBase64(iv),
    ct: bytesToBase64(new Uint8Array(cipherBuffer)),
  };

  localStorage.setItem(STORAGE_CIPHER_KEY, JSON.stringify(envelope));
}

export async function loadHostsFromVault(): Promise<HostConnection[]> {
  if (typeof window === 'undefined') return [];
  const raw = localStorage.getItem(STORAGE_CIPHER_KEY);
  if (!raw) return [];

  try {
    const envelope = JSON.parse(raw) as { v: number; iv: string; ct: string };
    if (!envelope || envelope.v !== 1 || !envelope.iv || !envelope.ct) return [];

    const key = await getOrCreateDeviceKey();
    const iv = base64ToBytes(envelope.iv);
    const ct = base64ToBytes(envelope.ct);
    const plainBuffer = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv.buffer as ArrayBuffer },
      key,
      ct.buffer as ArrayBuffer
    );
    const json = new TextDecoder().decode(plainBuffer);
    const parsed = JSON.parse(json) as HostConnection[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function clearLegacyDemoStorage(): void {
  if (typeof window === 'undefined') return;
  localStorage.removeItem('helm_custom_hosts_v1');
  localStorage.removeItem('helm_host_overrides_v1');
  localStorage.removeItem('helm_theme_v1');
}
