import {
  loadState, saveState, requestPersist, isPersisted,
  keepPreUpgradeCopy, saveCopy, listSnapshots, loadSnapshot, onExternalSave,
} from './db.js';
import * as drive from './sync.js';
import { CONFIG } from './config.js';
import { TERMS_VERSION, CONSENT_ITEMS, termsHtml } from './terms.js';

const VERSION = '0.5.3';
const SCHEMA = 3; // 데이터 구조 버전. 필드를 바꾸면 올리고 normalize()에 변환을 넣는다.
const app = document.getElementById('app');
let S = null; // 전체 상태 (체험 중에는 체험용 상태)
let REAL = null; // 체험 중일 때 잠시 비켜 둔 실제 기록
let DEMO = false; // 체험 모드: 저장·동기화하지 않고, 실제 기록과 완전히 분리
const DEMO_KEY = 'jindo-demo'; // 체험 데이터는 이 탭의 sessionStorage에만 둔다
let deferredInstall = null; // 안드로이드 설치 프롬프트

/* =========================================================
   유틸
   ========================================================= */
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const pad = (n) => String(n).padStart(2, '0');
const todayStr = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseDate = (s) => {
  const [y, m, d] = String(s).split('-').map(Number);
  return new Date(y, m - 1, d);
};
const daysBetween = (a, b) => Math.round((parseDate(b) - parseDate(a)) / 86400000);
const daysFromToday = (s) => Math.round((parseDate(s) - parseDate(todayStr())) / 86400000);
const fmtDate = (s) => {
  const d = parseDate(s);
  return `${d.getMonth() + 1}/${d.getDate()}(${'일월화수목금토'[d.getDay()]})`;
};
const relDay = (s) => {
  const n = -daysFromToday(s);
  if (n === 0) return '오늘';
  if (n === 1) return '어제';
  return n > 0 ? `${n}일 전` : `${-n}일 뒤`;
};
const dday = (s) => {
  const n = daysFromToday(s);
  return n === 0 ? 'D-day' : n > 0 ? `D-${n}` : `D+${-n}`;
};
const val = (fd, k) => String(fd.get(k) ?? '').trim();

const KIND = {
  both: { label: '진도+숙제', p: true, h: true, desc: '수업에서 진도를 나가고 숙제도 내요' },
  progress: { label: '진도', p: true, h: false, desc: '수업 시간에 진도만 나가요' },
  homework: { label: '숙제', p: false, h: true, desc: '숙제로만 풀게 해요' },
  exam: { label: '시험대비', p: true, h: true, desc: '' },
};
const HW = { done: '완료', partial: '일부', none: '안 함' };

// 아이콘은 모두 채움 없이 선으로만 그린다.
const svgLine = (d, w = 1.7) =>
  `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const ICON = {
  back: svgLine('<path d="M15 5l-7 7 7 7"/>', 2),
  gear: svgLine('<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>'),
  edit: svgLine('<path d="M4 20h4L19 9l-4-4L4 16v4z"/><path d="M13.5 6.5l4 4"/>'),
  trash: svgLine('<path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12"/>'),
  bookmark: svgLine('<path d="M7 4h10v16l-5-3.6L7 20z"/>', 1.8),
  bell: svgLine('<path d="M6 16v-5a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>'),
  report: svgLine('<path d="M7 3h7l4 4v14H7z"/><path d="M14 3v4h4M10 12h5M10 16h5"/>'),
  chat: svgLine('<path d="M5 6.5A2.5 2.5 0 0 1 7.5 4h9A2.5 2.5 0 0 1 19 6.5v6a2.5 2.5 0 0 1-2.5 2.5H11l-4 3.5V15h.5A2.5 2.5 0 0 1 5 12.5z"/><path d="M9 9.5h6"/>'),
  mark: svgLine('<path d="M5 5.5A1.5 1.5 0 0 1 6.5 4H19v13H6.5A1.5 1.5 0 0 0 5 18.5z"/><path d="M5 18.5A1.5 1.5 0 0 0 6.5 20H19v-3"/><path d="M10.5 4v6.5l2-1.5 2 1.5V4"/>'),
};

// 동기화 안내용 선 그림: 휴대폰 ↔ 구름 ↔ PC
const HERO_SYNC = `
<svg class="hero-art sync-art" viewBox="0 0 160 70" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
  <rect x="8" y="18" width="22" height="40" rx="4"/><path d="M17 52h4"/>
  <path class="ribbon" d="M62 44h36a11 11 0 0 0 1.5-21.9A15 15 0 0 0 71 19a12 12 0 0 0-9 25z"/>
  <rect x="122" y="20" width="32" height="24" rx="3"/><path d="M130 52h16M138 44v8"/>
  <path d="M36 38h18M106 38h10" stroke-dasharray="3 4"/>
</svg>`;

// 빈 화면용 선 그림: 펼친 책과 책갈피
const HERO_ART = `
<svg class="hero-art" viewBox="0 0 132 100" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
  <path d="M66 26c-11-8-29-10-50-8v64c21-2 39 0 50 8 11-8 29-10 50-8V18c-21-2-39 0-50 8z"/>
  <path d="M66 26v64"/>
  <path d="M28 36h26M28 46h26M28 56h20M28 66h24M78 56h26M78 66h20"/>
  <path class="ribbon" d="M82 17v30l7-5.5 7 5.5V15"/>
</svg>`;

/* =========================================================
   상태
   ========================================================= */
const defaultMsgPrefs = () => ({ tone: 'polite', greeting: '', closing: '', signer: '' });

function emptyState() {
  return {
    v: SCHEMA,
    students: [],
    tracks: [],
    lessons: [],
    skips: [], // 휴강으로 표시한 날 [{ studentId, date }]
    reportNotes: {}, // 월간 리포트 선생님 코멘트 { "학생id:YYYY-MM": "..." }
    stamps: {}, // 기록별 마지막으로 고친 시각 (동기화 합치기용)
    deleted: {}, // 지운 기록과 지운 시각 (동기화 합치기용)
    msgPrefs: defaultMsgPrefs(), // 학부모 메시지 공통 설정
    meta: { createdAt: Date.now(), lastBackupAt: null, persistAsked: false },
  };
}

// 어떤 버전의 데이터가 와도 지금 구조로 맞춘다. 필드는 추가만 하고 지우지 않는다.
// v1 → v2: 학생 수업 요일(schedule), 교재 목차(toc), 휴강(skips), 리포트 코멘트(reportNotes) 추가
// v2 → v3: 동기화용 기록별 고친 시각(stamps)·지운 기록(deleted) 추가
function normalize(x) {
  const s = x && typeof x === 'object' ? x : {};
  const arr = (v) => (Array.isArray(v) ? v : []);
  const out = {
    v: SCHEMA,
    students: arr(s.students),
    tracks: arr(s.tracks),
    lessons: arr(s.lessons),
    skips: arr(s.skips),
    reportNotes: s.reportNotes && typeof s.reportNotes === 'object' ? s.reportNotes : {},
    stamps: s.stamps && typeof s.stamps === 'object' ? s.stamps : {},
    deleted: s.deleted && typeof s.deleted === 'object' ? s.deleted : {},
    msgPrefs: { ...defaultMsgPrefs(), ...(s.msgPrefs && typeof s.msgPrefs === 'object' ? s.msgPrefs : {}) },
    meta: { createdAt: Date.now(), lastBackupAt: null, persistAsked: false, ...(s.meta || {}) },
  };
  out.students.forEach((st) => {
    st.grade ??= '';
    st.memo ??= '';
    st.schedule = arr(st.schedule).filter((x) => Number.isInteger(x?.day) && x.day >= 0 && x.day <= 6);
    st.scheduleSince ??= null;
    st.parentTitle ??= ''; // 학부모 메시지 호칭 (비우면 '이름 학부모님')
    st.msgMemo ??= false; // 수업 전체 메모를 학부모 메시지에 넣을지
  });
  out.tracks.forEach((t) => {
    t.position ??= '';
    t.pendingHw ??= null;
    t.lastHw ??= null;
    t.bookmark ??= null;
    t.resumeNotice ??= null;
    t.toc = arr(t.toc);
    if (t.kind === 'exam') t.exam ??= { date: todayStr(), scope: [], pausedTrackIds: [] };
  });
  out.lessons.forEach((l) => {
    l.entries ??= [];
    l.memo ??= '';
    l.msgSentAt ??= null; // 학부모 메시지를 공유·복사한 시각
  });
  return out;
}

// 마지막으로 저장한 기록 모습. commit 때 비교해서 바뀐 기록에 시각을, 사라진 기록에 삭제 표시를 남긴다.
let baseline = new Map();
const resetBaseline = () => (baseline = drive.recordJson(S));
function stampChanges() {
  const now = Date.now();
  const cur = drive.recordJson(S);
  for (const [k, j] of cur) {
    if (baseline.get(k) !== j) {
      S.stamps[k] = now;
      delete S.deleted[k];
    }
  }
  for (const k of baseline.keys()) {
    if (!cur.has(k)) {
      S.deleted[k] = now;
      delete S.stamps[k];
    }
  }
  baseline = cur;
}

async function commit(msg) {
  if (DEMO) {
    try {
      sessionStorage.setItem(DEMO_KEY, JSON.stringify(S));
    } catch {}
    if (msg) toast(msg);
    return;
  }
  try {
    stampChanges();
    await saveState(S);
    scheduleSync();
    if (msg) toast(msg);
    if (!S.meta.persistAsked && S.students.length) {
      S.meta.persistAsked = true;
      requestPersist().catch(() => {});
      saveState(S).catch(() => {});
    }
  } catch (e) {
    console.error(e);
    toast('저장에 실패했어요. 휴대폰 저장 공간을 확인해 주세요.');
  }
}

const student = (id) => S.students.find((s) => s.id === id);
const track = (id) => S.tracks.find((t) => t.id === id);
const trackOrder = (a, b) => (a.kind === 'exam' ? 0 : 1) - (b.kind === 'exam' ? 0 : 1) || a.createdAt - b.createdAt;
const tracksOf = (sid, status) =>
  S.tracks.filter((t) => t.studentId === sid && (!status || t.status === status)).sort(trackOrder);
const lessonsOf = (sid) =>
  S.lessons.filter((l) => l.studentId === sid).sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt);
const activeExam = (sid) => S.tracks.find((t) => t.studentId === sid && t.kind === 'exam' && t.status === 'active');

// 체크리스트: 시험대비는 시험 범위, 일반 교재는 목차
const checklistOf = (t) => (t.kind === 'exam' ? t.exam.scope : t.toc);
const progressText = (list) => (list.length ? `${list.filter((i) => i.done).length}/${list.length}` : '');

/* ---------- 수업 요일 ---------- */
const DAY_NAMES = '일월화수목금토';
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];
const addDays = (s, n) => {
  const d = parseDate(s);
  d.setDate(d.getDate() + n);
  return todayStr(d);
};
const lessonOn = (sid, date) => S.lessons.some((l) => l.studentId === sid && l.date === date);
const isSkipped = (sid, date) => S.skips.some((x) => x.studentId === sid && x.date === date);
const slotOn = (st, date) => st.schedule.find((x) => x.day === parseDate(date).getDay());
const scheduleText = (st) =>
  [...st.schedule]
    .sort((a, b) => DAY_ORDER.indexOf(a.day) - DAY_ORDER.indexOf(b.day))
    .map((x) => DAY_NAMES[x.day] + (x.time ? ` ${x.time}` : ''))
    .join(' · ');

// 수업 요일인데 기록도 휴강 표시도 없는 지난 날 (최근 14일)
function missedLessons(days = 14) {
  const today = todayStr();
  const out = [];
  for (const st of S.students) {
    if (!st.schedule.length) continue;
    const since = st.scheduleSince || todayStr(new Date(st.createdAt));
    for (let i = 1; i <= days; i++) {
      const d = addDays(today, -i);
      if (d < since) break;
      if (slotOn(st, d) && !lessonOn(st.id, d) && !isSkipped(st.id, d)) out.push({ st, date: d });
    }
  }
  return out.sort((a, b) => b.date.localeCompare(a.date));
}

// 오늘 수업 상태: null(오늘 수업 없음) 또는 { slot, done, skipped, pending }
function todayStatus(st) {
  const today = todayStr();
  const slot = slotOn(st, today);
  if (!slot) return null;
  const done = lessonOn(st.id, today);
  const skipped = isSkipped(st.id, today);
  const now = new Date();
  const hm = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
  return { slot, done, skipped, pending: !done && !skipped && !!slot.time && slot.time <= hm };
}

// 설치한 앱 아이콘에 '기록 안 된 수업' 수를 숫자로 표시 (지원하는 기기만)
function updateBadge() {
  if (DEMO || !('setAppBadge' in navigator)) return;
  const n = missedLessons().length + S.students.filter((st) => todayStatus(st)?.pending).length;
  (n ? navigator.setAppBadge(n) : navigator.clearAppBadge()).catch(() => {});
}

function newTrack(p) {
  return {
    id: uid(),
    studentId: '',
    title: '',
    subject: '',
    kind: 'both',
    status: 'active',
    position: '',
    pendingHw: null,
    lastHw: null,
    bookmark: null,
    resumeNotice: null,
    toc: [],
    createdAt: Date.now(),
    ...p,
  };
}

// 책갈피에 남길 기본값: 진도 교재는 다음 시작 지점, 숙제 교재는 마지막으로 낸 숙제
const bookmarkDefault = (t) => (KIND[t.kind].p ? t.position : t.lastHw?.text || t.pendingHw?.text || '');

function pauseTrack(t, position, note) {
  t.status = 'paused';
  t.bookmark = { position, note, at: todayStr() };
  t.resumeNotice = null;
}

function resumeTrack(t) {
  if (t.bookmark && KIND[t.kind].p && t.bookmark.position) t.position = t.bookmark.position;
  t.resumeNotice = t.bookmark ? { ...t.bookmark } : null;
  t.bookmark = null;
  t.status = 'active';
}

/* =========================================================
   구글 드라이브 동기화 — 연결 정보는 이 기기에만 둔다(백업·동기화 파일에 넣지 않음)
   ========================================================= */
const SYNC_KEY = 'jindo-sync';
const CONSENT_KEY = 'jindo-consent';
const OAUTH_KEY = 'jindo-oauth';
const syncInfo = () => {
  try {
    return JSON.parse(localStorage.getItem(SYNC_KEY) || 'null') || {};
  } catch {
    return {};
  }
};
const setSync = (patch) => localStorage.setItem(SYNC_KEY, JSON.stringify({ ...syncInfo(), ...patch }));
const consent = () => {
  try {
    return JSON.parse(localStorage.getItem(CONSENT_KEY) || 'null');
  } catch {
    return null;
  }
};
const consentOk = () => consent()?.version === TERMS_VERSION;
const tokenValid = () => {
  const si = syncInfo();
  return !!si.token && si.exp > Date.now() + 60000;
};
const syncConfigured = () => !!CONFIG.googleClientId;
const FORM_ROUTE = /\/(lesson|exam|track-new|edit|report)(\/|$)|student-new|settings\/consent/;
const onFormRoute = () => FORM_ROUTE.test(location.hash);

let syncTimer = null;
let syncing = false;
let pendingApply = false;

function scheduleSync(delay = 2500) {
  if (DEMO || !syncInfo().enabled) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => syncNow(), delay);
}

function syncStatusText() {
  const si = syncInfo();
  if (!syncConfigured()) return '준비 중';
  if (!si.enabled) return '꺼짐';
  if (!consentOk()) return '동의 필요';
  if (syncing || si.status === 'syncing') return '동기화 중…';
  if (si.status === 'expired' || !tokenValid()) return '다시 연결 필요';
  if (si.status === 'error') return '오류';
  if (si.status === 'newer') return '앱 업데이트 필요';
  return si.lastSyncAt ? `켜짐 · ${relTime(si.lastSyncAt)}` : '켜짐';
}
const relTime = (ms) => {
  const m = Math.round((Date.now() - ms) / 60000);
  if (m < 1) return '방금';
  if (m < 60) return `${m}분 전`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}시간 전`;
  return relDay(todayStr(new Date(ms)));
};

