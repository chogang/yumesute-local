/**
 * 다국어(한국어 / English / 日本語) 사전 및 동적 로드 · DOM 반영 헬퍼
 * - 초기 진입 시 기본(또는 활성) 언어 1개만 로드하고, 언어 전환 시 비활성 사전을 동적 import() 한다.
 */
import koDict from './i18n/ko.js';
import { importWithChunkRecovery } from './utils.js';

export const SUPPORTED_LANGS = ['ko', 'en', 'ja'];

export function normalizeLang(lang) {
  return SUPPORTED_LANGS.includes(lang) ? lang : 'ko';
}

export const TRANSLATIONS = {
  ko: koDict,
};

const DICT_LOADERS = {
  en: () => import('./i18n/en.js'),
  ja: () => import('./i18n/ja.js'),
};

export async function loadLanguageDict(lang) {
  const safeLang = normalizeLang(lang);
  if (TRANSLATIONS[safeLang]) return TRANSLATIONS[safeLang];
  const loader = DICT_LOADERS[safeLang];
  if (!loader) return TRANSLATIONS.ko;
  try {
    const mod = await importWithChunkRecovery(loader);
    if (mod?.default) {
      TRANSLATIONS[safeLang] = mod.default;
      return mod.default;
    }
  } catch {
    // 폴백: 한국어 사전 유지
  }
  return TRANSLATIONS.ko;
}

export function t(lang, key, vars = {}) {
  const safeLang = normalizeLang(lang);
  const dict = TRANSLATIONS[safeLang] || TRANSLATIONS.ko;
  const fallback = TRANSLATIONS.ko;
  let str = dict[key] ?? fallback[key] ?? key;
  for (const [k, v] of Object.entries(vars)) {
    str = str.replaceAll(`{${k}}`, String(v));
  }
  return str;
}

export function applyI18nToDom(lang) {
  if (typeof document === 'undefined') return;
  const safeLang = normalizeLang(lang);
  document.documentElement.lang = safeLang;

  document.querySelectorAll('[data-i18n]').forEach((el) => {
    const key = el.getAttribute('data-i18n');
    if (key) el.textContent = t(safeLang, key);
  });
  document.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
    const key = el.getAttribute('data-i18n-placeholder');
    if (key) el.setAttribute('placeholder', t(safeLang, key));
  });
  document.querySelectorAll('[data-i18n-title]').forEach((el) => {
    const key = el.getAttribute('data-i18n-title');
    if (key) el.setAttribute('title', t(safeLang, key));
  });
  document.querySelectorAll('[data-i18n-aria]').forEach((el) => {
    const key = el.getAttribute('data-i18n-aria');
    if (key) el.setAttribute('aria-label', t(safeLang, key));
  });
}
