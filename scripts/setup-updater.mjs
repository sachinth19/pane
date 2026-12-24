// One-time setup for automatic updates.
//
//   npm run setup-updater
//
// 1. Makes the update signing key in ~/.tauri/pane.key (once; never commit or share it).
// 2. Puts its public half into src-tauri/tauri.conf.json, so Pane only installs updates you signed.
// 3. Copies the private key to the clipboard so you can add it to GitHub as a secret.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const keyPath = path.join(os.homedir(), ".tauri", "pane.key");
const confPath = path.join(root, "src-tauri", "tauri.conf.json");

if (fs.existsSync(keyPath)) {
  console.log(`Using the existing signing key: ${keyPath}`);
} else {
  fs.mkdirSync(path.dirname(keyPath), { recursive: true });
  // No password, so builds on your Mac and on GitHub don't need to type one.
  execFileSync("npx", ["tauri", "signer", "generate", "--ci", "--password", "", "--write-keys", keyPath], { cwd: root, stdio: "inherit" });
  fs.chmodSync(keyPath, 0o600);
  console.log(`Created the signing key: ${keyPath}`);
}

const pub = fs.readFileSync(keyPath + ".pub", "utf8").trim();
const conf = JSON.parse(fs.readFileSync(confPath, "utf8"));
conf.plugins ??= {};
conf.plugins.updater ??= {};
const changed = conf.plugins.updater.pubkey !== pub;
conf.plugins.updater.pubkey = pub;
fs.writeFileSync(confPath, JSON.stringify(conf, null, 2) + "\n");
console.log(changed ? "Added the public key to src-tauri/tauri.conf.json." : "tauri.conf.json already has this public key.");

try {
  execFileSync("pbcopy", { input: fs.readFileSync(keyPath) });
  console.log(`
The PRIVATE key is now on your clipboard. Add it to GitHub so releases built there are signed:
  1. Open https://github.com/sachinth19/pane/settings/secrets/actions/new
  2. Name:   TAURI_SIGNING_PRIVATE_KEY
  3. Secret: paste (Cmd+V), then click "Add secret".
Then copy something else, so the key doesn't stay on your clipboard.`);
} catch {
  console.log(`\nAdd the contents of ${keyPath} to GitHub as the secret TAURI_SIGNING_PRIVATE_KEY.`);
}
console.log(`
Keep ${keyPath} safe and back it up. If you lose it, copies of Pane that people already
have can't update automatically any more, and they'd need to download Pane again by hand.`);