// auto: 앱을 열 때 조용히 다시 연결하는 시도. 실패해도 로그인 화면을 띄우지 않는다.
function startLogin(prompt = '', { auto = false, ret = '#/settings/sync' } = {}) {
  const state = uid() + uid();
  localStorage.setItem(OAUTH_KEY, JSON.stringify({ state, prompt, auto, ret, at: Date.now() }));
  location.href = drive.authUrl({
    clientId: CONFIG.googleClientId,
    redirectUri: location.origin + location.pathname,
    state,
    prompt,
    loginHint: syncInfo().email || '',
  });
}

// 구글 로그인에서 돌아왔을 때 주소의 #access_token=... 을 읽는다. 처리했으면 true.
function handleOAuthReturn() {
  const h = location.hash;
  if (!/[#&](access_token|error)=/.test(h)) return false;
  const p = new URLSearchParams(h.slice(1));
  let saved = null;
  try {
    saved = JSON.parse(localStorage.getItem(OAUTH_KEY) || 'null');
  } catch {}
  localStorage.removeItem(OAUTH_KEY);
  history.replaceState(null, '', location.pathname + location.search + (saved?.ret || '#/settings/sync'));
  if (!saved || p.get('state') !== saved.state || Date.now() - saved.at > 15 * 60000) {
    setTimeout(() => toast('로그인 응답을 확인할 수 없어요. 다시 연결해 주세요.'), 300);
    return true;
  }
  const err = p.get('error');
  if (err) {
    if (saved.auto) setSync({ status: 'expired' });
    else if (saved.prompt === 'none') startLogin('consent');
    else setTimeout(() => toast('구글 연결을 취소했어요'), 300);
    return true;
  }
  if (!drive.hasDriveScope(p.get('scope'))) {
    setTimeout(() => toast('드라이브 권한을 허용해야 동기화할 수 있어요'), 300);
    return true;
  }
  setSync({
    token: p.get('access_token'),
    exp: Date.now() + (Number(p.get('expires_in')) || 3600) * 1000,
    enabled: true,
    status: 'ok',
    error: null,
  });
  return 'connected';
}

// 동기화용 내용 (기기 설정인 meta는 빼고)
const syncPayload = () => ({
  app: 'jindo-bookmark',
  v: SCHEMA,
  students: S.students,
  tracks: S.tracks,
  lessons: S.lessons,
  skips: S.skips,
  reportNotes: S.reportNotes,
  msgPrefs: S.msgPrefs,
  stamps: S.stamps,
  deleted: S.deleted,
});

async function syncNow({ manual = false } = {}) {
  const si = syncInfo();
  if (DEMO || !si.enabled || syncing || !syncConfigured()) return;
  if (!consentOk()) {
    setSync({ status: 'consent' });
    return refreshSyncUI();
  }
  if (!tokenValid()) {
    setSync({ status: 'expired' });
    if (manual) return startLogin('none');
    return refreshSyncUI();
  }
  syncing = true;
  refreshSyncUI();
  try {
    let fileId = si.fileId || null;
    let remote = null;
    if (fileId) {
      try {
        remote = await drive.readFile(si.token, fileId);
      } catch (e) {
        if (e.status === 404) fileId = null;
        else throw e;
      }
    }
    if (!fileId) {
      const found = await drive.findFile(si.token);
      if (found) {
        fileId = found.id;
        remote = await drive.readFile(si.token, fileId);
      }
    }
    const local = syncPayload();
    let received = false;
    if (!remote) {
      fileId = await drive.createFile(si.token, local);
    } else {
      if ((remote.v || 1) > SCHEMA) throw Object.assign(new Error('더 새 버전 앱의 데이터예요'), { code: 'newer' });
      const merged = drive.mergeStates(local, normalize(remote));
      const mergedSig = drive.signature(merged);
      if (mergedSig !== drive.signature(remote)) {
        await drive.writeFile(si.token, fileId, { ...merged, app: 'jindo-bookmark', v: SCHEMA, savedAt: Date.now() });
      }
      if (mergedSig !== drive.signature(local)) {
        if (onFormRoute()) {
          // 입력 중인 화면을 갈아엎지 않도록, 화면을 떠날 때 다시 받아온다
          pendingApply = true;
        } else {
          Object.assign(S, merged);
          resetBaseline();
          await saveState(S);
          received = true;
        }
      }
    }
    setSync({ fileId, lastSyncAt: Date.now(), status: 'ok', error: null });
    if (received) toast('다른 기기의 기록을 받아왔어요');
    else if (manual) toast('동기화했어요');
  } catch (e) {
    console.warn('동기화 실패', e);
    setSync({ status: e.code === 'auth' ? 'expired' : e.code === 'newer' ? 'newer' : 'error', error: String(e.message || e) });
    if (manual) toast(e.code === 'auth' ? '구글 연결이 만료됐어요. 다시 연결해 주세요.' : '동기화하지 못했어요. 잠시 뒤 다시 시도해 주세요.');
  } finally {
    syncing = false;
    refreshSyncUI();
  }
}

// 입력 중인 화면이나 열린 시트는 건드리지 않고, 나머지 화면만 다시 그린다
function refreshSyncUI() {
  if (document.querySelector('.sheet-wrap') || onFormRoute()) return;
  render();
}

/* =========================================================
   화면 모드 (시스템 / 라이트 / 다크) — 이 기기 설정이라 백업에는 넣지 않는다
   ========================================================= */
const THEME_KEY = 'jindo-theme';
const darkMQ = matchMedia('(prefers-color-scheme: dark)');
const themePref = () => localStorage.getItem(THEME_KEY) || 'system';
function applyTheme() {
  const p = themePref();
  const dark = p === 'dark' || (p === 'system' && darkMQ.matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#121212' : '#ffffff');
}
darkMQ.addEventListener?.('change', () => themePref() === 'system' && applyTheme());

/* =========================================================
   공통 UI
   ========================================================= */
let toastTimer;
function toast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
}

function go(hash, replace = false) {
  if (location.hash === hash) return render();
  if (replace) location.replace(hash);
  else location.hash = hash;
}

function shell({ title, sub = '', back = '', right = '', body }) {
  const demoBar = DEMO
    ? `<div class="demo-bar"><span><b>체험 중</b> · 실제 기록과 분리돼 있어요</span><button class="link-btn" data-act="exitDemo">체험 끝내기</button></div>`
    : '';
  return `${demoBar}
  <header class="bar">
    ${back ? `<a class="icon-btn" href="${back}" aria-label="뒤로">${ICON.back}</a>` : `<span class="brand-mark">${ICON.mark}</span>`}
    <div class="bar-title"><h1>${esc(title)}</h1>${sub ? `<p>${esc(sub)}</p>` : ''}</div>
    <div class="bar-right">${right}</div>
  </header>
  <main class="page">${body}</main>`;
}

function sheet({ title, body, submitLabel = '저장', cancelLabel = '취소', danger = false, onSubmit }) {
  closeSheets();
  const wrap = document.createElement('div');
  wrap.className = 'sheet-wrap';
  wrap.innerHTML = `
    <div class="sheet-bg" data-close></div>
    <form class="sheet" novalidate role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <div class="sheet-grip"></div>
      <h2>${esc(title)}</h2>
      ${body}
      <div class="sheet-actions">
        <button type="button" class="btn" data-close>${esc(cancelLabel)}</button>
        <button type="submit" class="btn ${danger ? 'danger' : 'primary'}">${esc(submitLabel)}</button>
      </div>
    </form>`;
  document.body.appendChild(wrap);
  document.body.classList.add('no-scroll');
  requestAnimationFrame(() => wrap.classList.add('open'));
  const close = () => {
    wrap.classList.remove('open');
    document.body.classList.remove('no-scroll');
    setTimeout(() => wrap.remove(), 220);
  };
  wrap.addEventListener('click', (e) => {
    if (e.target.closest('[data-close]')) close();
  });
  wrap.querySelector('form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const ok = await onSubmit(new FormData(e.target), wrap);
    if (ok !== false) close();
  });
  return wrap;
}

function closeSheets() {
  document.querySelectorAll('.sheet-wrap').forEach((w) => w.remove());
  document.body.classList.remove('no-scroll');
}

/* =========================================================
   라우터
   ========================================================= */
let currentHash = null;
let pendingMessage = null;
function render() {
  closeSheets();
  const [a, b, c, d] = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent);
  let view;
  // 처음 연 기기에서는 안내 한 장을 먼저 보여 준다 (약관 화면은 볼 수 있게 둔다)
  if (!introSeen() && !(a === 'settings' && b === 'terms')) view = pageIntro();
  else if (!a) view = pageHome();
  else if (a === 'settings') view = pageSettings(b);
  else if (a === 'student-new') view = pageStudentForm(null);
  else if (a === 'student' && b && !c) view = pageStudent(b);
  else if (a === 'student' && c === 'edit') view = pageStudentForm(b);
  else if (a === 'student' && c === 'lesson') view = pageLessonForm(b, d);
  else if (a === 'student' && c === 'report') view = pageReport(b, d);
  else if (a === 'student' && c === 'exam') view = pageExamForm(b);
  else if (a === 'student' && c === 'track-new') view = pageTrackForm(b, null);
  else if (a === 'track' && b && !c) view = pageTrack(b);
  else if (a === 'track' && c === 'edit') view = pageTrackForm(null, b);
  else view = pageNotFound();
  app.innerHTML = view.html;
  if (location.hash !== currentHash) {
    window.scrollTo(0, 0);
    currentHash = location.hash;
  }
  view.mount?.();
  if (pendingMessage) {
    const id = pendingMessage;
    pendingMessage = null;
    openMessage(id);
  }
}

/* =========================================================
   첫 실행 안내 (동의 강요 없이 안내만, 기기마다 한 번)
   ========================================================= */
const INTRO_KEY = 'jindo-intro';
const INTRO_VERSION = 1;
const introSeen = () => Number(localStorage.getItem(INTRO_KEY) || 0) >= INTRO_VERSION;

const INTRO_POINTS = [
  {
    icon: svgLine('<rect x="7" y="3" width="10" height="18" rx="2.5"/><path d="M11 18h2"/><path d="M10 9.5l1.5 1.5 3-3"/>'),
    title: '기록은 이 휴대폰에만 저장돼요',
    text: '회원가입도, 운영자 서버도 없어요. 운영자를 포함해 누구도 선생님의 기록을 볼 수 없어요.',
  },
  {
    icon: svgLine('<circle cx="12" cy="8" r="3.5"/><path d="M5 20c.8-3.6 3.6-5.5 7-5.5s6.2 1.9 7 5.5"/>'),
    title: '학생 정보는 꼭 필요한 만큼만',
    text: '이름 대신 별칭을 써도 괜찮아요. 학생 정보는 입력한 선생님이 책임지고 관리해 주세요.',
  },
  {
    icon: svgLine('<path d="M12 4v11M7.5 10.5 12 15l4.5-4.5"/><path d="M5 19h14"/>'),
    title: '백업은 직접 챙겨 주세요',
    text: '앱을 지우거나 브라우저 데이터를 지우면 기록도 사라져요. 설정의 백업이나 구글 드라이브 동기화로 지킬 수 있어요.',
  },
];

function pageIntro() {
  const html = `
    <main class="intro">
      ${HERO_ART}
      <h1>진도 책갈피</h1>
      <p class="muted">교재마다 어디까지 했는지, 멈춘 곳에는 책갈피를.</p>
      <ul class="intro-list">
        ${INTRO_POINTS.map(
          (x) => `<li><span class="intro-icon">${x.icon}</span><div><b>${x.title}</b><span>${x.text}</span></div></li>`
        ).join('')}
      </ul>
      <div class="intro-foot">
        <button class="btn primary block" data-act="startApp">시작하기</button>
        <a class="link-btn quiet" href="#/settings/terms">이용약관 및 개인정보 안내 보기</a>
      </div>
    </main>`;
  return { html };
}

function pageNotFound() {
  return {
    html: shell({
      title: '찾을 수 없어요',
      back: '#/',
      body: `<div class="empty"><p>삭제되었거나 없는 화면이에요.</p><a class="btn primary" href="#/">홈으로</a></div>`,
    }),
  };
}

/* =========================================================
   홈
   ========================================================= */
function examLine(t) {
  const total = t.exam.scope.length;
  const fin = t.exam.scope.filter((i) => i.done).length;
  const parts = [];
  if (total) parts.push(`범위 <b>${fin}/${total}</b> 완료`);
  if (t.position) parts.push(`최근 <b>${esc(t.position)}</b>`);
  let s = parts.join(' · ') || '<span class="muted">아직 기록 없음</span>';
  if (t.pendingHw) s += `<span class="sub">숙제 확인 · ${esc(t.pendingHw.text)}</span>`;
  return s;
}

