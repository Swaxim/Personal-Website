/**
 * Core watertight 3D hero props & clouds for the Dolomites / Alps CRT scene:
 * - Math helpers (mulberry32, clamp01, smoothstep, lerp, smoothField3D)
 * - Weathered wooden jetty/pier with glowing dock lantern
 * - Cozy timber alpine cabin with curling smoke & warm windows
 * - 100% watertight classic wooden rowboat with solid bow stem, transom stern & rowing oars
 * - Sky-harmonized geometric low-poly clouds
 */

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function clamp01(v) {
  return Math.max(0, Math.min(1, v));
}

export function smoothstep(e0, e1, x) {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

/**
 * Continuous 3D field for watertight rock/bluff/cloud sculpting (shared corners displace identically).
 */
export function smoothField3D(x, y, z, seed = 1) {
  const s = seed * 0.731;
  const n1 = Math.sin(x * 1.13 + s) * Math.cos(y * 1.07 - s * 0.8) * Math.sin(z * 1.19 + s * 0.5);
  const n2 = Math.sin(x * 2.21 - z * 1.43 + s * 1.3) * Math.cos(y * 1.97 + x * 0.83 - s);
  const n3 = Math.cos(z * 2.63 + y * 1.51 - s * 1.1) * Math.sin(x * 1.77 + y * 1.39 + s * 0.7);
  return n1 * 0.5 + n2 * 0.32 + n3 * 0.18;
}

/**
 * Weathered wooden jetty/pier extending smoothly from the cabin shore into the clear lake bay,
 * complete with sunken pilings, planked deck, light snow dusting, mooring bollard & warm dock lantern.
 */
export function buildWoodenJetty(THREE) {
  const group = new THREE.Group();

  const postMat = new THREE.MeshStandardMaterial({ color: "#3d332c", roughness: 0.95, flatShading: true });
  const plankMatA = new THREE.MeshStandardMaterial({ color: "#58493c", roughness: 0.9, flatShading: true });
  const plankMatB = new THREE.MeshStandardMaterial({ color: "#4d4035", roughness: 0.92, flatShading: true });
  const snowPatchMat = new THREE.MeshStandardMaterial({ color: "#e6eef5", roughness: 0.92, flatShading: true });
  const ropeMat = new THREE.MeshStandardMaterial({ color: "#c9ae83", roughness: 0.92, flatShading: true });
  const ironMat = new THREE.MeshStandardMaterial({ color: "#282e33", metalness: 0.55, roughness: 0.5 });

  const deckY = 0.44;
  const jettyLen = 8.4; // extends from z = +0.28 (embedded into shore bank) to z = -8.12 (out into lake)
  const deckW = 2.05;

  // Twin longitudinal stringer beams extending cleanly into the snowbank abutment
  [-0.78, 0.78].forEach((sx) => {
    const beam = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.16, jettyLen + 0.45), postMat);
    beam.position.set(sx, deckY - 0.12, -jettyLen * 0.5 + 0.22);
    group.add(beam);
  });

  // Heavy weathered timber shore-abutment sleeper beam anchoring the dock flush onto the snowbank
  const abutment = new THREE.Mesh(new THREE.BoxGeometry(deckW + 0.26, 0.22, 0.34), postMat);
  abutment.position.set(0, deckY - 0.09, 0.26);
  group.add(abutment);

  // 10 weathered timber support pilings descending deep into shore bank & lake floor
  const rng = mulberry32(771);
  for (let i = 0; i < 5; i++) {
    const pz = -0.55 - i * 1.85;
    [-0.92, 0.92].forEach((px, sideIdx) => {
      const isCornerPost = i === 4;
      const topH = isCornerPost ? (sideIdx === 0 ? 1.88 : 1.06) : (deckY + 0.12 + rng() * 0.08);
      const h = topH + 2.2;
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.105, 0.125, h, 7), postMat);
      post.position.set(px, topH - h * 0.5, pz);
      post.rotation.z = (rng() - 0.5) * 0.03;
      group.add(post);

      // Coiled rope on right-end mooring bollard (facing the moored boat!)
      if (isCornerPost && sideIdx === 1) {
        const coil = new THREE.Mesh(new THREE.TorusGeometry(0.14, 0.032, 6, 12), ropeMat);
        coil.position.set(px, 0.90, pz);
        coil.rotation.x = Math.PI / 2;
        group.add(coil);
      }
    });
  }

  // 21 individual slightly-varied weathered wooden deck planks starting flush on the shore bank (+0.20 -> -8.10)
  const plankCount = 21;
  for (let i = 0; i < plankCount; i++) {
    const pz = 0.20 - (i / (plankCount - 1)) * (jettyLen - 0.10);
    const plank = new THREE.Mesh(
      new THREE.BoxGeometry(deckW + (rng() - 0.5) * 0.08, 0.075, 0.34),
      i % 2 === 0 ? plankMatA : plankMatB
    );
    plank.position.set((rng() - 0.5) * 0.03, deckY + (rng() - 0.5) * 0.015, pz);
    plank.rotation.y = (rng() - 0.5) * 0.025;
    group.add(plank);

    if (rng() > 0.62) {
      const snow = new THREE.Mesh(
        new THREE.BoxGeometry(0.45 + rng() * 0.55, 0.028, 0.24),
        snowPatchMat
      );
      snow.position.set((rng() - 0.5) * 1.1, deckY + 0.048, pz);
      group.add(snow);
    }
  }

  // Warm glowing hanging dock lantern at the left front corner post
  const lanternX = -0.92;
  const lanternZ = -0.55 - 4 * 1.85;
  const arm = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.055, 0.055), ironMat);
  arm.position.set(lanternX + 0.2, 1.76, lanternZ);
  group.add(arm);

  const lanternCap = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.1, 6), ironMat);
  lanternCap.position.set(lanternX + 0.38, 1.66, lanternZ);
  group.add(lanternCap);

  const lanternMat = new THREE.MeshBasicMaterial({ color: new THREE.Color("#ffe5a6") });
  const lanternGlass = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.07, 0.22, 6), lanternMat);
  lanternGlass.position.set(lanternX + 0.38, 1.52, lanternZ);
  group.add(lanternGlass);

  const lanternBase = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.05, 6), ironMat);
  lanternBase.position.set(lanternX + 0.38, 1.40, lanternZ);
  group.add(lanternBase);

  const dockLight = new THREE.PointLight("#ffcf86", 5.5, 18, 1.6);
  dockLight.position.set(lanternX + 0.38, 1.52, lanternZ);
  group.add(dockLight);

  return {
    group,
    bollardLocalPos: new THREE.Vector3(0.92, 0.92, lanternZ),
    update(time, sunProgress) {
      const flicker = 0.93 + Math.sin(time * 3.8) * 0.04 + Math.cos(time * 8.1) * 0.025;
      // Glows richly during twilight dusk, mellows slightly in bright golden sunrise
      const duskWarmth = lerp(1.18, 0.72, sunProgress);
      dockLight.intensity = 5.4 * flicker * duskWarmth;
      lanternMat.color.setRGB(1.0 * flicker, 0.89 * flicker, 0.64 * flicker);
    }
  };
}

