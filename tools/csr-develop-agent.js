/*
  CSR 사례 → AI 기획안 작성 (요청 1건 처리)
  - 웹페이지 CSR Research 의 "기획안으로 발전" / Proposal 의 "AI로 작성" 버튼
    → local-server.js 가 tools/state/csr-develop/<요청id>.json 으로 대기열에 넣음
    → 담당 기기의 sync-records(--watch) 가 <요청id>.working 으로 바꾸고 이 파일 실행
  - 결과는 csr/proposals.js 에 fromRequest=<요청id> 로 추가 → 웹페이지가 초안을 AI 기획안으로 교체
  수동 실행: node tools/csr-develop-agent.js <요청id>
  로그: tools/logs/csr-develop.log
*/
const fs = require('fs');
const path = require('path');
const { logger, runClaude, extractJson, today } = require('./claude-runner');
const { incheon, PROPOSAL_SCHEMA, DECK_RULES, normalize, readProposals, addProposals } = require('./csr-common');

const QUEUE = path.join(__dirname, 'state', 'csr-develop');
const log = logger('csr-develop');
const reqId = String(process.argv[2] || '').replace(/[^\w-]/g, '');
const WORK = path.join(QUEUE, `${reqId}.working`);

const fail = msg => {
  log(`[${reqId}] 실패: ${msg}`);
  try { fs.writeFileSync(path.join(QUEUE, `${reqId}.failed`), JSON.stringify({ error: msg, at: new Date().toISOString() })); } catch {}
  try { fs.unlinkSync(WORK); } catch {}
  process.exit(1);
};

const caseText = r => [
  `- id: ${r.id}`,
  `- 기관: ${r.org || '-'} (${r.region || '국내'} · ${r.category || '-'})`,
  `- 제목: ${r.title || '-'}`,
  `- 출처: ${r.source || '-'}${r.url ? ` · ${r.url}` : ''}`,
  `- 요약: ${r.summary || '-'}`,
  r.result ? `- 성과: ${r.result}` : '',
  r.insight ? `- 인사이트: ${r.insight}` : '',
  r.apply ? `- 리서치 단계의 인천 적용 아이디어: ${r.apply}` : '',
  r.revenueLink ? `- 매출 연결 포인트: ${r.revenueLink}` : '',
].filter(Boolean).join('\n');

function buildPrompt(req) {
  const cases = (req.research || []).slice(0, 5);
  const d = req.draft || {};
  const draft = Object.entries({ 제목: d.title, 배경: d.background, 목표: d.goal, 타깃: d.target, 전략: d.strategy, '매출 연결': d.revenueModel, '실행 방안': (d.actions || []).join(' / ') })
    .filter(([, v]) => v && String(v).trim()).map(([k, v]) => `- ${k}: ${v}`).join('\n');
  const recent = readProposals().items.slice(0, 40).map(p => `- ${p.title}`).join('\n');
  return `당신은 인천유나이티드(K리그1 시민구단, 홈구장 인천축구전용경기장) 마케팅팀의 CSR 기획 담당입니다. 오늘은 ${today()}입니다.

[업무 목적]
타 기관의 CSR 사례를 인천유나이티드에 접목하여, CSR을 통한 구단 매출 증대(관중·티켓, MD, 스폰서십, 멤버십)를 달성합니다.
담당자가 아래 사례를 "기획안으로 발전"시켜 달라고 요청했습니다. 이 사례 하나를 깊게 파고들어 바로 내부 보고에 쓸 수 있는 완성도의 기획안 1건을 작성하세요.

[근거 사례]
${cases.map(caseText).join('\n\n') || '- 없음 (아래 초안을 바탕으로 작성)'}
${draft ? `\n[담당자 초안 — 방향을 존중하되 빈 항목을 채우고 구체화]\n${draft}\n` : ''}
[인천유나이티드 2026 CSR·마케팅 활동 현황 (id · 영역 · 활동 · 성과)]
${incheon()}

[최근 이미 제안된 기획안 제목 — 그대로 겹치지 않게]
${recent || '- 없음'}

[작성 지침]
1) 원문 링크가 있으면 WebFetch로 한 번 읽어 사례의 구조(참여 방식·파트너·성과)를 확인하고 반영하세요. 읽을 수 없으면 위 요약만 사용하세요.
2) 사례의 핵심 메커니즘을 인천유나이티드 상황(시민구단, 인천 지역, 기존 2026 활동)에 맞게 재설계하고, 연계할 기존 인천 활동(id)이 있으면 연결하세요.
3) 매출 연결 구조(revenueModel)는 구체적으로: 누가 → 어떤 경험 → 어떤 구매(티켓·MD·스폰서·멤버십)로 이어지는지 단계별로.
4) 세부 실행 방안(actions)은 6~10개, 준비 → 실행 → 사후 순서로 실행 주체와 시점이 드러나게.
5) 예산(budget)·KPI(kpis)는 3개 이상. KPI 는 아래 KPI 산출 규칙대로 예상 수치로("설정 필요" 금지), 근거 없는 금액은 "설정 필요" 또는 "협의". 사실이 아닌 내용을 사실처럼 쓰지 마세요.
6) 모든 문구는 한국어. 사례 id(c-.../cm...)와 활동 id(a..)는 "research"·"linked" 배열에만 넣고 본문에는 기관명·사례명으로 쓰세요.
   research 배열에는 근거 사례 id(${cases.map(r => r.id).join(', ') || '없음'})를 넣으세요.
7) PPT 원고 "deck" 을 함께 작성하세요. (cover.title 은 기획안 제목을 22자 이내로 압축)

${DECK_RULES}

[출력 형식] 설명 없이 JSON 객체 하나만 출력:
${PROPOSAL_SCHEMA}`;
}

(async () => {
  if (!reqId || !fs.existsSync(WORK)) { log(`[${reqId}] 요청 파일 없음`); process.exit(1); }
  let req;
  try { req = JSON.parse(fs.readFileSync(WORK, 'utf8')); } catch (e) { fail('요청 파일 읽기 실패'); }
  const label = (req.research && req.research[0] && (req.research[0].org || req.research[0].title)) || (req.draft && req.draft.title) || '';
  log(`[${reqId}] 작성 시작 — ${label}`);

  let text, p = null;
  for (let attempt = 1; attempt <= 2 && !(p && p.title); attempt++) {   // 응답 형식이 어긋나면 한 번 더 작성
    try { text = await runClaude(buildPrompt(req), ['WebFetch'], 12); }
    catch (e) { fail(e.message); }
    p = extractJson(text, '{', '}');
    if (!(p && p.title) && attempt === 1) log(`[${reqId}] 응답 형식 오류 — 다시 작성`);
  }
  if (!p || !p.title) { log(`[${reqId}] 응답 앞부분: ${String(text || '').replace(/\s+/g, ' ').slice(0, 400)}`); fail('JSON 파싱 불가'); }

  const rids = (req.research || []).map(r => String(r.id || '')).filter(Boolean);
  const item = normalize(p, {
    id: `cp-d${Date.now().toString(36)}`, status: '검토', created: new Date().toISOString(), updated: today(),
    ai: true, origin: 'develop', fromRequest: reqId, replaces: String(req.replaces || '').slice(0, 60),
  });
  item.research = [...new Set([...rids, ...item.research])];
  const total = addProposals([item]);
  try { fs.unlinkSync(WORK); } catch {}
  log(`[${reqId}] 완료: "${item.title}" (총 ${total}건)`);
})();