// 홈 학생 목록 한 줄: 이름 + 작은 요약, 오른쪽에 오늘 수업 상태. 누르면 학생 화면
function studentRow(st) {
  const last = lessonsOf(st.id)[0];
  const ex = activeExam(st.id);
  const paused = tracksOf(st.id, 'paused').length;
  // 잘릴 때를 대비해 중요한 것부터: 시험대비 → 학년 → 마지막 수업 → 책갈피
  const sub = [
    ex ? `시험 ${dday(ex.exam.date)}` : '',
    st.grade,
    last ? `${relDay(last.date)} 수업` : '기록 없음',
    paused ? `책갈피 ${paused}` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  const ts = todayStatus(st);
  const today = ts
    ? `<span class="row-value today ${ts.done ? 'done' : ''} ${ts.pending ? 'pending' : ''}">${ts.slot.time || '오늘'} · ${ts.done ? '기록 완료' : ts.skipped ? '휴강' : '기록 전'}</span>`
    : '';
  return `
    <a class="list-row student-row" href="#/student/${st.id}">
      <span class="row-label"><b>${esc(st.name)}</b><small>${esc(sub)}</small></span>
      ${today}
      <span class="row-chev">${SET_ICON.chev}</span>
    </a>`;
}

function pageHome() {
  const studs = [...S.students].sort((a, b) => a.createdAt - b.createdAt);
  let body;
  if (!studs.length) {
    body = `
      <div class="hero">
        ${HERO_ART}
        <h2>교재마다 어디까지 했는지,<br>멈춘 곳에는 책갈피를.</h2>
        <p class="muted">학생을 추가하고 교재를 등록하면, 수업이 끝날 때마다 진도와 숙제를 남길 수 있어요. 시험대비로 잠시 멈춘 교재는 책갈피 위치부터 다시 시작합니다.</p>
        <a class="btn primary block" href="#/student-new">학생 추가하기</a>
        <button class="btn ghost block" data-act="sample">예시 데이터로 체험하기</button>
        <p class="muted small">체험은 실제 기록과 분리돼 저장·동기화되지 않아요.</p>
      </div>`;
  } else {
    const missed = missedLessons();
    const anySchedule = studs.some((x) => x.schedule.length);
    const todays = studs
      .filter((x) => todayStatus(x))
      .sort((a, b) => (todayStatus(a).slot.time || '99').localeCompare(todayStatus(b).slot.time || '99'));
    const others = studs.filter((x) => !todayStatus(x));
    const lessonsCount = S.lessons.length;
    const lb = S.meta.lastBackupAt;
    const needBackup = lessonsCount >= 3 && (!lb || Date.now() - lb > 14 * 86400000);
    body = `
      ${
        needBackup
          ? `<a class="notice" href="#/settings/backup"><b>기록은 이 휴대폰에만 저장돼요.</b><span>${lb ? `마지막 백업이 ${Math.floor((Date.now() - lb) / 86400000)}일 전이에요.` : '아직 백업한 적이 없어요.'} 눌러서 백업 파일을 만들어 두세요.</span></a>`
          : ''
      }
      ${
        syncInfo().enabled && syncConfigured() && ['expired', 'error', 'newer', 'consent'].includes(syncInfo().status)
          ? `<a class="notice" href="#/settings/sync"><b>드라이브 동기화 · ${esc(syncStatusText())}</b><span>기록은 이 기기에 저장돼 있어요. 눌러서 다시 연결하면 이어서 맞춰요.</span></a>`
          : ''
      }
      ${missed.length ? reminderBox(missed) : ''}
      ${
        anySchedule
          ? `<h3 class="sec">오늘 수업 <span>${todays.length}</span></h3>
            ${todays.length ? `<div class="list">${todays.map(studentRow).join('')}</div>` : '<p class="muted small">오늘은 등록된 수업이 없어요.</p>'}
            ${others.length ? `<h3 class="sec">다른 학생 <span>${others.length}</span></h3><div class="list">${others.map(studentRow).join('')}</div>` : ''}`
          : `<h3 class="sec">학생 <span>${studs.length}</span></h3>
            <div class="list">${studs.map(studentRow).join('')}</div>
            <p class="list-caption">학생 정보에서 수업 요일을 등록하면 오늘 수업할 학생이 맨 위에 나와요.</p>`
      }
      <div class="list"><a class="list-row add-row" href="#/student-new"><span class="row-label">+ 학생 추가</span></a></div>`;
  }
  return {
    html: shell({
      title: '진도 책갈피',
      sub: `${fmtDate(todayStr())}`,
      right: `<a class="icon-btn" href="#/settings" aria-label="설정">${ICON.gear}</a>`,
      body,
    }),
    mount: updateBadge,
  };
}

function reminderBox(missed) {
  const shown = missed.slice(0, 4);
  return `
    <section class="reminder" aria-label="기록하지 않은 수업">
      <p class="label">${ICON.bell} 기록하지 않은 수업 ${missed.length}개</p>
      ${shown
        .map(
          ({ st, date }) => `
        <div class="reminder-row">
          <span><b>${esc(st.name)}</b> ${fmtDate(date)}</span>
          <a class="link-btn" href="#/student/${st.id}/lesson/${date}">기록하기</a>
          <button class="link-btn quiet" data-act="skipLesson" data-id="${st.id}|${date}">휴강</button>
        </div>`
        )
        .join('')}
      ${missed.length > shown.length ? `<p class="muted small">외 ${missed.length - shown.length}개</p>` : ''}
    </section>`;
}

/* =========================================================
   학생 화면
   ========================================================= */
function trackRow(t) {
  const k = KIND[t.kind];
  let line = '';
  if (t.status === 'paused' && t.bookmark) {
    line = `<span class="bm">${ICON.bookmark}<b>${esc(t.bookmark.position || '위치 미기록')}</b>${t.bookmark.note ? ` · ${esc(t.bookmark.note)}` : ''}<em>${fmtDate(t.bookmark.at)} 멈춤</em></span>`;
  } else if (t.status === 'done') {
    line = `<span class="muted">완료${t.position ? ` · 마지막 ${esc(t.position)}` : ''}</span>`;
  } else if (t.kind === 'homework') {
    line = t.pendingHw ? `확인할 숙제 <b>${esc(t.pendingHw.text)}</b>` : `<span class="muted">확인할 숙제 없음</span>`;
  } else if (t.kind === 'exam') {
    line = examLine(t);
  } else {
    line = `다음 시작 <b>${t.position ? esc(t.position) : '처음부터'}</b>${k.h && t.pendingHw ? `<span class="sub">숙제 확인 · ${esc(t.pendingHw.text)}</span>` : ''}`;
  }
  if (t.status === 'active' && t.kind !== 'exam' && t.toc.length) line += `<span class="sub">목차 ${progressText(t.toc)} 완료</span>`;
  return `
    <a class="track-row status-${t.status} ${t.kind === 'exam' ? 'is-exam' : ''}" href="#/track/${t.id}">
      <span class="t-title">${esc(t.title)} <span class="chip k-${t.kind}">${t.kind === 'exam' ? dday(t.exam.date) : k.label}</span>${t.subject ? `<span class="subj">${esc(t.subject)}</span>` : ''}</span>
      <span class="t-next">${line}</span>
      ${t.resumeNotice ? `<span class="resume">${ICON.bookmark}책갈피에서 다시 시작${t.resumeNotice.note ? ` · ${esc(t.resumeNotice.note)}` : ''}</span>` : ''}
    </a>`;
}

function entryLines(e, withTitle) {
  const t = track(e.trackId);
  const k = t ? KIND[t.kind] : { p: true, h: true };
  const parts = [];
  if (k.p && (e.from || e.to)) parts.push(`<span class="range">${esc(e.from || '처음')} → <b>${esc(e.to || '?')}</b></span>`);
  if (e.hwCheck) parts.push(`<span class="hwc hwc-${e.hwCheck}">지난 숙제 ${HW[e.hwCheck]}</span>`);
  if (e.hwNew) parts.push(`<span>숙제 · ${esc(e.hwNew)}</span>`);
  if (e.scopeDone?.length) parts.push(`<span>${t?.kind === 'exam' ? '범위' : '단원'} 완료 · ${esc(e.scopeDone.join(', '))}</span>`);
  if (e.note) parts.push(`<span class="note">${esc(e.note)}</span>`);
  return `
    <li>
      ${withTitle ? `<span class="e-title">${t ? esc(t.title) : '(삭제된 교재)'}</span>` : ''}
      <span class="e-body">${parts.join('') || '<span class="muted">세부 기록 없음</span>'}</span>
    </li>`;
}

function lessonItem(l) {
  return `
    <article class="lesson">
      <div class="lesson-head">
        <b>${fmtDate(l.date)}</b><span class="muted">${relDay(l.date)}</span>
        <button class="icon-btn sm" data-act="delLesson" data-id="${l.id}" aria-label="이 수업 기록 삭제">${ICON.trash}</button>
      </div>
      <ul class="entries">${l.entries.map((e) => entryLines(e, true)).join('')}</ul>
      ${l.memo ? `<p class="memo">${esc(l.memo)}</p>` : ''}
      <div class="lesson-msg">
        <button class="link-btn" data-act="msgLesson" data-id="${l.id}">${ICON.chat}학부모 메시지</button>
        ${l.msgSentAt ? `<span class="sent">보냄 · ${fmtDate(todayStr(new Date(l.msgSentAt)))}</span>` : ''}
      </div>
    </article>`;
}

function pageStudent(id) {
  const st = student(id);
  if (!st) return pageNotFound();
  const ex = activeExam(id);
  const act = tracksOf(id, 'active');
  const paused = tracksOf(id, 'paused');
  const done = tracksOf(id, 'done');
  const lessons = lessonsOf(id);
  const showAll = sessionStorage.getItem('showAllLessons') === id;
  const shown = showAll ? lessons : lessons.slice(0, 8);

  let examBox = '';
  if (ex) {
    const total = ex.exam.scope.length;
    const fin = ex.exam.scope.filter((i) => i.done).length;
    examBox = `
      <a class="exam-box" href="#/track/${ex.id}">
        <span class="exam-dday">${dday(ex.exam.date)}</span>
        <span><b>${esc(ex.title)}</b><small>${fmtDate(ex.exam.date)} 시험${total ? ` · 범위 ${fin}/${total} 완료` : ''} · 멈춘 교재 ${ex.exam.pausedTrackIds.filter((tid) => track(tid)?.status === 'paused').length}개</small></span>
      </a>`;
  }

  const body = `
    ${st.memo ? `<p class="student-memo">${esc(st.memo)}</p>` : ''}
    <div class="actions">
      <a class="btn primary" href="#/student/${id}/lesson">수업 기록하기</a>
      ${
        ex
          ? `<button class="btn exam" data-act="endExam" data-id="${ex.id}">시험대비 끝내기</button>`
          : `<a class="btn" href="#/student/${id}/exam">시험대비 시작</a>`
      }
    </div>
    ${examBox}

    <section>
      <h3 class="sec">진행 중 <span>${act.length}</span></h3>
      ${act.length ? `<div class="track-list">${act.map(trackRow).join('')}</div>` : `<p class="muted">진행 중인 교재가 없어요.</p>`}
      <a class="btn ghost block" href="#/student/${id}/track-new">+ 교재 추가</a>
    </section>

    ${
      paused.length
        ? `<section>
            <h3 class="sec">멈춤 · 책갈피 <span>${paused.length}</span></h3>
            <div class="track-list">${paused.map(trackRow).join('')}</div>
          </section>`
        : ''
    }

    ${
      done.length
        ? `<details class="done-list"><summary>완료한 교재 ${done.length}개</summary><div class="track-list">${done.map(trackRow).join('')}</div></details>`
        : ''
    }

    ${list([listRow({ icon: ICON.report, label: '월간 진도 리포트', value: '학부모 공유', href: `#/student/${id}/report` })])}

    <section>
      <h3 class="sec">수업 기록 <span>${lessons.length}</span></h3>
      ${lessons.length ? shown.map(lessonItem).join('') : `<p class="muted">아직 수업 기록이 없어요.</p>`}
      ${lessons.length > shown.length ? `<button class="btn ghost block" data-act="showAllLessons" data-id="${id}">이전 기록 ${lessons.length - shown.length}개 더 보기</button>` : ''}
    </section>`;

  return {
    html: shell({
      title: st.name,
      sub: [st.grade, scheduleText(st)].filter(Boolean).join(' · '),
      back: '#/',
      right: `<a class="icon-btn" href="#/student/${id}/edit" aria-label="학생 정보 수정">${ICON.edit}</a>`,
      body,
    }),
  };
}

/* =========================================================
   학생 추가·수정
   ========================================================= */
function pageStudentForm(id) {
  const st = id ? student(id) : null;
  if (id && !st) return pageNotFound();
  const body = `
    <form id="f" class="form" autocomplete="off">
      <label class="field"><span>이름</span>
        <input name="name" maxlength="30" value="${esc(st?.name)}" placeholder="예: 김민준" enterkeyhint="next"></label>
      <label class="field"><span>학교·학년 <em>선택</em></span>
        <input name="grade" maxlength="30" value="${esc(st?.grade)}" placeholder="예: 중2" enterkeyhint="next"></label>
      <fieldset class="field">
        <legend>수업 요일 <em>선택</em></legend>
        <div class="days">
          ${DAY_ORDER.map((d) => `<label class="day-chip"><input type="checkbox" name="day_${d}" ${st?.schedule.some((x) => x.day === d) ? 'checked' : ''}><span>${DAY_NAMES[d]}</span></label>`).join('')}
        </div>
        <div class="day-times">
          ${DAY_ORDER.map((d) => {
            const slot = st?.schedule.find((x) => x.day === d);
            return `<label class="day-time" data-day="${d}" ${slot ? '' : 'hidden'}><span>${DAY_NAMES[d]}요일 수업 시작</span><input type="time" name="time_${d}" value="${esc(slot?.time || '')}"></label>`;
          }).join('')}
        </div>
        <small class="muted">등록하면 수업 날 홈 맨 위에 나오고, 기록을 빠뜨리면 알려 드려요.</small>
      </fieldset>
      <label class="field"><span>메모 <em>선택</em></span>
        <textarea name="memo" rows="3" placeholder="특이사항 등">${esc(st?.memo)}</textarea></label>
      <fieldset class="field">
        <legend>학부모 메시지</legend>
        <label class="field sm"><span>받는 분 호칭 <em>선택</em></span>
          <input name="parentTitle" maxlength="30" value="${esc(st?.parentTitle)}" placeholder="비우면 '${esc(st?.name || '이름')} 학부모님'"></label>
        <label class="check-row"><input type="checkbox" name="msgMemo" ${st?.msgMemo ? 'checked' : ''}>
          <span>수업 전체 메모도 메시지에 넣기 <em>교재별 메모는 넣지 않아요</em></span></label>
      </fieldset>
      <button class="btn primary block" type="submit">${st ? '저장' : '학생 추가'}</button>
      ${st ? `<button class="btn danger-ghost block" type="button" data-act="delStudent" data-id="${st.id}">학생 삭제</button>` : ''}
    </form>`;
  return {
    html: shell({ title: st ? '학생 정보 수정' : '학생 추가', back: st ? `#/student/${id}` : '#/', body }),
    mount() {
      const f = document.getElementById('f');
      if (!st) f.elements.name.focus();
      f.addEventListener('change', (e) => {
        const m = e.target.name?.match(/^day_(\d)$/);
        if (m) f.querySelector(`.day-time[data-day="${m[1]}"]`).hidden = !e.target.checked;
      });
      f.addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(f);
        const name = val(fd, 'name');
        if (!name) return toast('이름을 입력해 주세요');
        const schedule = DAY_ORDER.filter((d) => fd.get(`day_${d}`)).map((d) => ({ day: d, time: val(fd, `time_${d}`) }));
        // 요일이 바뀌면 그날부터 '기록 안 된 수업'을 센다 (지난날을 소급해 알리지 않음)
        const sameDays = (a, b) => a.map((x) => x.day).sort().join() === b.map((x) => x.day).sort().join();
        if (st) {
          if (!sameDays(st.schedule, schedule)) st.scheduleSince = todayStr();
          st.schedule = schedule;
          Object.assign(st, { name, grade: val(fd, 'grade'), memo: val(fd, 'memo'), parentTitle: val(fd, 'parentTitle'), msgMemo: !!fd.get('msgMemo') });
          await commit('저장했어요');
          go(`#/student/${st.id}`, true);
        } else {
          const ns = {
            id: uid(), name, grade: val(fd, 'grade'), memo: val(fd, 'memo'), schedule, scheduleSince: todayStr(), createdAt: Date.now(),
            parentTitle: val(fd, 'parentTitle'), msgMemo: !!fd.get('msgMemo'),
          };
          S.students.push(ns);
          await commit('학생을 추가했어요. 이제 교재를 등록해 주세요.');
          go(`#/student/${ns.id}/track-new`, true);
        }
      });
    },
  };
}

/* =========================================================
   교재(트랙) 추가·수정
   ========================================================= */