/**
 * Cozy lakeside timber cabin with stone plinth, plank walls, snow-dusted pitched roof,
 * ashlar stone chimney + curling smoke, glowing mullioned windows, porch step, lantern & firewood.
 */
export function buildDetailedCabin(THREE, smokeTex) {
  const group = new THREE.Group();

  const wallMat = new THREE.MeshStandardMaterial({ color: "#32383d", roughness: 0.92, flatShading: true });
  const plankMat = new THREE.MeshStandardMaterial({ color: "#3c4348", roughness: 0.9, flatShading: true });
  const trimMat = new THREE.MeshStandardMaterial({ color: "#614e3d", roughness: 0.84, flatShading: true });
  const stoneMat = new THREE.MeshStandardMaterial({ color: "#4f5961", roughness: 0.96, flatShading: true });

  const plinth = new THREE.Mesh(new THREE.BoxGeometry(3.0, 0.42, 3.3), stoneMat);
  plinth.position.y = 0.02;
  group.add(plinth);

  const body = new THREE.Mesh(new THREE.BoxGeometry(2.68, 1.6, 2.98), wallMat);
  body.position.y = 1.02;
  group.add(body);

  for (let i = 0; i < 4; i++) {
    const strip = new THREE.Mesh(new THREE.BoxGeometry(2.74, 0.055, 3.03), plankMat);
    strip.position.y = 0.48 + i * 0.35;
    group.add(strip);
  }

  const gableShape = new THREE.Shape();
  gableShape.moveTo(-1.34, 0);
  gableShape.lineTo(1.34, 0);
  gableShape.lineTo(0, 1.32);
  gableShape.closePath();
  const gableGeo = new THREE.ExtrudeGeometry(gableShape, { depth: 2.98, bevelEnabled: false });
  gableGeo.translate(0, 1.82, -1.49);
  group.add(new THREE.Mesh(gableGeo, wallMat));

  const slopeLen = Math.hypot(1.62, 1.48);
  const slopeAngle = Math.atan2(1.48, 1.62);
  const roofGeo = new THREE.BoxGeometry(slopeLen, 0.15, 3.48);

  const roofLeft = new THREE.Mesh(roofGeo, new THREE.MeshStandardMaterial({ color: "#52575b", roughness: 0.86, flatShading: true }));
  roofLeft.position.set(-0.79, 2.46, 0);
  roofLeft.rotation.z = slopeAngle;
  group.add(roofLeft);

  const roofRight = new THREE.Mesh(roofGeo, new THREE.MeshStandardMaterial({ color: "#8e7358", roughness: 0.8, flatShading: true }));
  roofRight.position.set(0.79, 2.46, 0);
  roofRight.rotation.z = -slopeAngle;
  group.add(roofRight);

  // Soft winter snow blanket draped over both pitched roof slopes
  const snowRoofMat = new THREE.MeshStandardMaterial({ color: "#e6eef6", roughness: 0.9, flatShading: true });
  const snowL = new THREE.Mesh(new THREE.BoxGeometry(slopeLen * 0.88, 0.09, 3.42), snowRoofMat);
  snowL.position.set(-0.74, 2.58, 0);
  snowL.rotation.z = slopeAngle;
  group.add(snowL);

  const snowR = new THREE.Mesh(new THREE.BoxGeometry(slopeLen * 0.72, 0.08, 3.38), snowRoofMat);
  snowR.position.set(0.68, 2.58, 0);
  snowR.rotation.z = -slopeAngle;
  group.add(snowR);

  const ridgeBeam = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.14, 3.54), trimMat);
  ridgeBeam.position.set(0, 3.18, 0);
  group.add(ridgeBeam);

  // Ashlar stone chimney + cap
  const chimBase = new THREE.Mesh(new THREE.BoxGeometry(0.48, 1.18, 0.48), stoneMat);
  chimBase.position.set(-0.6, 2.95, 0.62);
  group.add(chimBase);
  const chimCap = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.14, 0.62), stoneMat);
  chimCap.position.set(-0.6, 3.58, 0.62);
  group.add(chimCap);

  // Porch step, recessed door, awning & glowing porch lantern
  const porchStep = new THREE.Mesh(new THREE.BoxGeometry(1.24, 0.18, 0.72), trimMat);
  porchStep.position.set(0, 0.24, 1.82);
  group.add(porchStep);

  const door = new THREE.Mesh(new THREE.BoxGeometry(0.6, 1.06, 0.08), new THREE.MeshStandardMaterial({ color: "#21262a", roughness: 0.9 }));
  door.position.set(0, 0.8, 1.5);
  group.add(door);

  const awning = new THREE.Mesh(new THREE.BoxGeometry(1.02, 0.08, 0.48), trimMat);
  awning.position.set(0, 1.42, 1.7);
  awning.rotation.x = 0.24;
  group.add(awning);

  const lanternMat = new THREE.MeshBasicMaterial({ color: "#ffe7b0" });
  const lantern = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.18, 0.13), lanternMat);
  lantern.position.set(0.48, 1.24, 1.62);
  group.add(lantern);

  // Warm cross-mullioned windows
  const winMat = new THREE.MeshBasicMaterial({ color: new THREE.Color("#ffe3a6") });
  const addWindow = (w, h, posVec, rotY = 0) => {
    const wg = new THREE.Group();
    wg.position.copy(posVec);
    wg.rotation.y = rotY;
    wg.add(new THREE.Mesh(new THREE.BoxGeometry(w + 0.1, h + 0.1, 0.08), trimMat));
    wg.add(new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.09), winMat));
    wg.add(new THREE.Mesh(new THREE.BoxGeometry(0.04, h + 0.02, 0.11), trimMat));
    wg.add(new THREE.Mesh(new THREE.BoxGeometry(w + 0.02, 0.04, 0.11), trimMat));
    const sill = new THREE.Mesh(new THREE.BoxGeometry(w + 0.18, 0.055, 0.16), trimMat);
    sill.position.set(0, -h * 0.5 - 0.04, 0.03);
    wg.add(sill);
    group.add(wg);
  };
  addWindow(0.46, 0.46, new THREE.Vector3(0, 2.2, 1.51), 0);
  addWindow(0.58, 0.5, new THREE.Vector3(1.36, 1.14, 0.14), Math.PI / 2);

  // Firewood log pile tucked cleanly beside left cabin wall
  const logMat = new THREE.MeshStandardMaterial({ color: "#6a4f38", roughness: 0.92, flatShading: true });
  const logCutMat = new THREE.MeshStandardMaterial({ color: "#bfa17a", roughness: 0.85, flatShading: true });
  for (let row = 0; row < 3; row++) {
    const count = 4 - (row === 2 ? 1 : 0);
    for (let j = 0; j < count; j++) {
      const log = new THREE.Mesh(new THREE.CylinderGeometry(0.078, 0.082, 0.44, 6), [logMat, logCutMat, logCutMat]);
      log.rotation.z = Math.PI / 2;
      log.position.set(-1.56, 0.3 + row * 0.14, -0.9 + j * 0.17 + (row % 2) * 0.08);
      group.add(log);
    }
  }

  const cabinGlow = new THREE.PointLight("#ffcf86", 5.2, 16, 1.6);
  cabinGlow.position.set(0.9, 1.7, 2.05);
  group.add(cabinGlow);

  const smokePuffs = [];
  for (let i = 0; i < 10; i++) {
    const sMat = new THREE.SpriteMaterial({
      map: smokeTex,
      color: "#f2eff6",
      transparent: true,
      opacity: 0,
      depthWrite: false
    });
    const sprite = new THREE.Sprite(sMat);
    sprite.position.set(-0.6, 3.7, 0.62);
    group.add(sprite);
    smokePuffs.push({ sprite, offset: i / 10 });
  }

  return {
    group,
    update(time, sunProgress) {
      const flicker = 0.93 + Math.sin(time * 3.1) * 0.035 + Math.sin(time * 7.3) * 0.02;
      const duskWarmth = lerp(1.18, 0.72, sunProgress);
      cabinGlow.intensity = 5.2 * flicker * duskWarmth;
      winMat.color.setRGB(1.0 * flicker, 0.89 * flicker, 0.66 * flicker);
      lanternMat.color.setRGB(1.0 * flicker, 0.92 * flicker, 0.72 * flicker);

      for (let i = 0; i < smokePuffs.length; i++) {
        const p = smokePuffs[i];
        const life = (time * 0.12 + p.offset) % 1.0;
        p.sprite.position.set(
          -0.6 + Math.sin(life * 4.2 + i) * 0.3 + life * 1.1,
          3.68 + life * 3.6,
          0.62 + Math.cos(life * 3.0 + i) * 0.22
        );
        const scale = lerp(0.34, 1.85, life);
        p.sprite.scale.set(scale, scale, 1);
        p.sprite.material.opacity = Math.sin(life * Math.PI) * 0.22;
      }
    }
  };
}

