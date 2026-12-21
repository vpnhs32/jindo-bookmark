// 구글 드라이브 동기화
// - 서버 없음. 이용자 본인 드라이브에 '진도책갈피 데이터.json' 파일 하나를 만들어 읽고 쓴다.
// - 권한은 drive.file: 이 앱이 만든 파일만 볼 수 있고, 드라이브의 다른 파일은 볼 수 없다.
// - 합치기: 기록(학생·교재·수업·휴강·리포트 코멘트)마다 마지막으로 고친 시각(stamps)과
//   지운 시각(deleted)을 두고, 더 나중에 일어난 쪽을 따른다.

const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const APP_TAG = 'jindo-bookmark';

/* ---------------- 기록 단위로 펼치기 ---------------- */

// 상태를 { 키 → 기록 } 으로 펼친다. 키 앞글자로 종류를 구분한다.
export function recordMap(st) {
  const m = new Map();
  (st.students || []).forEach((x) => m.set(`s:${x.id}`, x));
  (st.tracks || []).forEach((x) => m.set(`t:${x.id}`, x));
  (st.lessons || []).forEach((x) => m.set(`l:${x.id}`, x));
  (st.skips || []).forEach((x) => m.set(`k:${x.studentId}|${x.date}`, x));
  Object.entries(st.reportNotes || {}).forEach(([key, text]) => m.set(`n:${key}`, { key, text }));
  if (st.msgPrefs) m.set('p:msg', st.msgPrefs); // 학부모 메시지 공통 설정
  return m;
}

// 비교용: 키 → JSON 문자열
export function recordJson(st) {
  const out = new Map();
  for (const [k, v] of recordMap(st)) out.set(k, JSON.stringify(v));
  return out;
}

// 두 상태를 합친다. 같은 기록이면 더 나중에 고친 쪽, 지운 시각이 더 나중이면 지운다.
export function mergeStates(local, remote) {
  const L = recordMap(local);
  const R = recordMap(remote);
  const ls = local.stamps || {};
  const rs = remote.stamps || {};
  const ld = local.deleted || {};
  const rd = remote.deleted || {};
  const keys = new Set([...L.keys(), ...R.keys(), ...Object.keys(ld), ...Object.keys(rd)]);
  const out = { students: [], tracks: [], lessons: [], skips: [], reportNotes: {}, stamps: {}, deleted: {} };

  for (const k of keys) {
    const lt = L.has(k) ? ls[k] || 0 : -1;
    const rt = R.has(k) ? rs[k] || 0 : -1;
    const del = Math.max(ld[k] || 0, rd[k] || 0);
    let rec = null;
    let stamp = -1;
    if (lt >= 0 && lt >= rt) {
      rec = L.get(k);
      stamp = lt;
    } else if (rt >= 0) {
      rec = R.get(k);
      stamp = rt;
    }
    if (rec && (del === 0 || stamp > del)) {
      place(out, k, rec);
      if (stamp > 0) out.stamps[k] = stamp;
    } else if (del) {
      out.deleted[k] = del;
    }
  }
  return out;
}

function place(out, k, rec) {
  const kind = k[0];
  if (kind === 's') out.students.push(rec);
  else if (kind === 't') out.tracks.push(rec);
  else if (kind === 'l') out.lessons.push(rec);
  else if (kind === 'k') out.skips.push(rec);
  else if (kind === 'n') out.reportNotes[rec.key] = rec.text;
  else if (kind === 'p') out.msgPrefs = rec;
}

// 두 상태가 같은 내용인지 빠르게 보기 위한 서명 (기록 키 + 고친 시각 + 지운 시각)
export function signature(st) {
  const keys = [...recordMap(st).keys()].sort();
  const stamps = st.stamps || {};
  const del = st.deleted || {};
  return JSON.stringify([
    keys.map((k) => [k, stamps[k] || 0]),
    Object.keys(del)
      .sort()
      .map((k) => [k, del[k]]),
  ]);
}

/* ---------------- 구글 로그인 (서버 없는 방식) ---------------- */

export function authUrl({ clientId, redirectUri, state, prompt, loginHint }) {
  const p = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'token',
    scope: SCOPE,
    include_granted_scopes: 'true',
    state,
  });
  if (prompt) p.set('prompt', prompt);
  if (loginHint) p.set('login_hint', loginHint);
  return `https://accounts.google.com/o/oauth2/v2/auth?${p}`;
}

export const hasDriveScope = (scopeStr) => String(scopeStr || '').split(' ').includes(SCOPE);

export async function revoke(token) {
  try {
    await fetch('https://oauth2.googleapis.com/revoke', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token }),
    });
  } catch {
    /* 실패해도 이 기기에서는 연결이 끊긴다 */
  }
}

/* ---------------- 드라이브 파일 ---------------- */

async function gfetch(token, url, opts = {}) {
  const res = await fetch(url, { ...opts, headers: { Authorization: `Bearer ${token}`, ...(opts.headers || {}) } });
  if (res.status === 401) throw Object.assign(new Error('구글 연결이 만료됐어요'), { code: 'auth' });
  if (!res.ok) throw Object.assign(new Error(`드라이브 오류 ${res.status}`), { code: 'http', status: res.status });
  return res;
}

export async function whoAmI(token) {
  const r = await gfetch(token, `${API}/about?fields=user(emailAddress,displayName)`);
  return (await r.json()).user || {};
}

export async function findFile(token) {
  const q = encodeURIComponent(`appProperties has { key='app' and value='${APP_TAG}' } and trashed=false`);
  const r = await gfetch(token, `${API}/files?q=${q}&fields=files(id,modifiedTime)&orderBy=modifiedTime desc&pageSize=10`);
  return (await r.json()).files?.[0] || null;
}

export async function readFile(token, id) {
  const r = await gfetch(token, `${API}/files/${id}?alt=media`);
  return r.json();
}

export async function createFile(token, data) {
  const boundary = `jb${Date.now()}`;
  const meta = {
    name: '진도책갈피 데이터.json',
    mimeType: 'application/json',
    appProperties: { app: APP_TAG },
    description: '진도 책갈피 앱의 동기화 파일이에요. 지우거나 내용을 고치지 마세요.',
  };
  const body =
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n` +
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(data)}\r\n--${boundary}--`;
  const r = await gfetch(token, `${UPLOAD}/files?uploadType=multipart&fields=id`, {
    method: 'POST',
    headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
    body,
  });
  return (await r.json()).id;
}

export async function writeFile(token, id, data) {
  await gfetch(token, `${UPLOAD}/files/${id}?uploadType=media`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json; charset=UTF-8' },
    body: JSON.stringify(data),
  });
}
