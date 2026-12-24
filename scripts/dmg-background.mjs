// Makes src-tauri/dmg/background.tiff (the installer window's background) from the 1x and 2x
// PNGs, so it's sharp on Retina screens. Runs before every build; only does anything on a Mac,
// which is the only place the installer (.dmg) is made.
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync } from "node:fs";

const dir = new URL("../src-tauri/dmg/", import.meta.url).pathname;
const [png, png2x, tiff] = ["background.png", "background@2x.png", "background.tiff"].map((f) => dir + f);

if (process.platform === "darwin") {
  try {
    execFileSync("/usr/bin/tiffutil", ["-cathidpicheck", png, png2x, "-out", tiff], { stdio: "ignore" });
  } catch {
    // Fall back to the 1x picture as a TIFF: less sharp, but the installer still looks right.
    execFileSync("/usr/bin/sips", ["-s", "format", "tiff", png, "--out", tiff], { stdio: "ignore" });
  }
} else if (!existsSync(tiff)) {
  // Not a Mac: no installer is made, but keep the file the settings name in place.
  copyFileSync(png, tiff);
}
