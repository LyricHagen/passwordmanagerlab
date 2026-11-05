# Implementation Plan: Remote Backend + Multi-Device Sync

Turns the decisions in `high-level-plan.md` into concrete files, data shapes, and steps.
Follows `CLAUDE.md`: simplest correct implementation, comments explain crypto *why*, no production extras.

---

## 1. Decisions made while planning

Settled in `high-level-plan.md` (not repeated here): Express, SQLite, loginHash + bcrypt, opaque session token in `chrome.storage.session`, version-number sync with 409, whole-record encryption, no migration, localhost:3000.

**Answered by you in this session**
| Question | Choice |
|---|---|
| SQLite library | `better-sqlite3` (sync API, works on any Node version) |
| bcrypt library | `bcryptjs` (pure JS, no native build) |
| Edit/delete in the UI | Yes, both are added so the 409 conflict is demoable with two Chrome profiles |
| Client layout | Three ES modules: `popup.js` (UI), `crypto.js`, `api.js` |

**Made by me (flag any you disagree with)**
1. **Server lives in `server/`**, separate from the extension root. The extension is loaded unpacked from the repo root, and this keeps `node_modules` and the DB file out of what Chrome loads.
2. **ES modules on both sides** (`"type": "module"` in `server/package.json`, `<script type="module">` in the popup), so `import` works everywhere with no bundler.
3. **Key derivation** (all in `crypto.js`):
   - `masterKey = PBKDF2-SHA256(password, salt = normalized username, 100,000 iterations)` → AES-GCM 256-bit key, marked extractable. This is the same function as today with the random salt swapped for the username. 100k iterations is kept from the existing code (low by modern standards, but fast for a lab).
   - `loginHash = PBKDF2-SHA256(raw bytes of masterKey, salt = password, 1 iteration)`, sent as base64. One iteration is deliberate: the input is already stretched, so more iterations add cost without adding strength. Bitwarden does the same. This is the "hash the master key salted by the password" step in the plan. Comment this in the code.
   - The encryption key is `masterKey` itself. The server only ever sees `loginHash`, and going from `loginHash` back to `masterKey` would mean inverting a hash.
4. **Username normalization** is one function, `normalizeUsername` (trim + lowercase), in `crypto.js`. Everything that uses a username calls it, including the key salt and the value sent to the server. The server normalizes again defensively.
5. **Record encryption**: plaintext is `JSON.stringify({site, username, password})`, encrypted with AES-GCM and a fresh random 12-byte IV per encryption. The stored blob is `IV || ciphertext+tag`, base64-encoded as one string. This replaces the current 4-array format (`usernameIV`, `passwordIV`, ...). One IV, one blob, one string is easier for students. No associated data is used, which matches the "server can roll back" limitation already accepted in the plan.
6. **Session token**: 32 random bytes from `crypto.randomBytes`, hex-encoded, stored in a `sessions` table, sent as `Authorization: Bearer <token>`. No server-side expiry (the browser-session lifetime of `chrome.storage.session` is the only expiry). Logout deletes the row.
7. **Signup returns a token directly**, so the user is logged in after signup with no second round trip.
8. **Error behavior**: a login with a wrong password and a login with an unknown username both return the same generic 401. Signup with a taken username returns 409 ("username taken"), which does leak that the username exists. Accepted, because signup has to tell the user something. Mention it in a comment.
9. **Delete takes the version as a query param** (`DELETE /credentials/:id?version=3`) because DELETE bodies are poorly supported.
10. **CORS middleware is not installed.** Extension pages with `host_permissions` can call that origin without CORS headers. Add a comment in `server.js` saying so, since students may expect a `cors` package.
11. **401 handling in the client**: any 401 from the API clears `chrome.storage.session` and shows the login screen.
12. **No local cache.** Each popup open fetches the full vault and holds it in memory only (blobs, versions, decrypted records) for as long as the popup is open. Nothing is written to `chrome.storage.local`. A cache would never be read, because the UI always renders from the fresh fetch and there is no offline mode. This means `high-level-plan.md` section 5 should say "replace the in-memory vault" instead of "overwrite the local cache".
13. **Screens are all rendered from JS.** `popup.html` becomes a bare shell (`<div id="app">` + the module script). There is no local username any more, so the old "does an account exist locally" check is gone. Instead: session present → home, else → login screen with a "Create account" link that toggles to the signup form.
14. **Master-password rules are left as they are.** `validateMasterPassword` exists but its call is currently disabled in `handleSignup` (`const passwordError = false //...`). I'll move it over unchanged, still disabled. Tell me if you want it turned back on.
15. **No automated test framework.** Verification is `curl` for the server and a two-profile manual run for the full flow (section 6).
16. **`.gitignore`** adds `node_modules/` and `server/vault.db`.

