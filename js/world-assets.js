/**
 * Watertight low-poly 3D world assets for the alpine CRT scene.
 * CRITICAL: Every polyhedron displacement uses continuous 3D position-based math
 * (never per-vertex random calls on non-indexed geometries) so every cliff, boulder,
 * mountain ridge, and geometric cloud stays 100% solid and crack-free.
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

export function smoothstep(edge0, edge1, x) {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

/**
 * Continuous deterministic 3D ridged displacement (guaranteed identical for shared corners).
 */
function smoothField3D(x, y, z, seed = 1) {
  const s = seed * 0.731;
  const n1 = Math.sin(x * 1.13 + s) * Math.cos(y * 1.07 - s * 0.8) * Math.sin(z * 1.19 + s * 0.5);
  const n2 = Math.sin(x * 2.21 - z * 1.43 + s * 1.3) * Math.cos(y * 1.97 + x * 0.83 - s);
  const n3 = Math.cos(z * 2.63 + y * 1.51 - s * 1.1) * Math.sin(x * 1.77 + y * 1.39 + s * 0.7);
  return n1 * 0.5 + n2 * 0.32 + n3 * 0.18;
}

/**
 * 2D ridged alpine fractal noise producing crisp triangular knife-edge ridges & glacial gullies.
 */
function ridgedNoise2D(x, z, seed = 1) {
  const s = seed * 1.37;
  const r1 = 1.0 - Math.abs(Math.sin(x * 0.095 + Math.cos(z * 0.075 + s) * 1.15 + s));
  const r2 = 1.0 - Math.abs(Math.sin((x * 0.145 - z * 0.165) + Math.sin(x * 0.08 - s) * 0.9 + s * 0.7));
  const r3 = 1.0 - Math.abs(Math.cos((x * 0.23 + z * 0.21) + Math.sin(z * 0.13 + s * 1.4) * 0.7));
  return Math.pow(r1, 2.0) * 0.52 + Math.pow(r2, 2.2) * 0.32 + Math.pow(r3, 2.4) * 0.16;
}

/**
 * Shared lake channel formula so snow terrain, ice shelves, shoreline boulders,
 * and alternating pine trees all hug the shoreline accurately.
 */
export function getChannelBounds(z) {
  const center = Math.sin(z * 0.032) * 3.8;
  const halfWidth = lerp(22.5, 9.2, smoothstep(22, -72, z))
    + smoothstep(-72, -108, z) * 14.0;
  return { center, halfWidth };
}

/**
 * Deterministic snowbank terrain elevation for seamless grounding.
 */
export function getBaseTerrainHeight(x, z) {
  const { center, halfWidth } = getChannelBounds(z);
  const distFromCenter = Math.abs(x - center);

  let y = -1.6;
  if (distFromCenter > halfWidth * 0.72) {
    const bankT = clamp01((distFromCenter - halfWidth * 0.72) / 36);
    y = lerp(-0.5, 17.2, Math.pow(bankT, 1.34));
    y += Math.sin(x * 0.085 + z * 0.062) * 1.25 * bankT;
  }

  // Cozy foreground snowy shore shelf for cabin & left foreground pines
  const cabinShelf = smoothstep(14.5, 22.0, z) * smoothstep(8.2, -5.0, x);
  y = Math.max(y, lerp(-1.2, 0.36, cabinShelf));

  // Gentle bay dip for rowboat clear of cabin shore
  const boatBay = Math.hypot((x - 2.45) * 0.85, (z - 20.1) * 1.05);
  y -= smoothstep(4.8, 1.2, boatBay) * 1.15;

  y += smoothstep(26, 46, z) * 4.5;
  return y;
}

/**
 * Solid, watertight faceted angular rock/boulder (zero exploded triangles!).
 */
export function buildBoulder(THREE, {
  radius = 1.6,
  scaleX = 1.2,
  scaleY = 0.8,
  scaleZ = 1.0,
  seed = 1,
  detail = 1,
  snowTop = true,
  tone = "dark"
}) {
  const geo = new THREE.DodecahedronGeometry(radius, detail);
  const pos = geo.attributes.position;

  // Use continuous position-based displacement so shared corners NEVER separate
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const len = Math.max(0.001, Math.hypot(x, y, z));
    const nx = x / len;
    const ny = y / len;
    const nz = z / len;

    const disp = 1.0 + smoothField3D(nx * 1.9, ny * 1.9, nz * 1.9, seed) * 0.28;
    const flatBase = ny < -0.25 ? 0.72 : 1.0;
    pos.setXYZ(i, x * scaleX * disp, y * scaleY * disp * flatBase, z * scaleZ * disp);
  }

  const flatGeo = geo.toNonIndexed();
  geo.dispose();
  flatGeo.computeVertexNormals();

  const fPos = flatGeo.attributes.position;
  const fNorm = flatGeo.attributes.normal;
  const colors = new Float32Array(fPos.count * 3);

  const cShadow = new THREE.Color(tone === "alpine" ? "#2e546d" : "#223034");
  const cMid = new THREE.Color(tone === "alpine" ? "#56859f" : "#3a4d50");
  const cLit = new THREE.Color(tone === "alpine" ? "#d9c29e" : "#5e6d61");
  const cSnow = new THREE.Color("#e8f4f8");
  const sunDir = new THREE.Vector3(0.88, 0.42, 0.22).normalize();

  for (let i = 0; i < fPos.count; i += 3) {
    const n = new THREE.Vector3(fNorm.getX(i), fNorm.getY(i), fNorm.getZ(i)).normalize();
    const lit = smoothstep(-0.22, 0.72, n.dot(sunDir));
    const shade = clamp01(n.y * 0.42 + 0.46);
    const col = new THREE.Color().copy(cShadow).lerp(cMid, shade);
    col.lerp(cLit, lit * 0.62);
    if (snowTop && n.y > 0.56) {
      col.lerp(cSnow, smoothstep(0.56, 0.88, n.y) * 0.92);
    }

    for (let k = 0; k < 3; k++) {
      colors[(i + k) * 3] = col.r;
      colors[(i + k) * 3 + 1] = col.g;
      colors[(i + k) * 3 + 2] = col.b;
    }
  }

  flatGeo.setAttribute("color", new THREE.BufferAttribute(colors, 3));

  const group = new THREE.Group();
  const mesh = new THREE.Mesh(
    flatGeo,
    new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.94,
      metalness: 0.03,
      flatShading: true
    })
  );
  group.add(mesh);

  const rimMat = new THREE.LineBasicMaterial({
    color: new THREE.Color(tone === "alpine" ? "#e2f5fa" : "#cddfd2"),
    transparent: true,
    opacity: tone === "alpine" ? 0.34 : 0.24
  });
  group.add(new THREE.LineSegments(new THREE.EdgesGeometry(flatGeo, 28), rimMat));
  return { group, rimMat };
}

