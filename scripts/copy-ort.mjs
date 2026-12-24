import { mkdirSync, readdirSync, copyFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const srcDir = join(root, 'node_modules', 'onnxruntime-web', 'dist');
const outDir = join(root, 'public', 'ort');

if (!existsSync(srcDir)) {
  console.error(`[copy-ort] Missing source directory: ${srcDir}`);
  process.exit(1);
}

mkdirSync(outDir, { recursive: true });

// Copy the unified WASM runtime binaries required by `onnxruntime-web/wasm`
// (single-threaded & SIMD). Keeps Vercel deploys fast and offline-ready.
const TARGET_FILES = new Set([
  'ort-wasm-simd-threaded.wasm',
  'ort-wasm-simd-threaded.mjs',
]);

let copied = 0;
for (const entry of readdirSync(srcDir)) {
  if (TARGET_FILES.has(entry)) {
    copyFileSync(join(srcDir, entry), join(outDir, entry));
    copied++;
  }
}

if (copied < TARGET_FILES.size) {
  // Fallback: copy any ort-wasm*.wasm / .mjs if future ORT versions rename binaries
  for (const entry of readdirSync(srcDir)) {
    if (entry.startsWith('ort-wasm') && (entry.endsWith('.wasm') || entry.endsWith('.mjs'))) {
      copyFileSync(join(srcDir, entry), join(outDir, entry));
      copied++;
    }
  }
}

console.log(`[copy-ort] Synced ${copied} ONNX Runtime WASM/MJS files into public/ort/`);
