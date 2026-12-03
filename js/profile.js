/* Інтерактивний векторний профіль висоти маршруту (880 м -> 1520 м, 12 км):
   будується з реальних 100 точок assets/data/route.json і синхронізується з рухом
   мандрівника на 3D-діорамі та 5 точками інтересу виключно через transform/opacity. */
window.RouteProfile = (() => {
  "use strict";
  const ALT_MIN = 880, ALT_GAIN = 640; // 880 м .. 1520 м (+640 м)
  const TOTAL_KM = 12.0;
  const W = 320, H = 88, PAD_X = 12, PAD_TOP = 12, PAD_BOT = 19;

  let samples = [];
  let poiMarks = [];
  let hostEl = null, fillGroup = null, hikerEl = null, readoutEl = null, widthPx = 320;
  let lastHikerX = -999, lastHikerY = -999, lastVis = false;
  let onSelectPOI = null;

  function sampleAt(u) {
    if (!samples.length) return { u: 0, x: PAD_X, y: H - PAD_BOT, alt: ALT_MIN, km: 0 };
    const cl = Math.max(0, Math.min(1, u));
    const f = cl * (samples.length - 1);
    const i0 = Math.floor(f), i1 = Math.min(samples.length - 1, i0 + 1), k = f - i0;
    const a = samples[i0], b = samples[i1];
    return {
      u: cl,
      x: a.x + (b.x - a.x) * k,
      y: a.y + (b.y - a.y) * k,
      alt: Math.round(a.alt + (b.alt - a.alt) * k),
      km: +(a.km + (b.km - a.km) * k).toFixed(1)
    };
  }

  function init(container, route, poiList, selectCb) {
    hostEl = container;
    onSelectPOI = selectCb;
    if (!hostEl || !route || !route.trail || !route.trail.length) return;

    const tr = route.trail;
    const cum = [0];
    const y0 = tr[0][1];
    let maxY = -Infinity;
    for (let i = 0; i < tr.length; i++) {
      if (tr[i][1] > maxY) maxY = tr[i][1];
      if (i > 0) {
        const dx = tr[i][0] - tr[i - 1][0];
        const dy = tr[i][1] - tr[i - 1][1];
        const dz = tr[i][2] - tr[i - 1][2];
        cum.push(cum[i - 1] + Math.hypot(dx, dy, dz));
      }
    }
    const totalLen = cum[cum.length - 1] || 1;
    const spanY = (maxY - y0) || 1;
    const innerW = W - PAD_X * 2;
    const innerH = H - PAD_TOP - PAD_BOT;

    samples = tr.map((pt, i) => {
      const u = cum[i] / totalLen;
      const yn = Math.max(0, Math.min(1, (pt[1] - y0) / spanY));
      return {
        u,
        x: PAD_X + u * innerW,
        y: PAD_TOP + (1 - yn) * innerH,
        alt: Math.round(ALT_MIN + yn * ALT_GAIN),
        km: +(u * TOTAL_KM).toFixed(1)
      };
    });

    poiMarks = (poiList || []).map((p, idx) => {
      let bestI = 0, bestD = Infinity;
      for (let i = 0; i < tr.length; i++) {
        const d = Math.hypot(tr[i][0] - p.p[0], tr[i][2] - p.p[2]);
        if (d < bestD) { bestD = d; bestI = i; }
      }
      if (idx === 0) bestI = 0;
      if (idx === poiList.length - 1) bestI = tr.length - 1;
      const s = samples[bestI];
      return { idx, u: s.u, x: s.x, y: s.y, alt: s.alt, km: s.km, name: p.n };
    });

    const dLine = samples.map((s, i) => `${i ? "L" : "M"}${s.x.toFixed(1)},${s.y.toFixed(1)}`).join(" ");
    const baseY = (H - PAD_BOT + 2).toFixed(1);
    const dArea = `${dLine} L${samples[samples.length - 1].x.toFixed(1)},${baseY} L${samples[0].x.toFixed(1)},${baseY} Z`;

    hostEl.innerHTML = `
      <div class="prof-stage">
        <svg class="prof-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">
          <defs>
            <linearGradient id="profGradMuted" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="#E9B44C" stop-opacity="0.22"/>
              <stop offset="100%" stop-color="#E9B44C" stop-opacity="0.02"/>
            </linearGradient>
            <linearGradient id="profGradActive" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="#E9B44C" stop-opacity="0.54"/>
              <stop offset="100%" stop-color="#E9B44C" stop-opacity="0.05"/>
            </linearGradient>
            <clipPath id="profClip">
              <rect id="profClipRect" x="0" y="0" width="${W}" height="${H}"/>
            </clipPath>
          </defs>
          <line x1="${PAD_X}" y1="${baseY}" x2="${W - PAD_X}" y2="${baseY}" stroke="rgba(244,246,244,0.16)" stroke-width="1"/>
          <line x1="${PAD_X}" y1="${PAD_TOP}" x2="${W - PAD_X}" y2="${PAD_TOP}" stroke="rgba(244,246,244,0.09)" stroke-dasharray="3 3" stroke-width="1"/>
          <path d="${dArea}" fill="url(#profGradMuted)"/>
          <path d="${dLine}" fill="none" stroke="rgba(233,180,76,0.42)" stroke-width="2" stroke-linecap="round"/>
          <g id="profActiveGroup" clip-path="url(#profClip)" style="opacity:0">
            <path d="${dArea}" fill="url(#profGradActive)"/>
            <path d="${dLine}" fill="none" stroke="#E9B44C" stroke-width="2.7" stroke-linecap="round"/>
          </g>
          <text x="${PAD_X}" y="${H - 4}" fill="rgba(244,246,244,0.72)" font-size="9.5" font-weight="600">0 км · 880 м</text>
          <text x="${W / 2}" y="${H - 4}" text-anchor="middle" fill="rgba(244,246,244,0.56)" font-size="9.5">6 км</text>
          <text x="${W - PAD_X}" y="${H - 4}" text-anchor="end" fill="rgba(244,246,244,0.72)" font-size="9.5" font-weight="600">12 км · 1520 м</text>
        </svg>
        <div class="prof-hiker" id="profHiker" aria-hidden="true"></div>
      </div>
      <div class="prof-readout" id="profReadout">Торкніться орієнтира нижче або натисніть «Пройти маршрут»</div>
      <div class="prof-pois" role="list" aria-label="Ключові орієнтири маршруту"></div>
    `;

    fillGroup = hostEl.querySelector("#profActiveGroup");
    hikerEl = hostEl.querySelector("#profHiker");
    readoutEl = hostEl.querySelector("#profReadout");
    const poiWrap = hostEl.querySelector(".prof-pois");

    // Порядок 1 -> 2 -> 3 -> 4 -> 5, щоб нумерація повністю збігалася з пінами на 3D-горі
    poiMarks.forEach(m => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "prof-poi-btn";
      btn.dataset.idx = String(m.idx);
      btn.setAttribute("aria-label", `Точка ${m.idx + 1} ${m.name}: ${m.km} км, висота ${m.alt} м`);
      btn.innerHTML = `<span class="prof-poi-num">${m.idx + 1}</span><span class="prof-poi-name">${m.name}</span><span class="prof-poi-alt">${m.alt} м</span>`;
      btn.addEventListener("click", e => {
        e.stopPropagation();
        highlightPOI(m.idx);
        if (onSelectPOI) onSelectPOI(m.idx);
      });
      poiWrap.appendChild(btn);
    });

    const stage = hostEl.querySelector(".prof-stage");
    if (window.ResizeObserver && stage) {
      const ro = new ResizeObserver(entries => {
        for (const en of entries) {
          if (en.contentRect.width > 0) widthPx = en.contentRect.width;
        }
      });
      ro.observe(stage);
    }
  }

  function moveDot(u, visible, labelPrefix) {
    if (!hikerEl || !samples.length) return;
    if (!visible) {
      if (lastVis) {
        hikerEl.style.opacity = "0";
        if (fillGroup) fillGroup.style.opacity = "0";
        lastVis = false;
      }
      return;
    }
    const s = sampleAt(u);
    const stageH = 88;
    const px = Math.round(((s.x / W) * widthPx) * 2) / 2;
    const py = Math.round(((s.y / H) * stageH) * 2) / 2;
    if (px !== lastHikerX || py !== lastHikerY) {
      hikerEl.style.transform = `translate3d(${px}px, ${py}px, 0)`;
      lastHikerX = px;
      lastHikerY = py;
    }
    if (!lastVis) {
      hikerEl.style.opacity = "1";
      if (fillGroup) fillGroup.style.opacity = "1";
      lastVis = true;
    }
    const clipRect = hostEl.querySelector("#profClipRect");
    if (clipRect) {
      clipRect.style.transformOrigin = "0 0";
      clipRect.style.transform = `scaleX(${Math.max(0.02, s.x / W).toFixed(3)})`;
    }
    if (readoutEl) {
      readoutEl.textContent = `${labelPrefix || "Маршрут"}: ${s.km.toFixed(1)} км · висота ${s.alt} м`;
    }
  }

  function highlightPOI(idx) {
    if (!hostEl) return;
    const btns = hostEl.querySelectorAll(".prof-poi-btn");
    btns.forEach(b => b.classList.toggle("active", Number(b.dataset.idx) === idx));
    const m = poiMarks.find(x => x.idx === idx);
    if (m) moveDot(m.u, true, `Точка ${idx + 1} (${m.name})`);
  }

  function setProgress(u, active) {
    if (!active) {
      moveDot(0, false);
      if (readoutEl) readoutEl.textContent = "Торкніться орієнтира нижче або натисніть «Пройти маршрут»";
      return;
    }
    moveDot(u, true, "Мандрівник");
  }

  function getMark(idx) {
    return poiMarks.find(x => x.idx === idx) || samples[0] || { u: 0, km: 0, alt: ALT_MIN, name: "" };
  }

  return { init, setProgress, highlightPOI, getMark, sampleAt };
})();