/**
 * Dramatic sculpted alpine mountain range matching Image 5:
 * High-detail continuous triangulated massif with multiple sharp jagged arête ridges,
 * deep V-shaped glacial valleys, sweeping forward spurs down toward the lake,
 * high-contrast cool cyan-blue shadow facets alternating sharply with warm golden sunlit facets,
 * and crisp glowing ridge highlights.
 */
export function buildAlpineMountainRange(THREE) {
  const segX = 112;
  const segZ = 56;
  const width = 236;
  const depth = 86;

  const geo = new THREE.PlaneGeometry(width, depth, segX, segZ);
  geo.rotateX(-Math.PI / 2);

  // Peak definitions creating the iconic dramatic three-peak alpine skyline & sweeping spurs
  const peaks = [
    // Central towering massif
    { x: 0,    z: -110, h: 46, rx: 32, rz: 23, sharp: 1.48, ridgeBias: 0.32 },
    { x: -17,  z: -104, h: 27, rx: 22, rz: 18, sharp: 1.42, ridgeBias: 0.26 },
    { x: 18,   z: -102, h: 29, rx: 23, rz: 19, sharp: 1.46, ridgeBias: 0.30 },
    // Left sharp peak + forward curving spur sweeping into left snowbank
    { x: -50,  z: -96,  h: 31, rx: 28, rz: 22, sharp: 1.50, ridgeBias: 0.34 },
    { x: -34,  z: -106, h: 21, rx: 20, rz: 17, sharp: 1.35, ridgeBias: 0.22 },
    { x: -36,  z: -77,  h: 14.5, rx: 24, rz: 15, sharp: 1.38, ridgeBias: 0.24 },
    // Right sharp peak + forward sunlit flank sweeping into right snowbank
    { x: 52,   z: -94,  h: 32.5, rx: 29, rz: 22, sharp: 1.52, ridgeBias: 0.34 },
    { x: 35,   z: -104, h: 22, rx: 21, rz: 17, sharp: 1.36, ridgeBias: 0.22 },
    { x: 40,   z: -78,  h: 13.8, rx: 24, rz: 15, sharp: 1.34, ridgeBias: 0.24 },
    // Far outer horizon wings so the range fills widescreen views seamlessly
    { x: -86,  z: -90,  h: 23, rx: 32, rz: 24, sharp: 1.32, ridgeBias: 0.2 },
    { x: 88,   z: -88,  h: 24, rx: 32, rz: 24, sharp: 1.32, ridgeBias: 0.2 }
  ];

  // Dramatic diagonal ridge spines radiating forward from the main peaks (like Image 5!)
  const evaluateRidgeSpur = (x, z, p0x, p0z, p1x, p1z, h0, h1, spread) => {
    const vx = p1x - p0x;
    const vz = p1z - p0z;
    const lenSq = vx * vx + vz * vz;
    const t = clamp01(((x - p0x) * vx + (z - p0z) * vz) / lenSq);
    const px = p0x + vx * t;
    const pz = p0z + vz * t;
    const d = Math.hypot(x - px, z - pz);
    const ridgeH = lerp(h0, h1, t);
    // Sharp triangular tent cross-section creates crisp cool/warm alternating ridge faces!
    const falloff = Math.max(0, 1.0 - d / lerp(spread, spread * 0.48, t));
    return ridgeH * Math.pow(falloff, 1.32);
  };

  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i) - 96; // span z = -139 to -53
    pos.setZ(i, z);

    let y = -1.6;

    // Combine peak cones with sharp radial knife-edge ridge sculpting
    for (let k = 0; k < peaks.length; k++) {
      const p = peaks[k];
      const dx = (x - p.x) / p.rx;
      const dz = (z - p.z) / p.rz;
      const dist = Math.hypot(dx, dz);
      if (dist < 1.38) {
        const ang = Math.atan2(dz, dx);
        // Sharp radial arêtes radiating down every mountain face
        const star = 1.0 + Math.pow(Math.abs(Math.cos(ang * 3.0 + k * 1.1)), 1.6) * p.ridgeBias;
        const cone = Math.max(0, 1.0 - dist / star);
        y = Math.max(y, p.h * Math.pow(cone, p.sharp) - 1.4);
      }
    }

    // Sweeping razor-sharp diagonal ridge spurs framing the valley entrance (signature look of Image 5!)
    y = Math.max(y, evaluateRidgeSpur(x, z,   0, -110, -13, -72, 41,  4.0, 14.5) - 1.2);
    y = Math.max(y, evaluateRidgeSpur(x, z,   0, -110,  16, -70, 40,  4.5, 15.0) - 1.2);
    y = Math.max(y, evaluateRidgeSpur(x, z, -50,  -96, -10, -64, 29,  3.5, 15.0) - 1.2);
    y = Math.max(y, evaluateRidgeSpur(x, z,  52,  -94,  18, -68, 30,  3.8, 15.5) - 1.2);
    y = Math.max(y, evaluateRidgeSpur(x, z, -17, -104, -26, -74, 25,  5.0, 11.5) - 1.2);
    y = Math.max(y, evaluateRidgeSpur(x, z,  18, -102,  32, -74, 26,  4.5, 12.0) - 1.2);

    // Layer crisp alpine ridged noise strictly where mountain rises above the lake floor
    const elevMask = smoothstep(-0.5, 8.5, y);
    const rn = ridgedNoise2D(x * 1.08, z * 1.08, 7);
    y += (rn - 0.36) * 6.8 * elevMask;

    // Carve graceful open V-valley channel cleanly at front edge so lake meets the snowbanks naturally
    const frontTaper = smoothstep(-53, -69, z);
    const valleyOpen = smoothstep(5.0, 22.0, Math.abs(x - Math.sin(z * 0.03) * 3.0));
    const frontMask = lerp(valleyOpen, 1.0, frontTaper);
    y = lerp(-1.8, y, frontMask);

    // Taper very back rim down subtly so there is no harsh cliff wall behind camera
    y = lerp(y, -1.5, smoothstep(-132, -139, z));

    pos.setY(i, y);
  }

  const flatGeo = geo.toNonIndexed();
  geo.dispose();
  flatGeo.computeVertexNormals();

  const fPos = flatGeo.attributes.position;
  const fNorm = flatGeo.attributes.normal;
  const colors = new Float32Array(fPos.count * 3);

  // High-contrast raking sunlight from upper-right-east yields stark icy-blue vs warm-gold alternating ridges!
  const sunDir = new THREE.Vector3(0.92, 0.34, 0.14).normalize();
  const cShadowDeep = new THREE.Color("#244b66");
  const cShadowMid = new THREE.Color("#4e8aa6");
  const cShadowIce = new THREE.Color("#9bd1e0");
  const cSunDeep = new THREE.Color("#d0a26a");
  const cSunWarm = new THREE.Color("#edd09e");
  const cSunBright = new THREE.Color("#fff3da");
  const cSnowCrest = new THREE.Color("#eff9fc");
  const cValleyMist = new THREE.Color("#cfe6ec");

  for (let i = 0; i < fPos.count; i += 3) {
    const avgY = (fPos.getY(i) + fPos.getY(i + 1) + fPos.getY(i + 2)) / 3;
    const hNorm = clamp01(avgY / 44.0);
    const n = new THREE.Vector3(fNorm.getX(i), fNorm.getY(i), fNorm.getZ(i)).normalize();

    // Sharp transition across ridge spines so left faces glow icy blue while right faces catch warm sunlight
    const sunDot = n.dot(sunDir);
    const lit = smoothstep(-0.14, 0.36, sunDot);
    const steepness = 1.0 - clamp01(n.y);

    const cool = new THREE.Color().copy(cShadowDeep).lerp(cShadowMid, clamp01(hNorm * 0.95 + 0.12));
    cool.lerp(cShadowIce, smoothstep(0.32, 0.9, hNorm) * (1.0 - steepness * 0.35));

    const warm = new THREE.Color().copy(cSunDeep).lerp(cSunWarm, clamp01(hNorm * 0.8 + sunDot * 0.35));
    warm.lerp(cSunBright, smoothstep(0.45, 0.95, hNorm));

    const col = cool.lerp(warm, lit);

    // Bright icy snow on flatter ledges & summit spines
    const snowLedge = smoothstep(0.62, 0.88, n.y) * smoothstep(0.14, 0.55, hNorm);
    col.lerp(cSnowCrest, Math.max(smoothstep(0.72, 0.98, hNorm) * 0.65, snowLedge * 0.72));

    // Gentle valley base atmospheric grounding
    col.lerp(cValleyMist, smoothstep(0.14, 0.0, hNorm) * 0.52);

    for (let k = 0; k < 3; k++) {
      colors[(i + k) * 3] = col.r;
      colors[(i + k) * 3 + 1] = col.g;
      colors[(i + k) * 3 + 2] = col.b;
    }
  }

  flatGeo.setAttribute("color", new THREE.BufferAttribute(colors, 3));

  const root = new THREE.Group();
  const mesh = new THREE.Mesh(
    flatGeo,
    new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.9,
      metalness: 0.02,
      flatShading: true
    })
  );
  root.add(mesh);

  // Crisp glowing icy ridge lines highlighting sharp alpine arêtes (Image 5 signature aesthetic!)
  const edgesMat = new THREE.LineBasicMaterial({
    color: new THREE.Color("#e0f7fc"),
    transparent: true,
    opacity: 0.38
  });
  root.add(new THREE.LineSegments(new THREE.EdgesGeometry(flatGeo, 20), edgesMat));

  // Watertight alpine talus boulders nestled cleanly along the valley base skirt
  const rng = mulberry32(4242);
  const edgeMats = [edgesMat];
  for (let i = 0; i < 16; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const bx = side * (9.5 + rng() * 34.0);
    const bz = -61.0 - rng() * 14.0;
    const br = 1.1 + rng() * 1.9;
    const b = buildBoulder(THREE, {
      radius: br,
      scaleX: 1.15 + rng() * 0.45,
      scaleY: 0.58 + rng() * 0.42,
      scaleZ: 1.0 + rng() * 0.4,
      seed: 900 + i * 13,
      detail: 1,
      snowTop: true,
      tone: "alpine"
    });
    b.group.position.set(bx, 0.25 + rng() * 0.65, bz);
    b.group.rotation.y = rng() * Math.PI * 2;
    root.add(b.group);
    edgeMats.push(b.rimMat);
  }

  return { group: root, edgeMats };
}