function pageTrackForm(sid, tid) {
  const t = tid ? track(tid) : null;
  if (tid && !t) return pageNotFound();
  const st = student(t ? t.studentId : sid);
  if (!st) return pageNotFound();
  const isExam = t?.kind === 'exam';
  const curKind = t?.kind || 'both';

  const body = `
    <form id="f" class="form" autocomplete="off">
      <label class="field"><span>${isExam ? '시험 이름' : '교재 이름'}</span>
        <input name="title" maxlength="40" value="${esc(t?.title)}" placeholder="${isExam ? '예: 2학기 기말고사' : '예: 수학 개념서'}"></label>
      ${
        isExam
          ? `
        <label class="field"><span>시험일</span><input type="date" name="date" value="${esc(t.exam.date)}"></label>
        <label class="field"><span>시험 범위 <em>한 줄에 하나</em></span>
          <textarea name="scope" rows="5" placeholder="예:&#10;수학 1단원&#10;수학 2단원&#10;과학 3단원">${esc(t.exam.scope.map((i) => i.text).join('\n'))}</textarea></label>`
          : `
        <label class="field"><span>과목 <em>선택</em></span>
          <input name="subject" list="subjects" maxlength="20" value="${esc(t?.subject)}" placeholder="예: 수학">
          <datalist id="subjects"><option value="수학"><option value="과학"><option value="영어"><option value="국어"><option value="사회"><option value="정보"></datalist></label>
        <fieldset class="field">
          <legend>이 교재로 하는 것</legend>
          <div class="kind-pick">
            ${['both', 'progress', 'homework']
              .map(
                (k) => `
              <label class="kind-opt">
                <input type="radio" name="kind" value="${k}" ${curKind === k ? 'checked' : ''}>
                <span><b>${KIND[k].label}</b><small>${KIND[k].desc}</small></span>
              </label>`
              )
              .join('')}
          </div>
        </fieldset>
        ${
          t
            ? ''
            : `<label class="field"><span>지금 시작 지점 <em>선택</em></span>
                <input name="position" maxlength="60" placeholder="예: 2단원 p.40 (비우면 처음부터)"></label>`
        }
        <label class="field"><span>목차 <em>선택 · 한 줄에 하나</em></span>
          <textarea name="toc" rows="5" placeholder="예:&#10;1단원 수와 식&#10;2단원 일차함수&#10;3단원 연립방정식">${esc((t?.toc || []).map((i) => i.text).join('\n'))}</textarea>
          <small class="muted">등록하면 단원마다 끝냈는지 체크할 수 있어요. 이름이 같은 단원은 체크 상태가 유지돼요.</small></label>`
      }
      <button class="btn primary block" type="submit">${t ? '저장' : '교재 추가'}</button>
      ${t ? `<button class="btn danger-ghost block" type="button" data-act="delTrack" data-id="${t.id}">${isExam ? '시험대비 삭제' : '교재 삭제'}</button>` : ''}
    </form>`;

  return {
    html: shell({
      title: t ? (isExam ? '시험대비 수정' : '교재 수정') : '교재 추가',
      sub: st.name,
      back: t ? `#/track/${t.id}` : `#/student/${st.id}`,
      body,
    }),
    mount() {
      const f = document.getElementById('f');
      if (!t) f.elements.title.focus();
      f.addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(f);
        const title = val(fd, 'title');
        if (!title) return toast(isExam ? '시험 이름을 입력해 주세요' : '교재 이름을 입력해 주세요');
        // 줄 목록 → 체크 항목. 같은 이름은 기존 체크 상태를 그대로 둔다.
        const toItems = (text, old) =>
          text
            .split('\n')
            .map((x) => x.trim())
            .filter(Boolean)
            .map((x) => old.find((i) => i.text === x) || { id: uid(), text: x, done: false, doneAt: null });
        if (isExam) {
          const date = val(fd, 'date');
          if (!date) return toast('시험일을 입력해 주세요');
          const lines = val(fd, 'scope').split('\n').map((s) => s.trim()).filter(Boolean);
          const old = t.exam.scope;
          t.exam.scope = lines.map((text) => {
            const prev = old.find((i) => i.text === text);
            return prev || { id: uid(), text, done: false };
          });
          Object.assign(t, { title });
          t.exam.date = date;
        } else if (t) {
          Object.assign(t, { title, subject: val(fd, 'subject'), kind: val(fd, 'kind') || 'both', toc: toItems(val(fd, 'toc'), t.toc) });
        } else {
          const kind = val(fd, 'kind') || 'both';
          S.tracks.push(
            newTrack({ studentId: st.id, title, subject: val(fd, 'subject'), kind, position: val(fd, 'position'), toc: toItems(val(fd, 'toc'), []) })
          );
          await commit(`'${title}' 교재를 추가했어요`);
          return go(`#/student/${st.id}`, true);
        }
        await commit('저장했어요');
        go(`#/track/${t.id}`, true);
      });
    },
  };
}

/* =========================================================
   수업 기록
   ========================================================= */
// 지난 날짜를 기록할 때는 '그날 기준' 상태로 채운다.
// 그 날짜보다 뒤에 기록이 있으면(=보충 기록) 지금 위치·지금 숙제 대신 그 전 기록을 쓴다.
function stateAsOf(t, date) {
  const later = S.lessons.some((l) => l.date > date && l.entries.some((e) => e.trackId === t.id));
  if (!later) return { backfill: false, from: t.position };
  const prev = S.lessons
    .filter((l) => l.date < date && l.entries.some((e) => e.trackId === t.id && e.to))
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt)[0];
  return { backfill: true, from: prev ? prev.entries.find((e) => e.trackId === t.id && e.to).to : '' };
}

function entryForm(t, date = todayStr()) {
  const k = KIND[t.kind];
  const id = t.id;
  const asOf = stateAsOf(t, date);
  return `
    <section class="entry on ${t.kind === 'exam' ? 'is-exam' : ''}" data-tid="${id}">
      <label class="entry-head">
        <span class="t-title">${esc(t.title)} <span class="chip k-${t.kind}">${t.kind === 'exam' ? dday(t.exam.date) : k.label}</span></span>
        <span class="switch"><input type="checkbox" name="on_${id}" checked aria-label="${esc(t.title)} 오늘 다룸"><i></i></span>
      </label>
      <p class="entry-off muted">오늘은 다루지 않음</p>
      <div class="entry-body">
        ${
          t.resumeNotice
            ? `<p class="resume">${ICON.bookmark}책갈피 · <b>${esc(t.resumeNotice.position || '위치 미기록')}</b>${t.resumeNotice.note ? ` · ${esc(t.resumeNotice.note)}` : ''}</p>`
            : ''
        }
        ${
          k.p
            ? `<div class="row2">
                <label class="field sm"><span>어디부터</span><input name="from_${id}" value="${esc(asOf.from)}" placeholder="처음부터"></label>
                <label class="field sm"><span>어디까지</span><input name="to_${id}" placeholder="예: p.92, 3-7번"></label>
              </div>`
            : ''
        }
        ${
          t.kind === 'exam' && t.exam.scope.length
            ? `<div class="field sm"><span>시험 범위 체크</span><div class="scope-chips">
                ${t.exam.scope
                  .map(
                    (it) => `<label class="scope-chip"><input type="checkbox" name="scope_${id}_${it.id}" ${it.done ? 'checked' : ''}><span>${esc(it.text)}</span></label>`
                  )
                  .join('')}
              </div></div>`
            : ''
        }
        ${
          t.kind !== 'exam' && t.toc.some((i) => !i.done)
            ? `<div class="field sm"><span>오늘 끝낸 단원 <em>선택</em></span><div class="scope-chips">
                ${t.toc
                  .filter((i) => !i.done)
                  .map((it) => `<label class="scope-chip"><input type="checkbox" name="scope_${id}_${it.id}"><span>${esc(it.text)}</span></label>`)
                  .join('')}
              </div></div>`
            : ''
        }
        ${
          k.h && t.pendingHw && !asOf.backfill
            ? `<div class="field sm hwcheck" data-prev="${esc(t.pendingHw.text)}">
                <span>지난 숙제 <b>${esc(t.pendingHw.text)}</b> <em>${fmtDate(t.pendingHw.givenAt)}</em></span>
                <div class="seg hw">
                  ${Object.entries(HW)
                    .map(([v, l]) => `<label><input type="radio" name="hwc_${id}" value="${v}"><span>${l}</span></label>`)
                    .join('')}
                </div>
              </div>`
            : ''
        }
        ${
          k.h
            ? `<label class="field sm"><span>${t.kind === 'homework' ? '이번 숙제' : '새 숙제'} <em>선택</em></span><input name="hw_${id}" placeholder="${t.lastHw ? `지난번: ${esc(t.lastHw.text)}` : '예: p.93~96 홀수'}"></label>`
            : ''
        }
        <label class="field sm"><span>메모 <em>선택</em></span><input name="note_${id}" placeholder="헷갈려한 부분, 다음에 다시 볼 것"></label>
      </div>
    </section>`;
}

function pageLessonForm(sid, dateParam) {
  const st = student(sid);
  if (!st) return pageNotFound();
  const initDate = /^\d{4}-\d{2}-\d{2}$/.test(dateParam || '') && dateParam <= todayStr() ? dateParam : todayStr();
  const ts = tracksOf(sid, 'active');
  const paused = tracksOf(sid, 'paused');

  const body = ts.length
    ? `
    <form id="f" class="form lesson-form" autocomplete="off">
      <label class="field"><span>수업 날짜</span><input type="date" name="date" value="${initDate}" max="${todayStr()}"></label>
      ${initDate < todayStr() ? `<p class="resume block">${fmtDate(initDate)} 수업을 나중에 기록하는 중이에요. 이후 기록이 있는 교재는 지금 진도를 바꾸지 않아요.</p>` : ''}
      ${ts.map((t) => entryForm(t, initDate)).join('')}
      ${paused.length ? `<p class="muted small">${ICON.bookmark} 멈춘 교재 ${paused.length}개(${esc(paused.map((t) => t.title).join(', '))})는 여기에 나오지 않아요.</p>` : ''}
      <label class="field"><span>오늘 수업 전체 메모 <em>선택</em></span>
        <textarea name="memo" rows="2" placeholder="컨디션, 학부모 전달 사항 등"></textarea></label>
      <div class="save-bar"><button class="btn primary block" type="submit">수업 기록 저장</button></div>
    </form>`
    : `<div class="empty"><p>진행 중인 교재가 없어요. 먼저 교재를 추가해 주세요.</p><a class="btn primary" href="#/student/${sid}/track-new">교재 추가</a></div>`;

  return {
    html: shell({ title: '수업 기록', sub: st.name, back: `#/student/${sid}`, body }),
    mount() {
      const f = document.getElementById('f');
      if (!f) return;
      f.addEventListener('change', (e) => {
        const el = e.target;
        if (el.name?.startsWith('on_')) el.closest('.entry').classList.toggle('on', el.checked);
        if (el.name?.startsWith('hwc_') && (el.value === 'partial' || el.value === 'none')) {
          const tid = el.name.slice(4);
          const hw = f.querySelector(`[name="hw_${tid}"]`);
          const prev = el.closest('.hwcheck').dataset.prev;
          if (hw && !hw.value.trim()) hw.value = `(이어서) ${prev.replace(/^(\(이어서\)\s*)+/, "")}`;
        }
      });
      f.addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(f);
        const date = val(fd, 'date') || todayStr();
        if (!ts.some((t) => fd.get(`on_${t.id}`))) return toast('오늘 다룬 교재를 하나 이상 켜 주세요');
        // 이 날짜보다 최근 기록이 이미 있는 교재는, 다음 시작 지점·숙제를 덮어쓰지 않는다
        const latestFor = (tid) =>
          S.lessons.filter((l) => l.entries.some((x) => x.trackId === tid)).reduce((m, l) => (l.date > m ? l.date : m), '');
        const entries = [];
        let kept = 0;
        for (const t of ts) {
          if (!fd.get(`on_${t.id}`)) continue;
          const id = t.id;
          const entry = {
            trackId: id,
            from: val(fd, `from_${id}`),
            to: val(fd, `to_${id}`),
            hwCheck: val(fd, `hwc_${id}`) || null,
            hwCheckedText: val(fd, `hwc_${id}`) ? t.pendingHw?.text || null : null,
            hwNew: val(fd, `hw_${id}`),
            note: val(fd, `note_${id}`),
          };
          // 시험이 끝나 책갈피에서 다시 시작한 첫 수업이면 메시지에 알릴 수 있게 남긴다
          if (t.resumeNotice) entry.resumed = t.resumeNotice.position || '';
          const list = checklistOf(t);
          if (list.length) {
            const newly = [];
            list.forEach((it) => {
              const el = f.querySelector(`[name="scope_${id}_${it.id}"]`);
              if (!el) return;
              if (el.checked && !it.done) newly.push(it.text);
              it.done = el.checked;
              it.doneAt = el.checked ? it.doneAt || date : null;
            });
            if (newly.length) entry.scopeDone = newly;
          }
          entries.push(entry);

          const k = KIND[t.kind];
          if (latestFor(id) > date) {
            kept++;
            continue;
          }
          if (k.p && entry.to) t.position = entry.to;
          if (k.h) {
            if (entry.hwCheck) t.pendingHw = null;
            if (entry.hwNew) {
              t.pendingHw = { text: entry.hwNew, givenAt: date };
              t.lastHw = { text: entry.hwNew, givenAt: date };
            }
          }
          t.resumeNotice = null;
        }
        S.skips = S.skips.filter((x) => !(x.studentId === sid && x.date === date));
        const lesson = { id: uid(), studentId: sid, date, memo: val(fd, 'memo'), entries, createdAt: Date.now(), msgSentAt: null };
        S.lessons.push(lesson);
        await commit(kept ? '저장했어요 · 더 최근 기록이 있는 교재는 다음 시작 지점을 그대로 뒀어요' : '수업 기록을 저장했어요');
        pendingMessage = lesson.id; // 학생 화면으로 돌아간 뒤 학부모 메시지 창을 연다
        go(`#/student/${sid}`, true);
      });
    },
  };
}

/* =========================================================
   시험대비 시작
   ========================================================= */
function pageExamForm(sid) {
  const st = student(sid);
  if (!st) return pageNotFound();
  if (activeExam(sid)) {
    return {
      html: shell({
        title: '시험대비 시작',
        sub: st.name,
        back: `#/student/${sid}`,
        body: `<div class="empty"><p>이미 진행 중인 시험대비가 있어요. 먼저 끝내 주세요.</p><a class="btn primary" href="#/student/${sid}">학생 화면으로</a></div>`,
      }),
    };
  }
  const regular = tracksOf(sid, 'active').filter((t) => t.kind !== 'exam');
  const body = `
    <form id="f" class="form" autocomplete="off">
      <label class="field"><span>시험 이름</span><input name="title" maxlength="40" placeholder="예: 2학기 기말고사"></label>
      <label class="field"><span>시험일</span><input type="date" name="date"></label>
      <label class="field"><span>시험 범위 <em>선택 · 한 줄에 하나</em></span>
        <textarea name="scope" rows="4" placeholder="예:&#10;수학 1단원&#10;수학 2단원&#10;과학 3단원"></textarea></label>

      <h3 class="sec">잠시 멈출 교재</h3>
      <p class="muted small">멈출 교재마다 책갈피를 남겨 두세요. 시험대비를 끝내면 이 위치부터 다시 시작해요.</p>
      ${
        regular.length
          ? regular
              .map(
                (t) => `
        <section class="entry on" data-tid="${t.id}">
          <label class="entry-head">
            <span class="t-title">${esc(t.title)} <span class="chip k-${t.kind}">${KIND[t.kind].label}</span></span>
            <span class="switch"><input type="checkbox" name="pause_${t.id}" checked aria-label="${esc(t.title)} 멈추기"><i></i></span>
          </label>
          <p class="entry-off muted">멈추지 않고 계속 진행</p>
          <div class="entry-body">
            <label class="field sm"><span>${KIND[t.kind].p ? '멈춘 지점 (다시 시작할 곳)' : '숙제 어디까지 냈는지'}</span>
              <input name="bm_${t.id}" value="${esc(bookmarkDefault(t))}" placeholder="예: 3단원 p.84"></label>
            <label class="field sm"><span>메모 <em>선택</em></span>
              <input name="bmn_${t.id}" placeholder="예: 예제 3-5 직전, 재귀 개념 다시 설명 필요"></label>
          </div>
        </section>`
              )
              .join('')
          : `<p class="muted">진행 중인 정규 교재가 없어요.</p>`
      }
      <div class="save-bar"><button class="btn exam block" type="submit">시험대비 시작</button></div>
    </form>`;

  return {
    html: shell({ title: '시험대비 시작', sub: st.name, back: `#/student/${sid}`, body }),
    mount() {
      const f = document.getElementById('f');
      f.elements.title.focus();
      f.addEventListener('change', (e) => {
        if (e.target.name?.startsWith('pause_')) e.target.closest('.entry').classList.toggle('on', e.target.checked);
      });
      f.addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(f);
        const title = val(fd, 'title') || '시험대비';
        const date = val(fd, 'date');
        if (!date) return toast('시험일을 입력해 주세요');
        const scope = val(fd, 'scope')
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean)
          .map((text) => ({ id: uid(), text, done: false }));
        const ex = newTrack({ studentId: sid, title, kind: 'exam', exam: { date, scope, pausedTrackIds: [] } });
        for (const t of regular) {
          if (!fd.get(`pause_${t.id}`)) continue;
          pauseTrack(t, val(fd, `bm_${t.id}`), val(fd, `bmn_${t.id}`));
          ex.exam.pausedTrackIds.push(t.id);
        }
        S.tracks.push(ex);
        await commit(`시험대비를 시작했어요 · 책갈피 ${ex.exam.pausedTrackIds.length}개`);
        go(`#/student/${sid}`, true);
      });
    },
  };
}

