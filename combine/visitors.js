/* BASEBALL COMBINE · Visitor Analytics (방문자 분석 대시보드)
   ─────────────────────────────────────────────
   데이터: 컴바인 웹사이트(https://spyder-baseball-combine.onrender.com) 방문 기록 구글 시트의 Apps Script 웹 앱
           → ?mode=stats&days=N&key=… 로 집계 결과만 받아 표시 (방문자 ID 등 개별 기록은 받지 않음)
   설정:   combine/visitors-config.js (이 PC·노트북 OneDrive 에만 있음 — 키가 들어 있어 클라우드·웹 버전에 올리지 않음)
   스크립트 원본: 컴바인 웹사이트 폴더 tools/visitor-sheet/Code.gs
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
    return { '/schools': '참가 학교', '/records': '선수 기록', '/rankings': '실시간 순위', '/my': '나의 기록 보기', '/shop': 'SHOP' }[p] || p;
  };
  const schoolOfPlayer = p => { const id = p.replace('/players/', '').replace(/-\d+$/, ''); return SCHOOLS[decodeURIComponent(id)] || id; };

  const cfg = () => window.COMBINE_VISITORS_CONFIG || null;
  const st = { days: 30, data: null, loading: false, error: '', at: 0 };
  let onUpdate = () => {};

  async function load(force) {
    const c = cfg();
    if (!c || !c.endpoint || !c.key || st.loading) return;
    if (!force && st.data && st.data.days === st.days && Date.now() - st.at < 60000) return;
    st.loading = true; st.error = ''; // 화면은 호출한 쪽(view 또는 버튼)이 그림
    try {
      const r = await fetch(`${c.endpoint}?mode=stats&days=${st.days}&key=${encodeURIComponent(c.key)}`, { redirect: 'follow' });
      const d = await r.json();
      if (d.error === 'unauthorized') throw new Error('조회 키가 맞지 않습니다. 시트의 Apps Script 를 새 코드로 바꿔 새 버전으로 배포했는지 확인하세요.');
      if (!d.ok && 'today' in d) throw new Error('방문자 기록 시트의 Apps Script 가 아직 이전 버전입니다. 새 코드를 붙여넣고 [배포 → 배포 관리 → 새 버전]으로 배포하면 바로 표시됩니다.');
      if (!d.ok) throw new Error(d.error || '집계 응답이 올바르지 않습니다.');
      st.data = d; st.at = Date.now();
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

  function trend(daily) {
    const max = Math.max(1, ...daily.map(d => d.pageviews));
    const W = 100 / daily.length;
    const step = daily.length > 31 ? 7 : daily.length > 10 ? 3 : 1;
    return `<div class="va-trend">
      <svg viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true">
        ${daily.map((d, i) => `<rect x="${i * W + W * 0.18}" y="${40 - (d.pageviews / max) * 38}" width="${W * 0.64}" height="${(d.pageviews / max) * 38}" class="pv"><title>${d.date} 페이지뷰 ${d.pageviews}</title></rect>
          <rect x="${i * W + W * 0.3}" y="${40 - (d.visitors / max) * 38}" width="${W * 0.4}" height="${(d.visitors / max) * 38}" class="vs"><title>${d.date} 방문자 ${d.visitors}</title></rect>`).join('')}
      </svg>
      <div class="va-axis">${daily.map((d, i) => `<span style="width:${W}%">${i % step === 0 || i === daily.length - 1 ? `${+d.date.slice(5, 7)}.${+d.date.slice(8)}` : ''}</span>`).join('')}</div>
      <div class="va-legend"><span><i class="vs"></i>방문자</span><span><i class="pv"></i>페이지뷰</span><span class="muted">최대 ${num(max)}</span></div>
    </div>`;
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
    const max = Math.max(1, ...vals);
    return `<div class="va-hours">${vals.map((v, i) => `<div class="va-h" title="${i}시 ${v}회"><i style="height:${(v / max) * 100}%"></i><span>${i % 3 === 0 ? i : ''}</span></div>`).join('')}</div>`;
  }

  // 같은 메뉴끼리 합치기 (선수 상세 여러 개 → 하나)
  function bySection(pages) {
    const m = {};
    pages.forEach(p => { const k = SECTION(p.k); (m[k] = m[k] || { k, pv: 0, v: 0 }); m[k].pv += p.pv; m[k].v = Math.max(m[k].v, p.v); });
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
          <p class="muted">${d ? `집계 ${esc(d.generatedAt)} · 방문 기록 구글 시트 실시간 집계${d.totals.firstLogDate ? ` · 기록 시작 ${esc(d.totals.firstLogDate)}` : ''}` : '구글 시트에서 실시간으로 집계합니다.'}</p>
        </div>
        <a class="btn" href="${SITE}" target="_blank" rel="noopener">웹사이트 열기 ↗</a>
      </div>`;
    if (!d) {
      return `${head}<div class="panel"><div class="panel-h"><h3>기간</h3>${toolbar}</div>
        <div class="empty">${st.error ? esc(st.error) : '잠시만 기다려 주세요.'}</div></div>`;
    }
    const t = d.totals;
    const sections = bySection(d.pages);
    const players = {};
    d.pages.filter(p => p.k.startsWith('/players/')).forEach(p => { const s = schoolOfPlayer(p.k); players[s] = (players[s] || 0) + p.pv; });
    const playerSchools = Object.entries(players).map(([k, pv]) => ({ k, pv })).sort((a, b) => b.pv - a.pv).slice(0, 10);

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
        <div class="panel-h"><h3>일별 방문 추이</h3><span class="muted" style="font-size:12px">막대에 마우스를 올리면 날짜별 숫자</span></div>
        ${trend(d.daily)}
      </div>

      <div class="grid g2">
        <div class="panel">
          <div class="panel-h"><h3>메뉴별 조회</h3><span class="muted" style="font-size:12px">페이지뷰 기준</span></div>
          ${barList(sections, { value: x => x.pv, unit: '회', total: t.pageviews })}
        </div>
        <div class="panel">
          <div class="panel-h"><h3>유입 경로</h3><span class="muted" style="font-size:12px">사이트에 처음 들어온 경로</span></div>
          ${barList(d.referrers.map(r => ({ ...r })), { label: x => x.k, value: x => x.pv, unit: '회' })}
        </div>
      </div>

      <div class="grid g2">
        <div class="panel">
          <div class="panel-h"><h3>기기</h3></div>
          ${barList(d.devices, { value: x => x.v, unit: '명', total: t.visitors })}
          <div class="panel-h" style="margin-top:18px"><h3>브라우저 · 앱</h3></div>
          ${barList(d.browsers.slice(0, 6), { value: x => x.v, unit: '명', total: t.visitors })}
        </div>
        <div class="panel">
          <div class="panel-h"><h3>선수 상세 조회 · 학교별</h3><span class="muted" style="font-size:12px">조회 TOP 10 (실력 순위 아님)</span></div>
          ${barList(playerSchools, { value: x => x.pv, unit: '회' })}
          <div class="panel-h" style="margin-top:18px"><h3>시간대별 방문</h3><span class="muted" style="font-size:12px">페이지뷰 · 한국 시간</span></div>
          ${hoursChart(d.hours)}
        </div>
      </div>

      <div class="panel">
        <div class="panel-h"><h3>최근 방문 30건</h3><span class="muted" style="font-size:12px">개인을 알 수 있는 정보는 수집하지 않습니다</span></div>
        <div class="tbl-wrap"><table class="tbl" style="min-width:620px">
          <thead><tr><th>시간</th><th>페이지</th><th>기기</th><th>브라우저</th><th>유입</th></tr></thead>
          <tbody>${d.recent.map(r => `<tr><td>${esc(r.time.slice(5, 16))}</td><td><b>${esc(SECTION(r.path.split('?')[0]))}</b> <span class="muted">${esc(r.path)}</span></td><td>${esc(r.device)}</td><td>${esc(r.browser)}</td><td>${esc(r.ref)}</td></tr>`).join('') || '<tr><td colspan="5" class="empty">방문 기록이 없습니다.</td></tr>'}</tbody>
        </table></div>
      </div>

      <div class="panel">
        <div class="panel-h"><h3>아직 수집하지 않는 지표</h3><span class="badge">연동 필요</span></div>
        <div class="rows">
          ${[
            ['온라인몰 이동 수 · 상품별 클릭', 'SHOP 상품 카드 클릭 이벤트 기록 추가 필요'],
            ['선수·학교 검색 횟수, 기록 필터', '검색·필터 이벤트 기록 추가 필요'],
            ['평균 체류 시간 · 히트맵', 'GA4 · Microsoft Clarity 연동 필요 (측정 ID 필요)'],
            ['전용 쿠폰 사용 · 구매 전환 · 매출', '온라인몰 쿠폰·주문 데이터 연동 필요'],
          ].map(([a, b]) => `<div class="row"><div class="grow"><div class="t">${a}</div><div class="d">${b}</div></div><span class="muted" style="font-size:12px">데이터 없음</span></div>`).join('')}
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
    .va-trend svg{width:100%;height:180px;display:block}
    .va-trend rect.pv{fill:#d9dade} .va-trend rect.vs{fill:#111}
    .va-axis{display:flex;margin-top:6px;font-size:11px;color:var(--muted)} .va-axis span{text-align:center;white-space:nowrap;overflow:visible}
    .va-legend{display:flex;gap:16px;margin-top:10px;font-size:12px;color:var(--ink-2)} .va-legend i{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:6px;vertical-align:-1px}
    .va-legend i.vs{background:#111} .va-legend i.pv{background:#d9dade}
    .va-bars{display:flex;flex-direction:column;gap:12px}
    .va-bar-t{display:flex;justify-content:space-between;gap:12px;font-size:13.5px;margin-bottom:5px} .va-bar-t span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .va-hours{display:grid;grid-template-columns:repeat(24,1fr);gap:3px;height:120px;align-items:end}
    .va-h{display:flex;flex-direction:column;justify-content:flex-end;height:100%;text-align:center}
    .va-h i{display:block;background:#111;border-radius:3px 3px 0 0;min-height:2px}
    .va-h span{font-size:10px;color:var(--muted);height:14px;margin-top:4px}
  `;
  document.head.appendChild(css);

  window.CombineVisitors = { view, onUpdate: cb => { onUpdate = cb; } };
})();