/**
 * Watertight tiered dark rocky framing cliffs with snow caps & grounded shore scree boulders.
 */
export function buildCliffCluster(THREE, { side = -1, zBase = 16.5, seed = 10 }) {
  const rng = mulberry32(seed);
  const group = new THREE.Group();

  const cragSpecs = [
    { dx: 13.6, y: 2.0, dz: 1.6, r: 4.5, sx: 1.24, sy: 1.12, sz: 1.38 },
    { dx: 18.6, y: 3.9, dz: -4.4, r: 5.8, sx: 1.26, sy: 1.32, sz: 1.2 },
    { dx: 11.4, y: 0.72, dz: 6.4, r: 2.5, sx: 1.32, sy: 0.68, sz: 1.06 },
    { dx: 15.6, y: 1.4, dz: -10.8, r: 3.9, sx: 1.28, sy: 0.92, sz: 1.26 }
  ];

  cragSpecs.forEach((s, idx) => {
    const crag = buildBoulder(THREE, {
      radius: s.r,
      scaleX: s.sx,
      scaleY: s.sy,
      scaleZ: s.sz,
      seed: seed + idx * 31,
      detail: 1,
      snowTop: true,
      tone: "dark"
    });
    crag.group.position.set(side * s.dx, s.y, zBase + s.dz);
    crag.group.rotation.y = side * (0.2 + rng() * 0.4);
    group.add(crag.group);
  });

  // Grounded scree boulders resting cleanly beside cliff bases
  for (let i = 0; i < 8; i++) {
    const bx = side * (8.6 + rng() * 6.2);
    const bz = zBase - 8.5 + rng() * 17.5;
    const by = Math.max(-0.18, getBaseTerrainHeight(bx, bz) + 0.04);
    const br = 0.35 + rng() * 0.85;
    const rock = buildBoulder(THREE, {
      radius: br,
      scaleX: 1.15 + rng() * 0.4,
      scaleY: 0.48 + rng() * 0.38,
      scaleZ: 0.95 + rng() * 0.35,
      seed: seed + 200 + i * 19,
      detail: 0,
      snowTop: br > 0.58,
      tone: "dark"
    });
    rock.group.position.set(bx, by, bz);
    rock.group.rotation.y = rng() * Math.PI * 2;
    group.add(rock.group);
  }

  return group;
}

