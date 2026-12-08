/*
  중요(★)·제거 표시 — 사용자의 평가를 모든 기기·AI 에이전트가 공유
  - 화면(combine/app.js) → local-server POST /combine/feedback → combine/feedback.js (OneDrive 로 모든 기기 공유, 클라우드엔 암호화 묶음)
    window.COMBINE_FEEDBACK = { updatedAt, items: { <id>: { kind: research|marketing|sns, state: like|remove|none, at, title } } }
  - research-agent / proposal-agent 가 읽어서 ★ 표시한 방향은 강화, 제거한 방향은 제외
*/
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const FILE = path.join(ROOT, 'combine', 'feedback.js');
const HEAD = '/* 중요(★)·제거 표시 — 화면에서 누르면 tools/local-server.js 가 기록합니다. (AI 리서치·제안 방향의 근거) */\n';

function readJs(file, dflt) {
  try { const t = fs.readFileSync(file, 'utf8'); return JSON.parse(t.slice(t.indexOf('{'), t.lastIndexOf('}') + 1)); } catch { return dflt; }
}
const read = () => readJs(FILE, { updatedAt: '', items: {} });

function set(e) {
  const id = String(e.id || '').replace(/[^\w-]/g, '').slice(0, 80);
  if (!id || !['like', 'remove', 'none'].includes(e.state)) return false;
  const d = read();
  const prev = d.items[id];
  const at = /^\d{4}-\d{2}-\d{2}T/.test(e.at || '') ? e.at : new Date().toISOString();
  if (prev && prev.at > at) return true;   // 더 최근 표시가 이미 있음
  d.items[id] = { kind: ['research', 'marketing', 'sns'].includes(e.kind) ? e.kind : 'marketing', state: e.state, at, title: String(e.title || '').slice(0, 200) };
  d.updatedAt = new Date().toISOString();
  fs.writeFileSync(FILE, `${HEAD}window.COMBINE_FEEDBACK = ${JSON.stringify(d, null, 1)};\n`, 'utf8');
  return true;
}

/* 에이전트용: 표시된 항목을 원문 데이터와 함께 */
function collect() {
  const fb = read().items;
  const research = readJs(path.join(ROOT, 'combine', 'research.js'), { items: [] }).items;
  const pro = readJs(path.join(ROOT, 'combine', 'proposals.js'), { marketing: [], sns: [] });
  const byId = Object.fromEntries([...research, ...(pro.marketing || []), ...(pro.sns || [])].map(x => [x.id, x]));
  const pick = (kind, state) => Object.entries(fb).filter(([, v]) => v.kind === kind && v.state === state)
    .sort((a, b) => b[1].at.localeCompare(a[1].at)).map(([id, v]) => byId[id] || { id, title: v.title });
  const out = {};
  for (const k of ['research', 'marketing', 'sns']) out[k] = { liked: pick(k, 'like'), removed: pick(k, 'remove') };
  out.removedIds = new Set(Object.entries(fb).filter(([, v]) => v.state === 'remove').map(([id]) => id));
  out.likedIds = new Set(Object.entries(fb).filter(([, v]) => v.state === 'like').map(([id]) => id));
  return out;
}

module.exports = { FILE, read, set, collect };
