/*
  AI 제안 자동 생성 (매시간, 리서치 직후 실행)
  - 최신 리서치 자료 + 엑셀 측정 기록을 바탕으로
    MARKETING 제안 3건 이상, SNS 콘텐츠 제안 3건 이상을 생성해 combine/proposals.js 에 추가
  수동 실행: node tools/proposal-agent.js
*/
const fs = require('fs');
const path = require('path');
const { ROOT, logger, runClaude, readDataFile, writeDataFile, extractJson, today } = require('./claude-runner');
const { DECK_SCHEMA, DECK_RULES, cleanDeck, cleanKpis } = require('./deck-spec');
const { recordsSummary } = require('./combine-data');
const feedback = require('./feedback');

const OUT = path.join(ROOT, 'combine', 'proposals.js');
const log = logger('proposal');
const MAX_PER_TYPE = 1000;

/* 사용자 평가(★ 중요·제거) → 프롬프트 */
function feedbackBlock(fb) {
  const mk = p => `- ${p.title}${p.strategy ? ` — 전략: ${String(p.strategy).slice(0, 220)}` : ''}${p.actions && p.actions.length ? ` / 실행: ${p.actions.slice(0, 3).join('; ').slice(0, 260)}` : ''}`;
  const sn = p => `- ${p.title}${p.format ? ` (${p.channel || ''} ${p.format})` : ''}${p.topic ? ` — ${String(p.topic).slice(0, 220)}` : ''}`;
  const t = p => `- ${p.title}`;
  const L = (arr, f, n) => arr.slice(0, n).map(f).join('\n');
  const parts = [];
  if (fb.marketing.liked.length) parts.push(`[★ 사용자가 '중요' 표시한 MARKETING 제안 — 공통점(주제·실행 방식·규모·톤)을 분석해 이 방향으로 더 깊고 다양하게]\n${L(fb.marketing.liked, mk, 8)}`);
  if (fb.sns.liked.length) parts.push(`[★ 사용자가 '중요' 표시한 SNS 제안 — 포맷·주제·문구 스타일을 이어받기]\n${L(fb.sns.liked, sn, 8)}`);
  if (fb.research.liked.length) parts.push(`[★ 사용자가 '중요' 표시한 리서치 사례 — 이 사례들을 우선 근거로]\n${L(fb.research.liked, t, 10)}`);
  const removed = [...fb.marketing.removed, ...fb.sns.removed];
  if (removed.length) parts.push(`[✕ 사용자가 '제거'한 제안 — 왜 마음에 들지 않았는지 공통점(주제·실행 방식·규모·현실성·톤)을 분석해, 그 요소를 가진 제안은 다시 내지 말 것]\n${L(removed, p => (p.format ? sn(p) : mk(p)), 12)}${removed.length > 12 ? '\n' + L(removed.slice(12), t, 30) : ''}`);
  if (fb.research.removed.length) parts.push(`[✕ 사용자가 제거한 리서치 — 근거로 쓰지 말 것]\n${L(fb.research.removed, t, 15)}`);
  return parts.join('\n\n');
}