/**
 * Alternating low-poly pine trees faithfully matching Images 2 and 3:
 * - Variant "broad" (Image 2): crisp broader-base conical faceted pine with visible short dark trunk & rim highlights
 * - Variant "spire" (Image 3): tall slender needle-spire pine seated flush onto bright snowbanks
 */
export function buildDetailedPineTree(THREE, {
  height = 3.8,
  radius = 0.86,
  variant = "broad",
  seed = 1,
  edgeMat
}) {
  const rng = mulberry32(seed);
  const group = new THREE.Group();
  const isSpire = variant === "spire";

  const finalH = isSpire ? height * 1.14 : height;
  const finalR = isSpire ? radius * 0.62 : radius;

  // Soft contact shadow disc resting cleanly on snow
  const shadow = new THREE.Mesh(
    new THREE.CircleGeometry(finalR * 1.08, 12),
    new THREE.MeshBasicMaterial({
      color: "#6997a5",
      transparent: true,
      opacity: 0.22,
      depthWrite: false
    })
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.03;
  group.add(shadow);

  // Dark tapered trunk (distinct on Image 2 "broad", tucked flush on Image 3 "spire")
  const trunkH = isSpire ? finalH * 0.12 : finalH * 0.26;
  const trunk = new THREE.Mesh(
    new THREE.CylinderGeometry(finalR * 0.10, finalR * 0.15, trunkH, 7),
    new THREE.MeshStandardMaterial({ color: "#2b302e", roughness: 0.94, flatShading: true })
  );
  trunk.position.y = trunkH * 0.5;
  group.add(trunk);

  // Crisp smooth faceted cone
  const coneH = isSpire ? finalH * 0.94 : finalH * 0.84;
  const radialSegs = isSpire ? 7 : 9;
  const coneGeo = new THREE.ConeGeometry(finalR, coneH, radialSegs, 1, false);
  const flatCone = coneGeo.toNonIndexed();
  coneGeo.dispose();
  flatCone.computeVertexNormals();

  const fPos = flatCone.attributes.position;
  const fNorm = flatCone.attributes.normal;
  const colors = new Float32Array(fPos.count * 3);
  const cDark = new THREE.Color(isSpire ? "#2c5450" : "#274a48");
  const cMid = new THREE.Color(isSpire ? "#467569" : "#3a6961");
  const cLit = new THREE.Color(isSpire ? "#789d81" : "#678d76");
  const sunDir = new THREE.Vector3(0.88, 0.42, 0.22).normalize();

  for (let i = 0; i < fPos.count; i += 3) {
    const n = new THREE.Vector3(fNorm.getX(i), fNorm.getY(i), fNorm.getZ(i)).normalize();
    const lit = smoothstep(-0.2, 0.72, n.dot(sunDir));
    const col = new THREE.Color().copy(cDark).lerp(cMid, 0.48 + (isSpire ? 0.12 : 0.0));
    col.lerp(cLit, lit * 0.68);
    for (let k = 0; k < 3; k++) {
      colors[(i + k) * 3] = col.r;
      colors[(i + k) * 3 + 1] = col.g;
      colors[(i + k) * 3 + 2] = col.b;
    }
  }

  flatCone.setAttribute("color", new THREE.BufferAttribute(colors, 3));

  const coneMesh = new THREE.Mesh(
    flatCone,
    new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.88,
      metalness: 0.02,
      flatShading: true
    })
  );
  coneMesh.position.y = (isSpire ? 0.04 : trunkH * 0.56) + coneH * 0.5;
  group.add(coneMesh);

  // Subtle smooth rim highlights along major vertical cone creases
  const rim = new THREE.LineSegments(new THREE.EdgesGeometry(flatCone, 18), edgeMat);
  rim.position.copy(coneMesh.position);
  group.add(rim);

  group.rotation.y = rng() * Math.PI * 2;
  return group;
}

/**
 * Clean, smooth-lined cozy alpine cabin with stone plinth, crisp horizontal timber relief,
 * overhanging pitched roof + snow cap, ashlar chimney with curling smoke, recessed mullioned windows,
 * porch step, awning, glowing lantern, firewood stack & chopping stump tucked cleanly out of oar reach.
 */
