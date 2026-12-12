// Throwaway: which local BETTER_AUTH_SECRET can decrypt the shared D1 JWKS key?
// Prints only success/failure labels, never key material.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import { managedNonce, hexToBytes } from '@noble/ciphers/utils.js';

const raw = readFileSync(process.env.TEMP + '/step15-jwks.json');
let text = raw.toString('utf16le');
if (!text.includes('privateKey')) text = raw.toString('utf8');
const start = text.indexOf('[');
const end = text.lastIndexOf(']') + 1;
const parsed = JSON.parse(text.slice(start, end));
const stored = JSON.parse(parsed[0].results[0].privateKey);

function secretFrom(path) {
  const line = readFileSync(path, 'utf8').split(/\r?\n/).find((l) => l.startsWith('BETTER_AUTH_SECRET='));
  return line ? line.slice('BETTER_AUTH_SECRET='.length).trim() : '';
}
function tryDecrypt(label, secret) {
  if (!secret) return console.log(label, 'missing secret');
  try {
    const key = createHash('sha256').update(secret).digest();
    const chacha = managedNonce(xchacha20poly1305)(new Uint8Array(key));
    const out = chacha.decrypt(hexToBytes(stored));
    const json = JSON.parse(new TextDecoder().decode(out));
    console.log(label, 'DECRYPTED', json.kty ? 'ok' : 'unexpected');
  } catch {
    console.log(label, 'no');
  }
}
tryDecrypt('step-14 .dev.vars', secretFrom('../step-14-tasks/.dev.vars'));
tryDecrypt('step-15 .dev.vars', secretFrom('./.dev.vars'));
