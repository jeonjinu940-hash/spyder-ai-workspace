/*
  GitHub Actions 에서 10분마다 실행 (.github/workflows/develop.yml)
  웹(휴대폰·외부 공유 링크)의 "AI로 작성"·"기획안으로 발전" 요청을 PC 대신 처리
  - 요청은 relay.js(ntfy.sh 비밀 주제)로 들어옴. 담당 PC 가 켜져 있으면 PC 가 20초 안에 처리하므로,
    클라우드는 PC 가 꺼져 있거나(최근 PC 실행 표시 없음) 15분 넘게 아무도 처리하지 않은 요청만 처리
  --check : 처리할 요청이 있으면 GITHUB_OUTPUT run=true
  --run   : 복호화 → <업무>-develop-agent.js 로 요청 처리(최대 3건) → 최신 저장소와 병합 → 재암호화·웹 빌드 → 푸시
*/
const fs = require('fs');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');
const C = require('./cloud-common');
const relay = require('./relay');

const ROOT = path.resolve(__dirname, '..');
const log = m => console.log(`[${new Date().toISOString()}] ${m}`);
const WS = {
  csr: { proposals: 'csr/proposals.js', research: 'csr/research.js', agent: 'csr-develop-agent.js', lists: d => d.items },
  combine: { proposals: 'combine/proposals.js', research: 'combine/research.js', agent: 'combine-develop-agent.js', lists: d => [...(d.marketing || []), ...(d.sns || [])] },
};
const PC_WAIT_MS = 15 * 60 * 1000;

const pw = (process.env.WEB_PASSWORD || '').trim();
if (!pw) { log('WEB_PASSWORD 없음'); process.exit(1); }

const hasResult = (files, ws, id) => { const f = files[WS[ws].proposals]; return !!(f && (WS[ws].lists(f.data) || []).some(p => p.fromRequest === id)); };

async function pending(bundle) {
  const url = bundle && bundle.relay && bundle.relay.url;
  if (!url) return { url: null, list: [] };
  const { requests, state } = relay.scan(await relay.poll(url));
  const pc = C.readJson(path.join(ROOT, C.PC_MARK), null);
  const pcOff = !pc || (Date.now() - Date.parse(pc.at)) / 60000 > C.CONFIG.pcFreshMinutes;
  const list = requests.filter(r => WS[r.ws] && relay.isOpen(state[r.reqId]) && !hasResult(bundle.files, r.ws, r.reqId)
    && (pcOff || r.req.target === 'cloud' || Date.now() - r.time > PC_WAIT_MS));
  log(`웹 요청 ${requests.length}건, 처리 대기 ${list.length}건 (PC ${pcOff ? '꺼짐' : '켜짐'})`);
  return { url, list };
}

(async () => {
  const { bundle } = C.readEnc(path.join(ROOT, C.ENC_FILE), pw);

  if (process.argv.includes('--check')) {
    let run = false;
    try { run = (await pending(bundle)).list.length > 0; } catch (e) { log('확인 실패: ' + e.message); }
    if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `run=${run}\n`);
    return;
  }

  // 1) 복호화 → 평문 데이터 파일 (gitignore 대상)
  for (const [rel, f] of Object.entries(bundle.files || {})) C.writeJsFile(path.join(ROOT, rel), f);
  const { url, list } = await pending(bundle);

  // 2) 요청 처리
  for (const r of list.slice(0, 3)) {
    const ws = WS[r.ws], dir = path.join(__dirname, 'state', `${r.ws}-develop`);
    fs.mkdirSync(dir, { recursive: true });
    const items = (C.readJsFile(path.join(ROOT, ws.research)) || { data: {} }).data.items || [];
    fs.writeFileSync(path.join(dir, `${r.reqId}.working`), JSON.stringify(relay.toQueueItem(r, items), null, 1));
    await relay.publish(url, { kind: 'status', reqId: r.reqId, state: 'working', by: 'cloud' });
    log(`${r.ws} 요청 ${r.reqId} 작성 시작`);
    const res = spawnSync(process.execPath, [path.join(__dirname, ws.agent), r.reqId], { cwd: ROOT, stdio: 'inherit', timeout: 20 * 60 * 1000 });
    const ok = (fs.readFileSync(path.join(ROOT, ws.proposals), 'utf8')).includes(`"fromRequest": "${r.reqId}"`);
    const err = C.readJson(path.join(dir, `${r.reqId}.failed`), {}).error || `코드 ${res.status}`;
    log(`${r.reqId} ${ok ? '완료' : '실패: ' + err}`);
    if (!ok) await relay.publish(url, { kind: 'status', reqId: r.reqId, state: `failed:${err}`, by: 'cloud' });
    r.ok = ok;
  }
  const mine = C.collect(ROOT);

  // 3) 최신 저장소와 병합 후 푸시 (그 사이 PC·매시간 실행이 올린 내용 보존)
  const git = (...a) => execFileSync('git', a, { cwd: ROOT, encoding: 'utf8' }).trim();
  const gitTry = (...a) => spawnSync('git', a, { cwd: ROOT, encoding: 'utf8' });
  git('config', 'user.name', 'spyder-ai-bot');
  git('config', 'user.email', 'spyder-ai-bot@users.noreply.github.com');
  let pushed = false;
  for (let i = 1; i <= 5 && !pushed; i++) {
    git('fetch', 'origin', 'main');
    git('reset', '--hard', 'origin/main');
    const { enc: prev, bundle: remote } = C.readEnc(path.join(ROOT, C.ENC_FILE), pw);
    const files = {};
    for (const rel of C.DATA_FILES) {
      const rf = remote && remote.files[rel], m = mine[rel];
      files[rel] = rel === 'combine/records.js' || rel === 'csr/activities.js' ? (rf || m) : C.mergeData(rel, rf, m);
      if (!files[rel]) delete files[rel];
    }
    const out = C.makeBundle(files, remote);
    const enc = C.encryptBundle(out, pw, prev);
    if (prev && enc === prev) { log('변경 없음'); break; }
    C.buildWeb(ROOT, path.join(ROOT, 'docs'), enc, out);
    git('add', '-A');
    if (gitTry('diff', '--cached', '--quiet').status === 0) { log('변경 없음'); break; }
    git('commit', '-m', `cloud: 웹 요청 AI 기획안 ${new Date().toISOString().slice(0, 16)}`);
    if (gitTry('push', 'origin', 'HEAD:main').status === 0) { pushed = true; log('푸시 완료'); }
    else log(`푸시 충돌 — 재시도 ${i}`);
  }
  // 결과가 웹에 올라간 뒤 완료 알림 (웹 화면은 새 데이터를 받으면 초안을 AI 기획안으로 교체)
  for (const r of list.slice(0, 3)) if (r.ok) await relay.publish(url, { kind: 'status', reqId: r.reqId, state: pushed ? 'done' : 'failed:결과 저장 실패', by: 'cloud' });
})().catch(e => { log('오류: ' + e.message); process.exit(1); });
