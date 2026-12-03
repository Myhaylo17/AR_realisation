/* Розпізнавання жестів (Pointer Events: дотик і миша). Додаток отримує прирости:
   drag1 – один палець (dx, dy у пікселях + поточна точка), pinch – два пальці (відносний масштаб, приріст кута, зсув центру),
   tap/doubleTap, wheel. Логіка «що робити» залежить від режиму й живе в app.js. */
window.Gestures = (() => {
  function init(o) {
    const el = o.surface, P = new Map();
    let tapT = 0, tapX = 0, tapY = 0, down = null, two = null, last1 = null;
    const pt = e => ({ x: e.clientX, y: e.clientY });
    const ok = () => (o.enabled ? o.enabled() : true);
    const twoState = () => { const [a, b] = [...P.values()]; return { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, ang: Math.atan2(b.y - a.y, b.x - a.x), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 }; };
    el.addEventListener("pointerdown", e => {
      if (!ok()) return;
      try { el.setPointerCapture(e.pointerId); } catch (_) {}
      P.set(e.pointerId, pt(e)); o.onStart && o.onStart();
      if (P.size === 1) { down = { x: e.clientX, y: e.clientY, t: performance.now(), moved: false }; last1 = { x: e.clientX, y: e.clientY, t: performance.now() }; o.onDown1 && o.onDown1(pt(e)); }
      else if (P.size === 2) { if (down) down.moved = true; two = twoState(); o.onDown2 && o.onDown2(); }
    });
    el.addEventListener("pointermove", e => {
      if (!P.has(e.pointerId)) return; const prev = P.get(e.pointerId), cur = pt(e); P.set(e.pointerId, cur);
      if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 8) down.moved = true;
      if (P.size === 1 && last1) {
        const now = performance.now(), dt = Math.max(now - last1.t, 1);
        o.onDrag1 && o.onDrag1({ x: cur.x, y: cur.y, px: prev.x, py: prev.y, dx: cur.x - prev.x, dy: cur.y - prev.y, dt }); last1 = { x: cur.x, y: cur.y, t: now };
      } else if (P.size === 2 && two) {
        const n = twoState(); let da = n.ang - two.ang; da = Math.atan2(Math.sin(da), Math.cos(da));
        o.onPinch && o.onPinch({ ratio: n.d / two.d, da, dmx: n.mx - two.mx, dmy: n.my - two.my, mx: n.mx, my: n.my, pmx: two.mx, pmy: two.my }); two = n;
      }
    });
    const up = e => {
      if (!P.has(e.pointerId)) return; const wasOne = P.size === 1; P.delete(e.pointerId); const now = performance.now();
      if (P.size === 0) {
        o.onEnd && o.onEnd(wasOne);
        if (down && !down.moved && now - down.t < 300) {
          if (now - tapT < 350 && Math.hypot(e.clientX - tapX, e.clientY - tapY) < 40) { o.onDoubleTap && o.onDoubleTap(); tapT = 0; }
          else { tapT = now; tapX = e.clientX; tapY = e.clientY; o.onTap && o.onTap({ x: e.clientX, y: e.clientY }); }
        }
        down = null; two = null; last1 = null;
      } else if (P.size === 1) { const p = [...P.values()][0]; last1 = { x: p.x, y: p.y, t: now }; two = null; if (down) down.moved = true; o.onDown1 && o.onDown1(p); }
    };
    el.addEventListener("pointerup", up); el.addEventListener("pointercancel", up);
    el.addEventListener("wheel", e => { if (!ok()) return; e.preventDefault(); o.onWheel && o.onWheel(e.deltaY < 0 ? 1.07 : 0.93); }, { passive: false });
  }
  return { init };
})();