/**
 * 100% WATERTIGHT classic wooden alpine rowboat (rebuilt from scratch):
 * - Closed pointed bow stem (converging cleanly to w = 0.0)
 * - Solid flat angled wooden transom stern backplate (zero open holes!)
 * - Full continuous outer hull + inset inner cedar lining + solid top gunwale rail cap
 * - Flush-fitted interior thwart benches (mathematically inset strictly inside inner hull — zero poking!)
 * - Triangular bow deck with coiled rope & warm brass bow lantern + slatted floorboards + solid keel bar
 * - Brass U-shaped oarlocks + full-length rowing oars engineered to plunge deep into the water!
 */
export function buildWatertightBoat(THREE) {
  const group = new THREE.Group();

  const outerHullMat = new THREE.MeshStandardMaterial({
    color: "#2c343b",
    roughness: 0.78,
    metalness: 0.06,
    flatShading: true,
    side: THREE.DoubleSide
  });
  const innerCedarMat = new THREE.MeshStandardMaterial({
    color: "#7f6346",
    roughness: 0.82,
    flatShading: true,
    side: THREE.DoubleSide
  });
  const gunwaleMat = new THREE.MeshStandardMaterial({
    color: "#9a7a56",
    roughness: 0.72,
    flatShading: true,
    side: THREE.DoubleSide
  });
  const benchMat = new THREE.MeshStandardMaterial({
    color: "#997d5b",
    roughness: 0.76,
    flatShading: true
  });
  const keelMat = new THREE.MeshStandardMaterial({
    color: "#22272c",
    roughness: 0.88,
    flatShading: true
  });
  const brassMat = new THREE.MeshStandardMaterial({
    color: "#ddb468",
    metalness: 0.76,
    roughness: 0.26
  });
  const ropeMat = new THREE.MeshStandardMaterial({
    color: "#cbb084",
    roughness: 0.92,
    flatShading: true
  });

  // 9 smooth watertight stations: station 0 is a TRUE closed bow stem (w=0), station 8 is a solid transom stern!
  const stations = [
    { z: -2.32, wTop: 0.00, wMid: 0.00, wBot: 0.00, yTop: 0.76, yMid: 0.48, yBot: 0.28 },
    { z: -1.86, wTop: 0.38, wMid: 0.30, wBot: 0.14, yTop: 0.66, yMid: 0.36, yBot: 0.12 },
    { z: -1.25, wTop: 0.68, wMid: 0.60, wBot: 0.36, yTop: 0.56, yMid: 0.27, yBot: 0.03 },
    { z: -0.58, wTop: 0.84, wMid: 0.77, wBot: 0.51, yTop: 0.51, yMid: 0.23, yBot: 0.00 },
    { z:  0.10, wTop: 0.88, wMid: 0.81, wBot: 0.55, yTop: 0.50, yMid: 0.22, yBot: 0.00 },
    { z:  0.78, wTop: 0.82, wMid: 0.75, wBot: 0.50, yTop: 0.51, yMid: 0.24, yBot: 0.02 },
    { z:  1.38, wTop: 0.68, wMid: 0.60, wBot: 0.38, yTop: 0.55, yMid: 0.29, yBot: 0.07 },
    { z:  1.82, wTop: 0.54, wMid: 0.46, wBot: 0.30, yTop: 0.59, yMid: 0.34, yBot: 0.13 },
    { z:  2.08, wTop: 0.46, wMid: 0.39, wBot: 0.25, yTop: 0.62, yMid: 0.38, yBot: 0.17 }
  ];

  const outerVerts = [];
  const innerVerts = [];
  const capVerts = [];
  const pushQuad = (arr, a, b, c, d) => arr.push(...a, ...b, ...c, ...a, ...c, ...d);

  // Helper to compute inner-lining inset coordinates cleanly inside outer shell
  const insetStation = (s, idx) => {
    const k = idx === 0 ? 0.0 : 0.90;
    const zIn = idx === 0 ? s.z + 0.08 : (idx === stations.length - 1 ? s.z - 0.06 : s.z);
    return {
      z: zIn,
      wTop: s.wTop * k,
      wMid: s.wMid * k,
      wBot: s.wBot * k,
      yTop: s.yTop,
      yMid: s.yMid + 0.03,
      yBot: s.yBot + 0.065
    };
  };

  const innerStations = stations.map(insetStation);

  for (let i = 0; i < stations.length - 1; i++) {
    const s0 = stations[i];
    const s1 = stations[i + 1];
    const n0 = innerStations[i];
    const n1 = innerStations[i + 1];

    // Outer hull left & right upper/lower strake flanks + outer hull bottom
    pushQuad(outerVerts, [-s0.wTop, s0.yTop, s0.z], [-s0.wMid, s0.yMid, s0.z], [-s1.wMid, s1.yMid, s1.z], [-s1.wTop, s1.yTop, s1.z]);
    pushQuad(outerVerts, [-s0.wMid, s0.yMid, s0.z], [-s0.wBot, s0.yBot, s0.z], [-s1.wBot, s1.yBot, s1.z], [-s1.wMid, s1.yMid, s1.z]);
    pushQuad(outerVerts, [s0.wMid, s0.yMid, s0.z], [s0.wTop, s0.yTop, s0.z], [s1.wTop, s1.yTop, s1.z], [s1.wMid, s1.yMid, s1.z]);
    pushQuad(outerVerts, [s0.wBot, s0.yBot, s0.z], [s0.wMid, s0.yMid, s0.z], [s1.wMid, s1.yMid, s1.z], [s1.wBot, s1.yBot, s1.z]);
    pushQuad(outerVerts, [-s0.wBot, s0.yBot, s0.z], [s0.wBot, s0.yBot, s0.z], [s1.wBot, s1.yBot, s1.z], [-s1.wBot, s1.yBot, s1.z]);

    // Inner cedar lining left/right flanks + inner hull floor
    pushQuad(innerVerts, [-n0.wMid, n0.yMid, n0.z], [-n0.wTop, n0.yTop, n0.z], [-n1.wTop, n1.yTop, n1.z], [-n1.wMid, n1.yMid, n1.z]);
    pushQuad(innerVerts, [-n0.wBot, n0.yBot, n0.z], [-n0.wMid, n0.yMid, n0.z], [-n1.wMid, n1.yMid, n1.z], [-n1.wBot, n1.yBot, n1.z]);
    pushQuad(innerVerts, [n0.wTop, n0.yTop, n0.z], [n0.wMid, n0.yMid, n0.z], [n1.wMid, n1.yMid, n1.z], [n1.wTop, n1.yTop, n1.z]);
    pushQuad(innerVerts, [n0.wMid, n0.yMid, n0.z], [n0.wBot, n0.yBot, n0.z], [n1.wBot, n1.yBot, n1.z], [n1.wMid, n1.yMid, n1.z]);
    pushQuad(innerVerts, [-n0.wBot, n0.yBot, n0.z], [n0.wBot, n0.yBot, n0.z], [n1.wBot, n1.yBot, n1.z], [-n1.wBot, n1.yBot, n1.z]);

    // Solid beveled top gunwale rail cap bridging outer hull to inner lining (zero hollow edge gap!)
    pushQuad(capVerts, [-s0.wTop, s0.yTop + 0.015, s0.z], [-n0.wTop, n0.yTop + 0.015, n0.z], [-n1.wTop, n1.yTop + 0.015, n1.z], [-s1.wTop, s1.yTop + 0.015, s1.z]);
    pushQuad(capVerts, [n0.wTop, n0.yTop + 0.015, n0.z], [s0.wTop, s0.yTop + 0.015, s0.z], [s1.wTop, s1.yTop + 0.015, s1.z], [n1.wTop, n1.yTop + 0.015, n1.z]);
  }

  // Solid angled wooden TRANSOM STERN cap (completely seals the rear!)
  const sLast = stations[stations.length - 1];
  const nLast = innerStations[innerStations.length - 1];
  pushQuad(outerVerts, [-sLast.wTop, sLast.yTop, sLast.z], [sLast.wTop, sLast.yTop, sLast.z], [sLast.wMid, sLast.yMid, sLast.z], [-sLast.wMid, sLast.yMid, sLast.z]);
  pushQuad(outerVerts, [-sLast.wMid, sLast.yMid, sLast.z], [sLast.wMid, sLast.yMid, sLast.z], [sLast.wBot, sLast.yBot, sLast.z], [-sLast.wBot, sLast.yBot, sLast.z]);
  pushQuad(innerVerts, [nLast.wTop, nLast.yTop, nLast.z], [-nLast.wTop, nLast.yTop, nLast.z], [-nLast.wMid, nLast.yMid, nLast.z], [nLast.wMid, nLast.yMid, nLast.z]);
  pushQuad(innerVerts, [nLast.wMid, nLast.yMid, nLast.z], [-nLast.wMid, nLast.yMid, nLast.z], [-nLast.wBot, nLast.yBot, nLast.z], [nLast.wBot, nLast.yBot, nLast.z]);
  // Solid gunwale top rail across the stern transom
  pushQuad(capVerts, [-sLast.wTop, sLast.yTop + 0.015, sLast.z], [sLast.wTop, sLast.yTop + 0.015, sLast.z], [nLast.wTop, nLast.yTop + 0.015, nLast.z], [-nLast.wTop, nLast.yTop + 0.015, nLast.z]);

  // Solid triangular wooden BOW DECK plate fitted snugly inside the bow
  const nBow0 = innerStations[0];
  const nBow1 = innerStations[1];
  const nBow2 = innerStations[2];
  const bowDeckY = 0.56;
  pushQuad(capVerts,
    [0, bowDeckY + 0.07, nBow0.z + 0.02],
    [0, bowDeckY + 0.07, nBow0.z + 0.02],
    [nBow1.wTop * 0.94, bowDeckY, nBow1.z],
    [-nBow1.wTop * 0.94, bowDeckY, nBow1.z]
  );
  pushQuad(capVerts,
    [-nBow1.wTop * 0.94, bowDeckY, nBow1.z],
    [nBow1.wTop * 0.94, bowDeckY, nBow1.z],
    [nBow2.wMid * 0.92, bowDeckY - 0.04, nBow2.z + 0.12],
    [-nBow2.wMid * 0.92, bowDeckY - 0.04, nBow2.z + 0.12]
  );

  const buildMeshFromVerts = (verts, mat) => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(verts, 3));
    geo.computeVertexNormals();
    return new THREE.Mesh(geo, mat);
  };

  group.add(buildMeshFromVerts(outerVerts, outerHullMat));
  group.add(buildMeshFromVerts(innerVerts, innerCedarMat));
  group.add(buildMeshFromVerts(capVerts, gunwaleMat));

  // Solid underside keel beam running cleanly from bow stem to stern transom
  const keelBeam = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.10, 3.65), keelMat);
  keelBeam.position.set(0, -0.02, -0.05);
  group.add(keelBeam);

  // Slatted wooden duckboard floor planks resting neatly inside the hull bottom
  for (let s = -2; s <= 2; s++) {
    const slat = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.032, 2.75), benchMat);
    slat.position.set(s * 0.145, 0.095, 0.12);
    group.add(slat);
  }

  // Interior curved wooden ribs fitted strictly INSIDE the inner cedar lining
  const ribMat = new THREE.MeshStandardMaterial({ color: "#5e4934", roughness: 0.86, flatShading: true });
  for (let i = 2; i <= 6; i++) {
    const n = innerStations[i];
    const ribBottom = new THREE.Mesh(new THREE.BoxGeometry(n.wBot * 1.88, 0.045, 0.055), ribMat);
    ribBottom.position.set(0, n.yBot + 0.01, n.z);
    group.add(ribBottom);
  }

  // Flush-fitted interior thwart benches (sized strictly to 84% of inner mid width -> ZERO hull poking!)
  const benchSpecs = [
    { stationIdx: 2, y: 0.38, depth: 0.28 },
    { stationIdx: 4, y: 0.36, depth: 0.32 },
    { stationIdx: 6, y: 0.39, depth: 0.30 },
    { stationIdx: 7, y: 0.44, depth: 0.44 } // Cozy stern bench flush against transom
  ];
  benchSpecs.forEach((b) => {
    const n = innerStations[b.stationIdx];
    const safeWidth = n.wMid * 1.84;
    const bench = new THREE.Mesh(new THREE.BoxGeometry(safeWidth, 0.06, b.depth), benchMat);
    bench.position.set(0, b.y, n.z);
    group.add(bench);
  });

  // Coiled bow rope + subtle warm glowing brass bow lantern sitting on the wooden bow deck!
  const bowCoil = new THREE.Mesh(new THREE.TorusGeometry(0.14, 0.032, 6, 12), ropeMat);
  bowCoil.position.set(-0.14, 0.58, -1.56);
  bowCoil.rotation.x = Math.PI / 2;
  group.add(bowCoil);

  const bowLanternGroup = new THREE.Group();
  bowLanternGroup.position.set(0.14, 0.62, -1.52);
  const blBase = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.095, 0.05, 8), brassMat);
  const blGlassMat = new THREE.MeshBasicMaterial({ color: "#ffe5a3" });
  const blGlass = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.068, 0.16, 8), blGlassMat);
  blGlass.position.y = 0.10;
  const blCap = new THREE.Mesh(new THREE.ConeGeometry(0.10, 0.08, 8), brassMat);
  blCap.position.y = 0.22;
  const bowLight = new THREE.PointLight("#ffcf84", 2.6, 8.5, 1.7);
  bowLight.position.y = 0.14;
  bowLanternGroup.add(blBase, blGlass, blCap, bowLight);
  group.add(bowLanternGroup);

  // Brass U-shaped oarlocks mounted cleanly atop the left & right gunwale caps
  const oarZ = -0.08;
  const oarY = 0.56;
  const oarX = 0.85;
  [-oarX, oarX].forEach((ox) => {
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.028, 0.13, 6), brassMat);
    stem.position.set(ox, oarY - 0.02, oarZ);
    const horn = new THREE.Mesh(new THREE.TorusGeometry(0.055, 0.018, 6, 10, Math.PI), brassMat);
    horn.position.set(ox, oarY + 0.055, oarZ);
    horn.rotation.z = Math.PI;
    horn.rotation.y = Math.PI / 2;
    group.add(stem, horn);
  });

  // Full-length sculpted wooden rowing oars engineered for wide ~65deg deep-water rowing strokes!
  const oarWoodMat = new THREE.MeshStandardMaterial({ color: "#d8be92", roughness: 0.68, flatShading: true });
  const leatherMat = new THREE.MeshStandardMaterial({ color: "#5c3f28", roughness: 0.9 });

  const buildOarAssembly = (side) => {
    // Nested pivots: yawPivot (horizontal sweep) -> pitchPivot (vertical plunge into water) -> featherPivot (blade roll)
    const yawPivot = new THREE.Group();
    yawPivot.position.set(side * oarX, oarY + 0.03, oarZ);

    const pitchPivot = new THREE.Group();
    const featherPivot = new THREE.Group();

    // Long sculpted shaft: handle extends 0.72 inward toward rower, shaft + paddle reaches 2.42 outward into water!
    const shaftLen = 2.86;
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.033, shaftLen, 7), oarWoodMat);
    shaft.rotation.z = side > 0 ? Math.PI / 2 : -Math.PI / 2;
    shaft.position.x = side * 0.74;
    featherPivot.add(shaft);

    // Ergonomic grip handle
    const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.026, 0.24, 7), leatherMat);
    handle.rotation.z = Math.PI / 2;
    handle.position.x = -side * 0.62;
    featherPivot.add(handle);

    // Leather oarlock sleeve collar right at pivot
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.042, 0.24, 7), leatherMat);
    collar.rotation.z = Math.PI / 2;
    featherPivot.add(collar);

    // Broad sculpted paddle blade (tall in Y so it catches water when vertical & slices air when feathered!)
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.23, 0.036), oarWoodMat);
    blade.position.x = side * 2.18;
    featherPivot.add(blade);

    // Marker right at paddle blade center for exact world-space water immersion & splash detection
    const bladeTip = new THREE.Object3D();
    bladeTip.position.set(side * 2.24, 0, 0);
    featherPivot.add(bladeTip);

    pitchPivot.add(featherPivot);
    yawPivot.add(pitchPivot);
    group.add(yawPivot);

    return { yawPivot, pitchPivot, featherPivot, bladeTip };
  };

  const leftOar = buildOarAssembly(-1);
  const rightOar = buildOarAssembly(1);

  return {
    group,
    leftOar,
    rightOar,
    bowEyeLocalPos: new THREE.Vector3(0.0, 0.72, -2.26),
    updateLantern(time, sunProgress) {
      const f = 0.94 + Math.sin(time * 4.2 + 1.1) * 0.04;
      bowLight.intensity = 2.8 * f * lerp(1.2, 0.65, sunProgress);
      blGlassMat.color.setRGB(1.0 * f, 0.9 * f, 0.65 * f);
    }
  };
}