function buildPrompt(data, fb) {
  const all = readDataFile(path.join(ROOT, 'combine', 'research.js'), { items: [] }).items.filter(r => !fb.removedIds.has(r.id));
  const research = [...all.filter(r => fb.likedIds.has(r.id)), ...all.filter(r => !fb.likedIds.has(r.id))].slice(0, 24);
  const cur = p => !data.resetAt || (p.created || '') >= data.resetAt || fb.likedIds.has(p.id);
  const recentTitles = [...data.marketing.filter(cur).slice(0, 40), ...data.sns.filter(cur).slice(0, 40)].map(p => `- [${p.type}] ${p.title}`).join('\n');
  let bench = '';
  try { bench = fs.readFileSync(path.join(__dirname, 'combine-benchmark.md'), 'utf8'); } catch {}
  const fbText = feedbackBlock(fb);
  return `당신은 SPYDER Korea 스포츠마케팅팀의 마케팅·SNS 기획 담당입니다. 오늘은 ${today()}입니다.

[프로젝트] SPYDER 베이스볼 컴바인 — SPYDER가 고교 야구부를 직접 방문해 5m·27m·55m 직선주루, 홈→1루·2루 주루, 악력을 측정하고
랭킹을 공개하는 프로그램. 측정 참여 학교에는 SPYDER 의류·용품을 증정. 목표는 SPYDER 브랜드의 야구 비전 확대와 야구 카테고리 매출 증대.
SPYDER는 한화 이글스 유니폼 파트너이며 류현진 200승 기념 컬렉션 등 야구 라인을 운영 중.

[현재 컴바인 데이터]
${recordsSummary()}

[현장 벤치마크 — 컴바인을 함께 측정하는 위원의 인스타그램 운영 분석. 제안의 출발점으로 삼을 것]
${bench || '- 없음'}

${fbText ? `[사용자 평가 — 가장 중요한 기준. 지금까지의 제안은 "적용하고 싶은 게 없다"는 평가를 받았으므로, 아래 평가와 벤치마크를 우선한다]\n${fbText}\n` : `[사용자 평가] 아직 표시 없음. 지금까지의 일반론적 제안은 "적용하고 싶은 게 없다"는 평가를 받았다 — 위 벤치마크처럼 현장에서 바로 실행 가능한 구체적 제안으로 바꿀 것.\n`}
[최신 리서치 자료 (id · 제목 · 적용 방안)]
${research.map(r => `- ${r.id} · ${r.title} · ${r.apply}`).join('\n')}

[최근 이미 제안한 항목 — 중복 금지, 다른 각도로]
${recentTitles || '- 없음'}

[요청]
1) MARKETING 제안 3~4건: 실제 실행 가능한 마케팅·프로모션·매출 증대 기획. 위 리서치와 데이터를 근거로.
2) SNS 콘텐츠 제안 3~4건: SPYDER 공식 SNS(인스타그램·유튜브 쇼츠 등)에 올릴 콘텐츠.
   주제, 실제 게시물에 들어갈 텍스트(장별/씬별 문구, 캡션, 해시태그), 디자인 방향성을 구체적으로.
   측정 데이터(실명 기록)를 활용할 수 있으며, 선수는 고교생이므로 학교·학생 동의를 전제로 하고 비하·비교 표현은 피하세요.
3) 모든 문구는 한국어, SPYDER 톤(프리미엄·스포티·절제된 모노크롬 감성).
   일반론(브랜드 인지도 제고, 인플루언서 협업 등 막연한 표현) 금지. 누가·언제·어떤 형식으로·무엇을 하는지, 실제 문구 예시까지 구체적으로.
   벤치마크의 실제 운영(학교 회차 릴스+캐러셀, 5개교마다 중간 집계, 댓글 이벤트, 60야드·MLB 기준 비교, 위원 콜라보)을 SPYDER 매출·브랜드로 연결하는 제안을 우선.
4) KPI 는 아래 KPI 산출 규칙대로 데이터 기반 예상 수치로 쓰세요("설정 필요" 금지). 근거 없는 금액·날짜는 만들지 말고, 사실이 아닌 내용을 사실처럼 쓰지 마세요.
5) 리서치 id(r-...)는 "research" 배열에만 넣고, 본문 텍스트에는 쓰지 마세요. 내부 파일명(records.js 등)·시스템 용어도 본문에 쓰지 말고 "컴바인 측정 기록"처럼 쓰세요. 근거를 언급할 때는 매체명·사례명으로 쓰세요.
6) MARKETING 제안마다 PPT 원고 "deck" 을 함께 작성하세요. (cover.title 은 기획안 제목을 22자 이내로 압축, SNS 제안에는 deck 없음)

${DECK_RULES}

[출력 형식] 설명 없이 JSON 객체 하나만 출력:
{
 "preference": "사용자 평가에서 파악한 선호(★ 공통점)와 기피(제거 공통점), 벤치마크를 바탕으로 이번 제안을 어떻게 바꿨는지 2~4문장",
 "marketing": [{
   "title": "기획안 제목", "priority": "높음|중간|낮음",
   "background": "배경 및 목적", "goal": "마케팅 목표", "target": "타깃",
   "strategy": "핵심 전략", "actions": ["실행 방안", "..."],
   "budget": [{"item": "항목", "cost": "금액 또는 협의"}],
   "effect": "기대 효과", "kpis": [{"name": "지표", "target": "목표"}],
   "research": ["근거 리서치 id"],
   ${DECK_SCHEMA.replace(/\n/g, '\n   ')}
 }],
 "sns": [{
   "title": "콘텐츠 제목", "priority": "높음|중간|낮음",
   "channel": "인스타그램|유튜브 쇼츠|틱톡|인스타그램 스토리",
   "format": "카드뉴스|릴스|쇼츠|스토리|단일 이미지",
   "topic": "주제 설명", "goal": "콘텐츠 목적", "target": "타깃",
   "timing": "게시 시점",
   "slides": [{"heading": "장/씬 제목 또는 큰 문구", "body": "내부 텍스트 또는 장면 설명"}],
   "caption": "게시물 본문 캡션", "hashtags": ["#SPYDER", "..."],
   "design": {"concept": "콘셉트", "layout": "레이아웃", "color": "컬러", "typography": "타이포", "visual": "사진·영상·그래픽 연출"},
   "dataPoints": ["활용한 데이터"],
   "research": ["근거 리서치 id"]
 }]
}`;
}

