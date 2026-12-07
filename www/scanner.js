// 실시간 신호 감시: 장중 1분마다 여러 목록의 종목을 훑어 매수·매도 신호가 새로 생기면 알림
// 앱이 백그라운드에 있어도 돌도록 안드로이드 포그라운드 서비스(상단 고정 알림)로 앱을 깨워 둔다.
(function (g) {
  const reg = name => (g.capacitorExports && g.capacitorExports.registerPlugin) ? g.capacitorExports.registerPlugin(name) : null;
  const native = !!(g.Capacitor && g.Capacitor.isNativePlatform && g.Capacitor.isNativePlatform());
  const LN = native ? reg('LocalNotifications') : null;
  const FGS = native ? reg('ForegroundService') : null;

  const SOURCES = {
    'watch': '관심종목',
    'up:KOSPI': '상승률 코스피', 'up:KOSDAQ': '상승률 코스닥',
    'marketValue:KOSPI': '시총 코스피', 'marketValue:KOSDAQ': '시총 코스닥',
  };
  const KIND = { BUY: '🟢 매수 신호', TP: '💰 익절 시작', STOP: '🔴 손절 신호', TRAIL: '📉 잔량 매도', EOD: '⏰ 마감 정리' };
  const FRESH_SEC = 10 * 60;   // 10분 이내에 생긴 신호만 알림 (목록에 늦게 들어온 종목의 지난 신호는 제외)
  const FGS_ID = 7001;
  const SPECIAL_USE = 1073741824; // FOREGROUND_SERVICE_TYPE_SPECIAL_USE

  let timer = null, running = false, busy = false;
  let opts = { getCodes: () => [], getParams: () => ({}), sources: Object.keys(SOURCES), rankSize: 20, onScan: null };
  const state = { lastScan: null, scanned: 0, buys: 0, holds: 0, sent: 0, error: '' };

  const pad = n => String(n).padStart(2, '0');
  function kstNow() {
    const n = new Date(Date.now() + 9 * 3600e3);
    return { date: new Date(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate()), wd: n.getUTCDay(),
      mins: n.getUTCHours() * 60 + n.getUTCMinutes(), sec: Math.floor(n.getTime() / 1000),
      hm: `${pad(n.getUTCHours())}:${pad(n.getUTCMinutes())}` };
  }
  const marketOpen = k => k.wd > 0 && k.wd < 6 && k.mins >= 9 * 60 + 1 && k.mins <= 15 * 60 + 31;
  const fmt = n => Math.round(n).toLocaleString('ko-KR');

  function sentKeys(dayKey) {
    try { const o = JSON.parse(localStorage.getItem('orb.sent') || '{}'); return o.day === dayKey ? o : { day: dayKey, keys: [] }; }
    catch (e) { return { day: dayKey, keys: [] }; }
  }
  function saveSent(o) { try { localStorage.setItem('orb.sent', JSON.stringify(o)); } catch (e) {} }
  function hashId(s) { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) | 0; return Math.abs(h) % 2000000000 + 10000; }

  async function universe() {
    const u = {};   // code → {name, src:[...]}
    const add = (c, name, src) => { (u[c] = u[c] || { name, src: [] }).src.push(src); if (!u[c].name || u[c].name === c) u[c].name = name; };
    for (const s of opts.sources) {
      if (s === 'watch') { for (const c of opts.getCodes()) add(c, Naver.DEFAULT_WATCHLIST[c] || c, SOURCES[s]); continue; }
      const [kind, mkt] = s.split(':');
      const r = await Naver.ranking(kind, mkt, opts.rankSize);
      for (const [c, n] of Object.entries(r)) add(c, n, SOURCES[s]);
    }
    return u;
  }

  async function notify(title, body, code) {
    if (!LN) { console.log('[알림]', title, body); return; }
    await LN.schedule({ notifications: [{
      id: hashId(title + body + Date.now()), title, body, channelId: 'signals', smallIcon: 'ic_stat_orb',
      extra: { code }, autoCancel: true,
    }] });
  }

  async function updateBar(text) {
    if (!FGS || !running) return;
    try { await FGS.updateForegroundService({ id: FGS_ID, title: '📈 ORB 신호 감시 중', body: text, smallIcon: 'ic_stat_orb', notificationChannelId: 'monitor', silent: true, serviceType: SPECIAL_USE }); } catch (e) {}
  }

  async function scanOnce(force) {
    if (busy) return; busy = true;
    try {
      const k = kstNow();
      if (!force && !marketOpen(k)) {
        await updateBar(k.wd === 0 || k.wd === 6 ? '주말 · 월요일 09:00부터 감시' : (k.mins < 540 ? '장 시작 대기 중 (09:00)' : '장 마감 · 다음 거래일 09:00부터 감시'));
        return;
      }
      const day = k.date, dayKey = Naver.ymd(day);
      const u = await universe();
      const codes = Object.keys(u);
      const sent = sentKeys(dayKey);
      let buys = 0, holds = 0, got = 0;
      const q = codes.slice();
      await Promise.all(Array.from({ length: 6 }, async () => {
        while (q.length) {
          const c = q.shift();
          const bars = await Naver.minuteBars(c, day);
          if (!bars.length) continue;
          got++;
          const r = ORB.runORB(bars, opts.getParams());
          if (r.code === 'holding' || r.code === 'partial') holds++;
          for (const e of r.events) {
            const key = `${c}:${e.kind}:${e.time}`;
            if (sent.keys.includes(key)) continue;
            sent.keys.push(key);
            if (e.kind === 'BUY') buys++;
            if (k.sec - e.time > FRESH_SEC) continue;     // 오래된 신호는 기록만
            const it = u[c];
            const pnl = e.kind === 'BUY' ? '' : ` · 수익 ${((e.price / r.entry - 1) * 100).toFixed(1)}%`;
            await notify(`${KIND[e.kind]} ${it.name}`,
              `${fmt(e.price)}원 · ${e.note}${pnl}\n${it.src.join(', ')} · ${c}`, c);
            state.sent++;
          }
        }
      }));
      saveSent(sent);
      Object.assign(state, { lastScan: k.hm, scanned: got, holds, error: got ? '' : '데이터를 받지 못함' });
      await updateBar(`${k.hm} · ${got}종목 확인 · 보유신호 ${holds} · 오늘 알림 ${state.sent}`);
    } catch (e) {
      state.error = String(e && e.message || e);
    } finally {
      busy = false;
      if (opts.onScan) opts.onScan(state);
    }
  }

  async function setupChannels() {
    if (LN) {
      try { await LN.createChannel({ id: 'signals', name: '매매 신호', description: '매수·매도 신호 알림', importance: 5, visibility: 1, vibration: true }); } catch (e) {}
    }
    if (FGS) {
      try { await FGS.createNotificationChannel({ id: 'monitor', name: '신호 감시 상태', description: '감시 중임을 알리는 고정 알림', importance: 2 }); } catch (e) {}
    }
  }

  async function start(o) {
    Object.assign(opts, o || {});
    if (running) { scanOnce(); return true; }
    if (LN) {
      const p = await LN.requestPermissions();
      if (p.display !== 'granted') throw new Error('알림 권한이 꺼져 있습니다. 휴대폰 설정 → 앱 → ORB 단타 → 알림을 켜 주세요.');
    }
    await setupChannels();
    if (FGS) {
      await FGS.startForegroundService({ id: FGS_ID, title: '📈 ORB 신호 감시 중', body: '준비 중…', smallIcon: 'ic_stat_orb',
        notificationChannelId: 'monitor', silent: true, serviceType: SPECIAL_USE,
        buttons: [{ id: 1, title: '감시 끄기' }] });
      try { await FGS.addListener('buttonClicked', ev => { if (ev.buttonId === 1) { stop(); if (opts.onStopped) opts.onStopped(); } }); } catch (e) {}
    }
    running = true;
    scanOnce();
    const align = 60000 - (Date.now() % 60000) + 5000;   // 매분 5초에 스캔 (방금 끝난 1분봉 반영)
    timer = setTimeout(function tick() { scanOnce(); timer = setTimeout(tick, 60000 - (Date.now() % 60000) + 5000); }, align);
    return true;
  }

  async function stop() {
    running = false;
    if (timer) clearTimeout(timer); timer = null;
    if (FGS) { try { await FGS.stopForegroundService(); } catch (e) {} }
  }

  async function onNotificationTap(cb) {
    if (!LN) return;
    try { await LN.addListener('localNotificationActionPerformed', a => { const c = a && a.notification && a.notification.extra && a.notification.extra.code; if (c) cb(c); }); } catch (e) {}
  }

  g.Scanner = { SOURCES, start, stop, scanOnce, state, isRunning: () => running, onNotificationTap, LN, native, _setOpts: o => Object.assign(opts, o) };
})(typeof window !== 'undefined' ? window : globalThis);
