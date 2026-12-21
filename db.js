// 저장소: 휴대폰 브라우저 안의 IndexedDB에 전체 상태를 한 덩어리로 저장한다.
// - 'state'           : 지금 데이터
// - 'snap-YYYY-MM-DD' : 날짜별 자동 저장 지점(그날의 마지막 상태). 최근 7개만 남긴다.
// - 'pre-upgrade-vN'  : 데이터 구조를 올리기 직전의 원본 사본
// IndexedDB를 쓸 수 없는 환경(일부 사생활 보호 모드 등)에서는 localStorage로 대신한다.

const DB_NAME = 'jindo-bookmark';
const STORE = 'kv';
const KEY = 'state';
const LS_KEY = 'jindo-bookmark-state';
const SNAP_KEEP = 7;

let dbPromise = null;

function openDB() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

function run(mode, fn) {
  return openDB().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, mode);
        const req = fn(tx.objectStore(STORE));
        tx.oncomplete = () => resolve(req ? req.result : undefined);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      })
  );
}

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export async function loadState() {
  try {
    const v = await run('readonly', (s) => s.get(KEY));
    if (v) return v;
  } catch (e) {
    console.warn('IndexedDB 읽기 실패, localStorage 사용', e);
  }
  const raw = localStorage.getItem(LS_KEY);
  return raw ? JSON.parse(raw) : null;
}

// 지금 데이터를 저장하면서, 오늘 날짜의 자동 저장 지점도 같은 트랜잭션에서 갱신한다.
export async function saveState(state) {
  const copy = JSON.parse(JSON.stringify(state));
  try {
    await run('readwrite', (s) => {
      s.put(copy, KEY);
      s.put({ savedAt: Date.now(), data: copy }, `snap-${dayKey()}`);
      const keysReq = s.getAllKeys();
      keysReq.onsuccess = () => {
        const snaps = keysReq.result.filter((k) => typeof k === 'string' && k.startsWith('snap-')).sort();
        snaps.slice(0, Math.max(0, snaps.length - SNAP_KEEP)).forEach((k) => s.delete(k));
      };
      return null;
    });
  } catch (e) {
    console.warn('IndexedDB 저장 실패, localStorage 사용', e);
    localStorage.setItem(LS_KEY, JSON.stringify(copy));
  }
  announce();
}

// 구조를 올리기 직전 원본을 따로 보관한다(덮어쓰지 않음).
export async function keepPreUpgradeCopy(raw, fromVersion) {
  try {
    const key = `pre-upgrade-v${fromVersion}`;
    const exists = await run('readonly', (s) => s.get(key));
    if (!exists) await run('readwrite', (s) => s.put({ savedAt: Date.now(), data: raw }, key));
  } catch (e) {
    console.warn('업그레이드 전 사본 저장 실패', e);
  }
}

// 초기화·불러오기·복원 직전 상태를 한 칸에 보관한다(매번 덮어씀).
export async function saveCopy(key, data) {
  try {
    await run('readwrite', (s) => s.put({ savedAt: Date.now(), data: JSON.parse(JSON.stringify(data)) }, key));
  } catch (e) {
    console.warn('사본 저장 실패', e);
  }
}

// 자동 저장 지점 목록 (최신 순)
export async function listSnapshots() {
  try {
    const keys = await run('readonly', (s) => s.getAllKeys());
    const want = keys.filter((k) => typeof k === 'string' && (k.startsWith('snap-') || k.startsWith('pre-')));
    const out = [];
    for (const k of want) {
      const v = await run('readonly', (s) => s.get(k));
      if (v?.data) {
        out.push({
          key: k,
          savedAt: v.savedAt,
          students: v.data.students?.length ?? 0,
          lessons: v.data.lessons?.length ?? 0,
        });
      }
    }
    return out.sort((a, b) => b.savedAt - a.savedAt);
  } catch {
    return [];
  }
}

export async function loadSnapshot(key) {
  const v = await run('readonly', (s) => s.get(key));
  return v?.data ?? null;
}

// 같은 휴대폰에서 앱이 두 창(브라우저 탭 + 설치된 앱)에 열려 있을 때,
// 한쪽에서 저장하면 다른 쪽에 알려 오래된 데이터로 덮어쓰지 않게 한다.
const channel = 'BroadcastChannel' in self ? new BroadcastChannel('jindo-bookmark') : null;
function announce() {
  channel?.postMessage({ type: 'saved', at: Date.now() });
}
export function onExternalSave(fn) {
  channel?.addEventListener('message', (e) => e.data?.type === 'saved' && fn());
}

// 브라우저가 저장 공간이 부족할 때 데이터를 지우지 않도록 요청한다.
export async function requestPersist() {
  if (!navigator.storage || !navigator.storage.persist) return false;
  if (await navigator.storage.persisted()) return true;
  return navigator.storage.persist();
}

export async function isPersisted() {
  if (!navigator.storage || !navigator.storage.persisted) return null;
  return navigator.storage.persisted();
}
