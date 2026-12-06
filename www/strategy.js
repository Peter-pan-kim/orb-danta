// ORB(시가 범위 돌파) 단타 전략 — Python orb_strategy.py 와 같은 규칙
// bar: {time(초, KST 시각을 UTC처럼 표기), mins(자정 이후 분), open, high, low, close, volume}
(function (g) {
  const DEFAULTS = {
    orMinutes: 60, bufferPct: 0.3, volMult: 1.5, requireBullish: true,
    tpPct: 5.0, scaleOut: 0.5, trailPct: 2.0,
    lastEntry: 14 * 60 + 30, forceExit: 15 * 60 + 20,
  };

  function runORB(bars, p) {
    p = Object.assign({}, DEFAULTS, p || {});
    if (!bars || !bars.length) return { status: '데이터 없음', code: 'nodata', events: [] };
    const orEnd = bars[0].mins + p.orMinutes;
    const orBars = bars.filter(b => b.mins < orEnd);
    const after = bars.filter(b => b.mins >= orEnd);
    const last = bars[bars.length - 1].close;
    const orh = Math.max(...orBars.map(b => b.high));
    const orl = Math.min(...orBars.map(b => b.low));
    const mid = (orh + orl) / 2;
    const base = { orh, orl, mid, orEnd, orEndTime: orBars[orBars.length - 1].time, last, events: [] };
    if (!after.length) return Object.assign(base, { status: '시가 범위 형성 중', code: 'forming' });

    const avgVol = orBars.reduce((s, b) => s + b.volume, 0) / orBars.length || 1;
    const trigger = orh * (1 + p.bufferPct / 100);
    const ev = base.events;
    let pos = 0, entry = null, peak = null, realized = 0, entered = false, partial = false;

    for (const b of after) {
      const c = b.close;
      if (pos === 0 && !entered) {
        if (b.mins > p.lastEntry) break;
        const strong = c >= trigger && b.volume >= avgVol * p.volMult && (!p.requireBullish || c > b.open);
        if (strong) {
          entry = c; peak = c; pos = 1; entered = true;
          ev.push({ time: b.time, kind: 'BUY', price: c, qty: 1, note: `ORH 돌파 · 거래량 ${(b.volume / avgVol).toFixed(1)}배` });
        }
        continue;
      }
      if (pos === 0) break;
      peak = Math.max(peak, b.high);
      const tpPrice = entry * (1 + p.tpPct / 100);

      if (b.mins >= p.forceExit) {
        realized += pos * (c / entry - 1) * 100;
        ev.push({ time: b.time, kind: 'EOD', price: c, qty: pos, note: '장 마감 전 정리' }); pos = 0; break;
      }
      if (!partial && c < mid) {
        realized += pos * (c / entry - 1) * 100;
        ev.push({ time: b.time, kind: 'STOP', price: c, qty: pos, note: '중앙선 이탈 손절' }); pos = 0; break;
      }
      if (!partial && b.high >= tpPrice) {
        const q = pos * p.scaleOut;
        realized += q * (tpPrice / entry - 1) * 100; pos -= q; partial = true;
        ev.push({ time: b.time, kind: 'TP', price: tpPrice, qty: q, note: `+${p.tpPct}% 익절 시작` });
        if (pos <= 1e-9) { pos = 0; break; }
        continue;
      }
      if (partial) {
        const stop = Math.max(peak * (1 - p.trailPct / 100), entry);
        if (c <= stop) {
          realized += pos * (c / entry - 1) * 100;
          ev.push({ time: b.time, kind: 'TRAIL', price: c, qty: pos, note: `고점 대비 -${p.trailPct}% 잔량 매도` }); pos = 0; break;
        }
      }
    }

    const r = Object.assign(base, { entry });
    if (entry === null) {
      const gap = (trigger / last - 1) * 100;
      if (after[after.length - 1].mins > p.lastEntry) Object.assign(r, { status: '오늘 신호 없음', code: 'closed' });
      else if (gap <= 1) Object.assign(r, { status: `돌파 임박 (ORH까지 ${Math.max(gap, 0).toFixed(1)}%)`, code: 'near' });
      else Object.assign(r, { status: '돌파 대기', code: 'waiting' });
      return r;
    }
    r.pnl = realized + pos * (last / entry - 1) * 100;
    const kinds = ev.map(e => e.kind);
    if (pos > 0) Object.assign(r, kinds.includes('TP') ? { status: '익절 진행 중 (잔량 보유)', code: 'partial' } : { status: '매수 신호 · 보유 중', code: 'holding' });
    else if (kinds.includes('STOP')) Object.assign(r, { status: '손절 완료', code: 'stopped' });
    else Object.assign(r, r.pnl > 0 ? { status: '익절 완료', code: 'profit' } : { status: '청산 완료', code: 'closed' });
    return r;
  }

  g.ORB = { runORB, DEFAULTS };
  if (typeof module !== 'undefined') module.exports = g.ORB;
})(typeof window !== 'undefined' ? window : globalThis);
