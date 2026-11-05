# Backend Implementation Plan

## Goal

Let a user log in to their vault from multiple devices, with credentials
synced through a remote backend, while keeping the same core promise the
local-only version already has: the server should never be able to read a
user's actual usernames/passwords.

---

## 1. Backend language/framework
Decision: Express for Node.js. Having the frontend and backend be in the same language means that students don't have to switch between two vocabularies for cryptography functions. Express eliminates boilerplate compared to the "rawest" option (Node's http module). Also, it has an easier learning curve and less setup compared to alternatives (Fastify, Koa, NestJS), each of which provides various benefits (e.g. performance, codebase-wide structural consistency, modernity) that are not necessary for this small project.
---

## 2. Database
Decision: SQLite. We want a relational database because all records have the same shape and data integrity is critical (we don't want credential updates lost.) Server-based DBs (PostgreSQL, MySQL) are too much setup, while simply having a JSON file to store credentials is low-setup but would require students to build their own data integrity guarantees. We'll use one record per credential, with a user_id linking each to the corresponding user. 

---

## 3. Authentication model
Decision: On sign up, server stores a client-transmitted loginHash that gets re-hashed server-side via bcrypt. When user attempts to authenticate, re-derive the loginHash and check against stored hash (via bcrypt compare()). The loginHash is derived by hashing the master key salted by the user's password, which is itself derived from the user's password salted by their username. Simple to implement (only a few steps on top of deriving the master key, which students have already done), and similar to the model used by Bitwarden (master key derived by stretching password + email as a salt, then key is hashed and transmitted, and finally re-hashed server side). Most importantly, ensures that the server never learns the master password or master key. 

Note: involves transition from random salt to username-as-salt, so server doesn't have to serve the salt to the client when the client tries to authenticate. Usernames must be normalized (lowercased and trimmed of whitespace) when stored, otherwise when users type their usernames with different casing or spacing, it will produce the wrong key.

---

## 4. Session/token handling
Decision: opaque session token, stored in `chrome.storage.session` (cleared when browser session ends) instead of `chrome.storage.local` (persists indefinitely). This way, the user is logged out when the browser session ends. JWTs are too much machinery, and the only benefit of using them would be eliminating the server-side user table, which is cheap and fine to store for this project. 

Note: To avoid re-entering the master password every time the popup opens, we also keep the master key in chrome.storage.session. Because a CryptoKey object can't be stored directly, we export it on login and re-import it when the popup opens. This is fairly safe because this storage is memory-only (never written to disk) and is cleared when the browser closes or the extension reloads. By default only the extension's own pages can read it. So to steal the key, an attacker would need code running in the user's live browser session, such as malware or a browser exploit.

---

## 5. Sync model

Decision: Each time the popup is opened, fetch the whole vault and replace the current in-memory vault (for the most part, this makes fetches exactly as frequent as when the user needs to see fresh data). The server stores creds with a version number, and the client sends write requests with a "last seen" version number attached. Then if a stale client tries to write with an outdated "last seen" number, the write is rejected with an error code (409), and a message is displayed: "Error: This credential was changed on another device. Refresh and try again." This avoids the UI work of prompting the client to choose between two credential versions. Also, using version numbers avoids credentials being overwritten by a stale device that lacks knowledge of some previous updates, which we'd have to accept under a last-write-wins model. 

Because the popup pulls the whole vault on every open and there is no offline editing, the local copy is only a cache of the server. A full replace on each pull therefore loses nothing, and we don't need to merge local and server state. This also means deletes can be hard deletes (the row is removed) with no tombstones. The one rule this requires: an update or delete that targets a row that no longer exists (e.g. device B deleted it while device A's popup was still open) returns the same 409 as a version mismatch, so a stale device gets the conflict error instead of recreating or ignoring the row.

---

## 6. Site-name confidentiality
Decision: just encrypt the whole record as one blob (site, username, password), so the site name is also rendered confidential. This avoids the privacy risks of plaintext site names (e.g. attackers could choose specific users to target based on access to high-value sites, or make their phishing attacks specific to the sites a user uses.) The only cost is that we can't filter records by site name server-side anymore, which we don't really need as a feature. 

Known limitation: the server can serve outdated data. Nothing cryptographic ties a blob to its row or version, and the client keeps no memory of versions across pulls, so a rolled-back blob is undetectable. Detecting this would need client-side state, which is out of scope.

---

## 7. Migration path

Decision: no migration of old creds; this would be arduous and not worthwhile (students likely only have a few creds stored, and only for testing). 

Also, there's no need to clear old creds: this version ships as a new repo that students will load as a separate extension, and extension storage is per extension, so it starts empty and never sees the old `vault` array in `chrome.storage.local`.

---

## 8. Hosting/deployment target

Decision: server running on localhost via `node server.js`. This avoids each student having to set up an account with an external hosting service (like Fly.io or Render), which might incur costs to hold the persistent SQLite volume. With localhost, we can simulate cross-device log-in via Chrome profiles (each profile has its own browser storage, so data in the second profile would have to come through the server).

The tradeoff is that students don't get to interface with real network transport, but that's not part of the core lesson anyway.

Consequences: `host_permissions` is `http://localhost:3000/*` and the API base URL in `popup.js` is `http://localhost:3000`.

Possible alternative (if short on lab time): one server/shared database created and hosted by instructors; would remove the server-building half of the lab and just require students to build the client side based on a defined API spec. 