/* =========================================================
   교재(트랙) 상세
   ========================================================= */
function pageTrack(id) {
  const t = track(id);
  if (!t) return pageNotFound();
  const st = student(t.studentId);
  const k = KIND[t.kind];
  const isExam = t.kind === 'exam';
  const history = S.lessons
    .filter((l) => l.entries.some((e) => e.trackId === id))
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt);

  const statusLabel = { active: '진행 중', paused: '멈춤', done: '완료' }[t.status];

  let actions = '';
  if (isExam) {
    actions =
      t.status === 'active'
        ? `<button class="btn exam block" data-act="endExam" data-id="${id}">시험대비 끝내기</button>`
        : '';
  } else if (t.status === 'active') {
    actions = `
      <div class="actions">
        <button class="btn" data-act="pause" data-id="${id}">${ICON.bookmark} 멈추기</button>
        <button class="btn" data-act="complete" data-id="${id}">완료 처리</button>
      </div>`;
  } else if (t.status === 'paused') {
    actions = `<button class="btn primary block" data-act="resume" data-id="${id}">책갈피에서 다시 시작</button>`;
  } else {
    actions = `<button class="btn block" data-act="reopen" data-id="${id}">다시 진행하기</button>`;
  }

  const body = `
    <div class="pill-row">
      <span class="pill status-${t.status}">${statusLabel}</span>
      <span class="chip k-${t.kind}">${k.label}</span>
      ${t.subject ? `<span class="subj">${esc(t.subject)}</span>` : ''}
    </div>

    ${
      t.status === 'paused' && t.bookmark
        ? `<div class="card bookmark-card">
            <p class="label">${ICON.bookmark} 책갈피 · ${fmtDate(t.bookmark.at)} 멈춤</p>
            <p class="value">${esc(t.bookmark.position || '위치 미기록')}</p>
            ${t.bookmark.note ? `<p>${esc(t.bookmark.note)}</p>` : ''}
            <button class="link-btn" data-act="editBookmark" data-id="${id}">책갈피 수정</button>
          </div>`
        : ''
    }
    ${
      t.resumeNotice
        ? `<p class="resume block">${ICON.bookmark}책갈피에서 다시 시작 · <b>${esc(t.resumeNotice.position || '위치 미기록')}</b>${t.resumeNotice.note ? ` · ${esc(t.resumeNotice.note)}` : ''}</p>`
        : ''
    }

    ${
      isExam
        ? `<div class="card exam-card">
            <p class="label">${fmtDate(t.exam.date)} 시험</p>
            <p class="value">${dday(t.exam.date)}</p>
            ${
              t.exam.scope.length
                ? `<ul class="checklist">${t.exam.scope
                    .map(
                      (it) => `<li><label><input type="checkbox" data-act="toggleCheck" data-id="${id}" data-item="${it.id}" ${it.done ? 'checked' : ''}><span>${esc(it.text)}</span></label></li>`
                    )
                    .join('')}</ul>`
                : '<p class="muted small">시험 범위를 등록하면 체크리스트로 관리할 수 있어요.</p>'
            }
            ${
              t.exam.pausedTrackIds.length
                ? `<p class="muted small">이 시험대비로 멈춘 교재: ${esc(
                    t.exam.pausedTrackIds.map((x) => track(x)?.title).filter(Boolean).join(', ') || '없음'
                  )}</p>`
                : ''
            }
          </div>`
        : ''
    }

    ${
      !isExam
        ? t.toc.length
          ? `<div class="card">
              <p class="label">목차 · ${progressText(t.toc)} 완료</p>
              <div class="progress" aria-hidden="true"><i style="width:${Math.round((t.toc.filter((i) => i.done).length / t.toc.length) * 100)}%"></i></div>
              <ul class="checklist">${t.toc
                .map(
                  (it) => `<li><label><input type="checkbox" data-act="toggleCheck" data-id="${id}" data-item="${it.id}" ${it.done ? 'checked' : ''}><span>${esc(it.text)}${it.done && it.doneAt ? ` <em>${fmtDate(it.doneAt)}</em>` : ''}</span></label></li>`
                )
                .join('')}</ul>
            </div>`
          : `<div class="card">
              <p class="label">목차</p>
              <p class="muted small">목차를 등록하면 단원별로 끝냈는지 체크할 수 있어요.</p>
              <a class="link-btn" href="#/track/${id}/edit">목차 등록</a>
            </div>`
        : ''
    }

    ${
      t.status !== 'paused'
        ? `<div class="card big-next">
            <p class="label">${isExam ? '최근 진도' : k.p ? '다음 수업 시작 지점' : '마지막으로 낸 숙제'}</p>
            <p class="value">${k.p ? esc(t.position || '처음부터') : esc(t.lastHw?.text || '아직 없음')}</p>
            ${k.p ? `<button class="link-btn" data-act="editPos" data-id="${id}">직접 수정</button>` : ''}
          </div>`
        : ''
    }
    ${
      k.h && t.status !== 'paused'
        ? `<div class="card">
            <p class="label">확인할 숙제</p>
            <p class="value sm">${t.pendingHw ? `${esc(t.pendingHw.text)} <em>${fmtDate(t.pendingHw.givenAt)}</em>` : '없음'}</p>
            <button class="link-btn" data-act="editHw" data-id="${id}">직접 수정</button>
          </div>`
        : ''
    }

    ${actions}

    <section>
      <h3 class="sec">이 교재 기록 <span>${history.length}</span></h3>
      ${
        history.length
          ? history
              .map(
                (l) => `
          <article class="lesson">
            <div class="lesson-head"><b>${fmtDate(l.date)}</b><span class="muted">${relDay(l.date)}</span></div>
            <ul class="entries">${l.entries.filter((e) => e.trackId === id).map((e) => entryLines(e, false)).join('')}</ul>
          </article>`
              )
              .join('')
          : '<p class="muted">아직 기록이 없어요.</p>'
      }
    </section>`;

  return {
    html: shell({
      title: t.title,
      sub: st?.name || '',
      back: st ? `#/student/${st.id}` : '#/',
      right: `<a class="icon-btn" href="#/track/${id}/edit" aria-label="교재 수정">${ICON.edit}</a>`,
      body,
    }),
  };
}

/* =========================================================
   월간 진도 리포트 (학부모 공유용)
   ========================================================= */
const shiftMonth = (ym, n) => {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, m - 1 + n, 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
};
const shortDate = (s) => {
  const d = parseDate(s);
  return `${d.getMonth() + 1}/${d.getDate()}`;
};

function buildReport(st, ym, withNotes) {
  const lessons = S.lessons
    .filter((l) => l.studentId === st.id && l.date.startsWith(ym))
    .sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt);
  const ids = [...new Set(lessons.flatMap((l) => l.entries.map((e) => e.trackId)))];
  const per = ids
    .map(track)
    .filter(Boolean)
    .sort(trackOrder)
    .map((t) => {
      const es = lessons.flatMap((l) => l.entries.filter((e) => e.trackId === t.id).map((e) => ({ ...e, date: l.date })));
      const first = es.find((e) => e.from || e.to);
      const last = [...es].reverse().find((e) => e.to);
      const range = KIND[t.kind].p && (first || last) ? `${first?.from || first?.to || '처음'} → ${last?.to || '진행 중'}` : '';
      const hw = { done: 0, partial: 0, none: 0 };
      es.forEach((e) => e.hwCheck && hw[e.hwCheck]++);
      return {
        t,
        count: es.length,
        range,
        units: es.flatMap((e) => e.scopeDone || []),
        hw,
        hwTotal: hw.done + hw.partial + hw.none,
        notes: es.filter((e) => e.note).map((e) => `${shortDate(e.date)} ${e.note}`),
      };
    });
  const comment = S.reportNotes[`${st.id}:${ym}`] || '';
  const [y, m] = ym.split('-').map(Number);

  const lines = [`[진도 리포트] ${st.name} · ${y}년 ${m}월`];
  lines.push(`수업 ${lessons.length}회${lessons.length ? ` (${lessons.map((l) => shortDate(l.date)).join(', ')})` : ''}`);
  for (const p of per) {
    lines.push('', `■ ${p.t.title}${p.t.kind === 'exam' ? ` (${fmtDate(p.t.exam.date)} 시험)` : ''}`);
    if (p.range) lines.push(`진도: ${p.range}`);
    if (p.units.length) lines.push(`${p.t.kind === 'exam' ? '끝낸 범위' : '끝낸 단원'}: ${p.units.join(', ')}`);
    if (p.hwTotal) lines.push(`숙제: ${p.hwTotal}회 중 완료 ${p.hw.done} · 일부 ${p.hw.partial} · 안 함 ${p.hw.none}`);
    if (withNotes && p.notes.length) lines.push(`메모: ${p.notes.join(' / ')}`);
  }
  if (withNotes) {
    const memos = lessons.filter((l) => l.memo).map((l) => `${shortDate(l.date)} ${l.memo}`);
    if (memos.length) lines.push('', '[수업 메모]', ...memos);
  }
  if (comment) lines.push('', '[선생님 코멘트]', comment);
  return { lessons, per, text: lines.join('\n'), comment, y, m };
}

function pageReport(sid, ymParam) {
  const st = student(sid);
  if (!st) return pageNotFound();
  const thisMonth = todayStr().slice(0, 7);
  const ym = /^\d{4}-\d{2}$/.test(ymParam || '') ? ymParam : thisMonth;
  const withNotes = sessionStorage.getItem('reportWithNotes') === '1';
  const r = buildReport(st, ym, withNotes);
  const key = `${sid}:${ym}`;

  const body = `
    <div class="month-nav">
      <a class="icon-btn" href="#/student/${sid}/report/${shiftMonth(ym, -1)}" aria-label="이전 달">${ICON.back}</a>
      <b>${r.y}년 ${r.m}월</b>
      ${ym < thisMonth ? `<a class="icon-btn flip" href="#/student/${sid}/report/${shiftMonth(ym, 1)}" aria-label="다음 달">${ICON.back}</a>` : '<span class="icon-btn"></span>'}
    </div>

    ${
      r.lessons.length
        ? list([
            listRow({ label: '수업', value: `${r.lessons.length}회` }),
            ...r.per.map((p) => listRow({ label: p.t.title, value: `${p.count}회 기록` })),
          ])
        : '<p class="muted small center">이 달에는 수업 기록이 없어요.</p>'
    }

    <label class="field"><span>선생님 코멘트 <em>선택 · 리포트 맨 아래에 붙어요</em></span>
      <textarea id="comment" rows="3" placeholder="예: 이번 달은 일차함수 개념을 탄탄히 잡았어요. 다음 달은 활용 문제 위주로 진행합니다.">${esc(r.comment)}</textarea></label>
    <label class="check-row"><input type="checkbox" id="withNotes" ${withNotes ? 'checked' : ''}>
      <span>수업 메모 포함 <em>메모에는 학생에게 보여 주기 어려운 내용이 있을 수 있어 기본은 빼 둬요</em></span></label>

    <h3 class="sec">미리보기 · 학부모님께 이렇게 보내져요</h3>
    <pre class="report-preview" id="preview">${esc(r.text)}</pre>

    <div class="actions">
      <button class="btn primary" data-act="shareReport">공유하기</button>
      <button class="btn" data-act="copyReport">복사</button>
    </div>
    <button class="btn ghost block" data-act="printReport">인쇄 · PDF로 저장</button>`;

  return {
    html: shell({ title: '월간 진도 리포트', sub: st.name, back: `#/student/${sid}`, body }),
    mount() {
      let timer;
      document.getElementById('comment').addEventListener('input', (e) => {
        const v = e.target.value.trim();
        if (v) S.reportNotes[key] = v;
        else delete S.reportNotes[key];
        document.getElementById('preview').textContent = buildReport(st, ym, withNotes).text;
        clearTimeout(timer);
        timer = setTimeout(() => commit(), 600);
      });
      document.getElementById('withNotes').addEventListener('change', (e) => {
        sessionStorage.setItem('reportWithNotes', e.target.checked ? '1' : '0');
        render();
      });
    },
  };
}

/* =========================================================
   학부모 메시지 — 수업 기록으로 문장을 조립한다 (서버·AI 없음)
   ========================================================= */
// 받침 여부로 조사 고르기. 한글은 받침, 숫자·영문은 읽는 소리로 판단
function hasBatchim(word) {
  const ch = String(word).trim().replace(/[)\]}'"’”.\s]+$/, '').slice(-1);
  if (!ch) return false;
  const c = ch.charCodeAt(0);
  if (c >= 0xac00 && c <= 0xd7a3) return (c - 0xac00) % 28 !== 0;
  if ('0136780'.includes(ch)) return true;
  if ('2459'.includes(ch)) return false;
  return /[lmnrLMNR]/.test(ch);
}
const eul = (w) => `${w}${hasBatchim(w) ? '을' : '를'}`;
const eun = (w) => `${w}${hasBatchim(w) ? '은' : '는'}`;

const MSG_TONE = { polite: '정중하게', short: '짧게' };
const MSG_DEFAULT = {
  polite: {
    greeting: '안녕하십니까, {호칭}. {학생} 학생의 {날짜} 수업 내용을 전해 드리겠습니다.',
    closing: '궁금하신 점은 언제든 편하게 연락 주십시오. 감사합니다.',
  },
  short: { greeting: '{호칭}, {날짜} 수업 안내드려요.', closing: '감사합니다.' },
};
const stripCarry = (x) => String(x).replace(/^(\(이어서\)\s*)+/, '');
const parentTitleOf = (st) => st.parentTitle || `${st.name} 학부모님`;

// 수업 다음 날부터 2주 안에서 휴강이 아닌 첫 수업
function nextLessonAfter(st, date) {
  for (let i = 1; i <= 14; i++) {
    const d = addDays(date, i);
    const slot = slotOn(st, d);
    if (slot && !isSkipped(st.id, d)) return { date: d, time: slot.time };
  }
  return null;
}