export function buildDetailedCabin(THREE, smokeTex) {
  const group = new THREE.Group();

  const rimMat = new THREE.LineBasicMaterial({
    color: new THREE.Color("#ffe5aa"),
    transparent: true,
    opacity: 0.62
  });

  const wallMat = new THREE.MeshStandardMaterial({ color: "#2c3436", roughness: 0.92, flatShading: true });
  const plankMat = new THREE.MeshStandardMaterial({ color: "#353e40", roughness: 0.9, flatShading: true });
  const trimMat = new THREE.MeshStandardMaterial({ color: "#5e4e3a", roughness: 0.84, flatShading: true });
  const stoneMat = new THREE.MeshStandardMaterial({ color: "#4a5659", roughness: 0.96, flatShading: true });

  // Solid stone foundation plinth
  const plinthGeo = new THREE.BoxGeometry(2.9, 0.34, 3.2);
  const plinth = new THREE.Mesh(plinthGeo, stoneMat);
  plinth.position.y = 0.04;
  group.add(plinth);

  // Main timber walls
  const bodyGeo = new THREE.BoxGeometry(2.62, 1.54, 2.92);
  const body = new THREE.Mesh(bodyGeo, wallMat);
  body.position.y = 0.94;
  group.add(body);
  group.add(new THREE.LineSegments(new THREE.EdgesGeometry(bodyGeo, 30), rimMat).translateY(0.94));

  // Subtle horizontal siding bands (no noisy extra wireframe lines)
  for (let i = 0; i < 4; i++) {
    const strip = new THREE.Mesh(new THREE.BoxGeometry(2.67, 0.055, 2.96), plankMat);
    strip.position.y = 0.44 + i * 0.34;
    group.add(strip);
  }

  // Gable triangle attic walls
  const gableShape = new THREE.Shape();
  gableShape.moveTo(-1.31, 0);
  gableShape.lineTo(1.31, 0);
  gableShape.lineTo(0, 1.28);
  gableShape.closePath();

  const gableGeo = new THREE.ExtrudeGeometry(gableShape, { depth: 2.92, bevelEnabled: false });
  gableGeo.translate(0, 1.71, -1.46);
  group.add(new THREE.Mesh(gableGeo, wallMat));

  // Pitched roof slabs + sunlit snow drift cap + ridge beam
  const slopeLen = Math.hypot(1.56, 1.42);
  const slopeAngle = Math.atan2(1.42, 1.56);
  const roofGeo = new THREE.BoxGeometry(slopeLen, 0.14, 3.36);

  const roofLeft = new THREE.Mesh(roofGeo, new THREE.MeshStandardMaterial({ color: "#4b5149", roughness: 0.86, flatShading: true }));
  roofLeft.position.set(-0.76, 2.34, 0);
  roofLeft.rotation.z = slopeAngle;
  group.add(roofLeft);

  const roofRight = new THREE.Mesh(
    roofGeo,
    new THREE.MeshStandardMaterial({
      color: "#bc9b6e",
      emissive: "#6e4b24",
      emissiveIntensity: 0.25,
      roughness: 0.72,
      flatShading: true
    })
  );
  roofRight.position.set(0.76, 2.34, 0);
  roofRight.rotation.z = -slopeAngle;
  group.add(roofRight);

  const snowLeft = new THREE.Mesh(
    new THREE.BoxGeometry(slopeLen * 0.74, 0.06, 3.28),
    new THREE.MeshStandardMaterial({ color: "#ddeff4", roughness: 0.9, flatShading: true })
  );
  snowLeft.position.set(-0.62, 2.46, 0);
  snowLeft.rotation.z = slopeAngle;
  group.add(snowLeft);

  [roofLeft, roofRight].forEach((r) => {
    const rRim = new THREE.LineSegments(new THREE.EdgesGeometry(roofGeo, 30), rimMat);
    rRim.position.copy(r.position);
    rRim.rotation.copy(r.rotation);
    group.add(rRim);
  });

  const ridgeBeam = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.13, 3.42), trimMat);
  ridgeBeam.position.set(0, 3.03, 0);
  group.add(ridgeBeam);

  // Stone chimney with cap
  const chimBase = new THREE.Mesh(new THREE.BoxGeometry(0.46, 1.12, 0.46), stoneMat);
  chimBase.position.set(-0.58, 2.82, 0.62);
  group.add(chimBase);
  const chimCap = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.13, 0.6), stoneMat);
  chimCap.position.set(-0.58, 3.42, 0.62);
  group.add(chimCap);

  // Front porch step + recessed door + awning + hanging warm lantern
  const porchStep = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.16, 0.68), trimMat);
  porchStep.position.set(0, 0.18, 1.78);
  group.add(porchStep);

  const door = new THREE.Mesh(new THREE.BoxGeometry(0.58, 1.02, 0.08), new THREE.MeshStandardMaterial({ color: "#1c2224", roughness: 0.9 }));
  door.position.set(0, 0.72, 1.47);
  group.add(door);

  const awning = new THREE.Mesh(new THREE.BoxGeometry(0.96, 0.08, 0.44), trimMat);
  awning.position.set(0, 1.32, 1.66);
  awning.rotation.x = 0.24;
  group.add(awning);

  const lanternMat = new THREE.MeshBasicMaterial({ color: "#fff0c4" });
  const lantern = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.16, 0.12), lanternMat);
  lantern.position.set(0.46, 1.14, 1.58);
  group.add(lantern);

  // Cross-mullioned glowing windows
  const winMat = new THREE.MeshBasicMaterial({ color: new THREE.Color("#ffe7b3") });
  const addMullionWindow = (w, h, posVec, rotY = 0) => {
    const winGroup = new THREE.Group();
    winGroup.position.copy(posVec);
    winGroup.rotation.y = rotY;
    winGroup.add(new THREE.Mesh(new THREE.BoxGeometry(w + 0.1, h + 0.1, 0.08), trimMat));
    winGroup.add(new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.09), winMat));
    winGroup.add(new THREE.Mesh(new THREE.BoxGeometry(0.04, h + 0.02, 0.11), trimMat));
    winGroup.add(new THREE.Mesh(new THREE.BoxGeometry(w + 0.02, 0.04, 0.11), trimMat));
    const sill = new THREE.Mesh(new THREE.BoxGeometry(w + 0.18, 0.05, 0.16), trimMat);
    sill.position.set(0, -h * 0.5 - 0.04, 0.03);
    winGroup.add(sill);
    group.add(winGroup);
  };

  addMullionWindow(0.44, 0.44, new THREE.Vector3(0, 2.08, 1.48), 0);
  addMullionWindow(0.56, 0.48, new THREE.Vector3(1.33, 1.06, 0.12), Math.PI / 2);

  // Firewood pile tucked cleanly against rear left wall (far from the rowboat oars!)
  const logMat = new THREE.MeshStandardMaterial({ color: "#6c523a", roughness: 0.92, flatShading: true });
  const logCutMat = new THREE.MeshStandardMaterial({ color: "#bfa17a", roughness: 0.85, flatShading: true });
  for (let row = 0; row < 3; row++) {
    const count = 4 - (row === 2 ? 1 : 0);
    for (let j = 0; j < count; j++) {
      const log = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.08, 0.42, 6), [logMat, logCutMat, logCutMat]);
      log.rotation.z = Math.PI / 2;
      log.position.set(-1.52, 0.26 + row * 0.14, -0.92 + j * 0.17 + (row % 2) * 0.08);
      group.add(log);
    }
  }
  const stump = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 0.34, 7), [logMat, logCutMat, logMat]);
  stump.position.set(-1.95, 0.17, 0.72);
  group.add(stump);

  // Soft warm hearth glow
  const cabinGlow = new THREE.PointLight("#ffd696", 3.8, 12, 1.65);
  cabinGlow.position.set(0.85, 1.6, 1.95);
  group.add(cabinGlow);

  // Gentle curling chimney smoke puffs
  const smokePuffs = [];
  for (let i = 0; i < 10; i++) {
    const sMat = new THREE.SpriteMaterial({
      map: smokeTex,
      color: "#f7fafc",
      transparent: true,
      opacity: 0,
      depthWrite: false
    });
    const sprite = new THREE.Sprite(sMat);
    sprite.position.set(-0.58, 3.55, 0.62);
    group.add(sprite);
    smokePuffs.push({ sprite, offset: i / 10 });
  }

  return {
    group,
    update(time) {
      const flicker = 0.93 + Math.sin(time * 3.1) * 0.035 + Math.sin(time * 7.3) * 0.02;
      cabinGlow.intensity = 3.7 * flicker;
      winMat.color.setRGB(1.0 * flicker, 0.91 * flicker, 0.72 * flicker);
      lanternMat.color.setRGB(1.0 * flicker, 0.93 * flicker, 0.76 * flicker);

      for (let i = 0; i < smokePuffs.length; i++) {
        const p = smokePuffs[i];
        const life = (time * 0.13 + p.offset) % 1.0;
        p.sprite.position.set(
          -0.58 + Math.sin(life * 4.5 + i) * 0.28 + life * 0.95,
          3.52 + life * 3.1,
          0.62 + Math.cos(life * 3.1 + i) * 0.2
        );
        const scale = lerp(0.32, 1.55, life);
        p.sprite.scale.set(scale, scale, 1);
        p.sprite.material.opacity = Math.sin(life * Math.PI) * 0.24;
      }
    }
  };
}

