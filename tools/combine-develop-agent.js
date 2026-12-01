/*
  BASEBALL COMBINE 리서치 → AI 기획안 작성 (요청 1건 처리)
  - 웹페이지 Research 의 "기획안으로 발전" / Proposal 의 "AI로 작성" 버튼
    → local-server.js 가 tools/state/combine-develop/<요청id>.json 으로 대기열에 넣음
    → 담당 기기의 sync-records(--watch) 가 <요청id>.working 으로 바꾸고 이 파일 실행
  - 결과는 combine/proposals.js marketing 에 fromRequest=<요청id> 로 추가 → 웹페이지가 초안을 AI 기획안으로 교체
  수동 실행: node tools/combine-develop-agent.js <요청id>
  로그: tools/logs/combine-develop.log
*/
const fs = require('fs');
const path = require('path');
const { ROOT, logger, runClaude, readDataFile, writeDataFile, extractJson, today } = require('./claude-runner');
const { DECK_SCHEMA, DECK_RULES, cleanDeck } = require('./deck-spec');
const { recordsSummary } = require('./combine-data');

const OUT = path.join(ROOT, 'combine', 'proposals.js');
const QUEUE = path.join(__dirname, 'state', 'combine-develop');
const log = logger('combine-develop');
const reqId = String(process.argv[2] || '').replace(/[^\w-]/g, '');
const WORK = path.join(QUEUE, `${reqId}.working`);

const fail = msg => {
  log(`[${reqId}] 실패: ${msg}`);
  try { fs.writeFileSync(path.join(QUEUE, `${reqId}.failed`), JSON.stringify({ error: msg, at: new Date().toISOString() })); } catch {}
  try { fs.unlinkSync(WORK); } catch {}
  process.exit(1);
};

const caseText = r => [
  `- id: ${r.id}`, `- 분류: ${r.category || '-'}`, `- 제목: ${r.title || '-'}`,
  `- 출처: ${r.source || '-'}${r.url ? ` · ${r.url}` : ''}`, `- 요약: ${r.summary || '-'}`,
  r.insight ? `- 인사이트: ${r.insight}` : '', r.apply ? `- 리서치 단계의 컴바인 적용 아이디어: ${r.apply}` : '',
].filter(Boolean).join('\n');

const s = (v, n = 2000) => String(v ?? '').slice(0, n);
const arr = v => (Array.isArray(v) ? v : []);
const prio = v => (['높음', '중간', '낮음'].includes(v) ? v : '중간');