---

## 2. Files to create or change

### New: `server/package.json`
Declares `"type": "module"`, a `start` script (`node server.js`), and three dependencies: `express`, `better-sqlite3`, `bcryptjs`.

### New: `server/db.js`
Opens `vault.db` (next to the file) and creates the tables if they don't exist. Exports the `db` handle. Nothing else.

```
users(id INTEGER PK, username TEXT UNIQUE NOT NULL, login_hash TEXT NOT NULL)   -- login_hash is the bcrypt output
sessions(token TEXT PK, user_id INTEGER NOT NULL)
credentials(id INTEGER PK, user_id INTEGER NOT NULL, blob TEXT NOT NULL, version INTEGER NOT NULL)
```

`credentials` has one row per credential, with the encrypted blob and no plaintext columns.

### New: `server/server.js`
The Express app: JSON body parsing, an auth middleware, and all routes in one file (~100 lines). Listens on port 3000.

Routes:
| Route | Auth | Does |
|---|---|---|
| `POST /signup` `{username, loginHash}` | none | normalize username, bcrypt the loginHash, insert user (409 if taken), create session, return `{token}` |
| `POST /login` `{username, loginHash}` | none | look up user, `bcrypt.compare`, create session, return `{token}`; generic 401 on any failure |
| `POST /logout` | token | delete the session row |
| `GET /credentials` | token | return `[{id, blob, version}]` for this user |
| `POST /credentials` `{blob}` | token | insert with `version = 1`, return `{id, version}` |
| `PUT /credentials/:id` `{blob, version}` | token | `UPDATE ... SET blob=?, version=version+1 WHERE id=? AND user_id=? AND version=?`; if 0 rows changed → 409; else return `{version}` (the new one) |
| `DELETE /credentials/:id?version=N` | token | `DELETE ... WHERE id=? AND user_id=? AND version=?`; if 0 rows → 409; else 204 |

Auth middleware: reads the bearer token, looks up `sessions`, sets `req.userId`, otherwise 401.

Every credential query includes `user_id = req.userId`, so a user can never touch another user's rows. A missing row and a stale version both fall out of the same `WHERE` clause and give the same 409, as the sync section requires. No separate "does it exist" query.

### New: `crypto.js` (extension root)
All the cryptography, with no DOM or network code. This is the file students will most want to reimplement. Exports:
- `normalizeUsername(username)`
- `deriveMasterKey(password, username)` → AES-GCM `CryptoKey` (extractable)
- `deriveLoginHash(masterKey, password)` → base64 string
- `encryptRecord(masterKey, {site, username, password})` → base64 blob
- `decryptRecord(masterKey, blob)` → `{site, username, password}` (throws if the tag check fails)
- `exportKey(masterKey)` → JWK, for `chrome.storage.session`
- `importKey(jwk)` → `CryptoKey`

Base64 helpers are private to this file.

### New: `api.js` (extension root)
A thin `fetch` wrapper with `const API = "http://localhost:3000"`. It reads the token from `chrome.storage.session` and adds the bearer header. It turns a 401 into a thrown "session expired" error and a 409 into a thrown "conflict" error that the UI can tell apart from other errors. Exports `signup`, `login`, `logout`, `fetchVault`, `createCredential`, `updateCredential`, `deleteCredential`. It does no crypto and no DOM work.

### Rewrite: `popup.js`
UI and orchestration only. Keeps the existing helpers that are still useful (`formatCredential` show/hide-password row, `validateMasterPassword`) and drops everything now handled elsewhere (local salt, verifier encrypt/compare, all `chrome.storage.local` use, the global master key variable).

Screens: `showLoginScreen`, `showSignupScreen`, `showHomeScreen`, `showCredentialList` (with Edit and Delete buttons per row, and an inline edit form). The master key and the per-credential versions are held in memory for the lifetime of the popup, and the key is also exported to `chrome.storage.session`.

### Rewrite: `popup.html`
Reduced to a shell: title, `<div id="app"></div>`, and `<script type="module" src="popup.js">`. The static signup form moves into `popup.js`.

### Edit: `manifest.json`
Add `"host_permissions": ["http://localhost:3000/*"]`. `storage` is already present, and it covers `chrome.storage.session` as well.