/**
 * Detailed sculpted hollow wooden rowboat with clinker strakes, ribs, benches,
 * brass oarlocks, and tapered oars with leather collars & paddle blades.
 */
export function buildDetailedBoat(THREE) {
  const group = new THREE.Group();

  const hullOuterMat = new THREE.MeshStandardMaterial({ color: "#384042", roughness: 0.86, flatShading: true, side: THREE.DoubleSide });
  const hullInnerMat = new THREE.MeshStandardMaterial({ color: "#806f56", roughness: 0.82, flatShading: true, side: THREE.DoubleSide });
  const brassMat = new THREE.MeshStandardMaterial({ color: "#d4ad64", metalness: 0.72, roughness: 0.3 });
  const rimMat = new THREE.LineBasicMaterial({ color: new THREE.Color("#ffe7b4"), transparent: true, opacity: 0.76 });

  const sections = [
    { z: -2.02, wTop: 0.06, wMid: 0.05, wBot: 0.03, yTop: 0.68, yMid: 0.44, yBot: 0.24 },
    { z: -1.42, wTop: 0.48, wMid: 0.42, wBot: 0.24, yTop: 0.58, yMid: 0.30, yBot: 0.06 },
    { z: -0.75, wTop: 0.74, wMid: 0.68, wBot: 0.44, yTop: 0.51, yMid: 0.24, yBot: 0.01 },
    { z:  0.00, wTop: 0.82, wMid: 0.76, wBot: 0.52, yTop: 0.48, yMid: 0.22, yBot: 0.00 },
    { z:  0.78, wTop: 0.76, wMid: 0.70, wBot: 0.46, yTop: 0.49, yMid: 0.23, yBot: 0.02 },
    { z:  1.48, wTop: 0.50, wMid: 0.44, wBot: 0.26, yTop: 0.54, yMid: 0.29, yBot: 0.11 },
    { z:  1.96, wTop: 0.18, wMid: 0.14, wBot: 0.08, yTop: 0.60, yMid: 0.42, yBot: 0.24 }
  ];

  const outerVerts = [];
  const innerVerts = [];
  const pushQuad = (arr, a, b, c, d) => arr.push(...a, ...b, ...c, ...a, ...c, ...d);

  for (let i = 0; i < sections.length - 1; i++) {
    const s0 = sections[i];
    const s1 = sections[i + 1];
    pushQuad(outerVerts, [-s0.wTop, s0.yTop, s0.z], [-s0.wMid, s0.yMid, s0.z], [-s1.wMid, s1.yMid, s1.z], [-s1.wTop, s1.yTop, s1.z]);
    pushQuad(outerVerts, [-s0.wMid, s0.yMid, s0.z], [-s0.wBot, s0.yBot, s0.z], [-s1.wBot, s1.yBot, s1.z], [-s1.wMid, s1.yMid, s1.z]);
    pushQuad(outerVerts, [s0.wMid, s0.yMid, s0.z], [s0.wTop, s0.yTop, s0.z], [s1.wTop, s1.yTop, s1.z], [s1.wMid, s1.yMid, s1.z]);
    pushQuad(outerVerts, [s0.wBot, s0.yBot, s0.z], [s0.wMid, s0.yMid, s0.z], [s1.wMid, s1.yMid, s1.z], [s1.wBot, s1.yBot, s1.z]);
    pushQuad(innerVerts, [-s0.wBot, s0.yBot + 0.06, s0.z], [s0.wBot, s0.yBot + 0.06, s0.z], [s1.wBot, s1.yBot + 0.06, s1.z], [-s1.wBot, s1.yBot + 0.06, s1.z]);
  }

  const hullGeo = new THREE.BufferGeometry();
  hullGeo.setAttribute("position", new THREE.Float32BufferAttribute(outerVerts, 3));
  hullGeo.computeVertexNormals();
  group.add(new THREE.Mesh(hullGeo, hullOuterMat));

  const floorGeo = new THREE.BufferGeometry();
  floorGeo.setAttribute("position", new THREE.Float32BufferAttribute(innerVerts, 3));
  floorGeo.computeVertexNormals();
  group.add(new THREE.Mesh(floorGeo, hullInnerMat));

  const keelPts = sections.map((s) => new THREE.Vector3(0, s.yBot - 0.02, s.z));
  group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(keelPts), new THREE.LineBasicMaterial({ color: "#3d3328" })));

  const gunwalePts = [];
  sections.forEach((s) => gunwalePts.push(new THREE.Vector3(-s.wTop, s.yTop, s.z)));
  for (let i = sections.length - 1; i >= 0; i--) {
    const s = sections[i];
    gunwalePts.push(new THREE.Vector3(s.wTop, s.yTop, s.z));
  }
  gunwalePts.push(gunwalePts[0].clone());
  group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(gunwalePts), rimMat));

  for (let i = 1; i < sections.length - 1; i++) {
    const s = sections[i];
    const ribPts = [
      new THREE.Vector3(-s.wTop + 0.04, s.yTop - 0.05, s.z),
      new THREE.Vector3(-s.wBot + 0.03, s.yBot + 0.08, s.z),
      new THREE.Vector3(s.wBot - 0.03, s.yBot + 0.08, s.z),
      new THREE.Vector3(s.wTop - 0.04, s.yTop - 0.05, s.z)
    ];
    group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(ribPts), rimMat));
  }

  const benchMat = new THREE.MeshStandardMaterial({ color: "#907e62", roughness: 0.78, flatShading: true });
  [
    { z: -0.96, w: 1.26, y: 0.37 },
    { z:  0.02, w: 1.54, y: 0.35 },
    { z:  0.98, w: 1.32, y: 0.36 }
  ].forEach((b) => {
    const bMesh = new THREE.Mesh(new THREE.BoxGeometry(b.w, 0.06, 0.3), benchMat);
    bMesh.position.set(0, b.y, b.z);
    group.add(bMesh);
  });

  const lockGeo = new THREE.CylinderGeometry(0.035, 0.035, 0.14, 6);
  [-0.79, 0.79].forEach((ox) => {
    const lock = new THREE.Mesh(lockGeo, brassMat);
    lock.position.set(ox, 0.54, -0.04);
    group.add(lock);
  });

  const oarWood = new THREE.MeshStandardMaterial({ color: "#d6bd92", roughness: 0.7, flatShading: true });
  const leatherMat = new THREE.MeshStandardMaterial({ color: "#5c4028", roughness: 0.9 });
  const buildOar = (side) => {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.79, 0.56, -0.04);
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.032, 2.38, 6), oarWood);
    shaft.rotation.z = side > 0 ? Math.PI / 2 : -Math.PI / 2;
    shaft.position.x = side * 0.66;
    pivot.add(shaft);
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.038, 0.22, 6), leatherMat);
    collar.rotation.z = Math.PI / 2;
    pivot.add(collar);
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.032, 0.22), oarWood);
    blade.position.x = side * 1.72;
    pivot.add(blade);
    group.add(pivot);
    return pivot;
  };

  return { group, leftOar: buildOar(-1), rightOar: buildOar(1) };
}

