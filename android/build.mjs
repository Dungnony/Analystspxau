#!/usr/bin/env node
/**
 * Builds the XAU Pro APK without Gradle, straight from the Android SDK tools:
 *   aapt2 (resources + manifest) -> javac -> d8 (dex) -> zipalign -> apksigner.
 *
 *   node android/build.mjs            (release, for the phone)
 *   node android/build.mjs --debug    (inspectable from chrome://inspect)
 *
 * Needs: JDK 17+ (javac, keytool) and an Android SDK with build-tools and platforms/android-35.
 * The SDK is taken from ANDROID_HOME / ANDROID_SDK_ROOT, else %LOCALAPPDATA%\Android\Sdk.
 * Output: dist/XAU-Pro-v<version>.apk
 *
 * The web app is copied from mobile/ (and the shared engine from the repo root) on every build,
 * so the APK always carries the same logic as the extension and the PWA.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const MOBILE = path.join(ROOT, "mobile");
const BUILD = path.join(HERE, "build");
const DIST = path.join(ROOT, "dist");
const VERSION_NAME = "3.10.2";
const VERSION_CODE = "405";
const MIN_SDK = "26";
const TARGET_SDK = "35";
const isWin = process.platform === "win32";
// --debug: debuggable APK (WebView inspectable via chrome://inspect), written as *-debug.apk
const DEBUG = process.argv.includes("--debug");

// ---------- locate tools ----------
const sdk =
  process.env.ANDROID_HOME ||
  process.env.ANDROID_SDK_ROOT ||
  (isWin ? path.join(process.env.LOCALAPPDATA || "", "Android", "Sdk") : path.join(os.homedir(), "Android", "Sdk"));
if (!fs.existsSync(sdk)) fail(`Android SDK not found at ${sdk}. Set ANDROID_HOME.`);

const verKey = (v) => v.split(/[.-]/).map((n) => n.padStart(4, "0")).join(".");
const newest = (dir, filter = () => true) =>
  fs.existsSync(dir) ? fs.readdirSync(dir).filter(filter).sort((a, b) => (verKey(a) < verKey(b) ? 1 : -1))[0] : null;

const btVer = newest(path.join(sdk, "build-tools"), (v) => fs.existsSync(path.join(sdk, "build-tools", v, isWin ? "aapt2.exe" : "aapt2")));
if (!btVer) fail("No Android build-tools found in the SDK.");
const BT = path.join(sdk, "build-tools", btVer);
const platform = fs.existsSync(path.join(sdk, "platforms", `android-${TARGET_SDK}`, "android.jar"))
  ? `android-${TARGET_SDK}`
  : newest(path.join(sdk, "platforms"), (p) => fs.existsSync(path.join(sdk, "platforms", p, "android.jar")));
if (!platform) fail("No Android platform (android.jar) found in the SDK.");
const ANDROID_JAR = path.join(sdk, "platforms", platform, "android.jar");

const exe = (name) => path.join(BT, isWin ? `${name}.exe` : name);
const bat = (name) => path.join(BT, isWin ? `${name}.bat` : name);
const AAPT2 = exe("aapt2");
const AAPT = exe("aapt");
const ZIPALIGN = exe("zipalign");
const D8 = bat("d8");
const APKSIGNER = bat("apksigner");

function run(cmd, args, opts = {}) {
  const shell = isWin && cmd.endsWith(".bat");
  const quoted = shell ? args.map((a) => (/[\s&()]/.test(a) ? `"${a}"` : a)) : args;
  try {
    return execFileSync(shell ? `"${cmd}"` : cmd, quoted, { stdio: ["ignore", "pipe", "pipe"], shell, ...opts }).toString();
  } catch (e) {
    console.error(String(e.stdout || ""), String(e.stderr || ""));
    fail(`${path.basename(cmd)} failed`);
  }
}
function fail(msg) {
  console.error(`✖ ${msg}`);
  process.exit(1);
}
function step(msg) {
  console.log(`• ${msg}`);
}
function copyDir(src, dst, filter = () => true) {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    if (!filter(e.name)) continue;
    const s = path.join(src, e.name);
    const d = path.join(dst, e.name);
    if (e.isDirectory()) copyDir(s, d, filter);
    else fs.copyFileSync(s, d);
  }
}
function listFiles(dir, ext) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...listFiles(p, ext));
    else if (p.endsWith(ext)) out.push(p);
  }
  return out;
}

console.log(`Android SDK ${sdk}\n  build-tools ${btVer}, ${platform}`);
fs.rmSync(BUILD, { recursive: true, force: true });
fs.mkdirSync(BUILD, { recursive: true });
fs.mkdirSync(DIST, { recursive: true });

// ---------- 1. web assets ----------
step("Copying the web app (mobile/ + shared engine)");
const libraries = ["shared.js", "pa.js", "engine.js", "market.js", "broker.js", "demo.js", "forecast.js", "gemini.js", "zalo.js"];
for (const f of libraries) {
  fs.copyFileSync(path.join(ROOT, f), path.join(MOBILE, "lib", f));
}
const WWW = path.join(BUILD, "assets", "www");
for (const f of ["index.html", "app.js", "btc.html", "btc.js", "manifest.webmanifest"]) {
  fs.mkdirSync(WWW, { recursive: true });
  fs.copyFileSync(path.join(MOBILE, f), path.join(WWW, f));
}
// Never include local credentials in a distributable APK.
copyDir(path.join(MOBILE, "lib"), path.join(WWW, "lib"), (name) => libraries.includes(name));
fs.writeFileSync(path.join(WWW, "lib", "config.local.js"), "// Configure personal keys in Settings.\n");
copyDir(path.join(MOBILE, "icons"), path.join(WWW, "icons"));

// ---------- 2. resources + manifest ----------
step("aapt2: compiling resources");
const RES_ZIP = path.join(BUILD, "res.zip");
run(AAPT2, ["compile", "--dir", path.join(HERE, "res"), "-o", RES_ZIP]);
step("aapt2: linking manifest and resources");
const GEN = path.join(BUILD, "gen");
const UNSIGNED = path.join(BUILD, "app-unsigned.apk");
fs.mkdirSync(GEN, { recursive: true });
run(AAPT2, [
  "link", "-o", UNSIGNED,
  "-I", ANDROID_JAR,
  "--manifest", path.join(HERE, "AndroidManifest.xml"),
  "--java", GEN,
  "--min-sdk-version", MIN_SDK,
  "--target-sdk-version", TARGET_SDK,
  "--version-code", VERSION_CODE,
  "--version-name", VERSION_NAME,
  "--auto-add-overlay",
  ...(DEBUG ? ["--debug-mode"] : []),
  RES_ZIP
]);

// ---------- 3. java -> dex ----------
step("javac: compiling");
const CLASSES = path.join(BUILD, "classes");
fs.mkdirSync(CLASSES, { recursive: true });
const sources = [...listFiles(path.join(HERE, "src"), ".java"), ...listFiles(GEN, ".java")];
run("javac", ["--release", "11", "-Xlint:-options", "-encoding", "UTF-8", "-classpath", ANDROID_JAR, "-d", CLASSES, ...sources]);
step("d8: dexing");
const DEX = path.join(BUILD, "dex");
fs.mkdirSync(DEX, { recursive: true });
run(D8, ["--release", "--min-api", MIN_SDK, "--lib", ANDROID_JAR, "--output", DEX, ...listFiles(CLASSES, ".class")]);
run(AAPT, ["add", UNSIGNED, "classes.dex"], { cwd: DEX });
// Assets are added here rather than with aapt2 -A, which writes Windows "\\" separators into
// the zip on Windows (Android then cannot open assets/www/index.html).
const assetPaths = listFiles(path.join(BUILD, "assets"), "").map((f) => path.relative(BUILD, f).split(path.sep).join("/"));
run(AAPT, ["add", "-0", "png", UNSIGNED, ...assetPaths], { cwd: BUILD });

// ---------- 4. align + sign ----------
step("zipalign");
const ALIGNED = path.join(BUILD, "app-aligned.apk");
run(ZIPALIGN, ["-p", "-f", "4", UNSIGNED, ALIGNED]);

// A local signing key, created once and reused: Android only installs an update over the old
// app when both are signed with the same key, so keep android/xaupro-release.keystore.
const KEYSTORE = path.join(HERE, "xaupro-release.keystore");
const KS_PASS = process.env.XAU_KS_PASS || "xaupro-local";
if (!fs.existsSync(KEYSTORE)) {
  step("keytool: creating the signing key (first build only)");
  run("keytool", [
    "-genkeypair", "-keystore", KEYSTORE, "-alias", "xaupro", "-keyalg", "RSA", "-keysize", "2048",
    "-validity", "10000", "-storepass", KS_PASS, "-keypass", KS_PASS, "-dname", "CN=XAU Pro, O=Personal"
  ]);
}
step("apksigner: signing");
const OUT = path.join(DIST, `XAU-Pro-v${VERSION_NAME}${DEBUG ? "-debug" : ""}.apk`);
run(APKSIGNER, ["sign", "--ks", KEYSTORE, "--ks-key-alias", "xaupro", "--ks-pass", `pass:${KS_PASS}`, "--key-pass", `pass:${KS_PASS}`, "--out", OUT, ALIGNED]);
console.log(run(APKSIGNER, ["verify", "--print-certs", OUT]).split("\n").slice(0, 2).join("\n"));
fs.rmSync(`${OUT}.idsig`, { force: true });

const kb = Math.round(fs.statSync(OUT).size / 1024);
console.log(`\n✔ ${path.relative(ROOT, OUT)} (${kb} KB)`);