### Edit: `.gitignore` (new)
`node_modules/` and `server/vault.db`.

### Edit: `CLAUDE.md`
Add a short "Running the server" block: `cd server && npm install && npm start`, and the two-profile testing tip. The extension steps are unchanged.

---

## 3. Data shapes (the contract between client and server)

```
Plaintext record (never leaves the client):  { site, username, password }
Blob on the wire / in DB:                    base64( IV[12 bytes] || AES-GCM ciphertext+tag )
Vault item from GET /credentials:            { id, blob, version }
chrome.storage.session:                      { token, masterKeyJwk, username }
chrome.storage.local:                        (not used)
```

---

## 4. Happy path walkthrough

**A. Sign up (Device 1, Chrome profile 1)**
1. User opens the popup. There is no session, so the login screen shows. They click "Create account" and enter `Alice ` / `Correct-Horse-9!`.
2. `crypto.js` normalizes the username to `alice` and derives `masterKey` (PBKDF2 with the username as salt). It then derives `loginHash` from the key and the password.
3. `api.signup("alice", loginHash)` → server bcrypt-hashes `loginHash`, stores `(alice, bcrypt_hash)`, creates a session, and returns `{token}`.
4. The popup saves `{token, masterKeyJwk, username}` to `chrome.storage.session` and shows the home screen. The server has never seen the password or the master key.

**B. Add a credential**
1. User enters site `github.com`, username `alice`, password `hunter2`.
2. `encryptRecord` makes a random IV, encrypts the JSON, and returns a base64 blob.
3. `POST /credentials {blob}` → the server stores it with `version = 1`. The server holds an opaque string and nothing else.
4. The popup re-fetches the vault and shows it.

**C. Open the popup again later (same browser session)**
1. The popup finds `token` and `masterKeyJwk` in `chrome.storage.session`, re-imports the key, and skips the login screen.
2. `GET /credentials` → the vault is decrypted in the popup and held in memory. Nothing is cached to disk.

**D. Log in on a second device (Chrome profile 2)**
1. The user types `alice` / `Correct-Horse-9!`. Same derivation as step A.2 gives the same `masterKey` and the same `loginHash`, because the username is the salt, so no salt needs to be fetched.
2. `POST /login` → the server runs `bcrypt.compare` and returns a new token.
3. `GET /credentials` returns the blob from step B, and it decrypts with the locally derived key. The credential appears on Device 2.

**E. Update with the version check**
1. Device 2 edits the GitHub password: `PUT /credentials/1 {blob, version: 1}` → the server updates the row and bumps it to version 2.
2. Device 1's popup is still open and still holds version 1. It tries to edit the same credential: `PUT ... {version: 1}` → 0 rows match → **409**. The popup shows: "Error: This credential was changed on another device. Refresh and try again."
3. The user reopens the popup, which pulls version 2, and retries successfully.
4. Delete behaves the same way: the same 409 if the version is stale or the row is already gone.

**F. Log out**
`POST /logout` deletes the session, and the popup clears `chrome.storage.session` and shows the login screen.

---

## 5. Build order

1. `server/` (package.json, db.js, server.js) and `.gitignore`. Test with curl (section 6).
2. `manifest.json` host permission.
3. `crypto.js`, ported from the existing `generateKey` and encrypt/decrypt code, plus the new loginHash and record-blob functions.
4. `api.js`.
5. Rewrite `popup.html` and `popup.js`: auth screens and session restore first, then add/view, then edit/delete and the 409 message, then logout.
6. Update `CLAUDE.md`.

---

## 6. Verification

**Server (curl, `npm start` in `server/`)**
- Signup returns a token. A second signup with the same username returns 409.
- Login with the right hash returns a token. A wrong hash and an unknown user both return an identical 401.
- Credential calls without a token return 401.
- POST then GET shows `version: 1`. PUT with `version: 1` succeeds and returns 2. A repeat PUT with `version: 1` returns 409. PUT or DELETE on a nonexistent id returns 409. A second user's token cannot see or modify the first user's rows.
- Inspect `vault.db` with `sqlite3`: only a bcrypt string for each user and opaque base64 blobs. No plaintext anywhere.

**End to end (two Chrome profiles, both with the extension loaded unpacked)**
- Run sections 4A through 4F literally, confirming each result in the popup.
- Close and reopen the popup within one browser session: no login prompt. Restart Chrome: login prompt appears.
- Sign up with `  ALICE ` in one profile and log in with `alice` in the other: it must work (normalization).
- Reload the extension from `chrome://extensions` and confirm the session is cleared.
