/**
 * 명세서 Section 2.1 기반 .enc 복호화 유틸리티 (사용자 키 입력 전용)
 * - 키 값은 저작권 보호를 위해 코드에 포함하지 않으며 호출자가 직접 전달합니다.
 * - 절차: 선두 16바이트 IV 추출 -> AES-256-CBC 복호화(PKCS#7 패딩 제거) -> 앞 16바이트 제거 -> (채보인 경우) Brotli 해제
 */

import crypto from 'node:crypto';
import zlib from 'node:zlib';

/**
 * 32바이트(256비트) 키 문자열(64자리 hex 또는 32바이트 utf8)을 Buffer로 변환
 */
export function parseAes256Key(keyInput) {
  if (Buffer.isBuffer(keyInput)) {
    if (keyInput.length !== 32) {
      throw new Error(`AES-256 키는 정확히 32바이트여야 합니다 (현재 ${keyInput.length}바이트).`);
    }
    return keyInput;
  }
  const str = String(keyInput || '').trim();
  if (/^[0-9a-fA-F]{64}$/.test(str)) {
    return Buffer.from(str, 'hex');
  }
  const utf8Buf = Buffer.from(str, 'utf8');
  if (utf8Buf.length === 32) {
    return utf8Buf;
  }
  throw new Error('AES-256 키는 64자리 16진수(hex) 또는 32바이트 문자열이어야 합니다.');
}

/**
 * Sirius .enc 바이너리 복호화
 * @param {Buffer|Uint8Array} encryptedBuf - 암호화된 .enc 파일 버퍼
 * @param {string|Buffer} keyInput - info_key 또는 chart_key (32바이트)
 * @param {boolean} isChart - true이면 Brotli 압축 해제 수행 ([1~5].enc), false이면 평문 반환 (music_config.enc)
 * @returns {string} 복호화된 평문 CSV 문자열
 */
export function decryptSiriusEnc(encryptedBuf, keyInput, isChart = true) {
  const buf = Buffer.isBuffer(encryptedBuf) ? encryptedBuf : Buffer.from(encryptedBuf);
  if (buf.length < 32) {
    throw new Error('유효한 .enc 파일이 아닙니다 (최소 32바이트 필요).');
  }

  const key = parseAes256Key(keyInput);
  const iv = buf.subarray(0, 16);

  // sirius-toolbox/decryptor/main.cpp 기준: 전체 버퍼를 IV로 복호화 후 앞 16바이트 제거
  const decipher = crypto.createDecipheriv('aes-256-cbc', key, iv);
  decipher.setAutoPadding(true);
  const decrypted = Buffer.concat([decipher.update(buf), decipher.final()]);

  if (decrypted.length <= 16) {
    throw new Error('복호화 결과가 너무 짧습니다. 키가 올바른지 확인하세요.');
  }
  const payload = decrypted.subarray(16);

  if (!isChart) {
    return payload.toString('utf8');
  }

  const decompressed = zlib.brotliDecompressSync(payload);
  return decompressed.toString('utf8');
}