function buildParentMessage(lessonId, tone = S.msgPrefs.tone) {
  const l = S.lessons.find((x) => x.id === lessonId);
  const st = l && student(l.studentId);
  if (!l || !st) return '';
  const polite = tone !== 'short';
  const P = S.msgPrefs;
  const fill = (tpl) =>
    tpl.replaceAll('{호칭}', parentTitleOf(st)).replaceAll('{학생}', st.name).replaceAll('{날짜}', shortDate(l.date));
  const lines = [];

  for (const e of l.entries) {
    const t = track(e.trackId);
    if (!t) continue;
    const k = KIND[t.kind];
    const name = t.title;
    const units = (e.scopeDone || []).join(', ');
    let wroteTitle = false;

    if (t.kind === 'exam' && t.exam.scope.length) {
      const total = t.exam.scope.length;
      const fin = t.exam.scope.filter((i) => i.done).length;
      const n = daysBetween(l.date, t.exam.date);
      const dd = n > 0 ? `D-${n}` : n === 0 ? 'D-day' : '';
      lines.push(
        polite
          ? `· 시험 대비: 범위 ${total}개 중 ${fin}개를 마쳤습니다.${dd ? ` (시험까지 ${dd})` : ''}`
          : `· 시험범위 ${fin}/${total}${dd ? ` (${dd})` : ''}`
      );
    }
    if (e.resumed !== undefined) {
      const pos = e.resumed || '지난번 멈춘 곳';
      lines.push(polite ? `· 시험이 끝나 ${eun(name)} 지난번 멈춘 ${e.resumed || '곳'}부터 다시 이어 가겠습니다.` : `· ${name} ${pos}부터 재개`);
    }
    if (k.p) {
      const unitTail = units ? (polite ? ` ${eul(units)} 마무리했습니다.` : ` (${units} 완료)`) : '';
      if (e.to && e.from && e.from !== e.to) {
        lines.push(polite ? `· ${name}: ${e.from} → ${e.to}까지 진행했습니다.${unitTail}` : `· ${name} ${e.from}→${e.to}${unitTail}`);
        wroteTitle = true;
      } else if (e.to && !e.from) {
        lines.push(polite ? `· ${name}: ${e.to}까지 진행했습니다.${unitTail}` : `· ${name} ~${e.to}${unitTail}`);
        wroteTitle = true;
      } else if (e.to && e.from === e.to) {
        lines.push(polite ? `· ${name}: 지난 내용을 복습하고 문제 풀이를 진행했습니다.${unitTail}` : `· ${name} 복습${unitTail}`);
        wroteTitle = true;
      } else if (units) {
        lines.push(polite ? `· ${name}: ${eul(units)} 마무리했습니다.` : `· ${name} (${units} 완료)`);
        wroteTitle = true;
      }
    } else if (units) {
      lines.push(polite ? `· ${name}: ${eul(units)} 마무리했습니다.` : `· ${name} (${units} 완료)`);
      wroteTitle = true;
    }
    // 진도 줄이 없는 교재(숙제용 등)는 숙제 줄 앞에 교재 이름을 붙인다
    const who = wroteTitle ? '' : `${name} `;
    if (e.hwCheck) {
      const range = e.hwCheckedText ? `(${stripCarry(e.hwCheckedText)})` : '';
      const hwPolite = {
        done: `· ${who}지난 숙제${range}는 꼼꼼하게 잘 해 왔습니다.`,
        partial: `· ${who}지난 숙제${range}는 일부 해 왔습니다. 남은 부분은 다음 시간에 함께 확인하겠습니다.`,
        none: `· ${who}지난 숙제${range}는 이번에 하지 못했습니다. 다음 수업 전까지 마칠 수 있도록 함께 챙기겠습니다.`,
      };
      const hwShort = { done: `· ${who}숙제 완료`, partial: `· ${who}숙제 일부`, none: `· ${who}숙제 미완료, 다음 시간 확인` };
      lines.push((polite ? hwPolite : hwShort)[e.hwCheck]);
    }
    if (e.hwNew) {
      // '(이어서)'는 앱 안의 표시. 메시지에서는 '지난 숙제의 남은 부분'으로 풀어 쓴다
      const carried = /^\(이어서\)\s*/.test(e.hwNew);
      const hw = stripCarry(e.hwNew);
      lines.push(
        polite
          ? carried
            ? `· ${who}이번 숙제는 지난 숙제의 남은 부분(${hw})입니다.`
            : `· ${who}이번 숙제는 ${hw}입니다.`
          : `· ${who}숙제: ${carried ? `${hw} 남은 부분` : hw}`
      );
    }
  }
  if (st.msgMemo && l.memo) lines.push(`· ${l.memo}`);

  const out = [fill(P.greeting || MSG_DEFAULT[polite ? 'polite' : 'short'].greeting), ''];
  out.push(...(lines.length ? lines : [polite ? '· 오늘 수업을 잘 마쳤습니다.' : '· 수업 완료']));
  out.push('');
  const next = nextLessonAfter(st, l.date);
  if (next) out.push(polite ? `다음 수업은 ${fmtDate(next.date)}${next.time ? ` ${next.time}` : ''}입니다.` : `다음: ${fmtDate(next.date)}${next.time ? ` ${next.time}` : ''}`);
  out.push(fill(P.closing || MSG_DEFAULT[polite ? 'polite' : 'short'].closing));
  if (P.signer) out.push(polite ? `— ${P.signer} 드림` : `— ${P.signer}`);
  return out.join('\n');
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
  }
}

async function markSent(lessonId) {
  const l = S.lessons.find((x) => x.id === lessonId);
  if (!l) return;
  l.msgSentAt = Date.now();
  await commit();
  // 뒤에 보이는 수업 기록에도 바로 '보냄'을 표시한다
  const box = document.querySelector(`#app [data-act="msgLesson"][data-id="${lessonId}"]`)?.parentElement;
  if (box) {
    box.querySelector('.sent')?.remove();
    box.insertAdjacentHTML('beforeend', `<span class="sent">보냄 · ${fmtDate(todayStr())}</span>`);
  }
}

function openMessage(lessonId) {
  const l = S.lessons.find((x) => x.id === lessonId);
  const st = l && student(l.studentId);
  if (!l || !st) return;
  let tone = S.msgPrefs.tone;
  let edited = false;
  const wrap = sheet({
    title: `학부모 메시지 · ${fmtDate(l.date)}`,
    submitLabel: '공유하기',
    cancelLabel: '닫기',
    body: `
      <div class="seg msg-tone">
        ${Object.entries(MSG_TONE).map(([v, lab]) => `<label><input type="radio" name="tone" value="${v}" ${tone === v ? 'checked' : ''}><span>${lab}</span></label>`).join('')}
      </div>
      <textarea class="msg-text" name="text" rows="13">${esc(buildParentMessage(lessonId, tone))}</textarea>
      <div class="msg-tools">
        <button type="button" class="link-btn" data-msg="copy">복사</button>
        <span class="muted small">${S.msgPrefs.signer ? `받는 분: ${esc(parentTitleOf(st))}` : '서명은 설정 → 학부모 메시지에서 넣을 수 있어요'}</span>
      </div>`,
    async onSubmit(fd) {
      const text = String(fd.get('text') || '');
      try {
        if (navigator.share) await navigator.share({ text });
        else {
          await copyText(text);
          toast('복사했어요. 카톡이나 문자에 붙여 넣으세요.');
        }
      } catch (e) {
        if (e.name === 'AbortError') return false; // 공유 창을 닫았으면 메시지 창은 그대로
        await copyText(text);
        toast('복사했어요. 카톡이나 문자에 붙여 넣으세요.');
      }
      await markSent(lessonId);
      render();
    },
  });
  const ta = wrap.querySelector('.msg-text');
  ta.addEventListener('input', () => (edited = true));
  wrap.querySelectorAll('input[name=tone]').forEach((r) =>
    r.addEventListener('change', () => {
      if (edited && !confirm('직접 고친 내용이 있어요. 말투를 바꾸면 처음 문장으로 돌아가요. 바꿀까요?')) {
        wrap.querySelector(`input[name=tone][value="${tone}"]`).checked = true;
        return;
      }
      tone = r.value;
      edited = false;
      ta.value = buildParentMessage(lessonId, tone);
    })
  );
  wrap.querySelector('[data-msg=copy]').addEventListener('click', async () => {
    await copyText(ta.value);
    toast('복사했어요. 카톡이나 문자에 붙여 넣으세요.');
    await markSent(lessonId);
  });
}

/* =========================================================
   설정 — 첫 화면은 한 줄 목록, 누르면 세부 화면
   ========================================================= */
const SET_ICON = {
  theme: svgLine('<circle cx="12" cy="12" r="8"/><path d="M12 4v16M12 8h5.5M12 12h8M12 16h5.5"/>'),
  backup: svgLine('<path d="M12 4v10M8 10l4 4 4-4M5 16v3h14v-3"/>'),
  storage: svgLine('<ellipse cx="12" cy="6" rx="7" ry="2.8"/><path d="M5 6v12c0 1.5 3.1 2.8 7 2.8s7-1.3 7-2.8V6M5 12c0 1.5 3.1 2.8 7 2.8s7-1.3 7-2.8"/>'),
  install: svgLine('<rect x="7" y="3" width="10" height="18" rx="2"/><path d="M11 18h2"/>'),
  reset: svgLine('<path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3L4.5 9M4.5 4.5V9H9"/>'),
  cloud: svgLine('<path d="M7.5 18.5h9.5a4 4 0 0 0 .6-7.95A5.5 5.5 0 0 0 7 9.6a4.5 4.5 0 0 0 .5 8.9z"/><path d="M12 11v5M9.8 13.2 12 11l2.2 2.2"/>'),
  doc: svgLine('<path d="M7 3h7l4 4v14H7z"/><path d="M14 3v4h4M10 12h5M10 16h5"/>'),
  info: svgLine('<circle cx="12" cy="12" r="8"/><path d="M12 11v5M12 8h.01"/>'),
  demo: svgLine('<path d="M9 4h6M10 4v5.5L5.5 18A1.5 1.5 0 0 0 6.8 20h10.4a1.5 1.5 0 0 0 1.3-2L14 9.5V4"/><path d="M7.5 14h9"/>'),
  chev: svgLine('<path d="M9.5 6l6 6-6 6"/>'),
  check: svgLine('<path d="M5 12.5l4.5 4.5L19 7.5"/>', 2),
};
const THEME_LABEL = { system: '시스템 설정', light: '라이트', dark: '다크' };

const lastBackupText = () => {
  const lb = S.meta.lastBackupAt;
  return lb ? relDay(todayStr(new Date(lb))) : '안 함';
};

// 목록 한 줄. href가 있으면 세부 화면으로 들어가는 줄
function listRow({ icon, label, value = '', href, act, id, check = false, danger = false }) {
  const inner = `
    ${icon ? `<span class="row-icon">${icon}</span>` : ''}
    <span class="row-label">${esc(label)}</span>
    ${value ? `<span class="row-value">${esc(value)}</span>` : ''}
    ${href ? `<span class="row-chev">${SET_ICON.chev}</span>` : ''}
    ${check ? `<span class="row-check">${SET_ICON.check}</span>` : ''}`;
  const cls = `list-row${danger ? ' danger' : ''}`;
  if (href) return `<a class="${cls}" href="${href}">${inner}</a>`;
  if (act) return `<button type="button" class="${cls}" data-act="${act}" data-id="${esc(id ?? '')}" ${check ? 'aria-pressed="true"' : ''}>${inner}</button>`;
  return `<div class="${cls} static">${inner}</div>`;
}
const list = (rows, caption = '') =>
  `<div class="list">${rows.join('')}</div>${caption ? `<p class="list-caption">${caption}</p>` : ''}`;

function snapLabel(key, savedAt) {
  if (key.startsWith('snap-')) {
    const d = key.slice(5);
    return d === todayStr() ? '오늘 (지금 상태)' : `${fmtDate(d)} 마지막 상태`;
  }
  if (key === 'pre-restore') return `되돌리기 직전 상태${savedAt ? ` · ${fmtDate(todayStr(new Date(savedAt)))}` : ''}`;
  if (key.startsWith('pre-upgrade-')) return `앱 업데이트 전 원본 (${key.slice(12)})`;
  return key;
}

function pageSettings(sub) {
  if (sub && DEMO && DEMO_BLOCKED_PAGES.has(sub)) {
    const body = `<div class="empty"><p>체험 중에는 백업·저장 공간·동기화·초기화를 쓸 수 없어요.<br>실제 기록을 보호하기 위해서예요.</p><button class="btn primary" data-act="exitDemo">체험 끝내기</button></div>`;
    return { html: shell({ title: '설정', back: '#/settings', body }) };
  }
  if (sub) return pageSettingsSub(sub);
  const body = `
    ${list([listRow({ icon: SET_ICON.theme, label: '화면 모드', value: THEME_LABEL[themePref()], href: '#/settings/theme' })])}
    ${list([
      listRow({ icon: SET_ICON.cloud, label: '구글 드라이브 동기화', value: syncStatusText(), href: '#/settings/sync' }),
      listRow({ icon: SET_ICON.backup, label: '백업', value: lastBackupText(), href: '#/settings/backup' }),
      listRow({ icon: SET_ICON.storage, label: '저장 공간', value: `학생 ${S.students.length}명`, href: '#/settings/storage' }),
    ])}
    ${list([listRow({ icon: ICON.chat, label: '학부모 메시지', value: MSG_TONE[S.msgPrefs.tone], href: '#/settings/message' })])}
    ${list([
      listRow({ icon: ICON.bell, label: '알림', value: '앱 안 알림', href: '#/settings/notify' }),
      listRow({ icon: SET_ICON.install, label: '휴대폰에 앱으로 설치', href: '#/settings/install' }),
    ])}
    ${list([
      DEMO
        ? listRow({ icon: SET_ICON.demo, label: '체험 끝내기', act: 'exitDemo' })
        : listRow({ icon: SET_ICON.demo, label: '예시 데이터로 체험하기', act: 'sample' }),
    ], '실제 기록과 분리된 예시로 앱을 둘러봐요. 저장·동기화되지 않고, 끝내면 사라져요.')}
    ${list([listRow({ icon: SET_ICON.reset, label: '데이터 초기화', href: '#/settings/reset' })])}
    ${list([
      listRow({ icon: SET_ICON.doc, label: '이용약관 및 개인정보 안내', href: '#/settings/terms' }),
      listRow({ icon: SET_ICON.info, label: '버전', value: VERSION }),
    ])}`;
  return { html: shell({ title: '설정', back: '#/', body }) };
}

