'use strict';

// 控えのファイルを、パスワードで暗号化して作る・開く。
const Backup = (() => {
  const FORMAT = 'jibun-backup';
  const ROUNDS = 600000;

  const toText = bytes => btoa(Array.from(bytes, b => String.fromCharCode(b)).join(''));
  const toBytes = text => Uint8Array.from(atob(text), c => c.charCodeAt(0));

  async function key(password, salt, rounds) {
    const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password.normalize('NFKC')), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey(
      { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: rounds },
      base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }

  async function seal(items, password) {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv }, await key(password, salt, ROUNDS),
      new TextEncoder().encode(JSON.stringify(items)));
    return JSON.stringify({
      format: FORMAT, version: 1, rounds: ROUNDS,
      salt: toText(salt), iv: toText(iv), data: toText(new Uint8Array(data)),
    });
  }

  async function open(text, password) {
    let file;
    try {
      file = JSON.parse(text);
    } catch {
      file = null;
    }
    if (!file || file.format !== FORMAT || file.version !== 1 || !(file.rounds <= 5000000)) {
      throw new Error('このアプリの控えではありません');
    }
    let plain;
    try {
      plain = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: toBytes(file.iv) },
        await key(password, toBytes(file.salt), file.rounds), toBytes(file.data));
    } catch {
      throw new Error('パスワードが違うか、ファイルが壊れています');
    }
    return JSON.parse(new TextDecoder().decode(plain));
  }

  return { seal, open };
})();
