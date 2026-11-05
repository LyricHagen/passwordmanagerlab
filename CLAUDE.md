# CLAUDE.md

## Project

A Chrome (Manifest V3) browser extension password manager. It currently
stores encrypted credentials only locally, in `chrome.storage.local`
(see `popup.js`). It is being extended with a remote backend so a user's
vault can be created/unlocked and synced across multiple devices.

## Purpose of this repo

This project is intended to later become a **teaching template for a
security/crypto lab**. Students will reimplement pieces of this code themselves to learn key concepts
(key derivation, authenticated encryption, zero-knowledge auth, sync).

## Guiding principle: simplest correct implementation

Prioritize **simplicity and legibility over production-hardening**. A
student should be able to read any file top to bottom and understand what
it does and why, without prior framework-specific knowledge.

Concretely:

- Prefer minimal dependencies over frameworks that do a lot of implicit
  work.
- Prefer one obvious file/function per concern over generic or
  configurable abstractions.
- Don't add production concerns — rate limiting, observability, retries,
  extensive input validation, graceful-degradation fallbacks — unless
  that concern is itself the lesson being taught.
- Don't build in configurability, feature flags, or generality "for
  later." Solve the current step plainly.
- It's fine, even preferred, for the backend to start out doing less than
  a real product would, as long as what it does do is correct.

## Comments

Comment the non-obvious *why*, especially around cryptographic choices
(why this KDF, why this IV strategy, why this verification method) —
these are exactly the things a student won't be able to infer just by
reading the code. Don't narrate *what* the code does when the code is
already clear.

## Running the extension

1. Open Chrome, go to `chrome://extensions`.
2. Enable **Developer mode** (top-right toggle).
3. Click **Load unpacked** and select this repo's root folder (the one
   containing `manifest.json`).
4. Open the extension from the toolbar to use it.
5. After editing `popup.js` / `popup.html` / `manifest.json`, click the
   refresh icon on the extension's card in `chrome://extensions` to pick
   up changes.

## Running the server

1. `cd server && npm install && npm start` (listens on `http://localhost:3000`).
2. To simulate two devices, load the extension in two different Chrome
   profiles; each has its own storage, so data in the second profile has to
   come through the server.
3. Delete `server/vault.db` to reset all accounts and credentials.