function buildPrompt(req) {
  const cases = (req.research || []).slice(0, 5);
  const d = req.draft || {};
  const draft = Object.entries({ 제목: d.title, 배경: d.background, 목표: d.goal, 타깃: d.target, 전략: d.strategy, '실행 방안': (d.actions || []).join(' / ') })
    .filter(([, v]) => v && String(v).trim()).map(([k, v]) => `- ${k}: ${v}`).join('\n');
  const recent = readDataFile(OUT, { marketing: [] }).marketing.slice(0, 40).map(p => `- ${p.title}`).join('\n');
  return `당신은 SPYDER Korea 스포츠마케팅팀의 마케팅 기획 담당입니다. 오늘은 ${today()}입니다.

[프로젝트] SPYDER 베이스볼 컴바인 — SPYDER가 고교 야구부를 직접 방문해 5m·27m·55m 직선주루, 홈→1루·2루 주루, 악력을 측정하고
랭킹을 공개하는 프로그램. 측정 참여 학교에는 SPYDER 의류·용품을 증정. 목표는 SPYDER 브랜드의 야구 비전 확대와 야구 카테고리 매출 증대.
SPYDER는 한화 이글스 유니폼 파트너이며 류현진 200승 기념 컬렉션 등 야구 라인을 운영 중.

담당자가 아래 리서치 자료를 "기획안으로 발전"시켜 달라고 요청했습니다. 이 사례를 깊게 파고들어 바로 내부 보고에 쓸 수 있는 완성도의 MARKETING 기획안 1건을 작성하세요.

[근거 리서치]
${cases.map(caseText).join('\n\n') || '- 없음 (아래 초안을 바탕으로 작성)'}
${draft ? `\n[담당자 초안 — 방향을 존중하되 빈 항목을 채우고 구체화]\n${draft}\n` : ''}
[현재 컴바인 데이터 — KPI 예상치 산출 근거로 활용]
${recordsSummary()}

[최근 이미 제안된 기획안 제목 — 그대로 겹치지 않게]
${recent || '- 없음'}

[작성 지침]
1) 원문 링크가 있으면 WebFetch로 한 번 읽어 사례의 구조(운영 방식·파트너·성과)를 확인하고 반영하세요. 읽을 수 없으면 위 요약만 사용하세요.
2) 사례의 핵심 메커니즘을 베이스볼 컴바인(고교 야구부 방문 측정·랭킹 공개·물품 증정)에 맞게 재설계하세요.
3) 세부 실행 방안(actions)은 5~8개, 준비 → 실행 → 사후 순서로 실행 주체와 시점이 드러나게.
4) 예산(budget) 3개 이상(근거 없는 금액은 "설정 필요" 또는 "협의"), KPI(kpis) 3~4개는 KPI 산출 규칙대로 예상 수치로.
5) 모든 문구는 한국어, SPYDER 톤. 선수는 고교생이므로 학교·학생 동의를 전제로. 리서치 id(r-...)는 "research" 배열에만 넣고 본문에는 매체명·사례명으로.
   research 배열에는 근거 리서치 id(${cases.map(r => r.id).join(', ') || '없음'})를 넣으세요.
6) PPT 원고 "deck" 을 함께 작성하세요. (cover.title 은 기획안 제목을 22자 이내로 압축)

${DECK_RULES}

[출력 형식] 설명 없이 JSON 객체 하나만 출력:
{
  "title": "기획안 제목", "priority": "높음|중간|낮음",
  "background": "배경 및 목적", "goal": "마케팅 목표", "target": "타깃",
  "strategy": "핵심 전략", "actions": ["실행 방안", "..."],
  "budget": [{"item": "항목", "cost": "금액 또는 협의"}],
  "effect": "기대 효과", "kpis": [{"name": "지표", "target": "예상 수치 (산출 근거)"}],
  "research": ["근거 리서치 id"],
  ${DECK_SCHEMA.replace(/\n/g, '\n  ')}
}`;
}

(async () => {
  if (!reqId || !fs.existsSync(WORK)) { log(`[${reqId}] 요청 파일 없음`); process.exit(1); }
  let req;
  try { req = JSON.parse(fs.readFileSync(WORK, 'utf8')); } catch (e) { fail('요청 파일 읽기 실패'); }
  log(`[${reqId}] 작성 시작 — ${(req.research && req.research[0] && req.research[0].title) || (req.draft && req.draft.title) || ''}`);

  let text;
  try { text = await runClaude(buildPrompt(req), ['WebFetch'], 15); }
  catch (e) { fail(e.message); }
  const p = extractJson(text, '{', '}');
  if (!p || !p.title) fail('JSON 파싱 불가');

  const rids = (req.research || []).map(r => String(r.id || '')).filter(Boolean);
  const item = {
    id: `pm-d${Date.now().toString(36)}`, type: 'marketing', status: '검토', created: new Date().toISOString(), updated: today(),
    ai: true, origin: 'develop', fromRequest: reqId, replaces: String(req.replaces || '').slice(0, 60),
    title: s(p.title, 200), priority: prio(p.priority), background: s(p.background), goal: s(p.goal), target: s(p.target),
    strategy: s(p.strategy), actions: arr(p.actions).map(x => s(x, 500)),
    budget: arr(p.budget).map(b => ({ item: s(b && b.item, 100), cost: s(b && b.cost, 100) })),
    effect: s(p.effect), kpis: arr(p.kpis).map(k => ({ name: s(k && k.name, 100), target: s(k && k.target, 120) })),
    research: [...new Set([...rids, ...arr(p.research).map(x => s(x, 60))])], deck: cleanDeck(p.deck),
  };
  // 쓰기 직전 다시 읽어 병합 (매시간 에이전트와 동시에 써도 보존)
  const data = readDataFile(OUT, { updatedAt: '', marketing: [], sns: [] });
  data.marketing = [item, ...data.marketing].slice(0, 1000);
  data.updatedAt = new Date().toISOString();
  writeDataFile(OUT, 'COMBINE_PROPOSALS', data, 'AI 제안 — tools/proposal-agent.js 가 매시간 MARKETING·SNS 제안을 추가합니다.');
  try { fs.unlinkSync(WORK); } catch {}
  log(`[${reqId}] 완료: "${item.title}"`);
})();
