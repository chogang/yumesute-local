/**
 * 커스텀 북마크(즐겨찾기) 폴더 관리 모듈
 * - 개수 제한 없이 폴더 생성 · 이름 변경 · 삭제 · 곡 추가/제거
 * - 폴더 단위 또는 전체 북마크 JSON / 공유 코드 내보내기·불러오기
 */

export const BOOKMARKS_STORAGE_KEY = 'yumesute_bookmarks_v1';

export function createDefaultBookmarks() {
  return {
    version: 1,
    folders: [
      {
        id: 'bm-fav',
        name: '즐겨찾기',
        songIds: [],
        createdAt: new Date().toISOString(),
      },
    ],
  };
}

export function loadBookmarks() {
  try {
    const raw = localStorage.getItem(BOOKMARKS_STORAGE_KEY);
    if (!raw) return createDefaultBookmarks();
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.folders)) return createDefaultBookmarks();
    return {
      version: 1,
      folders: parsed.folders.map((f, idx) => ({
        id: String(f.id || `bm-${Date.now()}-${idx}`),
        name: String(f.name || `북마크 ${idx + 1}`).slice(0, 32),
        songIds: Array.isArray(f.songIds) ? [...new Set(f.songIds.map(String))] : [],
        createdAt: f.createdAt || new Date().toISOString(),
      })),
    };
  } catch {
    return createDefaultBookmarks();
  }
}

export function saveBookmarks(data) {
  try {
    localStorage.setItem(BOOKMARKS_STORAGE_KEY, JSON.stringify(data));
  } catch {
    // ignore
  }
}