/**
 * Weathered wooden mooring post & coiled rope beside the boat berth.
 */
export function buildMooringPost(THREE) {
  const group = new THREE.Group();
  const post = new THREE.Mesh(
    new THREE.CylinderGeometry(0.11, 0.13, 1.35, 7),
    new THREE.MeshStandardMaterial({ color: "#4e4133", roughness: 0.94, flatShading: true })
  );
  post.position.y = 0.52;
  post.rotation.z = -0.06;
  group.add(post);

  const coil = new THREE.Mesh(
    new THREE.TorusGeometry(0.14, 0.032, 6, 12),
    new THREE.MeshStandardMaterial({ color: "#cbb084", roughness: 0.92, flatShading: true })
  );
  coil.position.y = 0.88;
  coil.rotation.x = Math.PI / 2;
  group.add(coil);

  return group;
}

/**
 * Sculpted flat-bottomed geometrical low-poly cloud clusters drifting calmly across the sky.
 * Sunlit cream-peach top facets + cool airy cyan-blue undersides match the daylight alpine palette.
 */
export function buildGeometricClouds(THREE) {
  const cloudGroup = new THREE.Group();
  const clouds = [];

  const createCloudCluster = (scale, seed) => {
    const cluster = new THREE.Group();
    const rng = mulberry32(seed);
    const puffSpecs = [
      { x: 0.0,  y: 0.3, z: 0.0, r: 4.0, sx: 1.5, sy: 0.86, sz: 0.95 },
      { x: -4.2, y: 0.1, z: 0.6, r: 3.1, sx: 1.35, sy: 0.72, sz: 0.88 },
      { x: 4.1,  y: 0.15, z: -0.5, r: 3.3, sx: 1.4, sy: 0.76, sz: 0.9 },
      { x: 1.8,  y: 1.65, z: 0.2, r: 2.5, sx: 1.25, sy: 0.82, sz: 0.82 }
    ];

    const cUnder = new THREE.Color("#c4dde7");
    const cMid = new THREE.Color("#ebf5f8");
    const cTop = new THREE.Color("#fff5e2");

    puffSpecs.forEach((p, idx) => {
      const geo = new THREE.IcosahedronGeometry(p.r, 1);
      const pos = geo.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        let vx = pos.getX(i);
        let vy = pos.getY(i);
        let vz = pos.getZ(i);
        const len = Math.max(0.001, Math.hypot(vx, vy, vz));
        const d = 1.0 + smoothField3D(vx / len * 1.6, vy / len * 1.6, vz / len * 1.6, seed + idx * 17) * 0.16;
        vx *= p.sx * d;
        vz *= p.sz * d;
        vy *= p.sy * d;
        // Crisp stylized flat bottom characteristic of geometric low-poly clouds
        if (vy < -0.25) vy = -0.25;
        pos.setXYZ(i, vx, vy, vz);
      }

      const flat = geo.toNonIndexed();
      geo.dispose();
      flat.computeVertexNormals();
      const fn = flat.attributes.normal;
      const colors = new Float32Array(flat.attributes.position.count * 3);
      for (let i = 0; i < flat.attributes.position.count; i += 3) {
        const ny = fn.getY(i);
        const col = new THREE.Color().copy(cUnder).lerp(cMid, smoothstep(-0.4, 0.35, ny));
        col.lerp(cTop, smoothstep(0.28, 0.92, ny));
        for (let k = 0; k < 3; k++) {
          colors[(i + k) * 3] = col.r;
          colors[(i + k) * 3 + 1] = col.g;
          colors[(i + k) * 3 + 2] = col.b;
        }
      }
      flat.setAttribute("color", new THREE.BufferAttribute(colors, 3));

      const mesh = new THREE.Mesh(
        flat,
        new THREE.MeshBasicMaterial({
          vertexColors: true,
          transparent: true,
          opacity: 0.9
        })
      );
      mesh.position.set(p.x, p.y, p.z);
      cluster.add(mesh);
    });

    cluster.scale.setScalar(scale * (0.94 + rng() * 0.12));
    return cluster;
  };

  const placements = [
    // Flanking sky clouds keeping the central peak & rising sun clear
    { x: -46, y: 31, z: -78, scale: 1.35, speed: 0.55, seed: 11 },
    { x:  48, y: 34, z: -84, scale: 1.25, speed: 0.42, seed: 22 },
    { x: -24, y: 38, z: -48, scale: 0.95, speed: 0.65, seed: 33 },
    { x:  28, y: 29, z: -32, scale: 0.85, speed: 0.5,  seed: 44 },
    { x: -34, y: 25, z: -12, scale: 0.78, speed: 0.48, seed: 55 },
    { x:  36, y: 27, z:   2, scale: 0.82, speed: 0.44, seed: 66 },
    { x: -62, y: 42, z: -116, scale: 1.65, speed: 0.3, seed: 77 },
    { x:  66, y: 44, z: -118, scale: 1.55, speed: 0.35, seed: 88 }
  ];

  placements.forEach((p) => {
    const c = createCloudCluster(p.scale, p.seed);
    c.position.set(p.x, p.y, p.z);
    cloudGroup.add(c);
    clouds.push({ obj: c, baseX: p.x, speed: p.speed });
  });

  return {
    group: cloudGroup,
    update(time) {
      for (let i = 0; i < clouds.length; i++) {
        const c = clouds[i];
        c.obj.position.x = c.baseX + Math.sin(time * 0.045 * c.speed + i) * 7.5;
      }
    }
  };
}

