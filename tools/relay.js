/*
  웹(휴대폰·외부 공유 링크) → AI 기획안 작성 요청 중계
  - 웹 페이지는 이 PC(127.0.0.1)에 연결할 수 없으므로, 요청을 비밀 주제(topic)의 ntfy.sh 메시지로 보냄
  - 받는 쪽: 담당 PC(local-server.js, 20초마다 확인) 또는 PC가 꺼져 있으면 GitHub Actions(cloud-develop.js, 10분마다)
  - 처리 상태(working·done·failed)도 같은 주제로 알려 웹 화면이 진행 상황을 표시
  - 주제 이름: PC 는 tools/state/relay.json, 웹·클라우드는 암호화 묶음의 relay.url (공개 저장소에 평문 없음)
  - 메시지 내용: CSR/컴바인 리서치 사례·초안 텍스트뿐 (개인정보 없음). ntfy.sh 는 메시지를 12시간 보관
*/
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const HOST = 'https://ntfy.sh';
const FILE = path.join(__dirname, 'state', 'relay.json');
const STALE_WORKING_MS = 30 * 60 * 1000;

/* PC: 주제 URL (없으면 생성) */
function relayUrl(create = true) {
  try { const j = JSON.parse(fs.readFileSync(FILE, 'utf8')); if (j.url) return j.url; } catch {}
  if (!create) return null;
  const url = `${HOST}/spyder-${crypto.randomBytes(12).toString('hex')}`;
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify({ url, created: new Date().toISOString() }, null, 1));
  return url;
}

async function poll(url, since = '13h') {
  const r = await fetch(`${url}/json?poll=1&since=${since}`, { signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`relay ${r.status}`);
  return (await r.text()).split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } })
    .filter(m => m && m.event === 'message')
    .map(m => { try { return { id: m.id, time: m.time * 1000, data: JSON.parse(m.message) }; } catch { return null; } })
    .filter(Boolean);
}

async function publish(url, obj) {
  try { await fetch(url, { method: 'POST', body: JSON.stringify(obj), signal: AbortSignal.timeout(15000) }); } catch {}
}

/* 메시지 → { requests: [{ws, reqId, time, req}], state: {reqId: {state, time}} } */
function scan(msgs) {
  const requests = [], state = {};
  for (const m of msgs) {
    const d = m.data || {};
    const reqId = String(d.reqId || '').replace(/[^\w-]/g, '').slice(0, 60);
    if (!reqId) continue;
    if (d.kind === 'develop' && d.ws) requests.push({ ws: String(d.ws), reqId, time: m.time, req: d });
    else if (d.kind === 'status') state[reqId] = { state: String(d.state || ''), time: m.time, by: d.by };
  }
  return { requests, state };
}

/* 아직 아무도 처리하지 않은(또는 처리하다 멈춘) 요청인지 */
function isOpen(st, now = Date.now()) {
  if (!st) return true;
  if (st.state === 'done' || st.state.startsWith('failed')) return false;
  if (st.state === 'working' || st.state === 'queued') return now - st.time > STALE_WORKING_MS;
  return true;
}

/* 요청 메시지 → 대기열 파일 내용 (research 는 id 만 왔으면 리서치 파일에서 채움) */
function toQueueItem(r, researchItems) {
  const d = r.req;
  const rmap = Object.fromEntries((researchItems || []).map(x => [x.id, x]));
  const research = [...(d.research || []), ...(d.rids || []).filter(id => rmap[id]).map(id => rmap[id])].slice(0, 5);
  return { reqId: r.reqId, at: new Date(r.time).toISOString(), host: 'web', via: 'relay', research, draft: d.draft || null, replaces: String(d.replaces || '').replace(/[^\w-]/g, '').slice(0, 60) };
}

module.exports = { relayUrl, poll, publish, scan, isOpen, toQueueItem };