const s = (v, n = 2000) => String(v ?? '').slice(0, n);
const arr = v => (Array.isArray(v) ? v : []);
const prio = v => (['높음', '중간', '낮음'].includes(v) ? v : '중간');

(async () => {
  const data = readDataFile(OUT, { updatedAt: '', marketing: [], sns: [] });
  const fb = feedback.collect();
  const nLiked = fb.likedIds.size, nRemoved = fb.removedIds.size;
  // --reset: 지금까지의 AI 제안을 '이전 제안'으로 돌리고 새로 시작 (★ 표시한 제안은 유지)
  const reset = process.argv.includes('--reset') ? new Date().toISOString() : '';
  log(`제안 생성 시작 (MARKETING ${data.marketing.length} / SNS ${data.sns.length}, 중요 ${nLiked} · 제거 ${nRemoved}${reset ? ', 초기화' : ''})`);
  let text;
  try { text = await runClaude(buildPrompt(reset ? { ...data, resetAt: reset } : data, fb), [], 20); }
  catch (e) { log('실패: ' + e.message); process.exit(1); }
  const out = extractJson(text);
  if (!out) { log('실패: JSON 파싱 불가'); process.exit(1); }

  const now = new Date().toISOString(), date = today();
  const stamp = Date.now().toString(36);
  const titles = new Set([...data.marketing, ...data.sns].map(p => p.title));
  const mk = arr(out.marketing).filter(p => p && p.title && !titles.has(p.title)).map((p, i) => ({
    id: `pm-${stamp}${i}`, type: 'marketing', status: '신규 제안', created: now, updated: date, ai: true,
    title: s(p.title, 200), priority: prio(p.priority), background: s(p.background), goal: s(p.goal), target: s(p.target),
    strategy: s(p.strategy), actions: arr(p.actions).map(x => s(x, 500)),
    budget: arr(p.budget).map(b => ({ item: s(b.item, 100), cost: s(b.cost, 100) })),
    effect: s(p.effect), kpis: arr(p.kpis).map(k => ({ name: s(k.name, 100), target: s(k.target, 100) })),
    research: arr(p.research).map(x => s(x, 60)), deck: cleanDeck(p.deck),
  }));
  const sn =arr(out.sns).filter(p => p && p.title && !titles.has(p.title)).map((p, i) => ({
    id: `ps-${stamp}${i}`, type: 'sns', status: '신규 제안', created: now, updated: date, ai: true,
    title: s(p.title, 200), priority: prio(p.priority), channel: s(p.channel, 40), format: s(p.format, 40),
    topic: s(p.topic), goal: s(p.goal), target: s(p.target), timing: s(p.timing, 200),
    slides: arr(p.slides).map(x => ({ heading: s(x && x.heading, 200), body: s(x && x.body, 600) })),
    caption: s(p.caption, 2200), hashtags: arr(p.hashtags).map(h => s(h, 50)),
    design: Object.fromEntries(['concept', 'layout', 'color', 'typography', 'visual'].map(k => [k, s(p.design && p.design[k], 400)])),
    dataPoints: arr(p.dataPoints).map(x => s(x, 200)), research: arr(p.research).map(x => s(x, 60)),
  }));

  const fresh = readDataFile(OUT, data);   // AI 실행 중 다른 에이전트(기획안으로 발전·원고 보충)가 쓴 내용 보존
  fresh.marketing = [...mk, ...(fresh.marketing || [])].slice(0, MAX_PER_TYPE);
  fresh.sns = [...sn, ...(fresh.sns || [])].slice(0, MAX_PER_TYPE);
  fresh.updatedAt = now;
  if (reset) fresh.resetAt = reset;
  if (out.preference) fresh.preference = { text: s(out.preference, 600), at: now, liked: nLiked, removed: nRemoved };
  writeDataFile(OUT, 'COMBINE_PROPOSALS', fresh,'AI 제안 — tools/proposal-agent.js 가 매시간 MARKETING·SNS 제안을 추가합니다.');
  log(`완료: MARKETING ${mk.length}건, SNS ${sn.length}건 추가`);
})();