export function addBookmarkFolder(data, name) {
  const cleanName = String(name || '').trim().slice(0, 32) || `북마크 ${data.folders.length + 1}`;
  const folder = {
    id: `bm-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: cleanName,
    songIds: [],
    createdAt: new Date().toISOString(),
  };
  data.folders.push(folder);
  return folder;
}

export function renameBookmarkFolder(data, folderId, newName) {
  const folder = data.folders.find((f) => f.id === folderId);
  if (!folder) return false;
  const clean = String(newName || '').trim().slice(0, 32);
  if (!clean) return false;
  folder.name = clean;
  return true;
}

export function deleteBookmarkFolder(data, folderId) {
  const idx = data.folders.findIndex((f) => f.id === folderId);
  if (idx < 0) return false;
  data.folders.splice(idx, 1);
  return true;
}

export function toggleSongInBookmarkFolder(data, folderId, songId) {
  const folder = data.folders.find((f) => f.id === folderId);
  if (!folder || !songId) return false;
  const idStr = String(songId);
  const idx = folder.songIds.indexOf(idStr);
  if (idx >= 0) {
    folder.songIds.splice(idx, 1);
    return false;
  }
  folder.songIds.push(idStr);
  return true;
}

export function isSongBookmarkedAnywhere(data, songId) {
  if (!data || !Array.isArray(data.folders) || !songId) return false;
  const idStr = String(songId);
  return data.folders.some((f) => f.songIds.includes(idStr));
}

export function exportBookmarkFolderJson(folder) {
  return JSON.stringify(
    {
      format: 'yumesute-bookmark-folder',
      version: 1,
      exportedAt: new Date().toISOString(),
      folders: [
        {
          name: folder.name,
          songIds: [...(folder.songIds || [])],
        },
      ],
    },
    null,
    2
  );
}

export function exportAllBookmarksJson(data) {
  return JSON.stringify(
    {
      format: 'yumesute-bookmark-folder',
      version: 1,
      exportedAt: new Date().toISOString(),
      folders: (data.folders || []).map((f) => ({
        name: f.name,
        songIds: [...(f.songIds || [])],
      })),
    },
    null,
    2
  );
}

function encodeBase64Url(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decodeBase64Url(token) {
  const clean = String(token || '').trim().replace(/-/g, '+').replace(/_/g, '/');
  if (!clean) throw new Error('빈 공유 토큰입니다.');
  const pad = clean.length % 4 === 0 ? '' : '='.repeat(4 - (clean.length % 4));
  const bin = atob(clean + pad);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

export function encodeBookmarkShareToken(folder) {
  if (!folder || typeof folder !== 'object') {
    throw new Error('공유할 북마크 폴더가 없습니다.');
  }
  const name = String(folder.name || '공유 북마크').trim().slice(0, 32) || '공유 북마크';
  const compressed = (folder.songIds || []).map((id) => {
    const s = String(id);
    if (s.startsWith('sirius-')) {
      const n = Number(s.slice(7));
      if (Number.isInteger(n) && n > 0) return n;
    }
    if (s.startsWith('yaneura-')) {
      const n = Number(s.slice(8));
      if (Number.isInteger(n) && n > 0) return `y:${n}`;
    }
    return s;
  });
  return encodeBase64Url(JSON.stringify({ v: 1, n: name, s: compressed }));
}

export function decodeBookmarkShareToken(tokenOrUrl) {
  let token = String(tokenOrUrl || '').trim();
  if (!token) throw new Error('공유 링크 또는 토큰이 비어 있습니다.');

  if (token.includes('bm=')) {
    try {
      const u = new URL(token, 'https://yumesute.local');
      token = u.searchParams.get('bm') || (u.hash ? new URLSearchParams(u.hash.replace(/^#/, '')).get('bm') : '') || '';
    } catch {
      const m = token.match(/[?&#]bm=([^&#\s]+)/);
      if (m) token = decodeURIComponent(m[1]);
    }
  }

  let parsed;
  try {
    parsed = JSON.parse(decodeBase64Url(token));
  } catch {
    throw new Error('유효하지 않은 북마크 공유 링크입니다.');
  }

  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.s)) {
    throw new Error('손상된 북마크 공유 링크입니다.');
  }
  const name = String(parsed.n || '공유 북마크').trim().slice(0, 32) || '공유 북마크';
  const songIds = [];
  for (const item of parsed.s) {
    if (typeof item === 'number' && Number.isInteger(item) && item > 0) {
      songIds.push(`sirius-${item}`);
    } else if (typeof item === 'string' && item.startsWith('y:')) {
      const n = Number(item.slice(2));
      if (Number.isInteger(n) && n > 0) songIds.push(`yaneura-${n}`);
    } else if (typeof item === 'string' && item.trim()) {
      songIds.push(item.trim());
    }
  }
  return { name, songIds: [...new Set(songIds)] };
}

export function buildBookmarkShareUrl(folder, baseHref = '') {
  const token = encodeBookmarkShareToken(folder);
  const rawBase =
    baseHref || (typeof window !== 'undefined' ? window.location.href : 'https://yumesute.local/');
  const url = new URL(rawBase, 'https://yumesute.local');
  url.search = '';
  url.hash = '';
  url.searchParams.set('bm', token);
  return url.toString();
}

export function importBookmarksJson(data, jsonText) {
  const raw = String(jsonText || '').trim();
  if (raw && (raw.startsWith('http://') || raw.startsWith('https://') || raw.includes('bm='))) {
    const decoded = decodeBookmarkShareToken(raw);
    return importBookmarksJson(data, JSON.stringify({ folders: [decoded] }));
  }

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('올바른 북마크 JSON 데이터가 아닙니다.');
  }

  let incoming = [];
  if (Array.isArray(parsed?.folders)) {
    incoming = parsed.folders;
  } else if (parsed && typeof parsed.name === 'string' && Array.isArray(parsed.songIds)) {
    incoming = [parsed];
  } else {
    throw new Error('북마크 폴더 형식(folders 배열)을 찾을 수 없습니다.');
  }

  let importedFolders = 0;
  for (const item of incoming) {
    if (!item || typeof item !== 'object') continue;
    const name = String(item.name || '공유 북마크').trim().slice(0, 32) || '공유 북마크';
    const songIds = Array.isArray(item.songIds) ? [...new Set(item.songIds.map(String))] : [];
    const existing = data.folders.find((f) => f.name === name);
    if (existing) {
      existing.songIds = [...new Set([...existing.songIds, ...songIds])];
    } else {
      data.folders.push({
        id: `bm-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name,
        songIds,
        createdAt: new Date().toISOString(),
      });
    }
    importedFolders += 1;
  }

  if (importedFolders === 0) {
    throw new Error('불러올 수 있는 북마크 폴더가 없습니다.');
  }
  return importedFolders;
}
