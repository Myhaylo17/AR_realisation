(() => {
  "use strict";
  const THREE = AFRAME.THREE;
  const $ = id => document.getElementById(id);
  const q = new URLSearchParams(location.search);

  const scene = $("scene"), anchor = $("anchor"), rig = $("rig"), mover = $("mover");
  const dio = $("dio"), spin = $("spin"), mdl = $("mdl"), shadowImg = $("shadowImg");
  const studioBg = $("studioBg");

  // Налаштовуємо antialias до створення WebGLRenderer у A-Frame (false при DPR >= 2)
  HTMLElement.prototype.setAttribute.call(
    scene,
    "renderer",
    `colorManagement: true; alpha: true; antialias: ${Quality.antialias}`
  );

  const DEF = { x: 0, y: -0.3, scale: 1, yaw: 0, tilt: 0.5 };
  const Q0 = () => new THREE.Quaternion().setFromEuler(new THREE.Euler(0.42, 0, 0));
  const UW = 1080, D = 2.35 * UW; // Контракт MindAR: 1 од. = ширина обкладинки = 1080 світових одиниць
  const UNITS_PER_CM = UW / 14.8;
  const PIV = -0.195;
  let routeStepIdx = 0;

  let labelsOn = true;
  try {
    const savedLbl = localStorage.getItem("karpaty_labels");
    if (savedLbl === "0") labelsOn = false;
  } catch (_) {}
  document.body.classList.toggle("labels-on", labelsOn);

  const S = {
    ...DEF,
    auto: true,
    mode: "move",
    shown: false,
    vel: 0,
    velP: 0,
    last: 0,
    dragging: false,
    intro: -1,
    tween: null,
    insp: false,
    kt: 0,
    k: 0,
    trans: false,
    exiting: false,
    ex: 0,
    exitToTrack: false,
    iz: 1,
    px: 0,
    py: 0,
    q: Q0(),
    focus: -1,
    tour: null,
    ready: false
  };

  const ar = (window.__ar = {
    S,
    events: [],
    found: 0,
    lost: 0,
    firstFoundMs: null,
    t0: performance.now(),
    hikeDone: 0,
    shots: 0,
    fps: 60,
    arState: "idle",
    trackingState: "IDLE",
    get drawCalls() { return scene.renderer ? scene.renderer.info.render.calls : 0; },
    get triangles() { return scene.renderer ? scene.renderer.info.render.triangles : 0; },
    get clipping() { return scene.renderer ? !!scene.renderer.localClippingEnabled : false; },
    get dpr() { return scene.renderer ? scene.renderer.getPixelRatio() : Quality.dpr; },
    get tier() { return Quality.tier; }
  });

  const log = type => ar.events.push({ type, t: Math.round(performance.now() - ar.t0) });
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
  const lerp = (a, b, k) => a + (b - a) * k;
  const ease = {
    out3: x => 1 - Math.pow(1 - x, 3),
    io: x => (x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2),
    spring: x => {
      if (x <= 0) return 0;
      if (x >= 1) return 1;
      const c = (2 * Math.PI) / 3;
      return Math.pow(2, -10 * x) * Math.sin((x * 10 - 0.75) * c) + 1;
    }
  };
  const sys = () => scene.systems && scene.systems["mindar-image-system"];
  const vib = ms => {
    try {
      if (navigator.vibrate && (!navigator.userActivation || navigator.userActivation.hasBeenActive)) {
        navigator.vibrate(ms);
      }
    } catch (_) {}
  };

  if (q.get("debug") === "1" || q.get("debug") === "true") {
    $("dbg").style.display = "block";
  }

  // ---------- Керування DPR та якістю рендерера ----------
  function applyDpr() {
    if (!scene.renderer) return;
    const target = Quality.dpr;
    if (Math.abs(scene.renderer.getPixelRatio() - target) > 0.01) {
      scene.renderer.setPixelRatio(target);
      scene.resize();
    }
  }

  scene.addEventListener("renderstart", () => {
    scene.renderer.localClippingEnabled = false;
    applyDpr();
  });
  scene.addEventListener("rendererresize", applyDpr);
  window.addEventListener("resize", () => {
    if (ar.arState !== "ready" && scene.camera && scene.canvas) {
      const w = scene.canvas.clientWidth || window.innerWidth;
      const h = scene.canvas.clientHeight || window.innerHeight;
      if (w > 0 && h > 0) {
        scene.camera.aspect = w / h;
        scene.camera.near = 10;
        scene.camera.far = 100000;
        scene.camera.updateProjectionMatrix();
      }
    }
  });

  // ---------- Інтерфейс, статус та спливаючі панелі ----------
  let toastT = 0, coachT = 0, scanAssistT = 0;

  function setState(cls, text) {
    $("state").className = "status-chip" + (cls ? " " + cls : "");
    if ($("stateTxt").textContent !== text) $("stateTxt").textContent = text;
  }

  function setHidden(id, hide) {
    const el = $(id);
    if (el) el.classList.toggle("hide", !!hide);
    syncOverlayBodyClass();
  }

  function syncOverlayBodyClass() {
    const anyOpen =
      !$("settingsSheet").classList.contains("hide") ||
      !$("routeSheet").classList.contains("hide") ||
      !$("card").classList.contains("hide") ||
      !$("atmPop").classList.contains("hide");
    document.body.classList.toggle("overlay-open", anyOpen);
  }

  function syncDrawerModeCards() {
    const in360 = S.insp;
    $("mCard360").classList.toggle("on", in360);
    $("mCardAR").classList.toggle("on", !in360);
  }

  function toast(text, ms = 2100) {
    $("toastTxt").textContent = text;
    $("toast").classList.remove("hide");
    clearTimeout(toastT);
    toastT = setTimeout(() => $("toast").classList.add("hide"), ms);
  }

  function coachOnce(key, text, ms = 5500) {
    let seen = false;
    try { seen = localStorage.getItem("karpaty_hint_" + key) === "1"; } catch (_) {}
    if (seen) return;
    clearTimeout(coachT);
    $("coachTxt").textContent = text;
    $("coach").classList.remove("hide");
    coachT = setTimeout(() => $("coach").classList.add("hide"), ms);
  }

  function dismissCoach(markKey) {
    clearTimeout(coachT);
    $("coach").classList.add("hide");
    if (markKey) {
      try { localStorage.setItem("karpaty_hint_" + markKey, "1"); } catch (_) {}
    }
  }

  function openSideDrawer(open) {
    if (open) closeAllOverlays("settings");
    $("settingsSheet").classList.toggle("hide", !open);
    $("drawerScrim").classList.toggle("hide", !open);
    $("bMenu").classList.toggle("on", open);
    $("bMenu").setAttribute("aria-expanded", String(open));
    syncDrawerModeCards();
    syncOverlayBodyClass();
  }

  function closeAllOverlays(except) {
    if (except !== "atm") {
      $("atmPop").classList.add("hide");
      $("bAtm").setAttribute("aria-expanded", "false");
    }
    if (except !== "route") $("routeSheet").classList.add("hide");
    if (except !== "card") $("card").classList.add("hide");
    if (except !== "settings") {
      $("settingsSheet").classList.add("hide");
      $("drawerScrim").classList.add("hide");
      $("bMenu").classList.remove("on");
      $("bMenu").setAttribute("aria-expanded", "false");
    }
    syncOverlayBodyClass();
  }

  function scanUI(on) {
    const show = on && !S.insp;
    $("scan").classList.toggle("hide", !show);
    clearTimeout(scanAssistT);
    $("scanAssist").classList.add("hide");
    if (show) {
      scanAssistT = setTimeout(() => {
        if (!S.shown && !S.insp && !document.body.classList.contains("pre-flight")) {
          $("scanAssist").classList.remove("hide");
        }
      }, 6000);
    }
  }

  function syncArModeUI() {
    const showSeg = S.shown && !S.insp && !S.exiting;
    $("arModeWrap").classList.toggle("hide", !showSeg);
    const isMove = S.mode === "move";
    $("segMove").classList.toggle("on", isMove);
    $("segMove").setAttribute("aria-pressed", String(isMove));
    $("segRot").classList.toggle("on", !isMove);
    $("segRot").setAttribute("aria-pressed", String(!isMove));
    syncDrawerModeCards();
  }

  function isModifiedPose() {
    if (H.t >= 0 || H.done) return true;
    if (S.insp) {
      const q0 = Q0();
      return Math.abs(S.iz - 1) > 0.04 || Math.abs(S.px) > 15 || Math.abs(S.py) > 15 || Math.abs(S.yaw) > 0.08 || S.q.angleTo(q0) > 0.08;
    }
    return Math.abs(S.x - DEF.x) > 0.02 || Math.abs(S.y - DEF.y) > 0.02 || Math.abs(S.scale - DEF.scale) > 0.04 || Math.abs(S.yaw - DEF.yaw) > 0.08 || Math.abs(S.tilt - DEF.tilt) > 0.05;
  }

  let lastDirtyBtn = false;
  function syncResetHighlight() {
    const dirty = isModifiedPose();
    if (dirty !== lastDirtyBtn) {
      $("bReset").classList.toggle("dirty", dirty);
      lastDirtyBtn = dirty;
    }
  }

  // ---------- Одноразове захоплення розмитого фону в «Огляд 360°» (0% CSS video blur) ----------
  const blurTmp = document.createElement("canvas");
  blurTmp.width = 64;
  blurTmp.height = 114;

  function captureStudioBackdrop() {
    const W = 160, H = 284;
    if (studioBg.width !== W) {
      studioBg.width = W;
      studioBg.height = H;
    }
    const g = studioBg.getContext("2d");
    const vid = document.querySelector("video");

    if (vid && vid.videoWidth > 0 && vid.readyState >= 2) {
      const tg = blurTmp.getContext("2d");
      const k = Math.max(blurTmp.width / vid.videoWidth, blurTmp.height / vid.videoHeight);
      const dw = vid.videoWidth * k, dh = vid.videoHeight * k;
      tg.drawImage(vid, (blurTmp.width - dw) * 0.5, (blurTmp.height - dh) * 0.5, dw, dh);

      g.save();
      if ("filter" in g) g.filter = "blur(6px)";
      g.drawImage(blurTmp, -8, -8, W + 16, H + 16);
      g.restore();

      g.fillStyle = "rgba(11, 25, 20, 0.62)";
      g.fillRect(0, 0, W, H);
    } else {
      const bg = g.createLinearGradient(0, 0, 0, H);
      bg.addColorStop(0, "#0B1914");
      bg.addColorStop(0.48, "#132A22");
      bg.addColorStop(1, "#091510");
      g.fillStyle = bg;
      g.fillRect(0, 0, W, H);
    }

    const glow = g.createRadialGradient(W * 0.5, H * 0.42, 6, W * 0.5, H * 0.42, W * 0.78);
    glow.addColorStop(0, "rgba(233, 180, 76, 0.13)");
    glow.addColorStop(0.55, "rgba(31, 78, 61, 0.22)");
    glow.addColorStop(1, "rgba(6, 14, 11, 0.72)");
    g.fillStyle = glow;
    g.fillRect(0, 0, W, H);
  }

  function pauseMindAR() {
    const s = sys();
    if (!s || !s.controller || ar.arState !== "ready") return;
    try {
      s.pause(false);
      if (s.video) s.video.style.visibility = "hidden";
      ar.arState = "paused";
      ar.trackingState = "PAUSED_360";
      log("arPaused");
    } catch (_) {}
  }

  function resumeMindAR() {
    const s = sys();
    if (!s || !s.controller || ar.arState !== "paused") return;
    try {
      if (s.video) s.video.style.visibility = "visible";
      s.unpause();
      ar.arState = "ready";
      resetPoseFilter();
      S.shown = false;
      rig.object3D.visible = false;
      rig.object3D.scale.setScalar(0.0001);
      ar.trackingState = "SCANNING";
      log("arResumed");
    } catch (_) {}
  }

  // ---------- Pose Sanity Filter + Grace Period (500 мс) на targetLost ----------
  let poseHooked = false, hasTracked = false, inGrace = false, graceTimer = 0, outlierStreak = 0;
  const lastGoodPos = new THREE.Vector3();
  const lastGoodMat = new THREE.Matrix4();
  const candMat = new THREE.Matrix4();
  const GRACE_MS = 500, MIN_CM = 15, MAX_CM = 180, MAX_STEP_CM = 38;

  function resetPoseFilter() {
    clearTimeout(graceTimer);
    hasTracked = false;
    inGrace = false;
    outlierStreak = 0;
  }

  function installPoseSanityFilter() {
    if (poseHooked) return;
    const comp = anchor.components && anchor.components["mindar-image-target"];
    if (!comp) return;
    poseHooked = true;

    comp.updateWorldMatrix = function (rawMatrix) {
      if (S.insp || ar.arState === "paused") return;

      if (rawMatrix === null) {
        if (!hasTracked) {
          this.el.object3D.visible = false;
          this.el.object3D.matrix.copy(this.invisibleMatrix);
          ar.trackingState = "SCANNING";
          return;
        }
        if (!inGrace) {
          inGrace = true;
          ar.trackingState = "GRACE";
          clearTimeout(graceTimer);
          graceTimer = setTimeout(() => {
            if (!inGrace) return;
            inGrace = false;
            hasTracked = false;
            outlierStreak = 0;
            this.el.object3D.visible = false;
            this.el.object3D.matrix.copy(this.invisibleMatrix);
            ar.trackingState = "SCANNING";
            this.el.emit("targetLost");
          }, GRACE_MS);
        }
        return;
      }

      candMat.fromArray(rawMatrix);
      if (this.postMatrix) candMat.multiply(this.postMatrix);
      const e = candMat.elements;
      const px = e[12], py = e[13], pz = e[14];
      if (!Number.isFinite(px + py + pz)) return;

      const distCm = Math.hypot(px, py, pz) / UNITS_PER_CM;
      if (distCm < MIN_CM || distCm > MAX_CM) return;

      if (hasTracked && !inGrace) {
        const stepCm = Math.hypot(px - lastGoodPos.x, py - lastGoodPos.y, pz - lastGoodPos.z) / UNITS_PER_CM;
        if (stepCm > MAX_STEP_CM && ++outlierStreak < 3) return;
      }

      outlierStreak = 0;
      if (inGrace) {
        clearTimeout(graceTimer);
        inGrace = false;
      }

      lastGoodPos.set(px, py, pz);
      lastGoodMat.copy(candMat);
      const wasTracked = hasTracked;
      hasTracked = true;
      ar.trackingState = "TRACKING";

      this.el.object3D.visible = true;
      this.el.object3D.matrix.copy(lastGoodMat);
      this.el.emit("targetUpdate");
      if (!wasTracked) this.el.emit("targetFound");
    };
  }

  // ---------- Освітлення та 4 атмосфери ----------
  let amb, hemi, dirLight;
  function setupLights() {
    if (amb) return;
    amb = new THREE.AmbientLight(0xffffff, 0.95);
    hemi = new THREE.HemisphereLight(0xdfeaff, 0x2b3a2f, 0.55);
    dirLight = new THREE.DirectionalLight(0xfff3da, 2.1);
    dirLight.position.set(-0.6, 1.4, 1.0);
    scene.object3D.add(amb, hemi, dirLight, dirLight.target);
  }

  const ATM = [
    { id: "day", name: "День", ambC: new THREE.Color(0xffffff), ai: 0.95, skyC: new THREE.Color(0xdfeaff), gndC: new THREE.Color(0x2b3a2f), hi: 0.55, dirC: new THREE.Color(0xfff3da), di: 2.1, ap: new THREE.Vector3(-0.6, -0.9, 1.4).normalize(), cp: new THREE.Vector3(-1.2, 1.8, 1.0).normalize(), night: 0, dusk: 0, snow: 0 },
    { id: "dusk", name: "Захід", ambC: new THREE.Color(0xffd2a6), ai: 0.55, skyC: new THREE.Color(0xffa56a), gndC: new THREE.Color(0x2a2038), hi: 0.50, dirC: new THREE.Color(0xff8a3d), di: 2.85, ap: new THREE.Vector3(1.5, -0.35, 0.6).normalize(), cp: new THREE.Vector3(1.9, 0.5, 0.5).normalize(), night: 0, dusk: 1, snow: 0 },
    { id: "night", name: "Ніч", ambC: new THREE.Color(0x7f94ff), ai: 0.24, skyC: new THREE.Color(0x3f55b0), gndC: new THREE.Color(0x0a0f22), hi: 0.28, dirC: new THREE.Color(0xa9bcff), di: 0.72, ap: new THREE.Vector3(-1.0, 0.8, 1.0).normalize(), cp: new THREE.Vector3(-1.0, 1.5, 1.2).normalize(), night: 1, dusk: 0, snow: 0 },
    { id: "snow", name: "Сніг", ambC: new THREE.Color(0xe8f0ff), ai: 0.95, skyC: new THREE.Color(0xf2f6ff), gndC: new THREE.Color(0x8fa0b8), hi: 0.60, dirC: new THREE.Color(0xffffff), di: 1.18, ap: new THREE.Vector3(-0.6, -0.9, 1.4).normalize(), cp: new THREE.Vector3(-1.2, 1.8, 1.0).normalize(), night: 0, dusk: 0, snow: 1 }
  ];

  const E = { night: 0, dusk: 0, snow: 0 };
  const curAtm = {
    amb: new THREE.Color(0xffffff), ai: 0.95,
    sky: new THREE.Color(0xdfeaff), gnd: new THREE.Color(0x2b3a2f), hi: 0.55,
    dc: new THREE.Color(0xfff3da), di: 2.1,
    ap: new THREE.Vector3(-0.6, -0.9, 1.4).normalize(),
    cp: new THREE.Vector3(-1.2, 1.8, 1.0).normalize()
  };
  let atmI = clamp(+(q.get("atm") ?? 0) || 0, 0, 3);
  let atmTransitioning = true;
  const dirW_AR = new THREE.Vector3(), dirW_Cam = new THREE.Vector3();

  function applyAtm(dt, snap) {
    if (!amb) return;
    const T = ATM[atmI];
    const instant = snap || Quality.reducedMotion;
    if (atmTransitioning || instant) {
      const k = instant ? 1 : 1 - Math.exp(-dt / 360);
      curAtm.amb.lerp(T.ambC, k); curAtm.ai = lerp(curAtm.ai, T.ai, k);
      curAtm.sky.lerp(T.skyC, k); curAtm.gnd.lerp(T.gndC, k); curAtm.hi = lerp(curAtm.hi, T.hi, k);
      curAtm.dc.lerp(T.dirC, k); curAtm.di = lerp(curAtm.di, T.di, k);
      curAtm.ap.lerp(T.ap, k); curAtm.cp.lerp(T.cp, k);
      E.night = lerp(E.night, T.night, k);
      E.dusk = lerp(E.dusk, T.dusk, k);
      E.snow = lerp(E.snow, T.snow, k);

      amb.color.copy(curAtm.amb); amb.intensity = curAtm.ai;
      hemi.color.copy(curAtm.sky); hemi.groundColor.copy(curAtm.gnd); hemi.intensity = curAtm.hi;
      dirLight.color.copy(curAtm.dc); dirLight.intensity = curAtm.di;

      if (Math.abs(curAtm.ai - T.ai) < 0.002 && Math.abs(E.night - T.night) < 0.002 && Math.abs(E.snow - T.snow) < 0.002 && Math.abs(E.dusk - T.dusk) < 0.002) {
        E.night = T.night; E.dusk = T.dusk; E.snow = T.snow;
        atmTransitioning = false;
      }
    }

    if (S.shown && anchor.object3D.visible) {
      dirW_AR.copy(curAtm.ap).transformDirection(anchor.object3D.matrixWorld);
    } else {
      dirW_AR.copy(curAtm.cp);
    }
    if (scene.camera) {
      dirW_Cam.copy(curAtm.cp).transformDirection(scene.camera.matrixWorld);
    } else {
      dirW_Cam.copy(curAtm.cp);
    }
    dirLight.position.lerpVectors(dirW_AR, dirW_Cam, S.k).multiplyScalar(10);
  }

  function setAtm(i, quiet) {
    atmI = ((i % ATM.length) + ATM.length) % ATM.length;
    atmTransitioning = true;
    const T = ATM[atmI];
    $("atmTxt").textContent = T.name + " ▾";
    $("bAtm").classList.toggle("on", atmI > 0);
    $("gDusk").style.opacity = T.id === "dusk" ? "1" : "0";
    $("gNight").style.opacity = T.id === "night" ? "1" : "0";
    $("gSnow").style.opacity = T.id === "snow" ? "1" : "0";

    document.querySelectorAll(".atm-pill, .atm-card").forEach(btn => {
      const active = Number(btn.dataset.atm) === atmI;
      btn.classList.toggle("on", active);
      btn.setAttribute("aria-pressed", String(active));
    });

    Snd.mood(T.night, T.snow);
    applyAtm(16, Quality.reducedMotion);
    log("atm:" + T.id);
    if (!quiet) {
      toast("Погода: " + T.name, 1400);
      vib(8);
    }
  }

  // ---------- Об'єднаний пін мандрівника (1 draw call) ----------
  function buildMergedPin(amberHex) {
    const parts = [
      { g: new THREE.SphereGeometry(0.0055, 16, 12), y: 0.0165, z: 0, rx: 0, col: new THREE.Color(amberHex) },
      { g: new THREE.ConeGeometry(0.0042, 0.012, 14), y: 0.0065, z: 0, rx: Math.PI, col: new THREE.Color(amberHex) },
      { g: new THREE.SphereGeometry(0.002, 10, 8), y: 0.0165, z: 0.0036, rx: 0, col: new THREE.Color(0xffffff) }
    ];
    let vTotal = 0, iTotal = 0;
    const m4 = new THREE.Matrix4();
    parts.forEach(p => {
      m4.makeRotationX(p.rx).setPosition(0, p.y, p.z);
      p.g.applyMatrix4(m4);
      vTotal += p.g.attributes.position.count;
      iTotal += p.g.index.count;
    });
    const pos = new Float32Array(vTotal * 3);
    const norm = new Float32Array(vTotal * 3);
    const col = new Float32Array(vTotal * 3);
    const idx = new Uint16Array(iTotal);
    let vOff = 0, iOff = 0;
    parts.forEach(p => {
      const pa = p.g.attributes.position.array, na = p.g.attributes.normal.array, ia = p.g.index.array;
      pos.set(pa, vOff * 3);
      norm.set(na, vOff * 3);
      for (let i = 0, cnt = p.g.attributes.position.count; i < cnt; i++) {
        col[(vOff + i) * 3] = p.col.r;
        col[(vOff + i) * 3 + 1] = p.col.g;
        col[(vOff + i) * 3 + 2] = p.col.b;
      }
      for (let i = 0; i < ia.length; i++) idx[iOff + i] = ia[i] + vOff;
      vOff += p.g.attributes.position.count;
      iOff += ia.length;
      p.g.dispose();
    });
    const merged = new THREE.BufferGeometry();
    merged.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    merged.setAttribute("normal", new THREE.BufferAttribute(norm, 3));
    merged.setAttribute("color", new THREE.BufferAttribute(col, 3));
    merged.setIndex(new THREE.BufferAttribute(idx, 1));
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, emissive: 0x4b3308, roughness: 0.42, metalness: 0.08 });
    const mesh = new THREE.Mesh(merged, mat);
    mesh.visible = false;
    mesh.userData.fx = 1;
    return mesh;
  }

  // ---------- Ініціалізація асетів із чесним прогрес-баром ----------
  let fx = null, tube = null, pin = null, trailPts = null, ringS = null, route = null, POI = [];
  const AMBER = 0xE9B44C;
  const TRAIL_N = 9;
  let bootPct = 0;

  function setProgress(pct, stageTxt) {
    bootPct = Math.max(bootPct, Math.min(100, Math.round(pct)));
    const fill = $("progFill"), pTxt = $("progPct"), sTxt = $("progStage");
    if (fill) fill.style.transform = `scaleX(${Math.max(0.04, bootPct / 100).toFixed(3)})`;
    if (pTxt) pTxt.textContent = bootPct + "%";
    if (sTxt && stageTxt) sTxt.textContent = stageTxt;
  }

  async function fetchModelBlobWithProgress(url) {
    const res = await fetch(url);
    if (!res.ok) throw new Error("GLB load HTTP " + res.status);
    const total = Number(res.headers.get("content-length")) || 1133028;
    if (!res.body || !res.body.getReader) {
      const b = await res.blob();
      setProgress(70, "3D-діораму завантажено…");
      return b;
    }
    const reader = res.body.getReader();
    const chunks = [];
    let received = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      received += value.byteLength;
      setProgress(15 + Math.min(55, (received / total) * 55), "Завантаження 3D-діорами…");
    }
    return new Blob(chunks, { type: "model/gltf-binary" });
  }

  let assetsPromise = null;
  function ensureAssetsLoaded() {
    if (assetsPromise) return assetsPromise;
    assetsPromise = (async () => {
      setProgress(8, "Ініціалізація 3D-сцени…");
      if (!scene.hasLoaded) {
        await new Promise(res => scene.addEventListener("loaded", res, { once: true }));
      }
      setupLights();
      installPoseSanityFilter();
      setProgress(15, "Завантаження 3D-діорами…");

      const [routeData, glbBlob] = await Promise.all([
        fetch("./assets/data/route.json").then(r => r.json()),
        fetchModelBlobWithProgress("./assets/model_optimized.glb")
      ]);
      route = routeData;

      setProgress(74, "Розпакування геометрії рельєфу…");
      const blobUrl = URL.createObjectURL(glbBlob);
      await new Promise((resolve, reject) => {
        const onLoad = () => { cleanup(); resolve(); };
        const onErr = e => { cleanup(); reject(e); };
        const cleanup = () => {
          mdl.removeEventListener("model-loaded", onLoad);
          mdl.removeEventListener("model-error", onErr);
          setTimeout(() => URL.revokeObjectURL(blobUrl), 500);
        };
        mdl.addEventListener("model-loaded", onLoad);
        mdl.addEventListener("model-error", onErr);
        mdl.setAttribute("scale", "2.6 2.6 2.6");
        mdl.setAttribute("src", blobUrl);
      });

      setProgress(86, "Підготовка шейдерів та маршруту…");
      buildExtras();
      setProgress(100, "Готово до перегляду");
    })();
    return assetsPromise;
  }

  function buildExtras() {
    const root = mdl.object3D;
    fx = FX.create(root, route, { tier: Quality.tier, renderer: scene.renderer });
    const ext = fx.ext, curve = fx.curve;

    tube = new THREE.Mesh(
      new THREE.TubeGeometry(curve, 180, 0.0017, 6, false),
      new THREE.MeshBasicMaterial({ color: AMBER })
    );
    tube.geometry.setDrawRange(0, 0);
    tube.frustumCulled = false;
    tube.visible = false;
    tube.userData.fx = 1;
    ext.add(tube);

    pin = buildMergedPin(AMBER);
    ext.add(pin);

    const trGeo = new THREE.BufferGeometry();
    trGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(TRAIL_N * 3), 3));
    const trCols = new Float32Array(TRAIL_N * 3);
    for (let i = 0; i < TRAIL_N; i++) {
      const fade = 0.82 - i * 0.085;
      trCols[i * 3] = 0.91 * fade;
      trCols[i * 3 + 1] = 0.71 * fade;
      trCols[i * 3 + 2] = 0.30 * fade;
    }
    trGeo.setAttribute("color", new THREE.BufferAttribute(trCols, 3));
    trailPts = new THREE.Points(
      trGeo,
      new THREE.PointsMaterial({
        size: 0.011, map: FX.glowTex, transparent: true, opacity: 0.9,
        depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true, vertexColors: true
      })
    );
    trailPts.visible = false;
    trailPts.frustumCulled = false;
    trailPts.userData.fx = 1;
    ext.add(trailPts);

    ringS = new THREE.Mesh(
      new THREE.RingGeometry(0.004, 0.0056, 36),
      new THREE.MeshBasicMaterial({ color: AMBER, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false })
    );
    ringS.rotation.x = -Math.PI / 2;
    ringS.position.set(route.summit[0], route.summit[1] + 0.0025, route.summit[2]);
    ringS.visible = false;
    ringS.userData.fx = 1;
    ext.add(ringS);

    const lift = (p, h) => [p[0], p[1] + h, p[2]], tr = route.trail;
    // Географічний порядок точок строго вздовж підйому стежкою від 0 км до 12 км:
    POI = [
      { n: "Старт", meta: "0 км · висота 880 м", p: lift(route.sign, 0.016), t: "Дерев'яний вказівник «Маршрут № 1 / Вершина»: звідси починається підйом на хребет." },
      { n: "Намет", meta: "3,1 км · висота 910 м", p: lift(route.tent, 0.016), t: "Затишна галявина привалу біля стежки. У режимах «Захід» та «Ніч» тут світиться теплий ліхтар." },
      { n: "Стежка", meta: "5,8 км · висота 1085 м", p: lift(tr[48], 0.01), t: "Маркований гірський серпантин серед смерек. Стрілочками можна переходити між ділянками маршруту." },
      { n: "Ліс", meta: "9,1 км · висота 1355 м", p: [0.055, 0.1, -0.055], t: "Верхній смерековий пояс: 65 ялин різної висоти та 12 кам'яних валунів уздовж крутого схилу." },
      { n: "Вершина", meta: "12 км · висота 1520 м", p: lift(route.summit, 0.038), t: "Кам'яний тур (каїрн) із прапором — найвища оглядова точка діорами (+640 м набору)." }
    ];

    buildHS();
    RouteProfile.init($("profileHost"), route, POI, idx => {
      stepToRoutePoint(idx, true);
    });

    fx.prewarm(scene.renderer, scene.object3D, scene.camera);
    if (scene.renderer) scene.renderer.localClippingEnabled = false;

    S.ready = true;
    ["bHike", "bInsp", "bTour"].forEach(id => { $(id).disabled = false; });
    log("extrasReady");
  }

  Quality.onChange((tier, mode) => {
    applyDpr();
    if (fx) fx.setTier(tier);
    syncQualityUI(tier, mode);
  });

  // ---------- POI-мітки (translate3d з кешем 0.5 px + raycast лише по рельєфу <= 5 разів/с при isDirty) ----------
  const hsEl = [], hsCache = [], occl = [];
  const rc = new THREE.Raycaster();
  const vPOI = new THREE.Vector3(), vWorld = new THREE.Vector3(), vCamPos = new THREE.Vector3();
  const vRayDir = new THREE.Vector3(), vScale = new THREE.Vector3();
  let occTimer = 999;
  const lastPoseSnap = { yaw: NaN, iz: NaN, px: NaN, py: NaN, qx: NaN, qy: NaN, qz: NaN, qw: NaN };

  function buildHS() {
    const box = $("hs"), dots = $("cardDots");
    box.innerHTML = "";
    dots.innerHTML = "";
    hsEl.length = 0;
    hsCache.length = 0;
    POI.forEach((p, i) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "hs";
      b.setAttribute("aria-label", `Точка ${i + 1}: ${p.n}`);
      b.innerHTML = `<span class="hs-core">${i + 1}</span><span class="hs-lbl">${p.n}</span>`;
      b.addEventListener("click", e => {
        e.stopPropagation();
        api.focus(i, true);
      });
      box.appendChild(b);
      hsEl.push(b);
      hsCache.push({ x: -999, y: -999, show: false, sel: false });
      dots.appendChild(document.createElement("i"));
    });
  }

  function checkPoseDirty() {
    const qCur = S.q;
    const dirty =
      Math.abs(S.yaw - lastPoseSnap.yaw) > 1e-4 ||
      Math.abs(S.iz - lastPoseSnap.iz) > 1e-4 ||
      Math.abs(S.px - lastPoseSnap.px) > 0.2 ||
      Math.abs(S.py - lastPoseSnap.py) > 0.2 ||
      Math.abs(qCur.x - lastPoseSnap.qx) > 1e-4 ||
      Math.abs(qCur.y - lastPoseSnap.qy) > 1e-4 ||
      Math.abs(qCur.z - lastPoseSnap.qz) > 1e-4 ||
      Math.abs(qCur.w - lastPoseSnap.qw) > 1e-4;
    if (dirty) {
      lastPoseSnap.yaw = S.yaw; lastPoseSnap.iz = S.iz;
      lastPoseSnap.px = S.px; lastPoseSnap.py = S.py;
      lastPoseSnap.qx = qCur.x; lastPoseSnap.qy = qCur.y;
      lastPoseSnap.qz = qCur.z; lastPoseSnap.qw = qCur.w;
    }
    return dirty;
  }

  let poseNeedsRaycast = true;
  function updateHS(dt) {
    const on = S.insp && S.k > 0.85 && !S.exiting;
    if (!on) {
      for (let i = 0; i < hsEl.length; i++) {
        if (hsCache[i].show) {
          hsEl[i].classList.remove("show");
          hsCache[i].show = false;
        }
      }
      return;
    }

    const W = scene.canvas.clientWidth, Hh = scene.canvas.clientHeight;
    if (!W || !Hh) return;

    if (checkPoseDirty()) poseNeedsRaycast = true;
    occTimer += dt;
    const doOcc = poseNeedsRaycast && occTimer >= 200;
    if (doOcc) {
      occTimer = 0;
      poseNeedsRaycast = false;
      scene.camera.getWorldPosition(vCamPos);
      mdl.object3D.getWorldScale(vScale);
    }

    mdl.object3D.updateWorldMatrix(true, false);
    const terrainOnly = fx ? fx.terrainMeshes : [];

    for (let i = 0; i < POI.length; i++) {
      const p = POI[i], el = hsEl[i], cache = hsCache[i];
      vPOI.set(p.p[0], p.p[1], p.p[2]);
      mdl.object3D.localToWorld(vPOI);
      vWorld.copy(vPOI);
      vPOI.project(scene.camera);

      if (doOcc && terrainOnly.length) {
        const d = vWorld.distanceTo(vCamPos);
        vRayDir.copy(vWorld).sub(vCamPos).normalize();
        rc.set(vCamPos, vRayDir);
        rc.far = d;
        const hit = rc.intersectObjects(terrainOnly, false)[0];
        occl[i] = !!(hit && hit.distance < d - 0.016 * vScale.x);
      }

      const rawVis = vPOI.z < 1 && Math.abs(vPOI.x) < 1.04 && Math.abs(vPOI.y) < 1.04 && !occl[i];
      let rx = cache.x, ry = cache.y, vis = false;
      if (rawVis) {
        rx = Math.round(((vPOI.x + 1) * 0.5 * W) * 2) / 2;
        ry = Math.round(((1 - vPOI.y) * 0.5 * Hh) * 2) / 2;
        const bottomPanelOpen = !$("card").classList.contains("hide") || !$("routeSheet").classList.contains("hide");
        const maxSafeY = bottomPanelOpen ? Hh - 265 : Hh - 94;
        vis = ry >= 68 && ry <= maxSafeY;
        if (vis && (rx !== cache.x || ry !== cache.y)) {
          el.style.transform = `translate3d(${rx}px, ${ry}px, 0)`;
          cache.x = rx;
          cache.y = ry;
        }
      }
      if (vis !== cache.show) {
        el.classList.toggle("show", vis);
        cache.show = vis;
      }
      const sel = S.focus === i;
      if (sel !== cache.sel) {
        el.classList.toggle("sel", sel);
        cache.sel = sel;
      }
    }
  }

  function showCard(i) {
    const p = POI[i];
    if (!p) return;
    closeAllOverlays("card");
    $("cardNum").textContent = i + 1;
    $("cardTitle").textContent = p.n;
    $("cardMeta").textContent = p.meta;
    $("cardTxt").textContent = p.t;
    [...$("cardDots").children].forEach((d, j) => d.classList.toggle("on", j === i));
    setHidden("card", false);
  }
  const hideCard = () => setHidden("card", true);

  // ---------- Проєкція точки екрана на площину обкладинки в AR ----------
  const rcp = new THREE.Raycaster(), invMat = new THREE.Matrix4();
  const tmpO = new THREE.Vector3(), tmpD = new THREE.Vector3(), ndc = new THREE.Vector2();
  let canvasRect = null;
  window.addEventListener("resize", () => { canvasRect = null; });

  function planePoint(cx, cy) {
    if (!scene.canvas) return null;
    if (!canvasRect) canvasRect = scene.canvas.getBoundingClientRect();
    const r = canvasRect;
    ndc.set(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
    rcp.setFromCamera(ndc, scene.camera);
    anchor.object3D.updateMatrixWorld(true);
    invMat.copy(anchor.object3D.matrixWorld).invert();
    tmpO.copy(rcp.ray.origin).applyMatrix4(invMat);
    tmpD.copy(rcp.ray.direction).transformDirection(invMat);
    if (Math.abs(tmpD.z) < 1e-4) return null;
    const t = (0.004 - tmpO.z) / tmpD.z;
    if (t < 0) return null;
    return { x: tmpO.x + tmpD.x * t, y: tmpO.y + tmpD.y * t };
  }

  const tweenHome = () => {
    S.last = performance.now();
    if (Quality.reducedMotion) {
      S.x = DEF.x; S.y = DEF.y; S.scale = DEF.scale; S.yaw = DEF.yaw; S.tilt = DEF.tilt;
      S.tween = null;
    } else {
      S.tween = { t: 0, f: { x: S.x, y: S.y, scale: S.scale, yaw: S.yaw, tilt: S.tilt }, d: 420 };
    }
    S.vel = 0; S.velP = 0;
  };

  const UNIT = () => {
    const p = scene.camera.projectionMatrix.elements[5] || 2.414;
    return (2 * D / p) / (scene.canvas.clientHeight || window.innerHeight || 800);
  };

  const qx = new THREE.Quaternion(), qz = new THREE.Quaternion();
  const AX = new THREE.Vector3(1, 0, 0), AZ = new THREE.Vector3(0, 0, 1);
  const interrupt = () => {
    S.focus = -1;
    if (S.tour) {
      S.tour = null;
      $("bTour").classList.remove("on");
      $("bTour").setAttribute("aria-pressed", "false");
      $("tourTxt").textContent = "Екскурсія";
    }
  };

  Gestures.init({
    surface: $("touch"),
    enabled: () => !document.body.classList.contains("pre-flight") && (S.shown || (S.insp && !S.trans)) && !S.exiting,
    onStart: () => {
      dismissCoach(S.insp ? "insp" : "ar");
      $("atmPop").classList.add("hide");
      $("bAtm").setAttribute("aria-expanded", "false");
      syncOverlayBodyClass();
      canvasRect = scene.canvas ? scene.canvas.getBoundingClientRect() : null;
      S.vel = 0; S.velP = 0; S.dragging = true; S.last = performance.now();
      if (S.insp && (S.focus >= 0 || S.tour)) {
        interrupt();
        hideCard();
      }
    },
    onEnd: () => {
      S.dragging = false;
      S.last = performance.now();
      syncResetHighlight();
    },
    onTap: () => {
      $("atmPop").classList.add("hide");
      $("bAtm").setAttribute("aria-expanded", "false");
      syncOverlayBodyClass();
    },
    onDrag1: d => {
      S.last = performance.now();
      if (S.insp) {
        const dy = d.dy * 0.0085;
        S.yaw += d.dx * 0.0105;
        qx.setFromAxisAngle(AX, dy);
        S.q.premultiply(qx).normalize();
        if (!Quality.reducedMotion) {
          S.vel = clamp((d.dx * 0.0105) / d.dt, -0.004, 0.004);
          S.velP = clamp(dy / d.dt, -0.004, 0.004);
        }
        return;
      }
      if (S.mode === "move") {
        const a = planePoint(d.px, d.py), b = planePoint(d.x, d.y);
        if (!a || !b) return;
        S.x = clamp(S.x + b.x - a.x, -0.38, 0.38);
        S.y = clamp(S.y + b.y - a.y, -0.589, 0.589);
      } else {
        S.yaw += d.dx * 0.011;
        S.tilt = clamp(S.tilt + d.dy * 0.009, -0.45, 1.25);
        if (!Quality.reducedMotion) S.vel = clamp((d.dx * 0.011) / d.dt, -0.004, 0.004);
      }
    },
    onPinch: g => {
      S.last = performance.now();
      if (S.insp) {
        S.iz = clamp(S.iz * g.ratio, 0.45, 4.2);
        qz.setFromAxisAngle(AZ, g.da);
        S.q.premultiply(qz).normalize();
        const u = UNIT();
        S.px = clamp(S.px + g.dmx * u, -1.4 * UW, 1.4 * UW);
        S.py = clamp(S.py - g.dmy * u, -2 * UW, 2 * UW);
        return;
      }
      S.scale = clamp(S.scale * g.ratio, 0.45, 2.4);
      S.yaw -= g.da;
      const a = planePoint(g.pmx, g.pmy), b = planePoint(g.mx, g.my);
      if (a && b) {
        S.x = clamp(S.x + b.x - a.x, -0.38, 0.38);
        S.y = clamp(S.y + b.y - a.y, -0.589, 0.589);
      }
    },
    onWheel: r => {
      if (S.insp) S.iz = clamp(S.iz * r, 0.45, 4.2);
      else S.scale = clamp(S.scale * r, 0.45, 2.4);
      S.last = performance.now();
      syncResetHighlight();
    },
    onDoubleTap: () => {
      if (S.insp) {
        api.resetView();
        toast("Ракурс скинуто", 1300);
      } else {
        tweenHome();
        toast("Положення скинуто", 1300);
      }
      vib(10);
      syncResetHighlight();
    }
  });

  // ---------- Режим «Огляд 360°» (зі збереженням attach для inspRig та паузою MindAR) ----------
  const inspRig = new THREE.Group();
  inspRig.name = "inspRig";
  let fromPose = null;

  const sBase = () => {
    const pr = scene.camera.projectionMatrix.elements;
    const p0 = pr[0] || 1.35, p5 = pr[5] || 2.414;
    const visW = (2 * D) / p0, visH = (2 * D) / p5;
    return (0.80 * Math.min(visW, visH)) / (2 * 0.364);
  };

  const api = (window.__ar.api = {
    enter() {
      if (S.insp || S.trans || !S.ready) return;
      interrupt();
      if (fx && fx.scanning) fx.skipScan();

      captureStudioBackdrop();
      pauseMindAR();

      S.insp = true;
      S.exiting = false;
      S.kt = Quality.reducedMotion ? 1 : 0;
      S.trans = !Quality.reducedMotion;
      S.q = Q0();
      poseNeedsRaycast = true;

      document.body.classList.add("studio", "insp");
      scene.camera.add(inspRig);
      scene.camera.updateMatrixWorld(true);

      if (ar.arState === "idle") {
        const w = scene.canvas.clientWidth || window.innerWidth;
        const h = scene.canvas.clientHeight || window.innerHeight;
        scene.camera.aspect = w / h;
        scene.camera.near = 10;
        scene.camera.far = 100000;
        scene.camera.updateProjectionMatrix();
      }

      if (S.shown && anchor.object3D.visible) {
        anchor.object3D.updateMatrixWorld(true);
        inspRig.attach(dio.object3D);
        fromPose = { p: dio.object3D.position.clone(), q: dio.object3D.quaternion.clone(), s: dio.object3D.scale.x };
      } else {
        inspRig.add(dio.object3D);
        fromPose = { p: new THREE.Vector3(0, -0.3 * UW, -D), q: S.q.clone(), s: 0.001 };
      }

      $("bInsp").classList.add("on");
      $("bInsp").setAttribute("aria-pressed", "true");
      $("bInspTxt").textContent = "Камера AR";
      syncArModeUI();
      scanUI(false);
      setState("found", "Огляд 360°");
      coachOnce("insp", "Крутіть 1 пальцем · 2 пальці — масштаб · торкайтеся точок 1–5");
      log("inspectEnter");
      vib(12);
      Snd.chime(1);
    },

    async exit() {
      if (!S.insp || S.trans) return;
      interrupt();
      closeAllOverlays();

      if (ar.arState === "idle" || ar.arState === "error") {
        toast("Запуск AR-камери…", 1800);
        const ok = await startMindAR();
        if (!ok) {
          toast("Камера недоступна — залишаємось в Огляді 360°", 2600);
          return;
        }
      } else {
        resumeMindAR();
      }

      document.body.classList.remove("studio");
      S.exiting = true;
      S.ex = Quality.reducedMotion ? 1 : 0;
      S.kt = 1 - S.ex;
      S.trans = true;
      S.exitToTrack = S.shown && anchor.object3D.visible;

      if (S.exitToTrack) {
        mover.object3D.updateMatrixWorld(true);
        mover.object3D.attach(dio.object3D);
      }
      fromPose = { p: dio.object3D.position.clone(), q: dio.object3D.quaternion.clone(), s: dio.object3D.scale.x };

      $("bInsp").classList.remove("on");
      $("bInsp").setAttribute("aria-pressed", "false");
      $("bInspTxt").textContent = "Огляд 360°";
      dismissCoach();
      syncDrawerModeCards();
      log("inspectExit");
      vib(10);
    },

    focus(i, fromTap, keepRouteSheet) {
      if (!POI.length) return;
      if (!S.insp) return;
      // Якщо перехід 360° ще тривав — миттєво завершуємо його, щоб клік по стрілці не ігнорувався
      if (S.trans && !S.exiting) {
        S.kt = 1;
        S.k = 1;
        S.trans = false;
      }
      if (S.exiting) return;
      const idx = ((i % POI.length) + POI.length) % POI.length;
      if (fromTap && S.tour) {
        S.tour = null;
        $("bTour").classList.remove("on");
        $("bTour").setAttribute("aria-pressed", "false");
        $("tourTxt").textContent = "Екскурсія";
      }
      S.focus = idx;
      routeStepIdx = idx;
      poseNeedsRaycast = true;
      if (!keepRouteSheet) showCard(idx);
      const mk = RouteProfile.getMark(idx);
      if (H.t < 0) moveHikerTo(mk.u, idx);
      else RouteProfile.highlightPOI(idx);
      vib(8);
      log("focus" + idx);
      Snd.chime(0);
    },

    startTour() {
      if (!S.ready) return;
      const go = () => {
        S.tour = { i: 0, t: 0 };
        $("bTour").classList.add("on");
        $("bTour").setAttribute("aria-pressed", "true");
        $("tourTxt").textContent = "1 / " + POI.length;
        api.focus(0, false);
        log("tourStart");
      };
      if (!S.insp) {
        api.enter();
        const w = setInterval(() => {
          if (!S.trans) {
            clearInterval(w);
            go();
          }
        }, 80);
      } else if (!S.trans) {
        go();
      }
    },

    stopTour() {
      S.tour = null;
      $("bTour").classList.remove("on");
      $("bTour").setAttribute("aria-pressed", "false");
      $("tourTxt").textContent = "Екскурсія";
    },

    resetView() {
      interrupt();
      hideCard();
      S.iz = 1; S.px = 0; S.py = 0; S.vel = 0; S.velP = 0; S.q = Q0(); S.yaw = 0;
      poseNeedsRaycast = true;
      syncResetHighlight();
    },

    setAtm
  });

  // ---------- Запуск AR-камери та обробка помилок ----------
  function detectInAppBrowser() {
    const ua = navigator.userAgent || "";
    return /Instagram|FBAN|FBAV|Telegram|TikTok|Bytedance|Viber/i.test(ua);
  }

  function showCameraError(title, msg) {
    $("camAlertTitle").textContent = title;
    $("camAlertMsg").textContent = msg;
    $("camAlert").classList.remove("is-collapsed");
    $("btnStartAR").disabled = false;
    $("btnStart360").disabled = false;
    $("btnStartARTxt").textContent = "Спробувати камеру ще раз";
  }

  let arStartPromise = null;
  function startMindAR() {
    if (ar.arState === "ready") return Promise.resolve(true);
    if (ar.arState === "paused") {
      resumeMindAR();
      return Promise.resolve(true);
    }
    if (arStartPromise) return arStartPromise;

    if (!window.isSecureContext) {
      ar.arState = "error";
      showCameraError(
        "Потрібне захищене з'єднання HTTPS",
        "Браузер дозволяє камеру лише через https:// або localhost. Ви можете відкрити Огляд 360° без камери."
      );
      return Promise.resolve(false);
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      ar.arState = "error";
      const inApp = detectInAppBrowser();
      showCameraError(
        inApp ? "Вбудований браузер обмежує камеру" : "Камера недоступна в цьому браузері",
        inApp
          ? "Відкрийте посилання у Safari або Chrome (меню ⋯ -> Відкрити в браузері) або перейдіть в Огляд 360°."
          : "Цей пристрій або браузер не надає відеопотік камери. Досліджуйте діораму в режимі Огляду 360°."
      );
      return Promise.resolve(false);
    }

    const s = sys();
    if (!s) return Promise.resolve(false);

    ar.arState = "starting";
    s.filterMinCF = +(q.get("minCF") ?? 0.0008);
    s.filterBeta = +(q.get("beta") ?? 0.04);
    s.missTolerance = +(q.get("miss") ?? 12);
    if (q.get("warm")) s.warmupTolerance = +q.get("warm");

    arStartPromise = new Promise(resolve => {
      const onReady = () => {
        cleanup();
        ar.arState = "ready";
        ar.trackingState = "SCANNING";
        log("arReady");
        resolve(true);
      };
      const onErr = () => {
        cleanup();
        ar.arState = "error";
        log("arError");
        const inApp = detectInAppBrowser();
        showCameraError(
          inApp ? "Месенджер заблокував доступ до камери" : "Доступ до камери відхилено або камера зайнята",
          inApp
            ? "Натисніть меню ⋯ у кутку та оберіть «Відкрити у Safari / Chrome», або запустіть Огляд 360° прямо тут."
            : "Дозвольте камеру біля адресного рядка браузера або скористайтеся повноцінним режимом «Огляд 360° без маркера»."
        );
        resolve(false);
      };
      const cleanup = () => {
        scene.removeEventListener("arReady", onReady);
        scene.removeEventListener("arError", onErr);
        arStartPromise = null;
      };
      scene.addEventListener("arReady", onReady);
      scene.addEventListener("arError", onErr);
      s.start();
    });

    return arStartPromise;
  }

  function hideSplash() {
    document.body.classList.remove("pre-flight");
    $("splash").classList.add("hide");
    if (location.hash !== "#scene") {
      try { history.pushState({ karpatyScene: true }, "", "#scene"); } catch (_) {}
    }
  }

  // Захист від випадкового виходу з 3D-об'єкта назад на ознайомчу сторінку при натисканні Back / свайпі
  window.addEventListener("popstate", () => {
    if (document.body.classList.contains("pre-flight")) return;
    const anyOpen =
      !$("settingsSheet").classList.contains("hide") ||
      !$("routeSheet").classList.contains("hide") ||
      !$("card").classList.contains("hide") ||
      !$("atmPop").classList.contains("hide");
    if (anyOpen) {
      closeAllOverlays();
    } else if (S.focus >= 0 || S.tour) {
      api.stopTour();
      S.focus = -1;
    } else {
      toast("Ви у 3D-мапі · меню зверху праворуч", 1600);
    }
    try { history.pushState({ karpatyScene: true }, "", "#scene"); } catch (_) {}
  });

  ensureAssetsLoaded().then(() => {
    if (q.get("insp") === "1" || q.get("insp") === "true" || location.hash === "#scene") {
      hideSplash();
      api.enter();
    }
  }).catch(err => console.error("Asset init error:", err));

  $("btnStartAR").addEventListener("click", async () => {
    Snd.unlock();
    $("camAlert").classList.add("is-collapsed");
    $("btnStartAR").disabled = true;
    $("btnStartARTxt").textContent = "Запуск камери…";
    try {
      await ensureAssetsLoaded();
      setProgress(92, "Запуск камери та AR-трекера…");
      const ok = await startMindAR();
      if (ok) {
        setProgress(100, "AR-сцену активовано");
        hideSplash();
        setState("", "Пошук обкладинки");
        scanUI(true);
        syncDrawerModeCards();
      }
    } catch (e) {
      console.error(e);
      showCameraError("Помилка ініціалізації", "Спробуйте оновити сторінку або відкрийте Огляд 360°.");
    }
  });

  $("btnStart360").addEventListener("click", async () => {
    Snd.unlock();
    $("btnStart360").disabled = true;
    try {
      await ensureAssetsLoaded();
      hideSplash();
      api.enter();
    } finally {
      $("btnStart360").disabled = false;
    }
  });

  $("btnScan360").addEventListener("click", e => {
    e.stopPropagation();
    api.enter();
  });

  let pausedByVisibility = false;
  document.addEventListener("visibilitychange", () => {
    const hidden = document.hidden;
    Snd.setTabHidden(hidden);
    if (hidden) {
      if (ar.arState === "ready" && !S.insp) {
        pauseMindAR();
        pausedByVisibility = true;
      }
    } else if (pausedByVisibility) {
      pausedByVisibility = false;
      if (!S.insp) resumeMindAR();
    }
  });

  // ---------- Головний цикл анімацій (app-loop) ----------
  const H = { t: -1, dur: +(q.get("hikedur") || 7000), done: false };
  let pulse = -1, bob = 0;
  const qFocus = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.55, 0, 0));
  const ARQ = new THREE.Quaternion(), eul = new THREE.Euler();
  const tv = new THREE.Vector3(), hp = new THREE.Vector3();

  function syncHikeButtons(running) {
    $("bHike").classList.toggle("on", running);
    $("bHike").setAttribute("aria-pressed", String(running));
    $("btnSheetHike").classList.toggle("on", running);
    $("btnSheetHike").setAttribute("aria-pressed", String(running));
    $("btnSheetHike").textContent = running ? "Зупинити" : "Пройти маршрут";
  }

  function moveHikerTo(u, poiIdx = -1) {
    if (!fx || !pin || !tube) return;
    const cl = clamp(u, 0, 1);
    const p = fx.curve.getPointAt(cl);
    pin.position.copy(p);
    pin.visible = true;
    const n = tube.geometry.index.count;
    tube.visible = true;
    tube.geometry.setDrawRange(0, Math.max(3, Math.floor((cl * n) / 3) * 3));

    const lbl = $("routeStepLbl");
    if (poiIdx >= 0 && POI[poiIdx]) {
      RouteProfile.highlightPOI(poiIdx);
      if (lbl) lbl.textContent = `${poiIdx + 1}/${POI.length} · ${POI[poiIdx].n}`;
    } else {
      RouteProfile.setProgress(cl, true);
      const s = RouteProfile.sampleAt ? RouteProfile.sampleAt(cl) : { km: cl * 12, alt: Math.round(880 + cl * 640) };
      if (lbl) lbl.textContent = `${s.km.toFixed(1)} км · ${s.alt} м`;
    }
  }

  function stepToRoutePoint(idx, keepRouteSheet) {
    if (!fx || !POI.length) return;
    if (H.t >= 0) {
      H.t = -1;
      fx.hikeBoost = 0;
      if (trailPts) trailPts.visible = false;
      syncHikeButtons(false);
    }
    H.done = true;
    const normIdx = ((idx % POI.length) + POI.length) % POI.length;
    routeStepIdx = normIdx;
    const mk = RouteProfile.getMark(normIdx);
    moveHikerTo(mk.u, normIdx);

    if (!S.insp && !S.shown) {
      api.enter();
    }
    if (S.insp) {
      api.focus(normIdx, true, keepRouteSheet);
    }
    syncResetHighlight();
  }

  function stepRoute(dir, preferRouteSheet) {
    if (!POI.length) return;
    const routeOpen = !$("routeSheet").classList.contains("hide");
    const keepSheet = typeof preferRouteSheet === "boolean" ? preferRouteSheet : routeOpen;
    const cur = S.focus >= 0 ? S.focus : routeStepIdx;
    stepToRoutePoint(cur + dir, keepSheet);
  }

  function startOrToggleHike(openSheetToo) {
    if (!fx || (!S.shown && !S.insp)) {
      toast("Наведіть камеру на обкладинку або увімкніть Огляд 360°");
      return;
    }
    if (openSheetToo) {
      const sheetHidden = $("routeSheet").classList.contains("hide");
      if (sheetHidden) {
        closeAllOverlays("route");
        setHidden("routeSheet", false);
      }
    }
    if (H.t >= 0) {
      H.t = -1;
      fx.hikeBoost = 0;
      trailPts.visible = false;
      syncHikeButtons(false);
      syncResetHighlight();
      return;
    }
    S.focus = -1;
    routeStepIdx = 0;
    tube.geometry.setDrawRange(0, 0);
    tube.visible = true;
    H.t = 0;
    H.done = false;
    syncHikeButtons(true);
    RouteProfile.setProgress(0, true);
    if ($("routeStepLbl")) $("routeStepLbl").textContent = "0.0 км · 880 м";
    log("hikeStart");
    vib(10);
    syncResetHighlight();
  }

  AFRAME.registerComponent("app-loop", {
    tick(time, dt0) {
      if (document.hidden) return;
      const sceneActive = S.shown || S.insp || S.exiting;
      ar.fps = Quality.sampleFrame(dt0, sceneActive);
      if (!sceneActive) return;

      const dt = Math.min(dt0, 80);
      const rm = Quality.reducedMotion;
      applyAtm(dt, false);
      if (fx) fx.update(dt, time, E, scene.camera);

      if (S.trans) {
        if (S.insp && !S.exiting) {
          S.kt = rm ? 1 : Math.min(1, S.kt + dt / 720);
          if (S.kt >= 1) { S.trans = false; poseNeedsRaycast = true; }
        } else if (S.exiting) {
          const exitDur = S.exitToTrack ? 580 : 340;
          S.ex = rm ? 1 : Math.min(1, S.ex + dt / exitDur);
          S.kt = 1 - S.ex;
          if (S.ex >= 1) {
            S.trans = false;
            S.exiting = false;
            S.insp = false;
            mover.object3D.add(dio.object3D);
            dio.object3D.position.set(0, 0, 0.004);
            dio.object3D.quaternion.setFromEuler(eul.set(Math.PI / 2 + S.tilt, 0, 0));
            dio.object3D.scale.setScalar(1);
            scene.camera.remove(inspRig);
            document.body.classList.remove("insp");
            syncArModeUI();
            if (S.shown) {
              scanUI(false);
              setState("found", "Мітку зафіксовано");
            } else {
              scanUI(true);
              setState("", "Пошук обкладинки");
            }
          }
        }
      }

      S.k = ease.io(S.kt);
      shadowImg.object3D.visible = S.k < 0.5 && S.shown;
      if (shadowImg.object3D.visible && shadowImg.getObject3D("mesh")) {
        const m = shadowImg.getObject3D("mesh").material;
        if (m) m.opacity = 1 - S.k;
      }

      let introYaw = 0;
      if (S.intro >= 0 && !S.insp) {
        if (rm) {
          S.intro = -1;
          rig.object3D.scale.setScalar(1);
        } else {
          S.intro += dt;
          const k = Math.min(S.intro / 880, 1);
          const y = Math.min(S.intro / 1500, 1);
          rig.object3D.scale.setScalar(Math.max(ease.spring(k), 0.0001));
          introYaw = -(1 - ease.out3(y)) * Math.PI * 1.35;
          if (S.intro > 1500) {
            S.intro = -1;
            rig.object3D.scale.setScalar(1);
          }
        }
      }

      if (S.tween) {
        const T = S.tween;
        T.t += dt;
        const k = ease.io(Math.min(T.t / T.d, 1));
        S.x = lerp(T.f.x, DEF.x, k);
        S.y = lerp(T.f.y, DEF.y, k);
        S.scale = lerp(T.f.scale, DEF.scale, k);
        S.yaw = T.f.yaw + wrap(DEF.yaw - T.f.yaw) * k;
        S.tilt = lerp(T.f.tilt, DEF.tilt, k);
        if (T.t >= T.d) { S.tween = null; syncResetHighlight(); }
      }

      const now = performance.now();
      if (!rm && !S.dragging && (Math.abs(S.vel) > 1e-5 || Math.abs(S.velP) > 1e-5)) {
        S.yaw += S.vel * dt;
        S.vel *= Math.exp(-dt / 340);
        if (S.insp) {
          qx.setFromAxisAngle(AX, S.velP * dt);
          S.q.premultiply(qx).normalize();
          S.velP *= Math.exp(-dt / 340);
        }
      } else if (!rm && S.auto && !S.dragging && now - S.last > 2400 && !S.tween && S.focus < 0 && !S.tour) {
        S.yaw += dt * 0.00034;
      }

      if (S.tour) {
        const T = S.tour;
        T.t += dt0;
        if (T.t > 4500) {
          T.i++;
          T.t = 0;
          if (T.i >= POI.length) {
            api.stopTour();
            S.focus = -1;
            hideCard();
            toast("Екскурсію завершено", 1800);
            Snd.chime(2);
            vib(15);
          } else {
            $("tourTxt").textContent = (T.i + 1) + " / " + POI.length;
            api.focus(T.i, false);
          }
        }
      }

      bob += dt;
      const bobY = rm ? 0 : 0.0032 * (0.5 + 0.5 * Math.sin(bob / 860));

      const o = dio.object3D;
      if (S.insp) {
        const sb = sBase();
        let tz = S.iz;
        if (S.focus >= 0) {
          const f = POI[S.focus].p;
          const kk = rm ? 1 : 1 - Math.exp(-dt / 230);
          S.yaw += wrap(Math.atan2(-f[0], f[2]) - S.yaw) * kk;
          S.q.slerp(qFocus, kk);
          S.iz = lerp(S.iz, 1.68, kk);
          tz = S.iz;
        }
        const tgtP = tv.set(S.px, S.py, -D), tgtS = sb * tz;
        if (S.trans && !S.exiting) {
          const k = S.k;
          o.position.lerpVectors(fromPose.p, tgtP, k);
          o.quaternion.slerpQuaternions(fromPose.q, S.q, k);
          o.scale.setScalar(lerp(fromPose.s, tgtS, k));
        } else if (S.exiting) {
          const k = ease.io(S.ex);
          if (S.exitToTrack) {
            ARQ.setFromEuler(eul.set(Math.PI / 2 + S.tilt, 0, 0));
            o.position.lerpVectors(fromPose.p, hp.set(0, 0, 0.004), k);
            o.quaternion.slerpQuaternions(fromPose.q, ARQ, k);
            o.scale.setScalar(lerp(fromPose.s, 1, k));
          } else {
            o.position.copy(fromPose.p);
            o.quaternion.copy(fromPose.q);
            o.scale.setScalar(lerp(fromPose.s, 0.001, k));
          }
        } else {
          o.position.copy(tgtP);
          o.quaternion.copy(S.q);
          o.scale.setScalar(tgtS);
        }
        if (S.focus >= 0 && !S.trans) {
          mdl.object3D.updateWorldMatrix(true, false);
          hp.set(POI[S.focus].p[0], POI[S.focus].p[1], POI[S.focus].p[2]);
          mdl.object3D.localToWorld(hp);
          inspRig.worldToLocal(hp);
          const kk = rm ? 1 : 1 - Math.exp(-dt / 250);
          S.px += -hp.x * kk;
          S.py += (0.05 * UW - hp.y) * kk;
        }
        spin.object3D.rotation.y = S.yaw;
        mdl.object3D.position.y = PIV * S.k;
      } else {
        if (!S.exiting) {
          o.position.set(0, 0, 0.004);
          o.quaternion.setFromEuler(eul.set(Math.PI / 2 + S.tilt, 0, 0));
          o.scale.setScalar(1);
        }
        mover.object3D.position.set(S.x, S.y, 0);
        mover.object3D.scale.setScalar(S.scale);
        spin.object3D.rotation.y = S.yaw + introYaw;
        mdl.object3D.position.y = bobY * (1 - S.k) + PIV * S.k;
      }

      if (S.exiting && S.exitToTrack) {
        mover.object3D.position.set(S.x, S.y, 0);
        mover.object3D.scale.setScalar(S.scale);
        spin.object3D.rotation.y = S.yaw;
        mdl.object3D.position.y = PIV * S.k + bobY * (1 - S.k);
      }

      if (ringS && pulse >= 0) {
        pulse += dt;
        if (pulse > 3200 || rm) {
          pulse = -1;
          ringS.visible = false;
          ringS.material.opacity = 0;
        } else {
          ringS.visible = true;
          const k = (pulse % 1060) / 1060;
          ringS.scale.setScalar(1 + k * 5.8);
          ringS.material.opacity = 0.88 * (1 - k);
        }
      }

      if (H.t >= 0 && fx) {
        H.t += dt;
        const u = Math.min(H.t / H.dur, 1);
        const e = rm ? u : ease.io(u);
        const p = fx.curve.getPointAt(e);
        pin.position.copy(p);
        pin.position.y += rm ? 0 : 0.0015 * Math.sin(H.t / 120);
        pin.visible = true;

        if (!rm && !fx.lite) {
          trailPts.visible = u < 1;
          if (trailPts.visible) {
            mdl.object3D.getWorldScale(vScale);
            trailPts.material.size = 0.011 * (vScale.x || 1);
            const pa = trailPts.geometry.attributes.position;
            for (let i = 0; i < TRAIL_N; i++) {
              const pt = fx.curve.getPointAt(Math.max(0, e - (i + 1) * 0.012));
              pa.setXYZ(i, pt.x, pt.y + 0.004, pt.z);
            }
            pa.needsUpdate = true;
          }
        } else {
          trailPts.visible = false;
        }

        const n = tube.geometry.index.count;
        tube.geometry.setDrawRange(0, Math.floor((e * n) / 3) * 3);
        fx.hikeBoost = 0.35;
        RouteProfile.setProgress(e, true);
        if ($("routeStepLbl")) {
          const sm = RouteProfile.sampleAt ? RouteProfile.sampleAt(e) : { km: e * 12, alt: Math.round(880 + e * 640) };
          $("routeStepLbl").textContent = `${sm.km.toFixed(1)} км · ${sm.alt} м`;
        }

        if (u >= 1) {
          H.t = -1;
          H.done = true;
          routeStepIdx = POI.length - 1;
          ar.hikeDone++;
          log("hikeDone");
          pulse = 0;
          fx.hikeBoost = 0;
          trailPts.visible = false;
          syncHikeButtons(false);
          if ($("routeStepLbl")) $("routeStepLbl").textContent = `5/5 · Вершина (1520 м)`;
          toast("Вершину 1520 м досягнуто!", 2000);
          fx.burst();
          Snd.chime(2);
          vib([15, 40, 15]);
          syncResetHighlight();
        }
      }

      updateHS(dt);
    }
  });
  if (scene.hasLoaded) scene.setAttribute("app-loop", "");
  else scene.addEventListener("loaded", () => scene.setAttribute("app-loop", ""), { once: true });

  // ---------- Події AR-маркера ----------
  anchor.addEventListener("targetFound", () => {
    ar.found++;
    log("targetFound");
    if (ar.firstFoundMs === null) ar.firstFoundMs = Math.round(performance.now() - ar.t0);
    S.shown = true;
    rig.object3D.visible = true;
    if (S.insp) {
      rig.object3D.scale.setScalar(1);
      S.intro = -1;
      return;
    }
    S.intro = 0;
    S.last = performance.now();
    scanUI(false);
    syncArModeUI();
    setState("found", "Мітку зафіксовано");
    coachOnce("ar", "1 палець — рухати · 2 пальці — масштаб · подвійний дотик — скинути");
    vib(15);
    Snd.chime(1);

    if (fx) {
      const n = performance.now();
      if (!fx.lastScan || n - fx.lastScan > 9000) {
        fx.scan();
        fx.burst();
      }
      fx.lastScan = n;
    }
  });

  anchor.addEventListener("targetLost", () => {
    ar.lost++;
    log("targetLost");
    S.shown = false;
    S.dragging = false;
    if (fx && fx.scanning) fx.skipScan();
    if (S.insp) return;
    rig.object3D.visible = false;
    rig.object3D.scale.setScalar(0.0001);
    syncArModeUI();
    dismissCoach();
    setState("lost", "Пошук обкладинки");
    scanUI(true);
  });

  // ---------- Обробники кнопок HUD та Бокового меню ----------
  // Ізолюємо pointerdown на всіх панелях інтерфейсу, щоб жести 3D-сцени не перехоплювали кліки по стрілках
  document.querySelectorAll(".poi-card-in, .sheet-in, .side-drawer, .atm-pop, .dock-tools, .hud-top").forEach(el => {
    el.addEventListener("pointerdown", e => e.stopPropagation());
  });

  const bind = (id, fn) => $(id).addEventListener("click", e => {
    e.preventDefault();
    e.stopPropagation();
    fn(e);
  });

  bind("bHike", () => startOrToggleHike(true));
  bind("btnSheetHike", () => startOrToggleHike(false));
  bind("btnSheetClose", () => { S.focus = -1; setHidden("routeSheet", true); });
  bind("btnRoutePrev", () => stepRoute(-1, true));
  bind("btnRouteNext", () => stepRoute(1, true));

  bind("bInsp", () => {
    if (S.insp) { api.stopTour(); api.exit(); }
    else api.enter();
  });

  bind("mCard360", () => {
    openSideDrawer(false);
    if (!S.insp) api.enter();
  });
  bind("mCardAR", () => {
    openSideDrawer(false);
    if (S.insp) { api.stopTour(); api.exit(); }
  });

  bind("bAtm", () => {
    const willOpen = $("atmPop").classList.contains("hide");
    closeAllOverlays(willOpen ? "atm" : "");
    setHidden("atmPop", !willOpen);
    $("bAtm").setAttribute("aria-expanded", String(willOpen));
  });

  document.querySelectorAll(".atm-pill").forEach(btn => {
    btn.addEventListener("click", e => {
      e.stopPropagation();
      setAtm(Number(btn.dataset.atm));
      setHidden("atmPop", true);
      $("bAtm").setAttribute("aria-expanded", "false");
    });
  });

  document.querySelectorAll(".atm-card").forEach(btn => {
    btn.addEventListener("click", e => {
      e.stopPropagation();
      setAtm(Number(btn.dataset.atm));
    });
  });

  bind("bTour", () => {
    if (S.tour) {
      api.stopTour();
      S.focus = -1;
      hideCard();
      toast("Екскурсію зупинено", 1200);
    } else {
      api.startTour();
    }
  });

  bind("bReset", () => {
    if (S.insp) {
      api.stopTour();
      api.resetView();
      toast("Ракурс скинуто", 1300);
    } else if (S.shown) {
      tweenHome();
      toast("Положення скинуто", 1300);
    }
    if (fx) {
      H.t = -1;
      H.done = false;
      routeStepIdx = 0;
      tube.geometry.setDrawRange(0, 0);
      tube.visible = false;
      pin.visible = false;
      trailPts.visible = false;
      ringS.visible = false;
      ringS.material.opacity = 0;
      pulse = -1;
      fx.hikeBoost = 0;
      syncHikeButtons(false);
      RouteProfile.setProgress(0, false);
      if ($("routeStepLbl")) $("routeStepLbl").textContent = "Старт · 0 км";
    }
    vib(10);
    syncResetHighlight();
  });

  bind("segMove", () => { S.mode = "move"; syncArModeUI(); toast("Один палець: переміщення по книзі", 1300); });
  bind("segRot", () => { S.mode = "rotate"; syncArModeUI(); toast("Один палець: поворот і нахил", 1300); });

  bind("bMenu", () => {
    const willOpen = $("settingsSheet").classList.contains("hide");
    openSideDrawer(willOpen);
  });
  bind("btnSetClose", () => openSideDrawer(false));
  bind("drawerScrim", () => openSideDrawer(false));

  function syncSoundButtons(v) {
    $("bSnd").classList.toggle("on", v);
    $("bSnd").setAttribute("aria-pressed", String(v));
    $("bSndTxt").textContent = v ? "Увімк" : "Вимк";
    $("bQuickSnd").classList.toggle("on", v);
    $("bQuickSnd").setAttribute("aria-pressed", String(v));
    $("qsndOn").style.opacity = v ? "1" : "0";
    $("qsndOff").style.opacity = v ? "0" : "1";
  }

  const toggleSoundUI = () => {
    const v = Snd.toggle();
    syncSoundButtons(v);
    toast(v ? "Звук лісу увімкнено" : "Звук вимкнено", 1300);
  };
  bind("bSnd", toggleSoundUI);
  bind("bQuickSnd", toggleSoundUI);

  function syncLabelsBtn() {
    $("bLabels").classList.toggle("on", labelsOn);
    $("bLabels").setAttribute("aria-pressed", String(labelsOn));
    $("bLabelsTxt").textContent = labelsOn ? "Увімк" : "Вимк";
    document.body.classList.toggle("labels-on", labelsOn);
  }
  syncLabelsBtn();

  bind("bLabels", () => {
    labelsOn = !labelsOn;
    try { localStorage.setItem("karpaty_labels", labelsOn ? "1" : "0"); } catch (_) {}
    syncLabelsBtn();
    toast(labelsOn ? "Назви точок увімкнено" : "Назви точок приховано", 1300);
  });

  bind("bAuto", () => {
    S.auto = !S.auto;
    $("bAuto").classList.toggle("on", S.auto);
    $("bAuto").setAttribute("aria-pressed", String(S.auto));
    $("bAutoTxt").textContent = S.auto ? "Увімк" : "Вимк";
    S.last = performance.now();
  });

  function syncMotionBtn() {
    const on = Quality.reducedMotion;
    $("bReduceMotion").classList.toggle("on", on);
    $("bReduceMotion").setAttribute("aria-pressed", String(on));
    $("bMotionTxt").textContent = on ? "Увімк" : "Вимк";
  }
  syncMotionBtn();
  Quality.onMotionChange(syncMotionBtn);

  bind("bReduceMotion", () => {
    Quality.setReducedMotion(!Quality.reducedMotion, true);
    toast(Quality.reducedMotion ? "Зменшення руху увімкнено" : "Стандартні анімації увімкнено", 1400);
  });

  const TIER_LABELS = { high: "Висока", balanced: "Баланс", lite: "Еко" };
  function syncQualityUI(tier, mode) {
    const badge = $("qualActiveBadge");
    if (badge) badge.textContent = mode === "auto" ? `Авто (${TIER_LABELS[tier] || tier})` : (TIER_LABELS[tier] || tier);
    document.querySelectorAll(".q-btn").forEach(b => {
      const on = b.dataset.q === mode;
      b.classList.toggle("on", on);
      b.setAttribute("aria-pressed", String(on));
    });
  }
  syncQualityUI(Quality.tier, Quality.mode);

  document.querySelectorAll(".q-btn").forEach(btn => {
    btn.addEventListener("click", e => {
      e.stopPropagation();
      Quality.setMode(btn.dataset.q);
      toast("Якість графіки: " + btn.textContent, 1300);
    });
  });

  bind("cardX", () => { interrupt(); hideCard(); });
  bind("cardPrev", () => {
    api.stopTour();
    stepRoute(-1, false);
  });
  bind("cardNext", () => {
    api.stopTour();
    stepRoute(1, false);
  });

  bind("bShot", async () => {
    if (!S.shown && !S.insp) {
      toast("Спочатку наведіть камеру на обкладинку або відкрийте 360°");
      return;
    }
    const cv = scene.canvas, vid = document.querySelector("video");
    const W = cv.width, Hh = cv.height;
    const out = document.createElement("canvas");
    out.width = W; out.height = Hh;
    const g = out.getContext("2d");

    if (S.insp) {
      g.drawImage(studioBg, 0, 0, W, Hh);
    } else if (vid && vid.videoWidth) {
      const k = Math.max(W / vid.videoWidth, Hh / vid.videoHeight);
      const dw = vid.videoWidth * k, dh = vid.videoHeight * k;
      g.drawImage(vid, (W - dw) * 0.5, (Hh - dh) * 0.5, dw, dh);
    } else {
      g.fillStyle = "#0B1914";
      g.fillRect(0, 0, W, Hh);
    }

    scene.renderer.render(scene.object3D, scene.camera);
    g.drawImage(cv, 0, 0);
    g.font = `600 ${Math.round(W * 0.03)}px Inter, system-ui, sans-serif`;
    g.fillStyle = "rgba(244, 246, 244, 0.86)";
    g.textAlign = "right";
    g.fillText("Карпатський маршрут · AR", W - W * 0.04, Hh - W * 0.04);

    out.toBlob(async b => {
      if (!b) return;
      ar.shots++;
      const file = new File([b], "karpatsky-marshrut-ar.png", { type: "image/png" });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        try {
          await navigator.share({ files: [file], title: "Карпатський маршрут · AR" });
          return;
        } catch (e) {
          if (e.name === "AbortError") return;
        }
      }
      const a = document.createElement("a");
      a.href = URL.createObjectURL(b);
      a.download = "karpatsky-marshrut-ar.png";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      toast("Знімок збережено", 1600);
    }, "image/png");
  });

  // ---------- Клавіатурна навігація (всі 4 стрілки рухають маршрут/точки без виходу зі сцени) ----------
  window.addEventListener("keydown", e => {
    if (document.body.classList.contains("pre-flight")) return;
    if (e.key === "Escape") {
      closeAllOverlays();
      if (S.tour) api.stopTour();
      S.focus = -1;
      return;
    }
    const tag = (e.target && e.target.tagName) || "";
    if (tag === "INPUT" || tag === "TEXTAREA") return;

    if (e.key === "ArrowRight" || e.key === "ArrowUp" || e.key === "ArrowLeft" || e.key === "ArrowDown") {
      e.preventDefault();
      e.stopPropagation();
      api.stopTour();
      const dir = (e.key === "ArrowRight" || e.key === "ArrowUp") ? 1 : -1;
      const routeOpen = !$("routeSheet").classList.contains("hide");
      stepRoute(dir, routeOpen);
      return;
    }

    if (e.code === "Space" && tag !== "BUTTON" && tag !== "A") {
      e.preventDefault();
      $("bAuto").click();
    }
  });

  setAtm(atmI, true);

  ar.dist = () => {
    const o = anchor.object3D, e = o.matrix.elements;
    return o.visible ? Math.hypot(e[12], e[13], e[14]) / UNITS_PER_CM : null;
  };

  if (q.get("debug") === "1" || q.get("debug") === "true") {
    setInterval(() => {
      const d = ar.dist();
      const info = scene.renderer ? scene.renderer.info.render : { calls: 0, triangles: 0 };
      $("dbg").textContent =
        `FPS: ${ar.fps} · Tier: ${Quality.tier} (${Quality.mode})\n` +
        `Draw calls: ${info.calls} · Tris: ${info.triangles}\n` +
        `DPR: ${ar.dpr.toFixed(2)} · Clipping: ${ar.clipping ? "ON" : "OFF"}\n` +
        `Tracking: ${ar.trackingState} (${ar.found}/${ar.lost})\n` +
        `Distance: ${d !== null ? d.toFixed(1) + " см" : "—"}`;
    }, 250);
  }
})();
