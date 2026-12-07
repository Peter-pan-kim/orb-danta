(function () {
  const $ = id => document.getElementById(id);
  const LC = window.LightweightCharts;
  const COLORS = { holding: '#22c55e', partial: '#14b8a6', near: '#eab308', waiting: '#64748b', forming: '#3b82f6',
    stopped: '#ef4444', profit: '#a855f7', closed: '#64748b', nodata: '#475569' };
  const ICON = { holding: '🟢', partial: '💰', near: '🟡', waiting: '⚪', forming: '⏳', stopped: '🔴', profit: '✅', closed: '▫️', nodata: '–' };
  const ORDER = ['holding', 'partial', 'near', 'waiting', 'forming', 'profit', 'stopped', 'closed', 'nodata'];
  const KIND = { BUY: '매수', TP: '익절 시작', STOP: '손절', TRAIL: '잔량 매도', EOD: '마감 정리' };
  const PARAM_KEYS = ['orMinutes', 'bufferPct', 'volMult', 'tpPct', 'scaleOut', 'trailPct'];
  const fmt = n => Math.round(n).toLocaleString('ko-KR');
  const native = !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());

  // ---------- 저장값 ----------
  const store = {
    get(k, d) { try { const v = localStorage.getItem('orb.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem('orb.' + k, JSON.stringify(v)); } catch (e) {} },
  };
  let codes = store.get('codes', Object.keys(Naver.DEFAULT_WATCHLIST));
  let params = Object.assign({}, ORB.DEFAULTS, store.get('params', {}));
  let demo = store.get('demo', !native);   // 브라우저에서는 CORS 때문에 기본 데모
  const cache = new Map();  // key → {at, bars}
  let results = {}, names = {}, chart = null, timer = null, autoSkip = true;

  // ---------- 시간(KST) ----------
  function kst() { const n = new Date(Date.now() + 9 * 3600e3); return { y: n.getUTCFullYear(), m: n.getUTCMonth(), d: n.getUTCDate(), wd: n.getUTCDay(), mins: n.getUTCHours() * 60 + n.getUTCMinutes(), hh: n.getUTCHours(), mm: n.getUTCMinutes() }; }
  function marketState() {
    const k = kst();
    if (k.wd === 0 || k.wd === 6) return ['주말 휴장 · 최근 거래일 데이터', false];
    if (k.mins < 540) return ['장 시작 전 · 09:00 개장', false];
    if (k.mins <= 930) return ['장중 · 1분마다 자동 새로고침', true];
    return ['장 마감', false];
  }
  function dayOptions() {
    const k = kst(); let from = new Date(k.y, k.m, k.d);
    if (k.wd > 0 && k.wd < 6 && k.mins < 540) from.setDate(from.getDate() - 1);
    return Naver.recentWeekdays(5, from);
  }

  // ---------- 데이터 ----------
  async function bars(code, day) {
    const key = code + Naver.ymd(day) + (demo ? 'd' : '');
    const c = cache.get(key);
    const ttl = Naver.ymd(day) === Naver.ymd(dayOptions()[0]) ? 55e3 : 36e5;
    if (c && Date.now() - c.at < ttl) return c.bars;
    const b = demo ? Naver.demoBars(parseInt(code, 10) % 97 + day.getDate(), day, ['breakout', 'fail', 'flat'][(parseInt(code, 10) + day.getDate()) % 3])
                   : await Naver.minuteBars(code, day);
    cache.set(key, { at: Date.now(), bars: b });
    return b;
  }
  async function universe() {
    const src = $('source').value;
    if (src === 'all' && !demo) {
      const u = {};
      for (const s of ['up:KOSPI', 'up:KOSDAQ', 'marketValue:KOSPI', 'marketValue:KOSDAQ']) {
        const [kind, mkt] = s.split(':'); Object.assign(u, await Naver.ranking(kind, mkt, rankSize));
      }
      if (Object.keys(u).length) return u;
      showNotice('네이버 순위 목록을 불러오지 못해 관심종목으로 보여줍니다.');
    } else if (src !== 'watch' && !demo) {
      const [kind, mkt] = src.split(':');
      const u = await Naver.ranking(kind, mkt, 15);
      if (Object.keys(u).length) return u;
      showNotice('네이버 순위 목록을 불러오지 못해 관심종목으로 보여줍니다.');
    }
    const u = {};
    await Promise.all(codes.map(async c => { u[c] = names[c] || (names[c] = demo ? (Naver.DEFAULT_WATCHLIST[c] || c) : await Naver.stockName(c)); }));
    return u;
  }
  async function pool(items, n, fn) {
    const q = items.slice(); const ws = Array.from({ length: n }, async () => { while (q.length) await fn(q.shift()); });
    await Promise.all(ws);
  }

  // ---------- 화면 ----------
  function showNotice(t) { const n = $('notice'); n.textContent = t; n.classList.toggle('hidden', !t); }
  function selectedDay() { return dayOptions()[+$('day').value || 0]; }

  async function refresh() {
    const [label] = marketState(); const k = kst();
    $('clock').textContent = `${k.y}-${String(k.m + 1).padStart(2, '0')}-${String(k.d).padStart(2, '0')} ${String(k.hh).padStart(2, '0')}:${String(k.mm).padStart(2, '0')} KST · ${label}${demo ? ' · 데모' : ''}`;
    showNotice('');
    $('list').innerHTML = '<p class="sub">불러오는 중…</p>';
    const day = selectedDay();
    const u = await universe();
    Object.assign(names, u);
    results = {};
    await pool(Object.keys(u), 4, async c => { results[c] = ORB.runORB(await bars(c, day), params); });
    const allEmpty = Object.values(results).every(r => r.code === 'nodata');
    if (allEmpty && !demo && native && +$('day').value < 4 && autoSkip) {   // 공휴일이면 이전 거래일로
      $('day').value = String(+$('day').value + 1); return refresh();
    }
    autoSkip = false;
    renderList(u);
    renderPick(u);
    if ($('tab-chart').classList.contains('active')) renderChart();
  }

  function renderList(u) {
    const ids = Object.keys(results).sort((a, b) => ORDER.indexOf(results[a].code) - ORDER.indexOf(results[b].code));
    const R = Object.values(results);
    $('st-buy').textContent = R.filter(r => r.code === 'holding' || r.code === 'partial').length;
    $('st-near').textContent = R.filter(r => r.code === 'near').length;
    $('st-all').textContent = R.length;
    if (R.length && R.every(r => r.code === 'nodata'))
      showNotice(native ? '이 날짜의 분봉을 받지 못했습니다. 휴장일이거나 네이버 연결 문제일 수 있어요. 위에서 다른 날짜를 골라 보세요.'
                        : '브라우저에서는 네이버 데이터를 직접 받을 수 없어요. 설정에서 데모를 켜거나 앱(APK)으로 실행하세요.');
    $('list').innerHTML = ids.map(c => {
      const r = results[c], col = COLORS[r.code];
      const pnl = r.pnl != null ? ` · <b class="${r.pnl >= 0 ? 'pos' : 'neg'}">${r.pnl >= 0 ? '+' : ''}${r.pnl.toFixed(2)}%</b>` : '';
      const info = r.orh ? `ORH ${fmt(r.orh)} · 중앙 ${fmt(r.mid)} · 현재 ${fmt(r.last)}` : '';
      return `<div class="card" style="--c:${col}" data-code="${c}"><div class="top"><div><span class="name">${u[c] || c}</span><span class="code">${c}</span></div>
        <span class="badge">${ICON[r.code]} ${r.status}</span></div><div class="info">${info}${pnl}</div></div>`;
    }).join('') || '<p class="sub">종목이 없습니다. 설정에서 관심종목을 추가하세요.</p>';
    document.querySelectorAll('.card').forEach(el => el.onclick = () => { $('pick').value = el.dataset.code; switchTab('chart'); });
  }

  function renderPick(u) {
    const cur = $('pick').value;
    const ids = Object.keys(results).sort((a, b) => ORDER.indexOf(results[a].code) - ORDER.indexOf(results[b].code));
    $('pick').innerHTML = ids.map(c => `<option value="${c}">${u[c] || c} (${c}) · ${results[c].status}</option>`).join('');
    if (ids.includes(cur)) $('pick').value = cur;
  }

  async function renderChart() {
    const code = $('pick').value; if (!code) return;
    const day = selectedDay(); const b = await bars(code, day); const r = results[code] || ORB.runORB(b, params);
    $('chart-title').textContent = `${names[code] || code} · ${day.getMonth() + 1}/${day.getDate()} · ${r.status}`;
    const el = $('chart'); el.innerHTML = '';
    if (chart) { chart.remove(); chart = null; }
    if (!b.length) { el.innerHTML = '<p class="sub" style="padding:20px">분봉 데이터가 없습니다.</p>'; $('events').innerHTML = ''; return; }
    chart = LC.createChart(el, {
      width: el.clientWidth, height: 420,
      layout: { background: { color: '#0f172a' }, textColor: '#cbd5e1', fontSize: 11 },
      grid: { vertLines: { color: '#1e293b' }, horzLines: { color: '#1e293b' } },
      timeScale: { timeVisible: true, secondsVisible: false, borderColor: '#334155' },
      rightPriceScale: { borderColor: '#334155' }, localization: { locale: 'ko-KR', priceFormatter: fmt },
    });
    const candle = chart.addCandlestickSeries({ upColor: '#e11d48', downColor: '#2563eb', borderVisible: false, wickUpColor: '#e11d48', wickDownColor: '#2563eb' });
    candle.priceScale().applyOptions({ scaleMargins: { top: 0.06, bottom: 0.26 } });
    candle.setData(b.map(x => ({ time: x.time, open: x.open, high: x.high, low: x.low, close: x.close })));
    const vol = chart.addHistogramSeries({ priceFormat: { type: 'volume' }, priceScaleId: '' });
    vol.priceScale().applyOptions({ scaleMargins: { top: 0.8, bottom: 0 } });
    vol.setData(b.map(x => ({ time: x.time, value: x.volume, color: x.close >= x.open ? '#e11d4888' : '#2563eb88' })));
    const line = (price, color, title, style) => candle.createPriceLine({ price, color, lineWidth: 1, lineStyle: style, axisLabelVisible: true, title });
    if (r.orh) {
      line(r.orh, '#e11d48', 'ORH', LC.LineStyle.Solid);
      line(r.mid, '#f59e0b', '중앙', LC.LineStyle.Dashed);
      line(r.orl, '#2563eb', 'ORL', LC.LineStyle.Solid);
      if (r.entry) line(r.entry * (1 + params.tpPct / 100), '#16a34a', `+${params.tpPct}%`, LC.LineStyle.Dotted);
    }
    const mk = { BUY: ['belowBar', '#22c55e', 'arrowUp'], TP: ['aboveBar', '#a855f7', 'circle'], STOP: ['aboveBar', '#ef4444', 'arrowDown'], TRAIL: ['aboveBar', '#14b8a6', 'arrowDown'], EOD: ['aboveBar', '#94a3b8', 'square'] };
    const markers = (r.events || []).map(e => ({ time: e.time, position: mk[e.kind][0], color: mk[e.kind][1], shape: mk[e.kind][2], text: KIND[e.kind] }));
    if (r.orEndTime) markers.push({ time: r.orEndTime, position: 'belowBar', color: '#3b82f6', shape: 'circle', text: '범위 완성' });
    candle.setMarkers(markers.sort((a, z) => a.time - z.time));
    chart.timeScale().fitContent();

    const hm = t => { const d = new Date(t * 1000); return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`; };
    $('events').innerHTML = r.events && r.events.length ? `<table><tr><th>시간</th><th>구분</th><th>가격</th><th>물량</th><th>메모</th></tr>${
      r.events.map(e => `<tr><td>${hm(e.time)}</td><td>${KIND[e.kind]}</td><td>${fmt(e.price)}</td><td>${Math.round(e.qty * 100)}%</td><td>${e.note}</td></tr>`).join('')}</table>`
      + (r.pnl != null ? `<p>합계 수익률 <b class="${r.pnl >= 0 ? 'pos' : 'neg'}">${r.pnl >= 0 ? '+' : ''}${r.pnl.toFixed(2)}%</b> <span class="sub">(수수료·세금 제외)</span></p>` : '')
      : '<p class="sub">이 날은 매매 신호가 없습니다.</p>';
    backtest(code);
  }

  async function backtest(code) {
    $('backtest').textContent = '계산 중…';
    const rows = [];
    for (const d of dayOptions()) {
      const r = ORB.runORB(await bars(code, d), params);
      if (r.code === 'nodata') continue;
      rows.push(`<tr><td>${d.getMonth() + 1}/${d.getDate()}</td><td>${r.status}</td><td class="${(r.pnl || 0) >= 0 ? 'pos' : 'neg'}">${r.pnl != null ? (r.pnl >= 0 ? '+' : '') + r.pnl.toFixed(2) + '%' : '-'}</td></tr>`);
    }
    $('backtest').innerHTML = rows.length ? `<table><tr><th>날짜</th><th>결과</th><th>수익률</th></tr>${rows.join('')}</table><p>네이버는 분봉을 최근 며칠치만 제공합니다. 수수료·세금·슬리피지 제외.</p>` : '백테스트할 데이터가 없습니다.';
  }

  function switchTab(t) {
    document.querySelectorAll('nav button').forEach(b => b.classList.toggle('active', b.dataset.tab === t));
    document.querySelectorAll('.tab').forEach(s => s.classList.toggle('active', s.id === 'tab-' + t));
    if (t === 'chart') renderChart();
    window.scrollTo(0, 0);
  }

  // ---------- 설정 ----------
  function loadSettingsUI() {
    $('codes').value = codes.join(', ');
    PARAM_KEYS.forEach(k => { $(k).value = params[k]; $('o-' + k).textContent = k === 'scaleOut' ? Math.round(params[k] * 100) + '%' : params[k]; });
    $('demo').checked = demo; $('notify').checked = store.get('notify', false);
  }
  PARAM_KEYS.forEach(k => $(k).oninput = () => { $('o-' + k).textContent = k === 'scaleOut' ? Math.round($(k).value * 100) + '%' : $(k).value; });
  $('save').onclick = async () => {
    codes = $('codes').value.split(/[\s,]+/).filter(c => /^\d{6}$/.test(c));
    PARAM_KEYS.forEach(k => params[k] = parseFloat($(k).value));
    demo = $('demo').checked;
    store.set('codes', codes); store.set('params', params); store.set('demo', demo);
    await setNotify($('notify').checked);
    readMonUI(); Scanner._setOpts(monOpts());
    switchTab('list'); refresh();
  };
  $('reset').onclick = () => { params = Object.assign({}, ORB.DEFAULTS); loadSettingsUI(); };

  async function setNotify(on) {
    store.set('notify', on);
    const LN = Scanner.LN;
    if (!LN) return;
    try {
      const ids = [2, 3, 4, 5, 6].map(w => ({ id: 1000 + w }));
      await LN.cancel({ notifications: ids });
      if (!on) return;
      const perm = await LN.requestPermissions();
      if (perm.display !== 'granted') { alert('알림 권한이 허용되지 않았습니다.'); $('notify').checked = false; store.set('notify', false); return; }
      await LN.schedule({ notifications: [2, 3, 4, 5, 6].map(w => ({
        id: 1000 + w, title: '📈 ORB 시가 범위 완성', body: '10시 지났어요. 돌파 신호를 확인하세요.', smallIcon: 'ic_stat_orb',
        schedule: { on: { weekday: w, hour: 10, minute: 1 }, allowWhileIdle: true },
      })) });
    } catch (e) { console.log('notify error', e); }
  }

  // ---------- 실시간 신호 감시 ----------
  let monSources = store.get('monSources', Object.keys(Scanner.SOURCES));
  let rankSize = store.get('rankSize', 20);
  function monOpts() {
    return { getCodes: () => codes, getParams: () => params, sources: monSources, rankSize,
      onScan: st => showMonStatus(st), onStopped: () => { $('mon-on').checked = false; store.set('monOn', false); showMonStatus(); } };
  }
  function showMonStatus(st) {
    st = st || Scanner.state;
    const on = Scanner.isRunning();
    let t = on ? '🟢 감시 중' : '⚪ 꺼짐';
    if (st.lastScan) t += ` · 마지막 확인 ${st.lastScan} · ${st.scanned}종목 · 보유신호 ${st.holds} · 오늘 보낸 알림 ${st.sent}`;
    else if (on) t += ' · 장중에 1분마다 확인합니다';
    if (st.error) t += ` · ⚠️ ${st.error}`;
    $('mon-status').textContent = t;
  }
  function renderMonUI() {
    $('mon-src').innerHTML = Object.entries(Scanner.SOURCES).map(([k, v]) =>
      `<label><input type="checkbox" value="${k}" ${monSources.includes(k) ? 'checked' : ''}>${v}</label>`).join('');
    $('rankSize').value = rankSize; $('o-rankSize').textContent = rankSize;
    $('mon-on').checked = Scanner.isRunning() || store.get('monOn', false);
    showMonStatus();
  }
  function readMonUI() {
    monSources = [...$('mon-src').querySelectorAll('input:checked')].map(i => i.value);
    rankSize = +$('rankSize').value;
    store.set('monSources', monSources); store.set('rankSize', rankSize);
  }
  async function startMonitor() {
    try {
      if (!Scanner.native) showNotice('브라우저에서는 알림이 화면 기록으로만 동작합니다. 앱(APK)에서 실제 알림이 옵니다.');
      await Scanner.start(monOpts());
      store.set('monOn', true); $('mon-on').checked = true;
    } catch (e) {
      alert(e.message || e); $('mon-on').checked = false; store.set('monOn', false);
    }
    showMonStatus();
  }
  $('rankSize').oninput = () => { $('o-rankSize').textContent = $('rankSize').value; };
  $('mon-src').onchange = () => { readMonUI(); Scanner._setOpts(monOpts()); };
  $('rankSize').onchange = () => { readMonUI(); Scanner._setOpts(monOpts()); };
  $('mon-on').onchange = async () => {
    readMonUI();
    if ($('mon-on').checked) {
      if (!monSources.length) { alert('감시할 목록을 하나 이상 골라 주세요.'); $('mon-on').checked = false; return; }
      await startMonitor();
    } else { await Scanner.stop(); store.set('monOn', false); showMonStatus(); }
  };
  $('mon-test').onclick = async () => {
    readMonUI(); Scanner._setOpts(monOpts());
    $('mon-status').textContent = '확인 중…';
    await Scanner.scanOnce(true);
  };
  function openStock(code) {
    if (![...$('pick').options].some(o => o.value === code))
      $('pick').insertAdjacentHTML('afterbegin', `<option value="${code}">${names[code] || code} (${code})</option>`);
    $('pick').value = code; $('day').value = '0'; switchTab('chart');
  }
  Scanner.onNotificationTap(openStock);

  // ---------- 시작 ----------
  document.querySelectorAll('nav button').forEach(b => b.onclick = () => switchTab(b.dataset.tab));
  $('day').innerHTML = dayOptions().map((d, i) => `<option value="${i}">${d.getMonth() + 1}/${d.getDate()} (${'일월화수목금토'[d.getDay()]})${i === 0 ? ' · 최근' : ''}</option>`).join('');
  $('day').onchange = refresh; $('source').onchange = refresh; $('refresh').onclick = () => { cache.clear(); refresh(); };
  $('pick').onchange = renderChart;
  window.addEventListener('resize', () => chart && chart.applyOptions({ width: $('chart').clientWidth }));
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  loadSettingsUI();
  renderMonUI();
  refresh();
  if (store.get('monOn', false)) startMonitor();   // 켜 둔 상태면 앱 실행 시 자동 시작
  timer = setInterval(() => { if (marketState()[1] && !document.hidden && +$('day').value === 0) refresh(); }, 60e3);
})();
