# passwordmanager-remote-skeleton

A Chrome (Manifest V3) password manager with a small Node/Express/SQLite
backend, so a vault can be created, unlocked and synced across devices.

Everything works except the cryptography. **Your job is to implement the four
TODO functions in [crypto.js](crypto.js):**

| Function | What it does |
|---|---|
| `deriveMasterKey` | Turns the master password into an AES-GCM key |
| `deriveLoginHash` | Derives the value sent to the server instead of the password |
| `encryptRecord` | Encrypts one credential record |
| `decryptRecord` | Decrypts it again |

The comments above each function give the exact parameters. You don't get to
choose them, because the server and every other device must compute the same
values. Do not change any other file.

## Running the server

1. `cd server && npm install && npm start` (listens on `http://localhost:3000`).
2. Delete `server/vault.db` to reset all accounts and credentials.

## Running the extension

1. Open Chrome and go to `chrome://extensions`.
2. Enable **Developer mode** (top-right toggle).
3. Click **Load unpacked** and select this repo's root folder (the one
   containing `manifest.json`).
4. Open the extension from the toolbar to use it.
5. After editing any file, click the refresh icon on the extension's card in
   `chrome://extensions` to pick up changes.

## Checking your work

1. Create an account, add a credential, and view it. This exercises all four
   functions.
2. To simulate two devices, load the extension in two different Chrome
   profiles. Each profile has its own storage, so data in the second profile
   has to come through the server. Log in on the second profile and check
   that your credentials appear.
3. Inspect what the server stores (for example, open `server/vault.db` with the
   `sqlite3` CLI). Can you find your password, your master key or any
   plaintext site name in it? You shouldn't.
