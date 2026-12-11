/* BASEBALL COMBINE · Visitor Analytics (방문자 분석 대시보드)
   ─────────────────────────────────────────────
   데이터: 컴바인 웹사이트(https://spyder-baseball-combine.onrender.com) 방문 기록 구글 시트의 Apps Script 웹 앱
           → ?mode=stats&days=N&key=… 로 집계 결과만 받아 표시 (방문자 ID 등 개별 기록은 받지 않음)
   설정:   combine/visitors-config.js (이 PC·노트북 OneDrive 에만 있음 — 키가 들어 있어 클라우드·웹 버전에 올리지 않음)
   스크립트 원본: 컴바인 웹사이트 폴더 tools/visitor-sheet/Code.gs
   행동 분석(2026-12-11): 같은 시트 '이벤트 기록'(SHOP 상품 클릭·체류 시간·나의 기록 조회·검색·필터) 집계 = 응답의 events
   app.js 는 ROUTES.visitors 에서 CombineVisitors.view() 를 부르고, 데이터가 오면 onUpdate 로 다시 그린다. */
(() => {
  'use strict';
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = n => (typeof n === 'number' ? n.toLocaleString('ko-KR') : '-');
  const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
  const SITE = 'https://spyder-baseball-combine.onrender.com';
  const PERIODS = [[1, '오늘'], [7, '최근 7일'], [30, '최근 30일'], [90, '최근 90일']];
  const SCHOOLS = {
    convention: '컨벤션고', seongnam: '성남고', 'kyunggi-commercial': '경기상고', yushin: '유신고', incheon: '인천고', seoul: '서울고',
    whimoon: '휘문고', jeonju: '전주고', deoksu: '덕수고', busan: '부산고', gaesung: '개성고', kyungnam: '경남고', gangneung: '강릉고',
    yatap: '야탑고', daejeon: '대전고', choongam: '충암고', 'gwangju-first': '광주제일고', 'gwangju-dongsung': '광주동성고',
    sekwang: '세광고', daegu: '대구고', bugil: '북일고', 'masan-yongma': '마산용마고',
  };
  // 사이트 주소 → 메뉴 이름
  const SECTION = p => {
    if (p === '/' || p === '') return '홈';
    if (p.startsWith('/players/')) return '선수 상세';
    // 사이트에 없는 주소(/x, /설 같은 오타 접속)는 null → 집계·표에서 뺌
    return { '/schools': '참가 학교', '/records': '선수 기록', '/rankings': '실시간 순위', '/my': '나의 기록 보기', '/shop': 'SHOP', '/gallery': '갤러리', '/about': '측정 종목' }[p.replace(/\/+$/, '')] || null;
  };

  const cfg = () => window.COMBINE_VISITORS_CONFIG || null;
  const st = { days: 30, data: null, loading: false, error: '', at: 0, tried: null };
  let onUpdate = () => {};

  async function load(force) {
    const c = cfg();
    if (!c || !c.endpoint || !c.key || st.loading) return;
    // 같은 기간은 성공·실패와 관계없이 1분에 한 번만 요청 (실패 시 화면 갱신 → 재요청 무한 반복 방지)
    if (!force && st.tried === st.days && Date.now() - st.at < 60000) return;
    st.tried = st.days; st.at = Date.now();
    st.loading = true; st.error = ''; // 화면은 호출한 쪽(view 또는 버튼)이 그림
    try {
      const r = await fetch(`${c.endpoint}?mode=stats&days=${st.days}&key=${encodeURIComponent(c.key)}`, { redirect: 'follow' });
      const d = await r.json();
      if (d.error === 'unauthorized') throw new Error('조회 키가 맞지 않습니다. 시트의 Apps Script 를 새 코드로 바꿔 새 버전으로 배포했는지 확인하세요.');
      if (!d.ok && 'today' in d) throw new Error('방문자 기록 시트의 Apps Script 가 아직 이전 버전입니다. 새 코드를 붙여넣고 [배포 → 배포 관리 → 새 버전]으로 배포하면 바로 표시됩니다.');
      if (!d.ok) throw new Error(d.error || '집계 응답이 올바르지 않습니다.');
      st.data = d;
    } catch (e) {
      st.error = e.message || String(e);
    } finally {
      st.loading = false;
      onUpdate();
    }
  }

  /* ───── 작은 차트·표 ───── */
  const change = (cur, prev) => {
    if (!prev) return '<span class="va-chg">이전 기간 데이터 없음</span>';
    const d = Math.round(((cur - prev) / prev) * 100);
    return `<span class="va-chg ${d > 0 ? 'up' : d < 0 ? 'down' : ''}">이전 기간 대비 ${d > 0 ? '+' : ''}${d}%</span>`;
  };
  const kpi = (l, v, unit, sub) => `<div class="kpi glass"><div class="l">${l}</div><div class="v">${v}<small>${unit}</small></div><div class="s">${sub}</div></div>`;

  /* 꺾은선 그래프: 가로 눈금선 + 왼쪽 숫자, 점에 마우스를 올리면 그날(그 시간) 숫자 표시.
     선은 SVG(가로로 늘어나도 굵기 유지), 점·숫자·안내창은 HTML 로 겹쳐 그려 찌그러지지 않게 함 */
  // 눈금 4칸이 1·2·5·10·20·25·50… 단위로 떨어지게 (13·38 같은 애매한 숫자 방지)
  const niceMax = m => { const raw = Math.max(1, m) / 4; const p = 10 ** Math.floor(Math.log10(raw)); const step = [1, 2, 2.5, 5, 10].map(k => k * p).find(s => s >= raw && Number.isInteger(s)) || 10 * p; return step * 4; };
  function lineChart({ labels, tips, series, xTick, height = 200 }) {
    const n = labels.length;
    const top = niceMax(Math.max(1, ...series.flatMap(s => s.values)));
    const H = 100; // SVG 세로 좌표 (0~100)
    const x = i => ((i + 0.5) / n) * 1000;
    const y = v => H - (v / top) * H;
    const xp = i => ((i + 0.5) / n) * 100;
    const ticks = [0, 0.25, 0.5, 0.75, 1].map(f => Math.round(top * f));
    const path = vals => vals.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(2)}`).join('');
    const main = series[0];
    const area = `${path(main.values)}L${x(n - 1).toFixed(1)},${H}L${x(0).toFixed(1)},${H}Z`;
    const peak = main.values.indexOf(Math.max(...main.values));
    return `<div class="va-lc" style="--h:${height}px">
      <div class="va-lc-y">${ticks.map(t => `<span style="top:${(y(t) / H) * 100}%">${num(t)}</span>`).join('')}</div>
      <div class="va-lc-main">
        <div class="va-lc-plot">
          <svg viewBox="0 0 1000 ${H}" preserveAspectRatio="none" aria-hidden="true">
            ${ticks.map(t => `<line x1="0" x2="1000" y1="${y(t)}" y2="${y(t)}" class="grid"/>`).join('')}
            <path d="${area}" class="area"/>
            ${series.map((s, k) => `<path d="${path(s.values)}" class="ln ln${k}"/>`).join('')}
          </svg>
          ${series.map((s, k) => s.values.map((v, i) => v || k === 0 ? `<i class="dot d${k}" style="left:${xp(i)}%;top:${(y(v) / H) * 100}%"></i>` : '').join('')).join('')}
          ${main.values[peak] ? `<em class="va-lc-peak" style="left:${xp(peak)}%;top:${(y(main.values[peak]) / H) * 100}%">${num(main.values[peak])}</em>` : ''}
          ${labels.map((l, i) => `<div class="hit" style="left:${(i / n) * 100}%;width:${100 / n}%"><div class="tip ${i > n * 0.7 ? 'r' : ''}"><b>${esc(tips[i])}</b>${series.map((s, k) => `<span><i class="d${k}"></i>${s.name} ${num(s.values[i])}${s.unit}</span>`).join('')}</div></div>`).join('')}
        </div>
        <div class="va-lc-x">${labels.map((l, i) => (xTick(i) ? `<span style="left:${xp(i)}%">${esc(l)}</span>` : '')).join('')}</div>
      </div>
    </div>
    <div class="va-legend">${series.map((s, k) => `<span><i class="d${k}"></i>${s.name}</span>`).join('')}</div>`;
  }

  function trend(daily) {
    const n = daily.length;
    const step = n > 31 ? 7 : n > 10 ? 3 : 1;
    const md = d => `${+d.date.slice(5, 7)}.${+d.date.slice(8)}`;
    return lineChart({
      labels: daily.map(md),
      tips: daily.map(d => `${md(d)} (${'일월화수목금토'[new Date(d.date + 'T00:00:00').getDay()]})`),
      series: [
        { name: '페이지뷰', unit: '회', values: daily.map(d => d.pageviews) },
        { name: '방문자', unit: '명', values: daily.map(d => d.visitors) },
      ],
      xTick: i => (n - 1 - i) % step === 0,
      height: 220,
    });
  }

  function barList(items, { label = x => x.k, value = x => x.v, unit = '명', total } = {}) {
    if (!items.length) return '<div class="empty">데이터 없음</div>';
    const max = Math.max(1, ...items.map(value));
    return `<div class="va-bars">${items.map(x => `
      <div class="va-bar">
        <div class="va-bar-t"><span>${esc(label(x))}</span><b>${num(value(x))}${unit}${total ? ` <small class="muted">${pct(value(x), total)}%</small>` : ''}</b></div>
        <div class="bar"><i style="width:${Math.max(3, (value(x) / max) * 100)}%"></i></div>
      </div>`).join('')}</div>`;
  }

  function hoursChart(h) {
    const vals = Array.from({ length: 24 }, (_, i) => h[String(i).padStart(2, '0')] || 0);
    return lineChart({
      labels: vals.map((_, i) => `${i}시`),
      tips: vals.map((_, i) => `${i}시 ~ ${i + 1}시`),
      series: [{ name: '페이지뷰', unit: '회', values: vals }],
      xTick: i => i % 3 === 0,
      height: 170,
    });
  }

  // 유입 경로 이름 정리 — 예전 기록(직접·직접 방문·사이트 주소)도 새 이름으로 합침
  const SRC_HOSTS = [[/instagram\.com/, '인스타그램'], [/threads\./, '스레드'], [/facebook\.com|fb\.me/, '페이스북'], [/kakao/, '카카오톡'], [/search\.naver/, '네이버 검색'], [/naver\./, '네이버'], [/google\./, '구글 검색'], [/daum\.net/, '다음 검색'], [/youtube\.com|youtu\.be/, '유튜브'], [/band\.us/, '밴드'], [/spyder\.co\.kr/, '스파이더 온라인몰'], [/onrender\.com|localhost/, '주소 입력·북마크']];
  const sourceName = k => {
    if (!k || /^직접|알 수 없음/.test(k)) return '주소 입력·북마크';
    const h = SRC_HOSTS.find(([re]) => re.test(k));
    return h ? h[1] : k.replace(/^(www|m|l)\./, '').split('/')[0];
  };
  function bySource(refs) {
    const m = {};
    refs.forEach(r => { const k = sourceName(r.k); (m[k] = m[k] || { k, pv: 0, v: 0 }); m[k].pv += r.pv; m[k].v += r.v; });
    return Object.values(m).sort((a, b) => b.v - a.v || b.pv - a.pv);
  }

  // 같은 메뉴끼리 합치기 (선수 상세 여러 개 → 하나)
  function bySection(pages) {
    const m = {};
    pages.forEach(p => { const k = SECTION(p.k); if (!k) return; (m[k] = m[k] || { k, pv: 0, v: 0 }); m[k].pv += p.pv; m[k].v = Math.max(m[k].v, p.v); });
    return Object.values(m).sort((a, b) => b.pv - a.pv);
  }

  /* ───── 화면 ───── */
  function view() {
    const c = cfg();
    const toolbar = `<div class="toolbar">
      ${PERIODS.map(([d, l]) => `<button class="chip ${st.days === d ? 'on' : ''}" data-vact="days" data-v="${d}">${l}</button>`).join('')}
      <button class="btn btn-ghost btn-sm" data-vact="reload">${st.loading ? '불러오는 중…' : '새로고침'}</button>
    </div>`;
    if (!c || !c.endpoint || !c.key) {
      return `<div class="panel"><div class="empty" style="padding:36px">
        방문자 분석은 <b>PC·노트북의 워크스페이스(OneDrive 폴더)</b>에서만 볼 수 있습니다.<br>
        <span class="muted">조회 키가 들어 있는 설정 파일(combine/visitors-config.js)은 보안을 위해 웹(휴대폰) 버전에 올리지 않습니다.</span>
      </div></div>`;
    }
    load(false);
    const d = st.data;
    const head = `<div class="hero-g glass">
        <div>
          <div class="eyebrow">Visitor Analytics · 컴바인 웹사이트</div>
          <h2>${d ? `${PERIODS.find(p => p[0] === st.days)?.[1] || `최근 ${st.days}일`} 방문자 ${num(d.totals.visitors)}명 · 페이지뷰 ${num(d.totals.pageviews)}회` : st.error ? '방문자 데이터를 불러오지 못했습니다' : '방문자 데이터를 불러오는 중…'}</h2>
          <p class="muted">${d ? `집계 ${esc(new Date(d.generatedAt).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }))} ·방문 기록 구글 시트 실시간 집계${d.totals.firstLogDate ? ` · 기록 시작 ${esc(d.totals.firstLogDate)}` : ''}` : '구글 시트에서 실시간으로 집계합니다.'}</p>
        </div>
        <a class="btn" href="${SITE}" target="_blank" rel="noopener">웹사이트 열기 ↗</a>
      </div>`;
    if (!d) {
      return `${head}<div class="panel"><div class="panel-h"><h3>기간</h3>${toolbar}</div>
        <div class="empty">${st.error ? esc(st.error) : '잠시만 기다려 주세요.'}</div></div>`;
    }
    const t = d.totals;
    const sections = bySection(d.pages);

    return `${head}
      <div class="panel" style="padding:14px 18px"><div class="panel-h" style="margin:0"><h3>조회 기간</h3>${toolbar}</div>
        ${st.error ? `<p class="muted" style="margin-top:8px;color:var(--danger)">${esc(st.error)} (아래는 마지막으로 불러온 데이터)</p>` : ''}</div>

      <div class="grid g4">
        ${kpi('순방문자', num(t.visitors), '명', change(t.visitors, t.prevVisitors))}
        ${kpi('페이지뷰', num(t.pageviews), '회', `${change(t.pageviews, t.prevPageviews)} · 1인당 ${t.visitors ? (t.pageviews / t.visitors).toFixed(1) : '-'}회`)}
        ${kpi('신규 / 재방문', `${pct(t.newVisitors, t.visitors)}`, '% 신규', `신규 ${num(t.newVisitors)}명 · 재방문 ${num(t.returning)}명`)}
        ${kpi('SHOP 방문자', num(t.shopVisitors), '명', `SHOP 방문율 ${pct(t.shopVisitors, t.visitors)}% · 조회 ${num(t.shopPageviews)}회`)}
      </div>

      <div class="panel">
        <div class="panel-h"><h3>일별 방문 추이</h3><span class="muted" style="font-size:12px">그래프에 마우스를 올리면 날짜별 숫자</span></div>
        ${trend(d.daily)}
      </div>

      <div class="panel">
        <div class="panel-h"><h3>시간대별 방문</h3><span class="muted" style="font-size:12px">페이지뷰 · 한국 시간 · 그래프에 마우스를 올리면 숫자</span></div>
        ${hoursChart(d.hours)}
      </div>

      <div class="grid g2">
        <div class="panel">
          <div class="panel-h"><h3>메뉴별 조회</h3><span class="muted" style="font-size:12px">페이지뷰 기준</span></div>
          ${barList(sections, { value: x => x.pv, unit: '회', total: sections.reduce((s, x) => s + x.pv, 0) })}
        </div>
        <div class="panel">
          <div class="panel-h"><h3>유입 경로</h3><span class="muted" style="font-size:12px">어디서 링크를 눌러 들어왔는지 · 방문 1회 기준</span></div>
          ${(() => { const src = bySource(d.referrers); return barList(src, { value: x => x.pv, unit: '회', total: src.reduce((s, x) => s + x.pv, 0) }); })()}
          <p class="muted" style="font-size:11.5px;margin-top:14px;line-height:1.6">인스타그램 배포 링크: <b>${SITE}/?utm_source=instagram&amp;utm_medium=bio</b> (프로필) · <b>…&amp;utm_medium=story</b> (스토리) · <b>…&amp;utm_medium=post</b> (게시물) → '인스타그램 · 스토리'처럼 표시</p>
        </div>
      </div>

      <div class="grid g2">
        <div class="panel">
          <div class="panel-h"><h3>기기</h3></div>
          ${barList(d.devices, { value: x => x.v, unit: '명', total: t.visitors })}
        </div>
        <div class="panel">
          <div class="panel-h"><h3>브라우저 · 앱</h3></div>
          ${barList(d.browsers.slice(0, 6), { value: x => x.v, unit: '명', total: t.visitors })}
        </div>
      </div>

      ${behavior(d)}

      <div class="panel">
        <div class="panel-h"><h3>외부 분석 도구</h3><span class="muted" style="font-size:12px">히트맵·GA4 는 수집 중 — 각 도구 화면에서 확인</span></div>
        <div class="rows">
          ${[
            ['히트맵 · 세션 녹화 (어디를 누르고 어디까지 스크롤했는지)', 'Microsoft Clarity · 프로젝트 SPYDER COMBINE (2026-12-11 연결) — 상단 메뉴 열 지도 · 레코딩', 'https://clarity.microsoft.com/projects/view/zr68ac7ksw/dashboard', 'Clarity 열기'],
            ['유입 채널 · 캠페인 · 지역 상세', 'Google Analytics 4 · 측정 ID G-14QRMR8W8Y (2026-12-11 연결) — 보고서 · 실시간', 'https://analytics.google.com/', 'GA4 열기'],
            ['전용 쿠폰 사용 · 구매 전환 · 매출', '온라인몰 쿠폰·주문 데이터 연동 필요 (사이트 밖 온라인몰에서 일어나는 일)', '', '데이터 없음'],
          ].map(([a, b, href, l]) => `<div class="row"><div class="grow"><div class="t">${a}</div><div class="d">${b}</div></div>${href ? `<a class="btn btn-ghost btn-sm" href="${href}" target="_blank" rel="noopener">${l} ↗</a>` : `<span class="muted" style="font-size:12px">${l}</span>`}</div>`).join('')}
        </div>
      </div>`;
  }

  /* ───── 행동 분석 (시트 '이벤트 기록') ───── */
  const dur = s => { s = Math.round(s || 0); return s >= 60 ? `${Math.floor(s / 60)}분 ${s % 60}초` : `${s}초`; };
  const FILTER = { region: '지역', school: '학교', position: '포지션', sort: '정렬' };
  const SORT = { fastest: '빠른 기록순', slowest: '느린 기록순', name: '이름순', school: '학교순' };
  const REGION = { seoul: '서울', busan: '부산', daegu: '대구', incheon: '인천', gwangju: '광주', daejeon: '대전', ulsan: '울산', sejong: '세종', gyeonggi: '경기도', gangwon: '강원도', chungbuk: '충청북도', chungnam: '충청남도', jeonbuk: '전라북도', jeonnam: '전남', gyeongbuk: '경상북도', gyeongnam: '경상남도', jeju: '제주' };
  const filterLabel = f => `${FILTER[f.type] || f.type} · ${({ school: SCHOOLS, sort: SORT, region: REGION }[f.type] || {})[f.value] || f.value}`;

  function behavior(d) {
    const e = d.events;
    const t = d.totals;
    if (!e) return '';
    if (!e.firstDate) {
      return `<div class="panel"><div class="panel-h"><h3>행동 분석</h3><span class="badge">수집 대기</span></div>
        <div class="empty">SHOP 상품 클릭 · 체류 시간 · 나의 기록 조회 · 검색 기록이 아직 없습니다. 사이트 방문이 생기면 자동으로 쌓입니다.</div></div>`;
    }
    const lk = e.lookups || {};
    const lkAll = (lk.found || 0) + (lk.notfound || 0) + (lk.error || 0);
    // 페이지별 평균 체류 → 메뉴별로 합침
    const sec = {};
    e.dwellPages.forEach(p => { const k = SECTION(p.k); if (!k) return; (sec[k] = sec[k] || { k, sec: 0, pv: 0 }); sec[k].sec += p.sec; sec[k].pv += p.pv; });
    // 검색: 학교 선택(filter school) / 선수 이름 검색(filter player = '이름 · 학교') — 지역·포지션·정렬은 표시 안 함
    const pick = type => (e.filters || []).filter(f => f.type === type).map(f => ({ k: type === 'school' ? SCHOOLS[f.value] || f.value : f.value, n: f.n })).sort((a, b) => b.n - a.n).slice(0, 15);
    const schoolSearch = pick('school');
    const playerSearch = pick('player');
    const dwellRows =Object.values(sec).filter(x => x.pv).map(x => ({ ...x, avg: x.sec / x.pv })).sort((a, b) => b.pv - a.pv).slice(0, 8);
    return `
      <div class="panel" style="padding:14px 18px"><div class="panel-h" style="margin:0"><h3>행동 분석</h3>
        <span class="muted" style="font-size:12px">이벤트 기록 시작 ${esc(e.firstDate)} · 이름·아이디·검색어는 수집하지 않음</span></div></div>
      <div class="grid g4">
        ${kpi('온라인몰 이동', num(e.shopClicks), '회', `${change(e.shopClicks, e.prevShopClicks)} · ${num(e.shopClickers)}명`)}
        ${kpi('SHOP 클릭률', `${pct(e.shopClickers, t.shopVisitors)}`, '%', `SHOP 방문자 ${num(t.shopVisitors)}명 중 ${num(e.shopClickers)}명 상품 클릭`)}
        ${kpi('평균 체류 시간', dur(e.avgSession), '', `방문 1회 기준 · 페이지당 ${dur(t.pageviews ? e.dwellSeconds / t.pageviews : 0)}`)}
        ${kpi('나의 기록 조회', num(lkAll), '회', `성공 ${num(lk.found || 0)} · 실패 ${num(lk.notfound || 0)}${lk.error ? ` · 오류 ${num(lk.error)}` : ''} (성공률 ${pct(lk.found || 0, lkAll)}%)`)}
      </div>
      <div class="grid g2">
        <div class="panel">
          <div class="panel-h"><h3>상품별 클릭</h3><span class="muted" style="font-size:12px">누르면 온라인몰로 이동</span></div>
          ${barList(e.products, { label: x => x.label || x.id, value: x => x.clicks, unit: '회', total: e.shopClicks })}
        </div>
        <div class="panel">
          <div class="panel-h"><h3>메뉴별 평균 체류 시간</h3><span class="muted" style="font-size:12px">페이지뷰 1회당 · 화면을 보고 있던 시간만</span></div>
          ${dwellRows.length ? `<div class="va-bars">${dwellRows.map(x => `
            <div class="va-bar"><div class="va-bar-t"><span>${esc(x.k)}</span><b>${dur(x.avg)} <small class="muted">${num(x.pv)}회</small></b></div>
            <div class="bar"><i style="width:${Math.max(3, (x.avg / Math.max(...dwellRows.map(y => y.avg))) * 100)}%"></i></div></div>`).join('')}</div>` : '<div class="empty">데이터 없음</div>'}
        </div>
      </div>
      <div class="grid g2">
        <div class="panel">
          <div class="panel-h"><h3>학교 검색</h3><span class="muted" style="font-size:12px">선수 기록 탭 · 학교 선택</span></div>
          ${barList(schoolSearch, { label: x => x.k, value: x => x.n, unit: '회', total: schoolSearch.reduce((s, x) => s + x.n, 0) })}
        </div>
        <div class="panel">
          <div class="panel-h"><h3>선수 검색</h3><span class="muted" style="font-size:12px">이름 검색 ${num(e.searches)}회 · ${num(e.searchVisitors)}명</span></div>
          ${barList(playerSearch, { label: x => x.k, value: x => x.n, unit: '회', total: playerSearch.reduce((s, x) => s + x.n, 0) })}
          <p class="muted" style="font-size:11.5px;margin-top:14px">공개된 선수 이름과 맞는 검색만 표시 · 검색어 원문은 저장하지 않음 (12.11 이후 검색부터)</p>
        </div>
      </div>`;
  }

  // 기간·새로고침 버튼
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-vact]');
    if (!b) return;
    if (b.dataset.vact === 'days') { st.days = Number(b.dataset.v); load(true); onUpdate(); }
    if (b.dataset.vact === 'reload') { load(true); onUpdate(); }
  });

  // 화면 전용 스타일 (app.css 는 건드리지 않음)
  const css = document.createElement('style');
  css.textContent = `
    .va-chg{font-size:12px;color:var(--muted)} .va-chg.up{color:#1f8a4c} .va-chg.down{color:#c0392b}
    .va-lc{display:flex;gap:10px;margin-top:20px}
    .va-lc-y{position:relative;height:var(--h);font-size:11px;color:var(--muted);min-width:28px}
    .va-lc-y span{position:absolute;right:0;transform:translateY(-50%);line-height:1}
    .va-lc-main{flex:1;min-width:0}
    .va-lc-plot{position:relative;height:var(--h)}
    .va-lc-plot svg{position:absolute;inset:0;width:100%;height:100%;overflow:visible}
    .va-lc-plot .grid{stroke:#ececee;stroke-width:1;vector-effect:non-scaling-stroke}
    .va-lc-plot .area{fill:rgba(17,17,17,.06)}
    .va-lc-plot .ln{fill:none;stroke-width:2.5;stroke-linejoin:round;stroke-linecap:round;vector-effect:non-scaling-stroke}
    .va-lc-plot .ln0{stroke:#111} .va-lc-plot .ln1{stroke:#c0392b;stroke-dasharray:5 4}
    .va-lc-plot .dot{position:absolute;width:7px;height:7px;margin:-3.5px 0 0 -3.5px;border-radius:50%;background:#fff;border:2px solid #111;box-sizing:border-box;pointer-events:none}
    .va-lc-plot .dot.d1{border-color:#c0392b}
    .va-lc-peak{position:absolute;transform:translate(-50%,-150%);font-style:normal;font-size:11.5px;font-weight:700;color:#111;pointer-events:none;white-space:nowrap}
    .va-lc-plot .hit{position:absolute;top:0;bottom:0;cursor:default}
    .va-lc-plot .hit:hover{background:rgba(17,17,17,.045)}
    .va-lc-plot .tip{display:none;position:absolute;top:-6px;left:50%;transform:translate(-50%,-100%);background:#111;color:#fff;border-radius:8px;padding:8px 10px;font-size:12px;white-space:nowrap;z-index:5;box-shadow:0 6px 18px rgba(0,0,0,.18)}
    .va-lc-plot .tip.r{left:auto;right:50%;transform:translateY(-100%)}
    .va-lc-plot .tip b{display:block;margin-bottom:4px} .va-lc-plot .tip span{display:block;line-height:1.6}
    .va-lc-plot .tip i{display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:6px;background:#fff} .va-lc-plot .tip i.d1{background:#e5675a}
    .va-lc-plot .hit:hover .tip{display:block}
    .va-lc-x{position:relative;height:18px;margin-top:8px;font-size:11px;color:var(--muted)} .va-lc-x span{position:absolute;transform:translateX(-50%);white-space:nowrap}
    .va-legend{display:flex;gap:16px;margin-top:12px;font-size:12px;color:var(--ink-2)} .va-legend i{display:inline-block;width:14px;height:3px;border-radius:2px;margin-right:6px;vertical-align:3px;background:#111}
    .va-legend i.d1{background:repeating-linear-gradient(90deg,#c0392b 0 5px,transparent 5px 8px)}
    .va-bars{display:flex;flex-direction:column;gap:12px}
    .va-bar-t{display:flex;justify-content:space-between;gap:12px;font-size:13.5px;margin-bottom:5px} .va-bar-t span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  `;
  document.head.appendChild(css);

  window.CombineVisitors = { view, onUpdate: cb => { onUpdate = cb; } };
})();