function pageSettingsSub(sub) {
  const back = '#/settings';

  if (sub === 'theme') {
    const cur = themePref();
    const body = list(
      Object.entries(THEME_LABEL).map(([v, l]) => listRow({ label: l, act: 'setTheme', id: v, check: cur === v })),
      '시스템 설정은 휴대폰의 라이트·다크 설정을 따라가요.'
    );
    return { html: shell({ title: '화면 모드', back, body }) };
  }

  if (sub === 'backup') {
    const lb = S.meta.lastBackupAt;
    const body = `
      ${list([listRow({ label: '마지막 백업', value: lb ? `${fmtDate(todayStr(new Date(lb)))} · ${relDay(todayStr(new Date(lb)))}` : '안 함' })])}
      <p class="list-caption">모든 기록은 이 휴대폰의 브라우저 안에만 저장돼요. 휴대폰을 바꾸거나 브라우저 데이터를 지우면 사라지니, 백업 파일을 가끔 만들어 카톡 나에게 보내기나 드라이브에 보관해 두세요.</p>
      <button class="btn primary block" data-act="export">백업 파일 만들기</button>
      <label class="btn block file-btn">백업 파일 불러오기<input type="file" id="importFile" accept="application/json,.json"></label>
      <p class="list-caption">불러오면 지금 이 휴대폰에 있는 기록이 백업 파일 내용으로 바뀌어요.</p>`;
    return {
      html: shell({ title: '백업', back, body }),
      mount() {
        document.getElementById('importFile').addEventListener('change', (e) => {
          const file = e.target.files[0];
          e.target.value = '';
          if (file && !DEMO) importBackup(file);
        });
      },
    };
  }

  if (sub === 'storage') {
    const body = `
      ${list([
        listRow({ label: '학생', value: `${S.students.length}명` }),
        listRow({ label: '교재', value: `${S.tracks.length}개` }),
        listRow({ label: '수업 기록', value: `${S.lessons.length}개` }),
      ])}
      ${list([`<div class="list-row static"><span class="row-label">저장 보호</span><span class="row-value" id="persist">확인 중…</span></div>`])}
      <p class="list-caption" id="persistNote"></p>
      <h3 class="sec">자동 저장 지점</h3>
      <div id="snaps"><p class="muted small">불러오는 중…</p></div>
      <p class="list-caption">날마다 그날의 마지막 상태를 이 휴대폰에 7일 치 자동으로 보관해요. 실수로 지우거나 잘못 고쳤을 때 눌러서 되돌릴 수 있어요. 휴대폰을 바꿀 때는 백업 파일이 필요해요.</p>`;
    return {
      html: shell({ title: '저장 공간', back, body }),
      async mount() {
        const snaps = await listSnapshots();
        const box = document.getElementById('snaps');
        if (box)
          box.innerHTML = snaps.length
            ? list(
                snaps.map((x) =>
                  listRow({ label: snapLabel(x.key, x.savedAt), value: `학생 ${x.students} · 기록 ${x.lessons}`, act: 'restoreSnap', id: x.key })
                )
              )
            : '<p class="muted small">아직 저장 지점이 없어요.</p>';
        const p = await isPersisted().catch(() => null);
        const v = document.getElementById('persist');
        const n = document.getElementById('persistNote');
        if (!v) return;
        v.textContent = p === true ? '켜짐' : p === false ? '꺼짐' : '알 수 없음';
        n.textContent =
          p === true
            ? '저장 공간이 부족해도 브라우저가 기록을 지우지 않아요.'
            : p === false
              ? '홈 화면에 설치해 쓰면 보호될 가능성이 높아요. 백업을 자주 해 두세요.'
              : '이 브라우저는 저장 보호 상태를 알려주지 않아요. 백업을 자주 해 두세요.';
      },
    };
  }

  if (sub === 'message') {
    const P = S.msgPrefs;
    const def = MSG_DEFAULT[P.tone === 'short' ? 'short' : 'polite'];
    const body = `
      ${list(
        Object.entries(MSG_TONE).map(([v, l]) => listRow({ label: l, act: 'setMsgTone', id: v, check: P.tone === v })),
        '수업 기록을 저장하면 이 말투로 메시지가 자동으로 만들어져요. 보내기 전에 고칠 수 있어요.'
      )}
      <form id="msgPrefs" class="form" autocomplete="off">
        <label class="field"><span>서명 <em>선택 · 메시지 맨 아래</em></span>
          <input name="signer" maxlength="30" value="${esc(P.signer)}" placeholder="예: 윤민근"></label>
        <label class="field"><span>첫인사 <em>비우면 기본 문장</em></span>
          <textarea name="greeting" rows="2" placeholder="${esc(def.greeting)}">${esc(P.greeting)}</textarea>
          <small class="muted">{호칭} {학생} {날짜}를 넣으면 자동으로 바뀌어요.</small></label>
        <label class="field"><span>맺음말 <em>비우면 기본 문장</em></span>
          <textarea name="closing" rows="2" placeholder="${esc(def.closing)}">${esc(P.closing)}</textarea></label>
      </form>
      <p class="list-caption">받는 분 호칭과 수업 메모 포함 여부는 학생마다 학생 정보 수정에서 정해요. 메시지는 앱이 직접 보내지 않고, 선생님이 고른 카톡·문자로 보내져요.</p>`;
    return {
      html: shell({ title: '학부모 메시지', back, body }),
      mount() {
        const f = document.getElementById('msgPrefs');
        let timer;
        f.addEventListener('input', () => {
          const fd = new FormData(f);
          Object.assign(S.msgPrefs, { signer: val(fd, 'signer'), greeting: val(fd, 'greeting'), closing: val(fd, 'closing') });
          clearTimeout(timer);
          timer = setTimeout(() => commit(), 600);
        });
      },
    };
  }

  if (sub === 'sync') {
    const si = syncInfo();
    let body;
    if (!syncConfigured()) {
      body = `
        ${list([listRow({ label: '상태', value: '준비 중' })])}
        <p class="list-caption">운영자가 구글 연결 설정(클라이언트 ID)을 아직 넣지 않았어요. 그전까지는 백업 파일로 기기를 옮길 수 있어요.</p>`;
    } else if (!si.enabled) {
      body = `
        ${HERO_SYNC}
        <p class="list-caption">본인 구글 드라이브에 기록을 저장해 휴대폰과 PC, 새 휴대폰에서 같은 기록을 볼 수 있어요. 운영자 서버를 거치지 않고, 앱은 자신이 만든 파일 하나만 볼 수 있어요.</p>
        ${
          consentOk()
            ? `<button class="btn primary block" data-act="connectDrive">구글 계정으로 연결</button>
               <p class="list-caption">${fmtDate(todayStr(new Date(consent().at)))}에 약관에 동의했어요. <a class="link-btn" href="#/settings/terms">약관 보기</a></p>`
            : `<a class="btn primary block" href="#/settings/consent">약관 확인하고 연결하기</a>`
        }`;
    } else {
      const status = syncStatusText();
      const needLogin = !tokenValid() || si.status === 'expired';
      body = `
        ${list([
          listRow({ label: '연결된 계정', value: si.email || '구글 계정' }),
          listRow({ label: '상태', value: status }),
          listRow({ label: '마지막 동기화', value: si.lastSyncAt ? `${fmtDate(todayStr(new Date(si.lastSyncAt)))} ${new Date(si.lastSyncAt).toTimeString().slice(0, 5)}` : '아직 안 함' }),
        ])}
        ${
          !consentOk()
            ? `<p class="list-caption">약관이 바뀌었어요. 다시 동의해야 동기화를 이어서 할 수 있어요.</p><a class="btn primary block" href="#/settings/consent">약관 확인하기</a>`
            : needLogin
              ? `<p class="list-caption">구글 연결은 보안을 위해 1시간마다 만료돼요. 기록은 이 기기에 안전하게 있고, 다시 연결하면 이어서 맞춰요.</p>
                 <button class="btn primary block" data-act="connectDrive">다시 연결</button>`
              : `<button class="btn primary block" data-act="syncNow">지금 동기화</button>`
        }
        ${si.status === 'newer' ? '<p class="list-caption">드라이브의 기록이 더 새 버전 앱에서 저장됐어요. 앱을 새로고침해 최신으로 맞춰 주세요.</p>' : ''}
        ${si.status === 'error' && si.error ? `<p class="list-caption">최근 오류: ${esc(si.error)}</p>` : ''}
        <p class="list-caption">기록을 저장하거나 앱을 열 때 자동으로 맞춰요. 두 기기에서 같은 기록을 고치면 나중에 고친 쪽을 따라요.</p>
        ${list([listRow({ label: '연결 해제', act: 'disconnectDrive', danger: true })])}
        <p class="list-caption">연결을 해제해도 이 기기와 드라이브의 기록은 지워지지 않아요.</p>`;
    }
    return { html: shell({ title: '구글 드라이브 동기화', back, body }) };
  }

  if (sub === 'terms') {
    const c = consent();
    const body = `
      ${
        c
          ? list([
              listRow({ label: '동의한 날', value: fmtDate(todayStr(new Date(c.at))) }),
              listRow({ label: '약관 버전', value: c.version === TERMS_VERSION ? `${c.version} (최신)` : `${c.version} (이전)` }),
            ])
          : ''
      }
      ${termsHtml()}
      ${c ? list([listRow({ label: '동의 철회', act: 'withdrawConsent', danger: true })]) + '<p class="list-caption">철회하면 구글 드라이브 동기화가 꺼져요. 이 기기의 기록은 그대로 남아요.</p>' : ''}`;
    return { html: shell({ title: '이용약관 및 개인정보 안내', back, body }) };
  }

  if (sub === 'consent') {
    const body = `
      <p class="list-caption">구글 드라이브 동기화를 켜기 전에 아래 내용을 확인해 주세요.</p>
      <div class="terms-box">${termsHtml()}</div>
      <form id="consentForm" class="form">
        <div class="list consent-list">
          <label class="list-row consent-all"><input type="checkbox" id="agreeAll"><span class="row-label">모두 동의</span></label>
          ${CONSENT_ITEMS.map(
            (it) => `<label class="list-row consent-row"><input type="checkbox" name="${it.id}"><span class="row-label"><em>필수</em> ${esc(it.label)}</span></label>`
          ).join('')}
        </div>
        <button class="btn primary block" type="submit" disabled>동의하고 구글 계정 연결</button>
      </form>`;
    return {
      html: shell({ title: '약관 동의', back: '#/settings/sync', body }),
      mount() {
        const f = document.getElementById('consentForm');
        const items = [...f.querySelectorAll('.consent-row input')];
        const all = document.getElementById('agreeAll');
        const btn = f.querySelector('button[type=submit]');
        const sync = () => {
          const ok = items.every((i) => i.checked);
          all.checked = ok;
          btn.disabled = !ok;
        };
        all.addEventListener('change', () => {
          items.forEach((i) => (i.checked = all.checked));
          sync();
        });
        items.forEach((i) => i.addEventListener('change', sync));
        f.addEventListener('submit', (e) => {
          e.preventDefault();
          if (!items.every((i) => i.checked)) return toast('필수 항목에 모두 동의해 주세요');
          localStorage.setItem(
            CONSENT_KEY,
            JSON.stringify({ version: TERMS_VERSION, at: Date.now(), items: CONSENT_ITEMS.map((i) => i.id) })
          );
          if (syncConfigured()) startLogin('');
          else go('#/settings/sync', true);
        });
      },
    };
  }

  if (sub === 'notify') {
    const badge = 'setAppBadge' in navigator;
    const body = `
      ${list([
        listRow({ label: '홈 화면 배너', value: '켜짐' }),
        listRow({ label: '앱 아이콘 숫자 배지', value: badge ? '켜짐' : '이 기기 미지원' }),
      ])}
      <p class="list-caption">수업 요일을 등록한 학생은, 수업 날인데 기록이 없으면 앱을 열 때 홈 맨 위에 알려 드려요. 설치한 앱에서는 아이콘에도 개수가 표시돼요(안드로이드·아이폰 16.4 이상).</p>
      <p class="list-caption">앱을 열지 않아도 수업 시간에 맞춰 울리는 푸시 알림은 알림을 보내 줄 서버가 따로 있어야 해서 아직 넣지 않았어요.</p>`;
    return { html: shell({ title: '알림', back, body }) };
  }

  if (sub === 'install') {
    const body = `
      ${deferredInstall ? `<button class="btn primary block" data-act="install">지금 설치하기</button>` : ''}
      <h3 class="sec">아이폰</h3>
      ${list([
        listRow({ label: '1. Safari로 이 페이지 열기' }),
        listRow({ label: '2. 아래쪽 공유 버튼 누르기' }),
        listRow({ label: '3. 홈 화면에 추가' }),
      ])}
      <h3 class="sec">안드로이드</h3>
      ${list([
        listRow({ label: '1. Chrome으로 이 페이지 열기' }),
        listRow({ label: '2. 오른쪽 위 메뉴(⋮) 누르기' }),
        listRow({ label: '3. 앱 설치 또는 홈 화면에 추가' }),
      ])}
      <p class="list-caption">설치하면 홈 화면 아이콘으로 바로 열리고, 인터넷이 없어도 쓸 수 있어요.</p>`;
    return { html: shell({ title: '앱으로 설치', back, body }) };
  }

  if (sub === 'reset') {
    const body = `
      <p class="list-caption">이 휴대폰에 저장된 학생 ${S.students.length}명, 교재 ${S.tracks.length}개, 수업 기록 ${S.lessons.length}개를 모두 지웁니다. 되돌릴 수 없으니 먼저 백업해 두세요.</p>
      ${list([
        listRow({ label: '먼저 백업하기', href: '#/settings/backup' }),
        listRow({ label: '모든 데이터 지우기', act: 'reset', danger: true }),
      ])}`;
    return { html: shell({ title: '데이터 초기화', back, body }) };
  }

  return pageNotFound();
}

async function exportBackup() {
  const data = JSON.stringify({ app: 'jindo-bookmark', version: VERSION, exportedAt: new Date().toISOString(), ...S }, null, 2);
  const name = `진도책갈피_백업_${todayStr()}.json`;
  const file = new File([data], name, { type: 'application/json' });
  try {
    const mobile = /iPhone|iPad|Android/i.test(navigator.userAgent);
    if (mobile && navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: name });
    } else {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(file);
      a.download = name;
      document.body.appendChild(a);
      a.click();
      setTimeout(() => {
        URL.revokeObjectURL(a.href);
        a.remove();
      }, 1000);
    }
    S.meta.lastBackupAt = Date.now();
    await commit('백업 파일을 만들었어요');
    render();
  } catch (e) {
    if (e.name !== 'AbortError') toast('백업 파일을 만들지 못했어요');
  }
}

async function importBackup(file) {
  let obj;
  try {
    obj = JSON.parse(await file.text());
    if (!obj || !Array.isArray(obj.students) || !Array.isArray(obj.tracks) || !Array.isArray(obj.lessons)) throw new Error('format');
  } catch {
    return toast('진도 책갈피 백업 파일이 아니에요');
  }
  if ((obj.v || 1) > SCHEMA) return toast('더 새 버전 앱의 백업이에요. 앱을 새로고침해 최신으로 맞춘 뒤 불러와 주세요.');
  const ok = confirm(
    `백업 파일(학생 ${obj.students.length}명, 수업 기록 ${obj.lessons.length}개)로 바꿀까요?\n지금 이 휴대폰에 있는 기록은 사라집니다.`
  );
  if (!ok) return;
  await saveCopy('pre-restore', S);
  S = normalize(obj);
  await commit('백업을 불러왔어요');
  go('#/');
}

/* =========================================================
   예시 데이터
   ========================================================= */
function addSample() {
  const sid = uid();
  const today = todayStr();
  const d3 = addDays(today, -3);
  // 오늘과 3일 전 요일을 수업 요일로: 오늘 수업 표시와 '기록 안 된 수업' 알림을 함께 볼 수 있다
  const schedule = [
    { day: parseDate(today).getDay(), time: '16:00' },
    { day: parseDate(d3).getDay(), time: '16:00' },
  ];
  S.students.push({
    id: sid,
    name: '예시 학생',
    grade: '중2',
    memo: '체험용 예시 학생이에요. 마음껏 눌러 보세요. 체험을 끝내면 사라지고, 실제 기록에는 남지 않아요.',
    schedule,
    scheduleSince: addDays(today, -10),
    createdAt: Date.now(),
  });
  const toc = (names, doneCount) =>
    names.map((text, i) => ({ id: uid(), text, done: i < doneCount, doneAt: i < doneCount ? addDays(today, -20) : null }));
  const t1 = newTrack({ studentId: sid, title: '수학 개념서', subject: '수학', kind: 'both', position: '2단원 일차함수 p.54', pendingHw: { text: 'p.48~53 유제', givenAt: d3 }, lastHw: { text: 'p.48~53 유제', givenAt: d3 }, toc: toc(['1단원 수와 식', '2단원 일차함수', '3단원 연립방정식', '4단원 확률'], 1) });
  const t2 = newTrack({ studentId: sid, title: '수학 유형서', subject: '수학', kind: 'both', position: '2단원 유형 05', pendingHw: { text: '유형 01~04 홀수', givenAt: d3 }, lastHw: { text: '유형 01~04 홀수', givenAt: d3 } });
  const t3 = newTrack({ studentId: sid, title: '과학 개념서', subject: '과학', kind: 'progress', position: '3단원 물질의 구성 p.70', toc: toc(['1단원 힘과 운동', '2단원 기체의 성질', '3단원 물질의 구성', '4단원 전기와 자기'], 2) });
  const t4 = newTrack({ studentId: sid, title: '과학 문제집', subject: '과학', kind: 'homework', pendingHw: { text: '3단원 기본 문제 p.30~33', givenAt: d3 }, lastHw: { text: '3단원 기본 문제 p.30~33', givenAt: d3 } });
  S.tracks.push(t1, t2, t3, t4);
  S.lessons.push({
    id: uid(),
    studentId: sid,
    date: d3,
    memo: '기울기 개념은 잘 이해함',
    createdAt: Date.now(),
    entries: [
      { trackId: t1.id, from: '2단원 p.44', to: '2단원 일차함수 p.54', hwCheck: null, hwCheckedText: null, hwNew: 'p.48~53 유제', note: '' },
      { trackId: t2.id, from: '2단원 유형 01', to: '2단원 유형 05', hwCheck: null, hwCheckedText: null, hwNew: '유형 01~04 홀수', note: '유형 03 다시 볼 것' },
      { trackId: t3.id, from: '3단원 p.62', to: '3단원 물질의 구성 p.70', hwCheck: null, hwCheckedText: null, hwNew: '', note: '', scopeDone: ['2단원 기체의 성질'] },
      { trackId: t4.id, from: '', to: '', hwCheck: 'done', hwCheckedText: '2단원 마무리 문제', hwNew: '3단원 기본 문제 p.30~33', note: '' },
    ],
  });
  return sid;
}