/**
 * Shoreline translucent cyan ice/foam rims & watertight submerged/shoreline rocks.
 */
export function buildShorelineDetails(THREE) {
  const group = new THREE.Group();
  const rng = mulberry32(31415);

  const iceMat = new THREE.MeshBasicMaterial({
    color: "#e6f6fa",
    transparent: true,
    opacity: 0.46,
    depthWrite: false
  });

  [-1, 1].forEach((side) => {
    for (let z = 16; z >= -68; z -= 4.2) {
      const { center, halfWidth } = getChannelBounds(z);
      const xEdge = center + side * (halfWidth * 0.715 + (rng() - 0.5) * 0.8);
      const segGeo = new THREE.PlaneGeometry(1.5 + rng() * 1.3, 4.5);
      segGeo.rotateX(-Math.PI / 2);
      const seg = new THREE.Mesh(segGeo, iceMat);
      seg.position.set(xEdge, 0.03 + rng() * 0.02, z);
      seg.rotation.y = (rng() - 0.5) * 0.4;
      group.add(seg);
    }
  });

  // Grounded small shoreline boulders & pebbles
  for (let i = 0; i < 24; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const z = 20 - rng() * 82;
    const { center, halfWidth } = getChannelBounds(z);
    const x = center + side * (halfWidth * (0.60 + rng() * 0.14));
    const r = 0.28 + rng() * 0.58;
    const rock = buildBoulder(THREE, {
      radius: r,
      scaleX: 1.15 + rng() * 0.4,
      scaleY: 0.42 + rng() * 0.3,
      scaleZ: 1.0 + rng() * 0.35,
      seed: 800 + i * 23,
      detail: 0,
      snowTop: rng() > 0.65,
      tone: "dark"
    });
    rock.group.position.set(x, -0.05 + rng() * 0.14, z);
    rock.group.rotation.y = rng() * Math.PI * 2;
    group.add(rock.group);
  }

  return group;
}
