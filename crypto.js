const enc = new TextEncoder()
const dec = new TextDecoder()

// The username is the PBKDF2 salt, so "Alice " and "alice" must give the same key.
export function normalizeUsername(username) {
    return username.trim().toLowerCase()
}

// Username as salt (instead of a random salt) means a new device can derive the
// same key without asking the server for anything. The salt only needs to be
// unique per user, not secret.
export async function deriveMasterKey(password, username) {
    const keyMaterial = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveKey"])
    return crypto.subtle.deriveKey(
        { name: "PBKDF2", hash: "SHA-256", salt: enc.encode(normalizeUsername(username)), iterations: 100000 },
        keyMaterial,
        { name: "AES-GCM", length: 256 },
        true, // extractable: needed to hash it below and to keep it in chrome.storage.session
        ["encrypt", "decrypt"]
    )
}

// What the server sees instead of the password. It's derived *from* the master
// key but can't be turned back into it, so the server can verify a login
// without ever being able to decrypt the vault.
// Only 1 iteration: the input is already a stretched key, so extra rounds add
// nothing. The password is the salt so this isn't just a plain hash of the key.
export async function deriveLoginHash(masterKey, password) {
    const rawKey = await crypto.subtle.exportKey("raw", masterKey)
    const keyMaterial = await crypto.subtle.importKey("raw", rawKey, "PBKDF2", false, ["deriveBits"])
    const bits = await crypto.subtle.deriveBits(
        { name: "PBKDF2", hash: "SHA-256", salt: enc.encode(password), iterations: 1 },
        keyMaterial,
        256
    )
    return toBase64(new Uint8Array(bits))
}

// The whole record (site included) is one encrypted blob. A fresh random IV for
// every encryption is required: reusing an IV with the same AES-GCM key breaks
// its security. The IV isn't secret, so it's stored in front of the ciphertext.
export async function encryptRecord(masterKey, record) {
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const ciphertext = await crypto.subtle.encrypt(
        { name: "AES-GCM", iv },
        masterKey,
        enc.encode(JSON.stringify(record))
    )
    const blob = new Uint8Array(12 + ciphertext.byteLength)
    blob.set(iv, 0)
    blob.set(new Uint8Array(ciphertext), 12)
    return toBase64(blob)
}

// AES-GCM checks an authentication tag, so this throws if the blob was
// tampered with or the key is wrong, instead of returning garbage.
export async function decryptRecord(masterKey, blobBase64) {
    const blob = fromBase64(blobBase64)
    const plaintext = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: blob.slice(0, 12) },
        masterKey,
        blob.slice(12)
    )
    return JSON.parse(dec.decode(plaintext))
}

// CryptoKey objects can't be stored directly, so they go through JWK.
export function exportKey(masterKey) {
    return crypto.subtle.exportKey("jwk", masterKey)
}

export function importKey(jwk) {
    return crypto.subtle.importKey("jwk", jwk, { name: "AES-GCM" }, true, ["encrypt", "decrypt"])
}

function toBase64(bytes) {
    return btoa(String.fromCharCode(...bytes))
}

function fromBase64(str) {
    return Uint8Array.from(atob(str), (c) => c.charCodeAt(0))
}
