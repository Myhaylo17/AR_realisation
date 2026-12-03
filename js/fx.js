/* Оптимізовані процедурні ефекти діорами «Карпатський маршрут»:
   - 0 динамічних PointLight (теплий ліхтар біля намету — легкий адитивний ореол);
   - птахи (6 крил) та хмари (3) об'єднано в InstancedMesh (по 1 draw call);
   - uniform uSnowAmount прекомпілюється один раз без рекомпіляції при зміні погоди;
   - localClippingEnabled вмикається строго на 1.5 с лазерної появи й гарантовано вимикається після;
   - невидимі системи мають visible = false та пропускають оновлення буферів у tick. */
window.FX = (() => {
  "use strict";
  const T = AFRAME.THREE;
  const R = (a, b) => a + Math.random() * (b - a);
  const AMBER = 0xE9B44C;

  const srgb = tex => { if (T.SRGBColorSpace) tex.colorSpace = T.SRGBColorSpace; return tex; };
  const radial = (stops, n = 64) => {
    const c = document.createElement("canvas");
    c.width = c.height = n;
    const g = c.getContext("2d");
    const gr = g.createRadialGradient(n / 2, n / 2, 0, n / 2, n / 2, n / 2);
    stops.forEach(([o, col]) => gr.addColorStop(o, col));
    g.fillStyle = gr;
    g.fillRect(0, 0, n, n);
    return srgb(new T.CanvasTexture(c));
  };

  const glowTex = radial([[0, "rgba(255,255,255,1)"], [0.26, "rgba(255,255,255,0.55)"], [1, "rgba(255,255,255,0)"]]);
  const dotTex = radial([[0, "rgba(255,255,255,1)"], [0.5, "rgba(255,255,255,0.9)"], [1, "rgba(255,255,255,0)"]]);

  function makePoints(maxCount, size, tex, color) {
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.BufferAttribute(new Float32Array(maxCount * 3), 3));
    g.setAttribute("color", new T.BufferAttribute(new Float32Array(maxCount * 3).fill(1), 3));
    const m = new T.PointsMaterial({
      size, map: tex, color, transparent: true, depthWrite: false,
      blending: T.AdditiveBlending, sizeAttenuation: true, vertexColors: true, opacity: 1
    });
    const p = new T.Points(g, m);
    p.frustumCulled = false;
    p.userData.size = size;
    p.userData.fx = 1;
    return p;
  }

  // Одноразова шейдерна вставка снігового покриву через uniform uSnowAmount (0..1)
  function injectSnowUniform(mat, snowUni) {
    mat.customProgramCacheKey = () => "karpaty-snow-v2";
    mat.onBeforeCompile = sh => {
      sh.uniforms.uSnowAmount = snowUni;
      sh.vertexShader = sh.vertexShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vSP;varying vec3 vSN;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvSP=position;vSN=normal;");
      sh.fragmentShader = sh.fragmentShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vSP;varying vec3 vSN;uniform float uSnowAmount;")
        .replace(
          "#include <color_fragment>",
          "#include <color_fragment>\nfloat sm=smoothstep(.55,.85,vSN.y)*smoothstep(.04,.095,vSP.y+(vSN.y-.6)*.03)*uSnowAmount;diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.86,.9,.97),sm*.9);"
        );
    };
    mat.needsUpdate = true;
  }

  function create(root, route, opt = {}) {
    const renderer = opt.renderer || null;
    const fx = {
      tier: opt.tier || "balanced",
      get lite() { return this.tier === "lite"; },
      scanning: false,
      hikeBoost: 0,
      lastScan: 0,
      parts: {}
    };

    const ext = new T.Group();
    ext.name = "extras";
    ext.userData.fx = 1;
    root.add(ext);
    fx.ext = ext;

    const uSnowAmount = { value: 0 };
    fx.uSnowAmount = uSnowAmount;
    fx.snowU = uSnowAmount;

    // ---- Матеріали та кешовані меші діорами (окремо рельєф для швидкого raycast)
    fx.plane = new T.Plane(new T.Vector3(0, -1, 0), 1e3);
    fx.mats = [];
    fx.solids = [];
    fx.terrainMeshes = [];

    root.traverse(o => {
      if (o.isMesh && !o.userData.fx && o !== ext) {
        fx.solids.push(o);
        const nm = (o.name || "") + " " + (o.material && o.material.name || "");
        if (/terrain/i.test(nm)) fx.terrainMeshes.push(o);
        const ms = Array.isArray(o.material) ? o.material : [o.material];
        ms.forEach(m => {
          if (m && fx.mats.indexOf(m) < 0) {
            fx.mats.push(m);
            m.clippingPlanes = null; // увімкнеться лише під час 1.5 с сканування
            injectSnowUniform(m, uSnowAmount);
          }
        });
      }
    });
    if (!fx.terrainMeshes.length) fx.terrainMeshes = fx.solids;

    function setClippingActive(active) {
      const planes = active ? [fx.plane] : null;
      for (let i = 0; i < fx.mats.length; i++) {
        fx.mats[i].clippingPlanes = planes;
      }
      if (renderer) renderer.localClippingEnabled = !!active;
    }

    // ---- 1. Світлячки / пилок (1 draw call, масштабований drawRange за рівнем якості)
    const NF = 80;
    const ff = makePoints(NF, 0.0075, glowTex, 0xffffff);
    const FP = [];
    for (let i = 0; i < NF; i++) {
      FP.push({
        x: R(-0.095, 0.095), y: R(0.03, 0.15), z: R(-0.095, 0.095),
        rx: R(0.01, 0.03), ry: R(0.006, 0.02), rz: R(0.01, 0.03),
        s1: R(0.2, 0.6), s2: R(0.3, 0.8), s3: R(0.2, 0.5),
        ph: R(0, 6.28), tw: R(0.8, 2.2)
      });
    }
    ext.add(ff);
    fx.parts.fire = ff;

    // ---- 2. Снігопад (1 draw call, visible = false поза атмосферою «Сніг»)
    const NS = 280;
    const sn = makePoints(NS, 0.0042, dotTex, 0xffffff);
    const SP = [];
    for (let i = 0; i < NS; i++) {
      SP.push({ x: R(-0.11, 0.11), y: R(0, 0.23), z: R(-0.11, 0.11), v: R(0.018, 0.045), ph: R(0, 6.28) });
    }
    {
      const a = sn.geometry.attributes.position;
      for (let i = 0; i < NS; i++) a.setXYZ(i, SP[i].x, SP[i].y, SP[i].z);
      a.needsUpdate = true;
    }
    sn.visible = false;
    ext.add(sn);
    fx.parts.snow = sn;

    // ---- 3. Зорі та місяць (активні лише вночі)
    const NST = 200;
    const st = makePoints(NST, 0.0034, dotTex, 0xdfe8ff);
    const sa = st.geometry.attributes.position, sc = st.geometry.attributes.color;
    for (let i = 0; i < NST; i++) {
      const th = R(0, 6.283), ph = Math.acos(R(0.12, 1)), r = R(0.30, 0.38);
      sa.setXYZ(i, Math.sin(ph) * Math.cos(th) * r, 0.075 + Math.cos(ph) * r, Math.sin(ph) * Math.sin(th) * r);
      const b = R(0.28, 1);
      sc.setXYZ(i, b, b, b);
    }
    st.visible = false;
    ext.add(st);
    fx.parts.stars = st;
    fx.starBase = Float32Array.from(sc.array);

    const moonC = document.createElement("canvas");
    moonC.width = moonC.height = 96;
    {
      const g = moonC.getContext("2d");
      const gl = g.createRadialGradient(48, 48, 13, 48, 48, 48);
      gl.addColorStop(0, "rgba(220,232,255,0.55)");
      gl.addColorStop(1, "rgba(220,232,255,0)");
      g.fillStyle = gl;
      g.fillRect(0, 0, 96, 96);
      g.fillStyle = "#f3f6ff";
      g.beginPath();
      g.arc(48, 48, 13, 0, 6.283);
      g.fill();
    }
    const moon = new T.Sprite(new T.SpriteMaterial({ map: srgb(new T.CanvasTexture(moonC)), transparent: true, depthWrite: false, opacity: 0 }));
    moon.scale.set(0.085, 0.085, 1);
    moon.position.set(-0.2, 0.3, -0.17);
    moon.visible = false;
    moon.userData.fx = 1;
    ext.add(moon);
    fx.parts.moon = moon;

    // ---- 4. Птахи: 3 птахи × 2 крила в ОДНОМУ InstancedMesh (6 draw calls -> 1 draw call)
    const wingGeo = new T.BufferGeometry();
    wingGeo.setAttribute("position", new T.BufferAttribute(new Float32Array([0, 0, 0.003, 0.0085, 0, -0.0016, 0, 0, -0.003]), 3));
    wingGeo.computeVertexNormals();
    const birdMat = new T.MeshBasicMaterial({ color: 0x14201a, side: T.DoubleSide, transparent: true, opacity: 0.82 });
    const birdsMesh = new T.InstancedMesh(wingGeo, birdMat, 6);
    birdsMesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
    birdsMesh.frustumCulled = false;
    birdsMesh.userData.fx = 1;
    const birdData = [];
    for (let i = 0; i < 3; i++) {
      birdData.push({
        a: R(0, 6.28),
        rad: 0.125 + i * 0.03,
        y: 0.21 + i * 0.02,
        sp: (0.00028 + i * 0.00005) * (i % 2 ? -1 : 1),
        fl: R(11, 15),
        ph: R(0, 6)
      });
    }
    ext.add(birdsMesh);
    fx.parts.birds = birdsMesh;

    // ---- 5. Хмари: 3 білборди в ОДНОМУ InstancedMesh (3 draw calls -> 1 draw call)
    const cloudGeo = new T.PlaneGeometry(1, 0.5);
    const cloudMat = new T.MeshBasicMaterial({ map: glowTex, transparent: true, opacity: 0.2, depthWrite: false });
    const cloudsMesh = new T.InstancedMesh(cloudGeo, cloudMat, 3);
    cloudsMesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
    cloudsMesh.frustumCulled = false;
    cloudsMesh.userData.fx = 1;
    const cloudData = [
      { a: 0, r: 0.085, y: 0.165, sp: 0.00018, w: 0.085 },
      { a: 2.2, r: 0.070, y: 0.185, sp: -0.00013, w: 0.070 },
      { a: 4.1, r: 0.095, y: 0.150, sp: 0.00011, w: 0.095 }
    ];
    ext.add(cloudsMesh);
    fx.parts.clouds = cloudsMesh;

    // ---- 6. Маяк на вершині
    const bc = document.createElement("canvas");
    bc.width = 8; bc.height = 96;
    {
      const g = bc.getContext("2d");
      const gr = g.createLinearGradient(0, 0, 0, 96);
      gr.addColorStop(0, "rgba(233,180,76,0)");
      gr.addColorStop(0.55, "rgba(233,180,76,0.55)");
      gr.addColorStop(1, "rgba(255,226,150,1)");
      g.fillStyle = gr;
      g.fillRect(0, 0, 8, 96);
    }
    const [sx, sy, sz] = route.summit;
    const beam = new T.Mesh(
      new T.CylinderGeometry(0.0022, 0.0042, 0.13, 14, 1, true),
      new T.MeshBasicMaterial({ map: srgb(new T.CanvasTexture(bc)), transparent: true, opacity: 0.2, depthWrite: false, blending: T.AdditiveBlending, side: T.DoubleSide })
    );
    beam.position.set(sx, sy + 0.065, sz);
    beam.userData.fx = 1;
    ext.add(beam);
    fx.parts.beam = beam;

    const halo = new T.Sprite(new T.SpriteMaterial({ map: glowTex, color: AMBER, transparent: true, opacity: 0.2, depthWrite: false, blending: T.AdditiveBlending }));
    halo.scale.set(0.07, 0.07, 1);
    halo.position.set(sx, sy + 0.036, sz);
    halo.userData.fx = 1;
    ext.add(halo);
    fx.parts.halo = halo;

    // ---- 7. Ліхтар біля намету: БЕЗ PointLight — теплий адитивний ореол (visible = false удень)
    const tp = route.tent;
    const lampGlow = new T.Sprite(new T.SpriteMaterial({ map: glowTex, color: 0xffb35c, transparent: true, opacity: 0, depthWrite: false, blending: T.AdditiveBlending }));
    lampGlow.scale.set(0.058, 0.058, 1);
    lampGlow.position.set(tp[0], tp[1] + 0.015, tp[2]);
    lampGlow.visible = false;
    lampGlow.userData.fx = 1;
    ext.add(lampGlow);
    fx.parts.lampGlow = lampGlow;

    // ---- 8. Потік світла вздовж стежки
    const fc = document.createElement("canvas");
    fc.width = 128; fc.height = 4;
    {
      const g = fc.getContext("2d");
      const gr = g.createLinearGradient(0, 0, 128, 0);
      gr.addColorStop(0, "rgba(255,200,90,0)");
      gr.addColorStop(0.7, "rgba(255,206,100,0.55)");
      gr.addColorStop(0.92, "rgba(255,244,200,1)");
      gr.addColorStop(1, "rgba(255,200,90,0)");
      g.fillStyle = gr;
      g.fillRect(0, 0, 128, 4);
    }
    const ftex = srgb(new T.CanvasTexture(fc));
    ftex.wrapS = T.RepeatWrapping;
    ftex.repeat.set(5, 1);
    const pts = route.trail.map(p => new T.Vector3(...p));
    const curve = new T.CatmullRomCurve3(pts, false, "centripetal");
    fx.curve = curve;

    const flow = new T.Mesh(
      new T.TubeGeometry(curve, 160, 0.0028, 5, false),
      new T.MeshBasicMaterial({ map: ftex, transparent: true, opacity: 0.45, depthWrite: false, blending: T.AdditiveBlending })
    );
    flow.frustumCulled = false;
    flow.userData.fx = 1;
    ext.add(flow);
    fx.parts.flow = flow;
    fx.flowTex = ftex;

    // ---- 9. Спалах частинок при появі (visible = false у спокої)
    const NB = 90;
    const bu = makePoints(NB, 0.006, glowTex, AMBER);
    const BP = [];
    bu.visible = false;
    ext.add(bu);
    fx.parts.burst = bu;
    let burstT = -1;
    for (let i = 0; i < NB; i++) BP.push({ x: 0, y: 0, z: 0, vy: 0.1, dx: 0, dz: 0 });
    fx.burst = () => {
      if (fx.lite || (window.Quality && Quality.reducedMotion)) return;
      burstT = 0;
      bu.visible = true;
      const cnt = fx.tier === "high" ? NB : 50;
      bu.geometry.setDrawRange(0, cnt);
      for (let i = 0; i < cnt; i++) {
        const p = BP[i], a = R(0, 6.28), r = Math.sqrt(Math.random()) * 0.1;
        p.x = Math.cos(a) * r; p.z = Math.sin(a) * r; p.y = R(0, 0.01);
        p.vy = R(0.06, 0.17); p.dx = Math.cos(a) * R(0, 0.02); p.dz = Math.sin(a) * R(0, 0.02);
      }
    };

    // ---- 10. Лазерна рамка появи (1.5 с, об'єднана в 1 меш з вершинними кольорами)
    const sg = new T.Group();
    sg.userData.fx = 1;
    const half = 0.104, rr = half * Math.SQRT2;
    const scanRing = new T.Mesh(
      new T.RingGeometry(rr * 0.92, rr * 1.04, 4, 1),
      new T.MeshBasicMaterial({ color: 0xffe6a3, transparent: true, opacity: 0.95, side: T.DoubleSide, depthWrite: false, blending: T.AdditiveBlending })
    );
    scanRing.rotation.z = Math.PI / 4;
    scanRing.userData.fx = 1;
    sg.add(scanRing);
    sg.rotation.x = -Math.PI / 2;
    sg.visible = false;
    root.add(sg);

    let scanT = -1;
    const SD = 1500, HMAX = 0.19;

    fx.scan = () => {
      if (window.Quality && Quality.reducedMotion) {
        fx.skipScan();
        return;
      }
      scanT = 0;
      fx.scanning = true;
      sg.visible = true;
      ext.visible = false;
      setClippingActive(true);
    };

    fx.skipScan = () => {
      scanT = -1;
      fx.scanning = false;
      sg.visible = false;
      ext.visible = true;
      fx.plane.constant = 1e3;
      setClippingActive(false);
    };

    fx.setTier = tier => {
      fx.tier = tier;
      ff.geometry.setDrawRange(0, tier === "high" ? NF : tier === "balanced" ? 44 : 0);
      sn.geometry.setDrawRange(0, tier === "high" ? NS : tier === "balanced" ? 150 : 64);
      st.geometry.setDrawRange(0, tier === "high" ? NST : 110);
    };
    fx.setLite = on => fx.setTier(on ? "lite" : "balanced");
    fx.setTier(fx.tier);

    // Одноразовий прогрів шейдерів (обидва стани clipping + частинки), щоб перемикання не фрізило
    fx.prewarm = (rend, scn, cam) => {
      if (!rend || !rend.compile) return;
      const savedVis = [sn.visible, st.visible, moon.visible, bu.visible, lampGlow.visible, sg.visible, ext.visible];
      sn.visible = st.visible = moon.visible = bu.visible = lampGlow.visible = sg.visible = ext.visible = true;
      try {
        setClippingActive(false);
        rend.compile(scn, cam);
        setClippingActive(true);
        rend.compile(scn, cam);
      } catch (_) {}
      setClippingActive(false);
      [sn.visible, st.visible, moon.visible, bu.visible, lampGlow.visible, sg.visible, ext.visible] = savedVis;
    };

    // Перевикористовувані тимчасові матриці та вектори (0 алокацій у tick)
    const ws = new T.Vector3(), tmpN = new T.Vector3(), tmpP = new T.Vector3();
    const mBase = new T.Matrix4(), mWing = new T.Matrix4(), mScaleL = new T.Matrix4().makeScale(-1, 1, 1);
    const qBird = new T.Quaternion(), eBird = new T.Euler(), eWing = new T.Euler(), qWing = new T.Quaternion();
    const vOne = new T.Vector3(1, 1, 1), vCloudPos = new T.Vector3(), vCloudScale = new T.Vector3(), qCamLocal = new T.Quaternion(), qRootWorld = new T.Quaternion();
    const easeOut3 = x => 1 - Math.pow(1 - x, 3);

    fx.update = (dt, time, E, camera) => {
      const rm = !!(window.Quality && Quality.reducedMotion);
      const isLite = fx.tier === "lite";
      root.getWorldScale(ws);
      const W = ws.x || 1;
      const t = time * 0.001;

      // 1. Лазерна поява (1.5 с) -> після завершення гарантовано вимикаємо localClippingEnabled
      if (scanT >= 0) {
        scanT += dt;
        const k = Math.min(scanT / SD, 1);
        const h = easeOut3(k) * HMAX - 0.004;
        root.updateWorldMatrix(true, false);
        tmpN.set(0, -1, 0).transformDirection(root.matrixWorld);
        tmpP.set(0, h, 0);
        root.localToWorld(tmpP);
        fx.plane.setFromNormalAndCoplanarPoint(tmpN, tmpP);
        sg.position.y = h;
        scanRing.material.opacity = k < 0.88 ? 0.95 : (1 - k) * 7.9;
        if (k >= 1) {
          scanT = -1;
          fx.scanning = false;
          sg.visible = false;
          ext.visible = true;
          fx.plane.constant = 1e3;
          fx.plane.normal.set(0, -1, 0);
          setClippingActive(false);
        }
      }

      // Шейдерний сніг на рельєфі оновлює лише uniform
      uSnowAmount.value = E.snow;

      if (!ext.visible) return;

      // 2. Світлячки / пилок
      const glowK = Math.max(E.night, E.dusk * 0.8);
      const showFF = !isLite && !rm && E.snow < 0.5;
      ff.visible = showFF;
      if (showFF) {
        ff.material.size = ff.userData.size * W;
        ff.material.opacity = 0.22 + 0.78 * glowK;
        ff.material.color.setHex(glowK > 0.35 ? 0xffd27a : 0xfffbe8);
        const fa = ff.geometry.attributes.position, fcol = ff.geometry.attributes.color;
        const n = fx.tier === "high" ? NF : 44;
        for (let i = 0; i < n; i++) {
          const p = FP[i];
          fa.setXYZ(i, p.x + Math.sin(t * p.s1 + p.ph) * p.rx, p.y + Math.sin(t * p.s2 + p.ph * 1.7) * p.ry, p.z + Math.cos(t * p.s3 + p.ph) * p.rz);
          const b = 0.35 + 0.65 * Math.max(0, Math.sin(t * p.tw + p.ph));
          fcol.setXYZ(i, b, b, b);
        }
        fa.needsUpdate = true;
        fcol.needsUpdate = true;
      }

      // 3. Снігопад
      const showSnow = E.snow > 0.04 && !rm;
      sn.visible = showSnow;
      if (showSnow) {
        sn.material.size = sn.userData.size * W;
        sn.material.opacity = Math.min(1, E.snow * 1.2);
        const a = sn.geometry.attributes.position;
        const n = fx.tier === "high" ? NS : fx.tier === "balanced" ? 150 : 64;
        for (let i = 0; i < n; i++) {
          const p = SP[i];
          p.y -= p.v * dt * 0.001;
          if (p.y < 0) { p.y = 0.23; p.x = R(-0.11, 0.11); p.z = R(-0.11, 0.11); }
          a.setXYZ(i, p.x + Math.sin(t * 0.7 + p.ph) * 0.008, p.y, p.z + Math.cos(t * 0.6 + p.ph) * 0.008);
        }
        a.needsUpdate = true;
      }

      // 4. Зорі та місяць
      const showStars = E.night > 0.04;
      st.visible = showStars && !isLite;
      moon.visible = E.night > 0.02;
      if (moon.visible) moon.material.opacity = E.night * 0.95;
      if (st.visible) {
        st.material.size = st.userData.size * W;
        st.material.opacity = E.night;
        if (!rm) {
          const c = st.geometry.attributes.color, B = fx.starBase;
          const n = fx.tier === "high" ? NST : 110;
          for (let i = 0; i < n; i++) {
            const k = 0.65 + 0.35 * Math.sin(t * (1 + (i % 7) * 0.35) + i);
            c.setXYZ(i, B[i * 3] * k, B[i * 3 + 1] * k, B[i * 3 + 2] * k);
          }
          c.needsUpdate = true;
        }
      }

      // 5. Птахи (1 InstancedMesh)
      const showBirds = !isLite && !rm && E.night < 0.6 && E.snow < 0.6;
      birdsMesh.visible = showBirds;
      if (showBirds) {
        birdMat.color.setHex(E.dusk > 0.5 ? 0x2a1c14 : 0x14201a);
        for (let i = 0; i < 3; i++) {
          const u = birdData[i];
          u.a += u.sp * dt;
          const a = u.a, dir = u.sp > 0 ? 1 : -1;
          tmpP.set(Math.cos(a) * u.rad, u.y + Math.sin(t * 0.8 + u.ph) * 0.006, Math.sin(a) * u.rad);
          eBird.set(0, Math.atan2(-Math.sin(a) * dir, Math.cos(a) * dir), -dir * 0.22);
          qBird.setFromEuler(eBird);
          mBase.compose(tmpP, qBird, vOne);

          const flap = Math.sin(t * u.fl + u.ph) * 0.75 + 0.2;
          qWing.setFromEuler(eWing.set(0, 0, flap));
          mWing.makeRotationFromQuaternion(qWing);
          mWing.premultiply(mBase);
          birdsMesh.setMatrixAt(i * 2, mWing);

          qWing.setFromEuler(eWing.set(0, 0, -flap));
          mWing.makeRotationFromQuaternion(qWing);
          mWing.multiply(mScaleL);
          mWing.premultiply(mBase);
          birdsMesh.setMatrixAt(i * 2 + 1, mWing);
        }
        birdsMesh.instanceMatrix.needsUpdate = true;
      }

      // 6. Хмари (1 InstancedMesh білбордів)
      const showClouds = !isLite;
      cloudsMesh.visible = showClouds;
      if (showClouds) {
        cloudMat.opacity = 0.2 - E.night * 0.12 + E.snow * 0.08;
        if (camera) {
          root.getWorldQuaternion(qRootWorld);
          qCamLocal.copy(qRootWorld).invert().multiply(camera.quaternion);
        } else {
          qCamLocal.identity();
        }
        for (let i = 0; i < 3; i++) {
          const u = cloudData[i];
          if (!rm) u.a += u.sp * dt;
          vCloudPos.set(Math.cos(u.a) * u.r, u.y + (rm ? 0 : 0.005 * Math.sin(t * 0.75 + u.a)), Math.sin(u.a) * u.r);
          vCloudScale.set(u.w, u.w, 1);
          mBase.compose(vCloudPos, qCamLocal, vCloudScale);
          cloudsMesh.setMatrixAt(i, mBase);
        }
        cloudsMesh.instanceMatrix.needsUpdate = true;
      }

      // 7. Маяк вершини, ліхтар біля намету, потік на стежці
      const pulseWave = rm ? 0.85 : 0.75 + 0.25 * Math.sin(t * 2.2);
      const beamK = Math.max(E.night, E.dusk * 0.75, 0.16);
      beam.visible = !isLite;
      if (beam.visible) beam.material.opacity = beamK * pulseWave * (E.snow > 0.5 ? 0.6 : 1);
      halo.material.opacity = beamK * (rm ? 0.65 : 0.55 + 0.25 * Math.sin(t * 2.2 + 1));
      const hs = rm ? 0.064 : 0.06 + 0.011 * Math.sin(t * 2.2);
      halo.scale.set(hs, hs, 1);

      const lk = Math.max(E.night, E.dusk * 0.62);
      lampGlow.visible = lk > 0.02;
      if (lampGlow.visible) {
        const flicker = rm ? 0.92 : 0.86 + 0.14 * Math.sin(t * 8.5) * Math.sin(t * 5.1);
        lampGlow.material.opacity = lk * 0.92 * flicker;
      }

      flow.visible = !isLite;
      if (flow.visible) {
        if (!rm) ftex.offset.x -= dt * 0.00032;
        flow.material.opacity = 0.40 + 0.48 * glowK + (fx.hikeBoost || 0);
      }

      // 8. Спалах частинок
      if (burstT >= 0) {
        burstT += dt;
        const k = burstT / 1500;
        if (k >= 1) {
          burstT = -1;
          bu.visible = false;
        } else {
          bu.material.size = bu.userData.size * W;
          const a = bu.geometry.attributes.position, col = bu.geometry.attributes.color, s = burstT * 0.001;
          const cnt = bu.geometry.drawRange.count;
          for (let i = 0; i < cnt; i++) {
            const p = BP[i];
            a.setXYZ(i, p.x + p.dx * s, p.y + p.vy * s - 0.03 * s * s, p.z + p.dz * s);
            const b = Math.max(0, 1 - k) * (0.5 + 0.5 * Math.sin(s * 14 + i));
            col.setXYZ(i, b, b, b);
          }
          a.needsUpdate = true;
          col.needsUpdate = true;
        }
      }
    };

    return fx;
  }

  return { create, glowTex, dotTex, AMBER };
})();