/**
 * Sky-harmonized volumetric low-poly geometric clouds (4 distinct multi-layered billowing variants!)
 * Positioned lower across the alpine valley & mountain flanks so they frame the peaks with rich volume,
 * catching vibrant golden-yellow sunlight on their domed crowns and soft twilight violet on their undersides.
 */
export function buildGeometricClouds(THREE, sharedUniforms) {
  const cloudGroup = new THREE.Group();
  const clouds = [];

  const cloudMat = new THREE.ShaderMaterial({
    uniforms: {
      uSunDir: sharedUniforms.uSunDir,
      uSunColor: sharedUniforms.uSunColor,
      uAlpenglow: sharedUniforms.uAlpenglow,
      uSkyZenith: sharedUniforms.uSkyZenith,
      uSkyMid: sharedUniforms.uSkyMid,
      uSkyHorizon: sharedUniforms.uSkyHorizon,
      uAmbientCool: sharedUniforms.uAmbientCool,
      uSunProgress: sharedUniforms.uSunProgress,
      uClipY: sharedUniforms.uClipY
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      varying vec3 vNormalW;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vNormalW = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uAlpenglow;
      uniform vec3 uSkyZenith;
      uniform vec3 uSkyMid;
      uniform vec3 uSkyHorizon;
      uniform vec3 uAmbientCool;
      uniform float uSunProgress;
      uniform float uClipY;
      varying vec3 vWorldPos;
      varying vec3 vNormalW;

      void main() {
        if (vWorldPos.y < uClipY) discard;
        vec3 N = normalize(vNormalW);
        vec3 L = normalize(uSunDir);

        // Strong sculpted 3D cumulus volume shading: rich violet undersides vs luminous golden-cream tops!
        float topLit = smoothstep(-0.42, 0.72, N.y);
        float sideSun = clamp(dot(N, L) * 0.5 + 0.5, 0.0, 1.0);
        float rimTop = smoothstep(0.15, 0.92, N.y) * pow(sideSun, 1.6);

        vec3 underCol = mix(uSkyZenith * 0.86, uSkyMid * 0.98, 0.52);
        vec3 midCol   = mix(uSkyMid * 1.06, uSkyHorizon * 1.04, 0.48);
        vec3 topCol   = mix(uSkyHorizon * 1.12, uSunColor * 1.24, 0.62);

        vec3 col = mix(underCol, midCol, smoothstep(0.0, 0.52, topLit));
        col = mix(col, topCol, smoothstep(0.45, 1.0, topLit));
        col += uAlpenglow * pow(sideSun, 2.2) * mix(0.24, 0.40, uSunProgress);
        col += uSunColor * rimTop * mix(0.28, 0.52, uSunProgress);

        // Luminous silver-gold backlit edge near the rising sun
        vec3 V = normalize(vWorldPos - cameraPosition);
        float backGlow = pow(max(dot(V, L), 0.0), 4.5);
        col += uSunColor * backGlow * mix(0.32, 0.62, uSunProgress);

        // Make clouds blocking the mountain range gracefully translucent so mountain outlines & crests stay visible!
        float inFrontOfMountains = smoothstep(-280.0, -560.0, vWorldPos.z) * smoothstep(465.0, 290.0, vWorldPos.y);
        float edgeFeather = pow(clamp(abs(dot(N, -V)), 0.0, 1.0), 0.55);
        float baseAlpha = mix(0.68, 0.36, inFrontOfMountains) * mix(0.55, 1.0, edgeFeather);

        // Smooth distance integration
        float dist = length(vWorldPos - cameraPosition);
        float fade = 1.0 - smoothstep(1050.0, 2400.0, dist);
        gl_FragColor = vec4(col, baseAlpha * clamp(fade + 0.22, 0.0, 1.0));
      }
    `,
    transparent: true,
    depthWrite: false
  });

  // 4 Distinct High-Volume Sculpted Cloud Archetypes (7 to 11 layered puffed domes each!)
  const variantSpecs = [
    // Variant 0: Towering Billowing Cumulus Crown (big lush vertical volume!)
    [
      { x:  0.0, y: 1.4, z:  0.0, r: 5.8, sx: 1.45, sy: 1.18, sz: 1.15 },
      { x: -6.8, y: 0.4, z:  1.1, r: 4.8, sx: 1.38, sy: 0.96, sz: 1.08 },
      { x:  6.6, y: 0.6, z: -0.9, r: 5.0, sx: 1.42, sy: 1.02, sz: 1.06 },
      { x: -1.8, y: 5.2, z: -0.5, r: 4.5, sx: 1.24, sy: 1.28, sz: 1.05 },
      { x:  3.2, y: 4.2, z:  0.8, r: 4.0, sx: 1.22, sy: 1.15, sz: 1.02 },
      { x: -11.4, y: -0.2, z: 0.4, r: 3.4, sx: 1.42, sy: 0.72, sz: 0.95 },
      { x: 11.2, y: -0.1, z: -0.4, r: 3.6, sx: 1.45, sy: 0.76, sz: 0.96 },
      { x:  0.6, y: 7.4, z:  0.1, r: 3.1, sx: 1.15, sy: 1.18, sz: 0.98 },
      { x: -3.2, y: 0.8, z:  3.6, r: 3.8, sx: 1.32, sy: 0.92, sz: 1.04 }
    ],
    // Variant 1: Sweeping Layered Alpine Lenticular / Stratified Shelf Cloud
    [
      { x:  0.0, y: 0.4, z:  0.0, r: 6.4, sx: 2.15, sy: 0.76, sz: 1.12 },
      { x: -10.5, y: 0.0, z: 0.9, r: 4.6, sx: 1.85, sy: 0.66, sz: 1.02 },
      { x: 10.8, y: 0.1, z: -0.8, r: 4.8, sx: 1.92, sy: 0.68, sz: 1.02 },
      { x: -2.2, y: 3.2, z: -0.4, r: 5.0, sx: 1.78, sy: 0.92, sz: 1.06 },
      { x:  5.4, y: 2.8, z:  0.6, r: 4.2, sx: 1.68, sy: 0.86, sz: 0.98 },
      { x:  1.2, y: 5.4, z:  0.0, r: 3.5, sx: 1.55, sy: 0.95, sz: 0.94 },
      { x: -16.8, y: -0.3, z: 0.2, r: 3.0, sx: 1.65, sy: 0.56, sz: 0.88 },
      { x: 17.2, y: -0.2, z: -0.3, r: 3.2, sx: 1.68, sy: 0.58, sz: 0.88 }
    ],
    // Variant 2: Twin-Tower Asymmetric Drifting Cloud Bank
    [
      { x: -6.2, y: 1.8, z:  0.4, r: 5.2, sx: 1.38, sy: 1.24, sz: 1.12 },
      { x: -7.0, y: 5.4, z: -0.3, r: 3.9, sx: 1.18, sy: 1.26, sz: 1.04 },
      { x: -11.8, y: 0.2, z: 0.8, r: 3.8, sx: 1.35, sy: 0.82, sz: 0.98 },
      { x:  0.2, y: 0.5, z:  0.9, r: 4.5, sx: 1.52, sy: 0.88, sz: 1.08 },
      { x:  6.4, y: 1.6, z: -0.6, r: 5.4, sx: 1.42, sy: 1.18, sz: 1.14 },
      { x:  7.8, y: 5.0, z:  0.2, r: 3.8, sx: 1.20, sy: 1.16, sz: 1.02 },
      { x: 12.2, y: 0.1, z: -1.0, r: 3.6, sx: 1.40, sy: 0.78, sz: 0.96 },
      { x: -2.4, y: 2.8, z: -2.2, r: 3.6, sx: 1.30, sy: 0.96, sz: 1.00 },
      { x:  3.6, y: 0.9, z:  3.2, r: 3.5, sx: 1.28, sy: 0.88, sz: 1.02 },
      { x: -5.4, y: 7.4, z:  0.0, r: 2.6, sx: 1.12, sy: 1.12, sz: 0.95 }
    ],
    // Variant 3: Plump Sculpted Low-Poly Valley Puff Cluster
    [
      { x:  0.0, y: 1.2, z:  0.0, r: 5.0, sx: 1.36, sy: 1.14, sz: 1.18 },
      { x: -5.2, y: 0.5, z:  1.4, r: 3.9, sx: 1.30, sy: 0.94, sz: 1.06 },
      { x:  5.0, y: 0.6, z: -1.2, r: 4.1, sx: 1.32, sy: 0.98, sz: 1.08 },
      { x:  1.4, y: 4.4, z:  0.5, r: 3.6, sx: 1.18, sy: 1.16, sz: 1.02 },
      { x: -2.6, y: 3.4, z: -0.8, r: 3.2, sx: 1.22, sy: 1.05, sz: 0.98 },
      { x:  0.4, y: 0.4, z:  3.4, r: 3.4, sx: 1.28, sy: 0.86, sz: 1.02 }
    ]
  ];

  const createCloudCluster = (variantIdx, scale, seed) => {
    const cluster = new THREE.Group();
    const rng = mulberry32(seed);
    const puffSpecs = variantSpecs[variantIdx % variantSpecs.length];

    puffSpecs.forEach((p, idx) => {
      const geo = new THREE.IcosahedronGeometry(p.r, 1);
      const pos = geo.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        let vx = pos.getX(i);
        let vy = pos.getY(i);
        let vz = pos.getZ(i);
        const len = Math.max(0.001, Math.hypot(vx, vy, vz));
        const d = 1.0 + smoothField3D((vx / len) * 1.45, (vy / len) * 1.45, (vz / len) * 1.45, seed + idx * 17) * 0.19;
        vx *= p.sx * d;
        vz *= p.sz * d;
        vy *= p.sy * d;
        if (vy < -1.15) vy = -1.15; // subtle soft flat-bottomed alpine cumulus base while preserving lush 3D bulk!
        pos.setXYZ(i, vx, vy, vz);
      }
      const flat = geo.toNonIndexed();
      geo.dispose();
      flat.computeVertexNormals();
      const mesh = new THREE.Mesh(flat, cloudMat);
      mesh.position.set(p.x, p.y, p.z);
      cluster.add(mesh);
    });

    cluster.rotation.y = (rng() - 0.5) * 0.65;
    cluster.scale.setScalar(scale * (0.94 + rng() * 0.14));
    return cluster;
  };

  // Lower, grander multi-layered cloudscape drifting across the valley walls, mountain shoulders & sunrise sky!
  const placements = [
    // Low dramatic valley-flank clouds framing the mid-lake & opening vista cleanly!
    { x: -175, y: 112, z: -210, scale: 3.2, speed: 0.42, seed: 15, variant: 3 },
    { x:  195, y: 124, z: -185, scale: 3.4, speed: 0.38, seed: 26, variant: 1 },
    { x: -255, y: 156, z: -420, scale: 4.6, speed: 0.46, seed: 37, variant: 0 },
    { x:  268, y: 162, z: -445, scale: 4.4, speed: 0.40, seed: 48, variant: 2 },
    // Mid-altitude volumetric clouds drifting right alongside the snow mountain flanks & saddles!
    { x: -350, y: 215, z: -610, scale: 5.8, speed: 0.36, seed: 59, variant: 2 },
    { x:  365, y: 228, z: -640, scale: 5.6, speed: 0.34, seed: 70, variant: 0 },
    { x: -145, y: 248, z: -530, scale: 4.0, speed: 0.48, seed: 81, variant: 3 },
    { x:  165, y: 212, z: -545, scale: 4.2, speed: 0.44, seed: 92, variant: 1 },
    // Grand billowing upper-mountain sunrise clouds (noticeably lower than before -> fill the look-up finale!)
    { x: -495, y: 325, z: -920, scale: 7.4, speed: 0.28, seed: 103, variant: 0 },
    { x:  515, y: 338, z: -960, scale: 7.2, speed: 0.30, seed: 114, variant: 2 },
    { x: -195, y: 355, z: -870, scale: 5.8, speed: 0.34, seed: 125, variant: 1 },
    { x:  225, y: 368, z: -935, scale: 5.6, speed: 0.32, seed: 136, variant: 0 },
    { x:  -25, y: 425, z: -840, scale: 5.2, speed: 0.36, seed: 147, variant: 3 },
    { x: -335, y: 395, z: -1060, scale: 6.8, speed: 0.26, seed: 158, variant: 2 },
    { x:  375, y: 405, z: -1080, scale: 6.6, speed: 0.28, seed: 169, variant: 1 }
  ];

  placements.forEach((p) => {
    const c = createCloudCluster(p.variant, p.scale, p.seed);
    c.position.set(p.x, p.y, p.z);
    cloudGroup.add(c);
    clouds.push({ obj: c, baseX: p.x, baseY: p.y, baseZ: p.z, radius: p.scale * 24.0, speed: p.speed });
  });

  return {
    group: cloudGroup,
    items: clouds,
    update(time) {
      for (let i = 0; i < clouds.length; i++) {
        const c = clouds[i];
        c.obj.position.x = c.baseX + Math.sin(time * 0.032 * c.speed + i) * 18.0;
      }
    }
  };
}