/* =========================================================
   체험 모드 — 예시 데이터는 실제 기록과 섞지 않는다
   ========================================================= */
function demoState() {
  const keep = S;
  S = emptyState();
  S.meta.persistAsked = true;
  const sid = addSample();
  const demo = S;
  S = keep;
  return { demo, sid };
}

function enterDemo(existing = null) {
  if (!DEMO) REAL = S;
  let sid = null;
  if (existing) S = normalize(existing);
  else {
    const d = demoState();
    S = d.demo;
    sid = d.sid;
  }
  DEMO = true;
  try {
    sessionStorage.setItem(DEMO_KEY, JSON.stringify(S));
  } catch {}
  return sid;
}

async function exitDemo() {
  sessionStorage.removeItem(DEMO_KEY);
  DEMO = false;
  S = REAL || normalize(await loadState().catch(() => null));
  REAL = null;
  resetBaseline();
  go('#/', true);
  toast('체험을 끝냈어요. 체험 내용은 남지 않아요.');
  updateBadge();
  scheduleSync(500);
}

// 체험 중 막는 동작 (실제 기록에 닿는 것)
const DEMO_BLOCKED = new Set(['export', 'reset', 'restoreSnap', 'connectDrive', 'syncNow', 'disconnectDrive', 'withdrawConsent']);
const DEMO_BLOCKED_PAGES = new Set(['backup', 'storage', 'sync', 'reset', 'consent']);

/* =========================================================
   버튼 동작
   ========================================================= */
const ACTIONS = {
  sample() {
    const sid = enterDemo();
    go(`#/student/${sid}`);
    toast('체험을 시작했어요. 실제 기록과는 분리돼 있어요.');
  },

  exitDemo() {
    exitDemo();
  },

  msgLesson(id) {
    openMessage(id);
  },

  async setMsgTone(v) {
    S.msgPrefs.tone = v;
    await commit();
    render();
  },

  showAllLessons(id) {
    sessionStorage.setItem('showAllLessons', id);
    render();
  },

  async delLesson(id) {
    const l = S.lessons.find((x) => x.id === id);
    if (!l) return;
    if (!confirm(`${fmtDate(l.date)} 수업 기록을 삭제할까요?\n교재의 '다음 시작 지점'은 그대로 남아요. 필요하면 교재 화면에서 직접 고쳐 주세요.`)) return;
    S.lessons = S.lessons.filter((x) => x.id !== id);
    await commit('수업 기록을 삭제했어요');
    render();
  },

  async delStudent(id) {
    const st = student(id);
    if (!st) return;
    const nt = tracksOf(id).length;
    const nl = lessonsOf(id).length;
    if (!confirm(`'${st.name}' 학생과 교재 ${nt}개, 수업 기록 ${nl}개를 모두 삭제할까요?\n되돌릴 수 없어요.`)) return;
    S.students = S.students.filter((s) => s.id !== id);
    S.tracks = S.tracks.filter((t) => t.studentId !== id);
    S.lessons = S.lessons.filter((l) => l.studentId !== id);
    await commit('학생을 삭제했어요');
    go('#/', true);
  },

  async delTrack(id) {
    const t = track(id);
    if (!t) return;
    if (!confirm(`'${t.title}'을(를) 삭제할까요?\n수업 기록에는 '(삭제된 교재)'로 남아요. 되돌릴 수 없어요.`)) return;
    // 시험대비를 지우면 그 시험대비로 멈춘 교재는 책갈피에서 다시 시작
    if (t.kind === 'exam' && t.status === 'active') {
      t.exam.pausedTrackIds.map(track).filter((x) => x && x.status === 'paused').forEach(resumeTrack);
    }
    S.tracks = S.tracks.filter((x) => x.id !== id);
    await commit('삭제했어요');
    go(`#/student/${t.studentId}`, true);
  },

  editPos(id) {
    const t = track(id);
    sheet({
      title: '다음 수업 시작 지점',
      body: `<label class="field"><span>${esc(t.title)}</span><input name="v" value="${esc(t.position)}" placeholder="예: 3단원 p.84"></label>`,
      async onSubmit(fd) {
        t.position = val(fd, 'v');
        await commit('수정했어요');
        render();
      },
    });
  },

  editHw(id) {
    const t = track(id);
    sheet({
      title: '확인할 숙제',
      body: `<label class="field"><span>${esc(t.title)} <em>비우면 숙제 없음</em></span><input name="v" value="${esc(t.pendingHw?.text)}" placeholder="예: p.93~96 홀수"></label>`,
      async onSubmit(fd) {
        const v = val(fd, 'v');
        t.pendingHw = v ? { text: v, givenAt: t.pendingHw?.givenAt || todayStr() } : null;
        if (v) t.lastHw = { ...t.pendingHw };
        await commit('수정했어요');
        render();
      },
    });
  },

  pause(id) {
    const t = track(id);
    sheet({
      title: '멈추고 책갈피 남기기',
      submitLabel: '멈추기',
      body: `
        <p class="muted small">'${esc(t.title)}'을(를) 잠시 멈춰요. 다시 시작할 때 이 책갈피가 보여요.</p>
        <label class="field"><span>${KIND[t.kind].p ? '멈춘 지점 (다시 시작할 곳)' : '숙제 어디까지 냈는지'}</span><input name="pos" value="${esc(bookmarkDefault(t))}" placeholder="예: 3단원 p.84"></label>
        <label class="field"><span>메모 <em>선택</em></span><input name="note" placeholder="예: 예제 3-5 직전, 재귀 개념 다시 설명 필요"></label>`,
      async onSubmit(fd) {
        pauseTrack(t, val(fd, 'pos'), val(fd, 'note'));
        await commit('책갈피를 남기고 멈췄어요');
        render();
      },
    });
  },

  editBookmark(id) {
    const t = track(id);
    sheet({
      title: '책갈피 수정',
      body: `
        <label class="field"><span>멈춘 지점</span><input name="pos" value="${esc(t.bookmark?.position)}"></label>
        <label class="field"><span>메모 <em>선택</em></span><input name="note" value="${esc(t.bookmark?.note)}"></label>`,
      async onSubmit(fd) {
        t.bookmark = { ...(t.bookmark || { at: todayStr() }), position: val(fd, 'pos'), note: val(fd, 'note') };
        await commit('책갈피를 수정했어요');
        render();
      },
    });
  },

  async resume(id) {
    const t = track(id);
    resumeTrack(t);
    await commit('책갈피 위치부터 다시 시작해요');
    render();
  },

  async complete(id) {
    const t = track(id);
    if (!confirm(`'${t.title}'을(를) 완료 처리할까요? 완료한 교재는 학생 화면 아래쪽에 모여요.`)) return;
    t.status = 'done';
    t.resumeNotice = null;
    t.endedAt = Date.now();
    await commit('완료 처리했어요');
    render();
  },

  async reopen(id) {
    const t = track(id);
    t.status = 'active';
    await commit('다시 진행 중으로 바꿨어요');
    render();
  },

  async toggleCheck(id, el) {
    const t = track(id);
    const it = checklistOf(t).find((i) => i.id === el.dataset.item);
    if (!it) return;
    it.done = !it.done;
    it.doneAt = it.done ? todayStr() : null;
    await commit();
    render();
  },

  async skipLesson(id) {
    const [sid, date] = id.split('|');
    if (!isSkipped(sid, date)) S.skips.push({ studentId: sid, date });
    await commit('휴강으로 표시했어요');
    render();
  },

  async restoreSnap(key) {
    const label = snapLabel(key);
    if (!confirm(`'${label}' 상태로 되돌릴까요?\n지금 상태는 '되돌리기 직전 상태'로 한 번 더 보관돼요.`)) return;
    const data = await loadSnapshot(key).catch(() => null);
    if (!data) return toast('저장 지점을 읽지 못했어요');
    await saveCopy('pre-restore', S);
    S = normalize(data);
    // 되돌린 내용이 다른 기기에도 반영되도록 baseline은 그대로 두고 commit에서 차이를 기록한다
    await commit('되돌렸어요');
    go('#/');
  },

  async shareReport() {
    const text = document.getElementById('preview')?.textContent || '';
    try {
      if (navigator.share) await navigator.share({ text });
      else {
        await navigator.clipboard.writeText(text);
        toast('복사했어요. 카톡 등에 붙여 넣으세요.');
      }
    } catch (e) {
      if (e.name !== 'AbortError') ACTIONS.copyReport();
    }
  },

  async copyReport() {
    const text = document.getElementById('preview')?.textContent || '';
    try {
      await navigator.clipboard.writeText(text);
      toast('복사했어요. 카톡 등에 붙여 넣으세요.');
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      toast('복사했어요');
    }
  },

  printReport() {
    window.print();
  },

  endExam(id) {
    const ex = track(id);
    const paused = ex.exam.pausedTrackIds.map(track).filter((t) => t && t.status === 'paused');
    sheet({
      title: `${ex.title} 끝내기`,
      submitLabel: '끝내고 정규 진도로 복귀',
      body: `
        ${
          paused.length
            ? `<p class="muted small">체크한 교재는 책갈피 위치부터 다시 진행 중이 돼요.</p>
              <ul class="resume-list">
                ${paused
                  .map(
                    (t) => `
                  <li><label>
                    <input type="checkbox" name="r_${t.id}" checked>
                    <span><b>${esc(t.title)}</b>
                    <span class="bm">${ICON.bookmark}${esc(t.bookmark?.position || '위치 미기록')}${t.bookmark?.note ? ` · ${esc(t.bookmark.note)}` : ''}</span></span>
                  </label></li>`
                  )
                  .join('')}
              </ul>`
            : '<p class="muted small">이 시험대비로 멈춘 교재가 없어요.</p>'
        }`,
      async onSubmit(fd) {
        ex.status = 'done';
        ex.endedAt = Date.now();
        let n = 0;
        for (const t of paused) {
          if (fd.get(`r_${t.id}`)) {
            resumeTrack(t);
            n++;
          }
        }
        await commit(n ? `수고하셨어요! 교재 ${n}개가 책갈피에서 다시 시작해요` : '시험대비를 끝냈어요');
        go(`#/student/${ex.studentId}`);
      },
    });
  },

  connectDrive() {
    if (!syncConfigured()) return toast('구글 연결 설정이 아직 없어요');
    if (!consentOk()) return go('#/settings/consent');
    startLogin(syncInfo().email ? 'none' : '');
  },

  syncNow() {
    syncNow({ manual: true });
  },

  async disconnectDrive() {
    if (!confirm('구글 드라이브 연결을 해제할까요?\n이 기기와 드라이브의 기록은 지워지지 않아요.')) return;
    const t = syncInfo().token;
    localStorage.removeItem(SYNC_KEY);
    if (t) await drive.revoke(t);
    toast('연결을 해제했어요');
    render();
  },

  async withdrawConsent() {
    if (!confirm('약관 동의를 철회할까요?\n구글 드라이브 동기화가 꺼지고 연결도 해제돼요. 이 기기의 기록은 남아요.')) return;
    const t = syncInfo().token;
    localStorage.removeItem(SYNC_KEY);
    localStorage.removeItem(CONSENT_KEY);
    if (t) await drive.revoke(t);
    toast('동의를 철회했어요');
    go('#/settings', true);
  },

  startApp() {
    localStorage.setItem(INTRO_KEY, String(INTRO_VERSION));
    if (location.hash && location.hash !== '#/') go('#/', true);
    else render();
  },

  setTheme(v) {
    localStorage.setItem(THEME_KEY, v);
    applyTheme();
    render();
  },

  export: exportBackup,

  async install() {
    if (!deferredInstall) return;
    deferredInstall.prompt();
    await deferredInstall.userChoice.catch(() => {});
    deferredInstall = null;
    render();
  },

  async reset() {
    const synced = syncInfo().enabled ? '\n구글 드라이브 동기화가 켜져 있어 드라이브와 다른 기기에서도 지워져요.' : '';
    if (!confirm(`모든 학생·교재·수업 기록을 지울까요?${synced}`)) return;
    if (!confirm('정말 지울까요? 백업 파일이 없다면 복구할 방법이 없어요.')) return;
    await saveCopy('pre-restore', S);
    S = emptyState();
    await commit('모든 데이터를 지웠어요');
    go('#/');
  },
};

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (!el || el.closest('.sheet-wrap')) return;
  const fn = ACTIONS[el.dataset.act];
  if (!fn) return;
  e.preventDefault();
  if (DEMO && DEMO_BLOCKED.has(el.dataset.act)) return toast('체험 중에는 쓸 수 없어요. 체험을 끝낸 뒤 이용해 주세요.');
  fn(el.dataset.id, el);
});

/* =========================================================
   시작
   ========================================================= */
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredInstall = e;
});

window.addEventListener('hashchange', render);

(async function start() {
  applyTheme();
  let raw = null;
  try {
    raw = await loadState();
  } catch (e) {
    console.error(e);
  }
  const fromV = raw ? raw.v || 1 : SCHEMA;
  if (raw && fromV !== SCHEMA) await keepPreUpgradeCopy(raw, fromV); // 구조를 바꾸기 전 원본 보관
  S = normalize(raw);
  if (raw && fromV < SCHEMA) await saveState(S);
  resetBaseline();
  const oauth = handleOAuthReturn();
  // 이 탭에서 체험 중이었다면 이어서 (새로고침해도 유지, 탭을 닫으면 끝)
  const savedDemo = !oauth && sessionStorage.getItem(DEMO_KEY);
  if (savedDemo) {
    try {
      enterDemo(JSON.parse(savedDemo));
    } catch {
      sessionStorage.removeItem(DEMO_KEY);
    }
  }
  render();
  if (oauth === 'connected') {
    drive
      .whoAmI(syncInfo().token)
      .then((u) => setSync({ email: u.emailAddress || '', name: u.displayName || '' }))
      .catch(() => {})
      .finally(() => {
        toast('구글 드라이브와 연결했어요');
        syncNow();
      });
  } else if (syncInfo().enabled) {
    const si = syncInfo();
    const canAuto = !oauth && !tokenValid() && consentOk() && syncConfigured() && !onFormRoute() && navigator.onLine;
    if (canAuto && Date.now() - (si.lastAutoLogin || 0) > 10 * 60000) {
      setSync({ lastAutoLogin: Date.now() });
      return startLogin('none', { auto: true, ret: location.hash || '#/' });
    }
    syncNow();
  }
  window.addEventListener('hashchange', () => {
    if (pendingApply && !onFormRoute()) {
      pendingApply = false;
      scheduleSync(300);
    }
  });
  if (raw && fromV > SCHEMA) toast('더 새 버전 앱에서 만든 데이터예요. 앱을 새로고침해 최신으로 맞춰 주세요.');
  onExternalSave(async () => {
    if (DEMO) {
      REAL = normalize(await loadState()); // 체험 중이면 실제 기록만 조용히 새로 고친다
      return;
    }
    S = normalize(await loadState());
    resetBaseline();
    render();
    toast('다른 창에서 바뀐 내용을 불러왔어요');
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    updateBadge();
    scheduleSync(500);
  });
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('./sw.js').catch((e) => console.warn('서비스워커 등록 실패', e));
  }
})();
