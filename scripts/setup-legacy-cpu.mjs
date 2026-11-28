#!/usr/bin/env node
/**
 * Workaround for older x86-64 CPUs (pre-Haswell, no AVX2/BMI2).
 *
 * @astrojs/compiler-binding's prebuilt linux-x64 native addon is compiled with
 * AVX2/BMI2 instructions. On CPUs without them (e.g. Sandy Bridge), merely
 * loading it kills the process with "Illegal instruction (core dumped)".
 *
 * This script is run from `postinstall`. On affected CPUs it:
 *   1. installs the package's official WASI fallback (@astrojs/compiler-binding-wasm32-wasi)
 *      and its runtime deps into node_modules (npm skips them because they are
 *      optional deps tagged cpu: wasm32);
 *   2. moves the crashing native addon aside so the loader falls back to WASI.
 *
 * On CPUs with AVX2 (or non-Linux machines) it does nothing.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const nodeModules = path.join(root, 'node_modules');
const log = (msg) => console.log(`[legacy-cpu] ${msg}`);

function readCpuFlags() {
  if (process.platform !== 'linux') return null;
  try {
    return fs.readFileSync('/proc/cpuinfo', 'utf8');
  } catch {
    return null;
  }
}

function cpuNeedsWasmFallback() {
  const cpuinfo = readCpuFlags();
  if (cpuinfo === null) return false;
  // Every CPU that has AVX2 also has BMI1/BMI2, so this is a sufficient check.
  return !/^flags\s*:.*\bavx2\b/m.test(cpuinfo);
}

function packageDir(name) {
  return path.join(nodeModules, ...name.split('/'));
}

function isInstalled(name) {
  return fs.existsSync(path.join(packageDir(name), 'package.json'));
}

function readVersion(name, field, dep) {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(packageDir(name), 'package.json'), 'utf8'));
    const value = pkg[field]?.[dep];
    return value ? value.replace(/^[~^]/, '') : null;
  } catch {
    return null;
  }
}

function npmPack(name, version) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'legacy-cpu-'));
  try {
    const out = execFileSync('npm', ['pack', `${name}@${version}`, '--silent'], {
      cwd: tmp,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    const tarball = out.trim().split('\n').filter(Boolean).pop();
    if (!tarball) throw new Error('npm pack produced no tarball name');
    return { tmp, tarball: path.join(tmp, tarball) };
  } catch (err) {
    fs.rmSync(tmp, { recursive: true, force: true });
    throw err;
  }
}

function ensurePackage(name, version) {
  if (isInstalled(name)) return;
  log(`installing ${name}@${version} (WASI fallback)`);
  const { tarball } = npmPack(name, version);
  const dest = packageDir(name);
  fs.mkdirSync(dest, { recursive: true });
  // Strip the leading "package/" directory from the npm tarball.
  execFileSync('tar', ['-xzf', tarball, '-C', dest, '--strip-components=1']);
  // Install any runtime dependency npm would normally hoist for us.
  const pkg = JSON.parse(fs.readFileSync(path.join(dest, 'package.json'), 'utf8'));
  for (const [dep, range] of Object.entries(pkg.dependencies ?? {})) {
    if (dep.startsWith('@astrojs/compiler-binding-')) continue;
    if (isInstalled(dep)) continue;
    // Strip semver range operators. These packages use exact pins.
    ensurePackage(dep, range.replace(/^[~^]/, ''));
  }
}

function disableNativeBinding() {
  const scope = path.join(nodeModules, '@astrojs');
  if (!fs.existsSync(scope)) return;
  for (const entry of fs.readdirSync(scope)) {
    if (!entry.startsWith('compiler-binding-') || !entry.includes('x64')) continue;
    if (entry.endsWith('.disabled')) continue;
    if (!entry.match(/linux|win32|darwin/)) continue;
    if (process.platform === 'linux' && !entry.includes('linux')) continue;
    const from = path.join(scope, entry);
    const to = `${from}.disabled`;
    fs.rmSync(to, { force: true });
    fs.renameSync(from, to);
    log(`disabled native binding ${entry} (incompatible with this CPU)`);
  }
}

function main() {
  if (!cpuNeedsWasmFallback()) return;
  if (!isInstalled('@astrojs/compiler-binding')) {
    log('@astrojs/compiler-binding not installed yet, skipping');
    return;
  }
  const wasmPkg = '@astrojs/compiler-binding-wasm32-wasi';
  const wasmVersion =
    readVersion('@astrojs/compiler-binding', 'optionalDependencies', wasmPkg) ?? '0.5.3';
  try {
    ensurePackage(wasmPkg, wasmVersion);
    disableNativeBinding();
    log('WASI compiler fallback is ready');
  } catch (err) {
    console.warn(`[legacy-cpu] could not set up the WASI fallback: ${err.message}`);
    console.warn('[legacy-cpu] builds will crash on this CPU until it is installed.');
  }
}

main();
