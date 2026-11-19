# Lecture: What changed in the crypto when we added a remote backend

Instructor notes. Not for the student repo.

**Framing question:** the local-only version already encrypted everything with
AES-GCM. What did going remote break, and what did we change about it?

Old code is from commit `5667550` (`popup.js`). New code is `crypto.js`.

---

## 1. The threat model shifted

| | Local-only | Remote backend |
|---|---|---|
| Where the data lives | `chrome.storage.local` on one device | Server database, plus every device |
| Who is the adversary | Someone with the laptop | The **server**: a breach, or an honest-but-curious operator |
| Who gates access | The device itself | The server, which has to decide who may read and write a vault |

Two requirements follow:

1. **Zero-knowledge.** The server must never see the password, the master key
   or any plaintext. It stores ciphertext and a login proof.
2. **Authentication without the key.** The server must be able to tell a
   legitimate client from an attacker, using something that doesn't let it
   decrypt the vault.

The rest of the lecture is how each piece of `crypto.js` serves one of those.

---

## 2. Salt: random and stored → the username

**Before.** A random 16-byte salt was generated at signup and saved in
`chrome.storage.local`:

```js
const salt = new Uint8Array(16)
crypto.getRandomValues(salt)
const saltedMasterKey = await generateKey(masterPassword, salt)
```

**Now.** The salt is the normalized username:

```js
salt: enc.encode(normalizeUsername(username))
```

**Why.** A brand-new device has nothing but the password and username the user
types. A random salt would have to come from somewhere: the server (a
round trip before login, and a new thing for the server to store and serve) or a
copy from another device. A deterministic salt removes the problem: any device
derives the same key from what the user already knows.

**Why this is OK.** A salt only has to be *unique per user*, not secret and not
random. It exists so two users with the same password get different keys and
so an attacker can't precompute one table for everyone.

**The tradeoff to name.** A username isn't globally unique across services, so
it's weaker than a random salt against precomputation aimed at a specific
username (say, `admin`). For the lab, it's the same tradeoff Bitwarden makes
with the email address.

**Why normalize.** `"Alice "` and `"alice"` must give the same key, or the user
is locked out of their own vault by a trailing space.

---

## 3. Server-side login hash replaces the local verifier

**Before.** Login was a purely local check:

```js
const verifierAttempt = await encryptVerifier(passwordAttempt, new Uint8Array(data.verifierIV))
if (JSON.stringify(verifierAttempt) === JSON.stringify(data.verifierEncrypted)) { ... }
```

At signup the app encrypted the string `"success"` with a fixed IV and stored
the result. Login re-derived the key, re-encrypted `"success"` and compared.

**Now.** Signup and login both send a `loginHash`:

```js
masterKey = await deriveMasterKey(masterPassword, username)
const loginHash = await deriveLoginHash(masterKey, masterPassword)
```

The server stores `bcrypt(loginHash)` and checks logins with `bcrypt.compare`.

**The key chain, drawn on the board:**

```
password + username --PBKDF2 100k--> masterKey  (stays on the device, encrypts the vault)
masterKey + password --PBKDF2 1----> loginHash  (sent to the server)
loginHash --bcrypt (server)--------> stored hash
```

Each arrow is one-way. The server holds the end of the chain and can't walk
back to `masterKey`, so it can verify a login without being able to decrypt
the vault.

**Details students should be able to explain:**

- *Why only 1 iteration for `deriveLoginHash`?* Its input is already a
  stretched key. More rounds add cost without adding guess-resistance.
- *Why is the password used as the salt?* So `loginHash` isn't just a plain
  hash of the key. (The same scheme Bitwarden uses.)
- *Why does the server bcrypt it again?* If the database leaks, an attacker
  holds a bcrypt hash and not a value they can send straight to the login
  endpoint.

### Q: why not keep the old verifier, with the verifier ciphertext stored on the server?

This is a good question, and the honest answer is that **a version of it works**:

- If the server only *returns* the verifier and the client checks it, that isn't
  authentication. Anyone can fetch it without proving anything, so the server
  can't gate access.
- If the client *sends* the deterministic verifier ciphertext and the server
  bcrypts and compares it, that does work, and it has the same
  leak-resistance as `loginHash`. Offline guessing costs about the same either
  way (each guess is a 100k-round PBKDF2 plus one cheap step).

So the case for `loginHash` is design hygiene, not a break in the alternative:

1. **Key separation.** The verifier design uses the vault key itself as the
   authentication secret. `loginHash` is a separate derivation.
2. **No deterministic-IV exception.** The verifier only works with a fixed IV,
   which contradicts "never reuse an IV". It's safe as long as the plaintext
   never changes, and a real nonce-reuse bug if it ever does.
3. **Purpose-built primitive.** A one-way KDF step is the standard tool for
   deriving a second secret from a key. Using encryption as a pseudo-random
   function is unusual.

---

## 4. Record format: one blob, and the site name is now encrypted

**Before.** Each credential was stored as separate fields, each with its own IV
and byte arrays, and the site name was plaintext:

```js
const newCredentials = { site: accountName, username: encryptedUsername, usernameIV,
                         password: encryptedPassword, passwordIV }
```

**Now.** The whole record is one encrypted blob:

```js
encryptRecord(masterKey, { site, username, password })
// IV (12 bytes) || ciphertext+tag, base64-encoded as a single string
```

**What changed and why.**

- **Server contract.** The server stores an opaque `blob TEXT`. It doesn't know
  the schema, and it can't tell a username from a password.
- **One IV, one encryption.** Fewer places to get IV handling wrong than the old
  two IVs per credential. The IV is random and fresh on each call, and is stored
  in front of the ciphertext because it isn't secret.
- **The site name is encrypted.** Before, anyone with the storage could see
  *which sites* a user has accounts on, even without breaking any encryption. Now the server
  sees only that a user has N blobs of certain sizes, plus timestamps. This is
  still *some* metadata leakage, which is worth saying out loud.
- **Base64.** The blob travels as JSON text, so bytes are base64-encoded
  instead of the old `Array.from(new Uint8Array(...))`.
- **GCM tag.** `decryptRecord` throws if the blob was modified or the key is
  wrong, instead of returning garbage.

---

## 5. The key now lives in `chrome.storage.session`

**Before.** The master key was a global variable in `popup.js`:

```js
let globalMasterKey = "";
```

It disappeared whenever the popup closed, so the user re-entered their password
every time they opened it.

**Now.** The key is kept for the browser session (`popup.js` after login):

```js
await chrome.storage.session.set({ token, masterKeyJwk: await exportKey(masterKey) })
```

**Why a copy in storage is needed.** A `CryptoKey` can't be stored directly, so
it goes through JWK (`exportKey` / `importKey`), which is why `deriveMasterKey`
marks the key **extractable**. This is a deliberate tradeoff: extractable keys
are less safe if there's an XSS-style bug in the popup, but without it the
password is requested on every popup open.

**Why `session` and not `local`.** `chrome.storage.session` is held in memory and
cleared when the browser closes, and it isn't written to disk. Putting the master key
in `chrome.storage.local` would store it permanently, next to the encrypted
data it protects, which defeats the point of encrypting it.

The session also holds the server `token`. On logout, everything in session
storage is cleared.

---

## Optional discussion prompts

- What does the server still learn? (Usernames, number and size of records,
  timing.)
- GCM authenticates each blob, but can the server delete a record, roll one
  back to an older version, or swap two blobs? How could binding the record ID
  as AAD help?
- What happens to the vault if the user changes their master password?
