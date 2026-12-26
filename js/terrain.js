import {
  createChiseledSnowMountainMaterial,
  createFrozenIceMaterial,
  createLowPolyBankMaterial,
  createRidgeCrestMaterial
} from "./atmosphere.js";
import { clamp01, lerp, mulberry32, smoothField3D, smoothstep } from "./world-assets.js";

// Shared reference height of the gigantic central snow peak so the finale camera climbs to exact 75% height (y = 330)!
export const MOUNTAIN_PEAK_HEIGHT = 440;

/**
 * Realistic Dolomites & Alps terrain system:
 * - Narrow sheltered opening cove (~34 wide) -> low forested headlands -> sweeping wide amphitheater lake (~330+ wide)
 * - 3 distinct broad, asymmetrical hero Dolomites/Alps front massifs (Seceda wall, Dolomite cathedral, alpine horn)
 *   sculpted via asymmetric ridge spines + Musgrave Ridged Multifractal + glacial cirques (ZERO cone spikes!)
 * - 2 deeper continuous snow-capped Alps mountain ranges stretching wall-to-wall behind them
 * - Firmly grounded bluffs, snow-draped boulders, fallen snow logs, alpine shrubs & ~780 GPU-instanced pines
 */

function smax(a, b, k = 14.0) {
  const h = Math.max(k - Math.abs(a - b), 0.0) / k;
  return Math.max(a, b) + h * h * k * 0.25;
}

function hash2(ix, iz, seed) {
  let n = Math.imul(ix, 374761393) + Math.imul(iz, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) | 0;
  n = Math.imul(n, 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function valueNoise2D(x, z, seed = 1) {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const uz = fz * fz * fz * (fz * (fz * 6 - 15) + 10);

  const a = hash2(ix, iz, seed);
  const b = hash2(ix + 1, iz, seed);
  const c = hash2(ix, iz + 1, seed);
  const d = hash2(ix + 1, iz + 1, seed);
  return lerp(lerp(a, b, ux), lerp(c, d, ux), uz);
}

/**
 * Standard smooth multi-octave FBM for organic rolling valleys & broad mountain envelopes.
 */
function fbm2D(x, z, seed = 11, octaves = 4) {
  let sum = 0;
  let amp = 0.5;
  let freq = 1.0;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += valueNoise2D(x * freq, z * freq, seed + i * 31) * amp;
    norm += amp;
    freq *= 2.04;
    amp *= 0.5;
  }
  return sum / norm;
}

/**
 * Musgrave Ridged Multifractal with domain warping:
 * Each higher octave is weighted by the previous octave's ridge height, producing crisp jagged alpine
 * arêtes and branching rocky crags near summits alongside smooth snow-filled glacial valleys!
 */
function ridgedMultifractal2D(x, z, seed = 17, octaves = 5) {
  const wx = x + (valueNoise2D(x * 0.55 + 3.7, z * 0.55 - 1.9, seed + 3) - 0.5) * 1.45;
  const wz = z + (valueNoise2D(x * 0.55 - 6.1, z * 0.55 + 4.3, seed + 9) - 0.5) * 1.45;

  let sum = 0;
  let amp = 0.56;
  let freq = 1.0;
  let weight = 1.0;
  let norm = 0;

  for (let i = 0; i < octaves; i++) {
    const n = valueNoise2D(wx * freq, wz * freq, seed + i * 37);
    let signal = 1.0 - Math.sqrt(Math.pow(n * 2.0 - 1.0, 2.0) + 0.015);
    signal = signal * signal * weight;
    weight = clamp01(signal * 1.85);
    sum += signal * amp;
    norm += amp;
    freq *= 2.12;
    amp *= 0.48;
  }
  return sum / norm;
}

/**
 * Asymmetric curved ridge segment helper:
 * Allows gentle snowy slope on one side (wLeft) and sheer Dolomites limestone cliff on the other (wRight)!
 */
function evalAsymRidge(x, z, {
  x0, z0, x1, z1,
  h0, h1,
  wLeft, wRight,
  pLeft = 1.55, pRight = 1.55,
  bend = 0.0
}) {
  const vx = x1 - x0;
  const vz = z1 - z0;
  const lenSq = Math.max(1, vx * vx + vz * vz);
  const len = Math.sqrt(lenSq);
  const rawT = ((x - x0) * vx + (z - z0) * vz) / lenSq;
  const t = clamp01(rawT);

  // Perpendicular unit vector (pointing right of travel x0->x1)
  const perpX = -vz / len;
  const perpZ = vx / len;

  // Optional organic ridge bow
  const bow = Math.sin(t * Math.PI) * bend;
  const px = x0 + vx * t + perpX * bow;
  const pz = z0 + vz * t + perpZ * bow;

  const dx = x - px;
  const dz = z - pz;
  const signedSide = dx * perpX + dz * perpZ;
  const alongExcess = rawT < 0 ? (-rawT * len) : (rawT > 1 ? (rawT - 1) * len : 0);

  const sideSpread = signedSide < 0 ? wLeft : wRight;
  const sidePow = signedSide < 0 ? pLeft : pRight;
  const normDist = Math.hypot(signedSide / Math.max(1, sideSpread), alongExcess / Math.max(1, Math.min(wLeft, wRight) * 0.85));
  if (normDist >= 1.0) return -8.0;

  const crestH = lerp(h0, h1, t);
  return crestH * Math.pow(1.0 - normDist, sidePow);
}

/**
 * Evaluate a smooth 1D Catmull-Rom spline over [t, x] control points traced from the top-down lake map.
 */
function sampleBankSpline(pts, t) {
  const clamped = clamp01(t);
  let seg = 0;
  while (seg < pts.length - 2 && clamped > pts[seg + 1][0]) seg++;

  const p0 = pts[Math.max(0, seg - 1)];
  const p1 = pts[seg];
  const p2 = pts[seg + 1];
  const p3 = pts[Math.min(pts.length - 1, seg + 2)];

  const span = Math.max(0.0001, p2[0] - p1[0]);
  const u = clamp01((clamped - p1[0]) / span);
  const u2 = u * u;
  const u3 = u2 * u;

  // Catmull-Rom cubic interpolation
  return 0.5 * (
    (2 * p1[1]) +
    (-p0[1] + p2[1]) * u +
    (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * u2 +
    (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * u3
  );
}

// Blueprint shoreline curves: closer cozy left & right foreground banks (Images 2 & 3) -> huge rounded oval lake -> closed north shore!
const LEFT_BANK_PTS = [
  [0.00,  -12],
  [0.06,  -14.5],
  [0.16,  -11.5],
  [0.27,  -20],
  [0.37, -148],
  [0.56, -264],
  [0.76, -246],
  [0.91, -158],
  [1.00,  -18]
];

const RIGHT_BANK_PTS = [
  [0.00,   12],
  [0.09,   14.5],
  [0.22,   11.5],
  [0.32,   20],
  [0.41,  152],
  [0.59,  268],
  [0.78,  250],
  [0.92,  160],
  [1.00,   18]
];

/**
 * Exact asymmetric left/right lake shoreline coordinates matching the top-down blueprint.
 */
export function getLakeBankEdges(z) {
  const t = clamp01((65.0 - z) / 520.0);
  const leftX = sampleBankSpline(LEFT_BANK_PTS, t);
  const rightX = sampleBankSpline(RIGHT_BANK_PTS, t);
  const center = (leftX + rightX) * 0.5;
  const halfWidth = Math.max(8.0, (rightX - leftX) * 0.5);
  return { leftX, rightX, center, halfWidth };
}

export function getLakeBasinBounds(z) {
  return getLakeBankEdges(z);
}

/**
 * Low-poly basin elevation matching the blueprint:
 * - Narrow curving inlet around red hut & green boat -> huge closed rounded oval lake (z = -115..-455)
 * - Snowy & forested foothills strip separating the closed north shore (z = -455) from the gigantic mountains (z = -760)
 */
export function getBasinHeight(x, z) {
  const { leftX, rightX } = getLakeBankEdges(z);

  let bankDist;
  if (x < leftX) bankDist = leftX - x;
  else if (x > rightX) bankDist = x - rightX;
  else bankDist = -Math.min(x - leftX, rightX - x);

  // Low southern shore behind blue-dot camera (keeps backed-up z=73.5 camera corridor strictly clear!)
  const southShore = smoothstep(56.0, 84.0, z);
  // Closed rounded northern shoreline curving smoothly around z ≈ -452 into snowbanks & mountain foothills!
  const northEdgeZ = -452.0 + Math.pow(Math.abs(x) / 268.0, 2.2) * 56.0;
  const northShore = smoothstep(northEdgeZ + 18.0, northEdgeZ - 58.0, z);

  // Keep narrow foreground inlet banks gently low so the gigantic distant snow mountains dominate from 0%
  const hillScale = lerp(0.42, 1.0, smoothstep(55.0, -155.0, z));

  let y = -4.8;
  if (bankDist > -12.0) {
    const shoreT = clamp01((bankDist + 12.0) / 195.0);
    const hillNoise = valueNoise2D(x * 0.017, z * 0.017, 31) * 0.62 + valueNoise2D(x * 0.042, z * 0.042, 73) * 0.38;
    const baseRise = lerp(-3.8, 66.0 * hillScale, Math.pow(shoreT, 1.44));
    y = baseRise + (hillNoise - 0.36) * 20.0 * hillScale * smoothstep(0.08, 0.55, shoreT);
  }

  // Low southern shore behind blue-dot camera (keeps camera corridor strictly clear!)
  if (southShore > 0.001) {
    const corridorClear = smoothstep(10.0, 28.0, Math.abs(x));
    const maxSouthH = lerp(2.0, 18.0, corridorClear);
    const sHills = lerp(-3.2, maxSouthH, Math.pow(southShore, 1.3))
      + (valueNoise2D(x * 0.032, z * 0.032, 19) - 0.4) * 3.5 * southShore * corridorClear;
    y = Math.max(y, sHills);
  }

  // Broad snowy & forested foothills band between the closed north lake shore (-452) and giant mountains (-540+)
  if (northShore > 0.001) {
    const nShelf = lerp(-3.6, 26.0, Math.pow(northShore, 1.25))
      + (valueNoise2D(x * 0.019, z * 0.019, 83) - 0.35) * 12.0 * northShore;
    y = Math.max(y, nShelf);
  }

  // Keep coarse basin mesh safely below the high-res foreground hut/dock shore bank to prevent z-fighting
  const cabinTerrace = smoothstep(46.0, 53.0, z) * smoothstep(0.5, -4.5, x) * smoothstep(-20.0, -10.0, x);
  y = lerp(y, 0.34, cabinTerrace * 0.92);

  // Extended left lake bank headland at the start reaching cleanly out to cradle the left lake boulders (z = 2..38)
  // with crisp stepped elevation difference (outer boulder bench y≈1.9 -> inner elevated snow bluff y≈5.2)!
  const leftHeadZ = smoothstep(-6.0, 4.0, z) * smoothstep(44.0, 34.0, z);
  if (leftHeadZ > 0.001 && x < -4.0) {
    const outerReach = smoothstep(-4.4, -7.8, x);
    const innerStep = smoothstep(-12.5, -18.5, x);
    const headlandH = lerp(1.9, 5.4, innerStep)
      + (valueNoise2D(x * 0.14, z * 0.14, 137) - 0.5) * 0.85 * outerReach;
    y = Math.max(y, lerp(-2.4, headlandH, outerReach * leftHeadZ));
  }

  // Extended right lake bank headland at the start too -> makes the opening cove channel narrower & cozier (~15 wide)
  // while keeping wide clear water around the moored rowboat (x=2.1, right oar reaches x≈4.5)!
  const rightHeadZ = smoothstep(-6.0, 4.0, z) * smoothstep(46.0, 36.0, z);
  if (rightHeadZ > 0.001 && x > 5.8) {
    const outerReachR = smoothstep(6.2, 9.4, x);
    const innerStepR = smoothstep(13.2, 19.5, x);
    const headlandHR = lerp(1.85, 5.6, innerStepR)
      + (valueNoise2D(x * 0.14 + 4.1, z * 0.14 - 2.3, 191) - 0.5) * 0.85 * outerReachR;
    y = Math.max(y, lerp(-2.4, headlandHR, outerReachR * rightHeadZ));
  }

  // Clear deep water cleanly around jetty (-1.6, 44..52.4) & green boat (2.1, 47.6)
  const bayDist = Math.hypot((x - 2.2) * 0.72, (z - 45.4) * 0.92);
  const bayCarve = smoothstep(10.0, 3.6, bayDist);
  y = lerp(y, -2.5, bayCarve * smoothstep(53.4, 48.6, z));

  // Unobstructed blue-dot starting camera corridor (covers backed-up start at z=73.5!)
  const camCorridor = smoothstep(38.0, 56.0, z) * smoothstep(20.0, 8.0, Math.abs(x));
  if (camCorridor > 0.001 && y > 1.7) {
    y = lerp(y, 1.7, camCorridor);
  }

  return y;
}

/**
 * Sample lowest basin elevation across a circular footprint so boulders & bluffs NEVER float above slopes.
 */
export function getMinFootprintHeight(x, z, r) {
  return Math.min(
    getBasinHeight(x, z),
    getBasinHeight(x + r, z),
    getBasinHeight(x - r, z),
    getBasinHeight(x, z + r),
    getBasinHeight(x, z - r)
  );
}

/**
 * Shared exact height of the foreground opening snow bank (so opening paths, lamps & log piles
 * rest cleanly ON TOP of the visible snow surface instead of sinking beneath it!).
 */
function evalHutShoreY(x, z) {
  const boatBayDip = Math.exp(-Math.pow((x - 4.2) / 3.9, 2.0)) * 7.2;
  const dockTongue = Math.exp(-Math.pow((x + 1.6) / 2.35, 2.0)) * -2.8;
  const rightSweep = smoothstep(7.5, 20.0, x) * -2.2;
  const leftSweep = smoothstep(-9.0, -24.0, x) * -1.4;
  const frontEdgeZ = 49.4 + boatBayDip + dockTongue + rightSweep + leftSweep + Math.sin(x * 0.28) * 0.55;

  const landMask = smoothstep(frontEdgeZ - 2.2, frontEdgeZ + 1.4, z);
  const sideRise = smoothstep(9.5, 28.0, Math.abs(x)) * 1.45;
  const gentleBack = smoothstep(58.0, 74.0, z) * 0.45 * smoothstep(5.0, 18.0, Math.abs(x));
  const micro = (valueNoise2D(x * 0.22, z * 0.22, 61) - 0.5) * 0.22;
  const targetTop = 0.58 + sideRise + gentleBack + micro * smoothstep(3.4, 7.5, Math.hypot(x + 5.0, z - 54.2));

  const atDock = smoothstep(3.2, 1.35, Math.hypot((x + 1.6) * 0.92, (z - 52.0) * 0.78));
  const finalTop = lerp(targetTop, 0.415, atDock * 0.88);
  return lerp(-2.4, finalTop, landMask);
}

/**
 * Exact visible snow-ground surface height combining basin terrain & foreground opening shore bank.
 */
function getVisibleGroundY(x, z) {
  let y = getBasinHeight(x, z);
  if (x >= -36.0 && x <= 36.0 && z >= 44.2 && z <= 76.0) {
    y = Math.max(y, evalHutShoreY(x, z));
  }
  return y;
}

/**
 * Handcrafted pyramid-stacked winter firewood / timber log pile with cut end-grain,
 * sturdy timber end-stakes, snow blanket cap, and optional chopping stump beside it!
 */
function buildStackedLogPile(THREE, scale = 1.0, withStump = false) {
  const g = new THREE.Group();
  const barkMat = new THREE.MeshStandardMaterial({ color: "#4d3a2c", roughness: 0.94, flatShading: true });
  const cutMat = new THREE.MeshStandardMaterial({ color: "#c2a37a", roughness: 0.86, flatShading: true });
  const stakeMat = new THREE.MeshStandardMaterial({ color: "#36281f", roughness: 0.95, flatShading: true });
  const snowMat = new THREE.MeshStandardMaterial({ color: "#e8f3fa", roughness: 0.90, flatShading: true });

  const logLen = 1.55;
  const logR = 0.14;
  // 3 pyramid rows (5 -> 4 -> 3 logs)
  [5, 4, 3].forEach((count, row) => {
    const rowY = logR + row * (logR * 1.62);
    const startZ = -((count - 1) * (logR * 2.02)) * 0.5;
    for (let j = 0; j < count; j++) {
      const log = new THREE.Mesh(new THREE.CylinderGeometry(logR * 0.92, logR, logLen, 6), [barkMat, cutMat, cutMat]);
      log.rotation.z = Math.PI / 2;
      log.position.set(0, rowY, startZ + j * (logR * 2.02));
      g.add(log);
    }
  });

  // 4 sturdy timber end-stakes holding the winter firewood stack tidy
  [-0.86, 0.86].forEach((sz) => {
    [-0.52, 0.52].forEach((sx) => {
      const stake = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.055, 0.96, 5), stakeMat);
      stake.position.set(sx, 0.44, sz);
      g.add(stake);
    });
  });

  // Soft snow blanket draped across the top row of logs
  const snowCap = new THREE.Mesh(new THREE.BoxGeometry(logLen * 0.88, 0.11, 0.84), snowMat);
  snowCap.position.set(0, 0.72, 0);
  g.add(snowCap);

  if (withStump) {
    const stump = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.28, 0.48, 7), [barkMat, cutMat, barkMat]);
    stump.position.set(1.25, 0.22, 0.45);
    g.add(stump);
    const splitLog = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.09, 0.52, 5), [barkMat, cutMat, cutMat]);
    splitLog.rotation.set(0.18, 0.4, Math.PI / 2);
    splitLog.position.set(1.18, 0.52, 0.42);
    g.add(splitLog);
  }

  g.scale.setScalar(scale);
  return g;
}

/**
 * Full left-to-right low-poly snowy foreground shore bank spanning the entire opening shot:
 * - Anchors the closer red hut (-5.0, 54.2) firmly on a flat snowy terrace
 * - Extends a firm snowbank promontory cleanly beneath the ENTIRE near end of the wooden dock (-1.6, 52.4)
 * - Dips gently southward around the moored green boat (2.1, 47.6) so it floats freely in clear water
 * - Sweeps continuously across to the right foreground shore, merging seamlessly into both side banks!
 */
function buildHutShoreLand(THREE, bankMat) {
  const xMin = -36.0;
  const xMax = 36.0;
  const zMin = 44.2;
  const zMax = 76.0;
  const segX = 48;
  const segZ = 24;
  const dx = (xMax - xMin) / segX;
  const dz = (zMax - zMin) / segZ;

  const evalLandY = evalHutShoreY;

  const rng = mulberry32(7331);
  const cols = segX + 1;
  const rows = segZ + 1;
  const verts = new Array(rows * cols);

  for (let iz = 0; iz < rows; iz++) {
    for (let ix = 0; ix < cols; ix++) {
      const isBorder = ix === 0 || ix === segX || iz === 0 || iz === segZ;
      const baseX = xMin + ix * dx;
      const baseZ = zMin + iz * dz;
      const nearCenter = Math.abs(baseX + 2.8) < 6.4 && baseZ > 46.5 && baseZ < 58.5;
      const j = (isBorder || nearCenter) ? 0 : 0.42;
      const x = baseX + (rng() - 0.5) * dx * j;
      const z = baseZ + (rng() - 0.5) * dz * j;
      verts[iz * cols + ix] = { x, y: evalLandY(x, z), z };
    }
  }

  const positions = [];
  const normals = [];
  const facetTints = [];
  const faceYs = [];
  const vA = new THREE.Vector3();
  const vB = new THREE.Vector3();
  const vC = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const fn = new THREE.Vector3();

  const pushTri = (a, b, c) => {
    if (a.y < -2.15 && b.y < -2.15 && c.y < -2.15) return;
    vA.set(a.x, a.y, a.z);
    vB.set(b.x, b.y, b.z);
    vC.set(c.x, c.y, c.z);
    e1.subVectors(vB, vA);
    e2.subVectors(vC, vA);
    fn.crossVectors(e1, e2).normalize();
    const tint = 0.20 + rng() * 0.72;
    const avgY = (a.y + b.y + c.y) / 3.0;
    positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    normals.push(fn.x, fn.y, fn.z, fn.x, fn.y, fn.z, fn.x, fn.y, fn.z);
    facetTints.push(tint, tint, tint);
    faceYs.push(avgY, avgY, avgY);
  };

  for (let iz = 0; iz < segZ; iz++) {
    for (let ix = 0; ix < segX; ix++) {
      const v00 = verts[iz * cols + ix];
      const v10 = verts[iz * cols + (ix + 1)];
      const v01 = verts[(iz + 1) * cols + ix];
      const v11 = verts[(iz + 1) * cols + (ix + 1)];
      if (v00.y + v11.y >= v10.y + v01.y) {
        pushTri(v00, v01, v11);
        pushTri(v00, v11, v10);
      } else {
        pushTri(v00, v01, v10);
        pushTri(v10, v01, v11);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute("aFacetTint", new THREE.Float32BufferAttribute(facetTints, 1));
  geo.setAttribute("aFaceY", new THREE.Float32BufferAttribute(faceYs, 1));

  const landGroup = new THREE.Group();
  landGroup.add(new THREE.Mesh(geo, bankMat));
  const shoreEdges = new THREE.LineSegments(
    new THREE.EdgesGeometry(geo, 12),
    new THREE.LineBasicMaterial({ color: new THREE.Color("#e8f4fa"), transparent: true, opacity: 0.16 })
  );
  shoreEdges.position.y = 0.02;
  landGroup.add(shoreEdges);

  // Populate the entire left-to-right opening shore bank with cozy handcrafted details!
  // 1) Low flat stone path stepping snugly from the closer hut porch (-4.5, 56.0) onto the dock abutment (-1.6, 52.8)
  const stepMat = new THREE.MeshStandardMaterial({ color: "#525c64", roughness: 0.94, flatShading: true });
  [
    [-4.2, 56.2, 0.50, 0.35], [-3.4, 55.2, 0.46, 0.34], [-2.6, 54.2, 0.48, 0.35], [-1.9, 53.3, 0.50, 0.36]
  ].forEach(([sx, sz, sw, sd], idx) => {
    const sy = evalLandY(sx, sz);
    const slab = new THREE.Mesh(new THREE.CylinderGeometry(sw, sw * 1.12, 0.14, 6), stepMat);
    slab.scale.set(1.0, 1.0, sd / sw);
    slab.position.set(sx, sy + 0.02, sz);
    slab.rotation.y = idx * 0.7;
    landGroup.add(slab);
  });

  // 2) Grounded low-poly snow-dusted boulders & shore pebbles across BOTH left & right foreground banks
  const shoreBoulders = [
    // Left opening bank flanking the closer hut
    [-12.8, 52.4, 1.15], [-9.4, 55.4, 0.78], [-15.2, 50.6, 1.38], [-8.4, 50.6, 0.58], [-10.6, 48.8, 0.68],
    // Small waterline pebbles framing the dock shore lip & boat cove
    [-3.4, 49.8, 0.38], [0.2, 51.8, 0.40], [3.6, 56.2, 0.54], [6.4, 54.6, 0.66],
    // Right opening bank populated richly!
    [9.4, 51.8, 1.18], [11.8, 54.4, 0.88], [13.6, 49.2, 1.45], [8.2, 55.8, 0.62], [15.8, 52.8, 1.25], [18.4, 48.2, 1.55]
  ];
  shoreBoulders.forEach(([bx, bz, br], idx) => {
    const by = evalLandY(bx, bz);
    if (by < -0.1) return;
    const rock = buildBoulder(THREE, {
      radius: br,
      scaleX: 1.22,
      scaleY: 0.48,
      scaleZ: 1.04,
      seed: 910 + idx * 17,
      detail: 1,
      snowTop: br > 0.58
    });
    rock.position.set(bx, by + br * 0.08, bz);
    rock.rotation.y = idx * 1.15;
    landGroup.add(rock);
  });

  // 3) Stacked firewood log piles (prominently right beside the house + right shore!) & fallen snow logs
  const houseLogPile = buildStackedLogPile(THREE, 1.05, true);
  houseLogPile.position.set(-8.3, evalLandY(-8.3, 54.2) - 0.03, 54.2);
  houseLogPile.rotation.y = 0.34;
  landGroup.add(houseLogPile);

  const rightLogPile = buildStackedLogPile(THREE, 0.95, false);
  rightLogPile.position.set(10.6, evalLandY(10.6, 51.8) - 0.03, 51.8);
  rightLogPile.rotation.y = -0.42;
  landGroup.add(rightLogPile);

  [
    [-13.6, 54.8, 3.2, 0.22, 0.48],
    [12.2, 54.4, 3.3, 0.22, -0.58],
    [16.2, 55.4, 2.9, 0.20, 0.32]
  ].forEach(([lx, lz, len, rad, rotY]) => {
    const ly = evalLandY(lx, lz);
    if (ly < 0.15) return;
    const log = buildFallenSnowLog(THREE, len, rad);
    log.position.set(lx, ly - 0.04, lz);
    log.rotation.y = rotY;
    landGroup.add(log);
  });

  [
    [-11.4, 53.4, 1.05], [-9.2, 56.2, 0.92], [-14.4, 52.6, 1.18], [-16.6, 55.0, 1.12],
    [7.8, 53.4, 0.98], [11.4, 51.2, 1.12], [13.2, 55.6, 1.18], [15.4, 50.8, 1.05], [17.8, 53.8, 1.22]
  ].forEach(([sx, sz, sc], idx) => {
    const sy = evalLandY(sx, sz);
    if (sy < 0.18) return;
    const shrub = buildAlpineShrub(THREE, sc, 180 + idx * 13);
    shrub.position.set(sx, sy - 0.02, sz);
    landGroup.add(shrub);
  });

  // 4) Rich multi-variant snow-draped winter trees populating BOTH left & right foreground shore edges!
  [
    // Left foreground grove flanking the hut (keeps camera view of hut & lake completely clear!)
    [-12.2, 50.6, 0, 1.18], [-10.4, 53.6, 1, 0.98], [-16.2, 53.8, 2, 1.24], [-18.5, 49.4, 3, 1.15],
    // Right foreground grove populating the extended right opening bank!
    [10.6, 54.2, 1, 1.02], [12.8, 52.0, 0, 1.20], [15.0, 54.6, 3, 1.08], [17.4, 50.4, 2, 1.28], [19.6, 53.2, 1, 1.22]
  ].forEach(([tx, tz, variantIdx, sc], idx) => {
    const ty = evalLandY(tx, tz);
    if (ty < 0.25) return;
    const tree = buildWinterTree(THREE, variantIdx, sc);
    tree.position.set(tx, ty - 0.12, tz);
    tree.rotation.y = idx * 0.9;
    landGroup.add(tree);
  });

  return landGroup;
}

/**
 * Low-Poly Flat-Shaded Faceted Lake Banks matching the chiseled snow mountains & geometric art style!
 * Uses an organically jittered vertex lattice + ridge-preserving diagonal triangulation + crisp flat normals.
 */
export function buildLakeBasinTerrain(THREE, sharedUniforms, { mobile = false } = {}) {
  const width = 1480;
  const depth = 780;
  const zCenter = -258; // spans z = -648 to +132 (covers huge oval lake + forested strip to mountain foot!)
  const segX = mobile ? 86 : 132;
  const segZ = mobile ? 66 : 98;
  const cellX = width / segX;
  const cellZ = depth / segZ;

  const rng = mulberry32(5151);
  const cols = segX + 1;
  const rows = segZ + 1;
  const verts = new Array(rows * cols);

  for (let iz = 0; iz < rows; iz++) {
    for (let ix = 0; ix < cols; ix++) {
      const isBorder = ix === 0 || ix === segX || iz === 0 || iz === segZ;
      const baseX = -width * 0.5 + ix * cellX;
      const baseZ = zCenter - depth * 0.5 + iz * cellZ;
      // Keep cabin/jetty zone clean; organically jitter surrounding low-poly snowbank facets!
      const nearCabin = Math.hypot(baseX + 3.0, baseZ - 49.0) < 16.0;
      const jitterScale = (isBorder || nearCabin) ? 0.0 : 0.62;
      const x = baseX + (rng() - 0.5) * cellX * jitterScale;
      const z = baseZ + (rng() - 0.5) * cellZ * jitterScale;
      const y = getBasinHeight(x, z);
      verts[iz * cols + ix] = { x, y, z };
    }
  }

  // Split terrain into 8 spatial chunks (4 Z-bands x Left/Right X-halves) so off-screen terrain & edges are frustum-culled!
  const zBands = 4;
  const xBands = 2;
  const chunkBuckets = Array.from({ length: zBands * xBands }, () => ({
    positions: [],
    normals: [],
    facetTints: [],
    faceYs: []
  }));

  const vA = new THREE.Vector3();
  const vB = new THREE.Vector3();
  const vC = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const fn = new THREE.Vector3();

  const pushTri = (bucket, a, b, c) => {
    vA.set(a.x, a.y, a.z);
    vB.set(b.x, b.y, b.z);
    vC.set(c.x, c.y, c.z);
    e1.subVectors(vB, vA);
    e2.subVectors(vC, vA);
    fn.crossVectors(e1, e2).normalize();

    const tint = 0.14 + rng() * 0.80;
    const avgY = (a.y + b.y + c.y) / 3.0;
    bucket.positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    bucket.normals.push(fn.x, fn.y, fn.z, fn.x, fn.y, fn.z, fn.x, fn.y, fn.z);
    bucket.facetTints.push(tint, tint, tint);
    bucket.faceYs.push(avgY, avgY, avgY);
  };

  for (let iz = 0; iz < segZ; iz++) {
    const zb = Math.min(zBands - 1, Math.floor((iz / segZ) * zBands));
    for (let ix = 0; ix < segX; ix++) {
      const xb = Math.min(xBands - 1, Math.floor((ix / segX) * xBands));
      const bucket = chunkBuckets[zb * xBands + xb];
      const v00 = verts[iz * cols + ix];
      const v10 = verts[iz * cols + (ix + 1)];
      const v01 = verts[(iz + 1) * cols + ix];
      const v11 = verts[(iz + 1) * cols + (ix + 1)];

      if (v00.y + v11.y >= v10.y + v01.y) {
        pushTri(bucket, v00, v01, v11);
        pushTri(bucket, v00, v11, v10);
      } else {
        pushTri(bucket, v00, v01, v10);
        pushTri(bucket, v10, v01, v11);
      }
    }
  }

  const group = new THREE.Group();
  const bankMat = createLowPolyBankMaterial(THREE, sharedUniforms);
  const edgeMat = new THREE.LineBasicMaterial({
    color: new THREE.Color("#eaf6fc"),
    transparent: true,
    opacity: 0.22
  });

  chunkBuckets.forEach((b) => {
    if (!b.positions.length) return;
    const chunkGeo = new THREE.BufferGeometry();
    chunkGeo.setAttribute("position", new THREE.Float32BufferAttribute(b.positions, 3));
    chunkGeo.setAttribute("normal", new THREE.Float32BufferAttribute(b.normals, 3));
    chunkGeo.setAttribute("aFacetTint", new THREE.Float32BufferAttribute(b.facetTints, 1));
    chunkGeo.setAttribute("aFaceY", new THREE.Float32BufferAttribute(b.faceYs, 1));
    chunkGeo.computeBoundingSphere();

    const chunkMesh = new THREE.Mesh(chunkGeo, bankMat);
    chunkMesh.frustumCulled = true;
    group.add(chunkMesh);

    const chunkEdges = new THREE.LineSegments(new THREE.EdgesGeometry(chunkGeo, 14), edgeMat);
    chunkEdges.position.y = 0.08;
    chunkEdges.geometry.computeBoundingSphere();
    chunkEdges.frustumCulled = true;
    group.add(chunkEdges);
  });

  // Dedicated sculpted low-poly snowy land promontory directly anchoring the hut & shore end of the wooden dock!
  const hutShoreLand = buildHutShoreLand(THREE, bankMat);
  group.add(hutShoreLand);

  // Fine-faceted low-poly left headland extension reaching cleanly out to cradle the left boulder with elevation tiers!
  const evalLeftHeadland = (lx, lz) => {
    const wx = -16.5 + lx;
    const wz = 19.0 + lz;
    const zMask = smoothstep(-25.0, -13.0, lz) * smoothstep(24.0, 14.0, lz);
    // Curve naturally eastward right out to wx ≈ -6.2 around wz = 4..36 to reach & cradle the left lake boulder!
    const boulderNose = Math.exp(-Math.pow((wz - 8.0) / 11.5, 2.0)) * 3.8
                      + Math.exp(-Math.pow((wz - 33.0) / 8.5, 2.0)) * 2.0;
    const edgeX = -8.6 + boulderNose + Math.sin(wz * 0.22) * 0.8;
    const reachMask = smoothstep(edgeX + 2.4, edgeX - 1.6, wx);
    const tier1 = 1.95; // crisp elevated bench cradling the left boulder above water
    const tier2 = 5.45; // higher stepped snow/rock bluff behind it for clear elevation difference!
    const stepMask = smoothstep(-11.5, -17.8, wx);
    const micro = (valueNoise2D(wx * 0.16, wz * 0.16, 223) - 0.5) * 0.95;
    const h = lerp(tier1, tier2, stepMask) + micro;
    return lerp(-2.8, h, reachMask * zMask);
  };
  const leftHeadland = buildFacetedIslandMesh(THREE, bankMat, {
    halfX: 16,
    halfZ: 25,
    segX: 20,
    segZ: 28,
    seed: 5517,
    evalY: evalLeftHeadland
  });
  leftHeadland.position.set(-16.5, 0.0, 19.0);
  group.add(leftHeadland);

  // Matching fine-faceted low-poly RIGHT opening headland extension -> makes the starting cove channel narrower & cozier!
  const evalRightHeadland = (lx, lz) => {
    const wx = 17.5 + lx;
    const wz = 20.0 + lz;
    const zMask = smoothstep(-26.0, -14.0, lz) * smoothstep(25.0, 15.0, lz);
    const rightNose = Math.exp(-Math.pow((wz - 14.0) / 11.5, 2.0)) * -2.6
                    + Math.exp(-Math.pow((wz - 34.0) / 9.0, 2.0)) * -1.8;
    const edgeX = 10.6 + rightNose + Math.sin(wz * 0.24 + 1.1) * 0.75;
    const reachMask = smoothstep(edgeX - 2.2, edgeX + 1.6, wx);
    const tier1 = 1.85;
    const tier2 = 5.65;
    const stepMask = smoothstep(12.2, 18.8, wx);
    const micro = (valueNoise2D(wx * 0.16 + 3.2, wz * 0.16 - 1.9, 277) - 0.5) * 0.95;
    const h = lerp(tier1, tier2, stepMask) + micro;
    return lerp(-2.8, h, reachMask * zMask);
  };
  const rightHeadland = buildFacetedIslandMesh(THREE, bankMat, {
    halfX: 16,
    halfZ: 26,
    segX: 20,
    segZ: 28,
    seed: 5623,
    evalY: evalRightHeadland
  });
  rightHeadland.position.set(17.5, 0.0, 20.0);
  group.add(rightHeadland);

  return { group, hutShoreLand, leftHeadland, rightHeadland };
}

/**
 * COLOSSAL distant unified connected Snow Mountain Range matching the purple blueprint silhouette:
 * - Moved further back to zCenter = -760 with towering height (Central Peak y ≈ 440!)
 * - Outer left & right wings curve subtly forward like the purple amphitheater drawing
 * - ONE continuous connected flat-shaded polygonal surface (ZERO crossing/intersecting shells!)
 */
export function buildDolomitesRange(THREE, sharedUniforms, { mobile = false } = {}) {
  const group = new THREE.Group();
  const mountainMat = createChiseledSnowMountainMaterial(THREE, sharedUniforms);
  const crestMat = createRidgeCrestMaterial(THREE, sharedUniforms);

  const scaleXZ = 2.30;
  const scaleY = 2.46; // Extra vertical monumentality -> Central Peak reaches ~490 (truly gigantic!)
  const width = 1860;
  const depth = 540;
  const zCenter = -760;
  const segX = mobile ? 88 : 132;
  const segZ = mobile ? 40 : 58;
  const cellX = width / segX;
  const cellZ = depth / segZ;

  // Base connected Image-2 ridge network scaled cleanly into a colossal distant alpine range!
  const rawRidges = [
    // --- LEFT PEAK (x≈-345, h≈215) & Sweeping Foreground Diagonal Spur ---
    { x0: -340, z0: -348, x1: -242, z1: -332, h0:  10, h1:  76, wLeft: 52, wRight: 48, pLeft: 1.38, pRight: 1.45, bend: -6 },
    { x0: -242, z0: -332, x1: -196, z1: -324, h0:  76, h1: 122, wLeft: 54, wRight: 52, pLeft: 1.42, pRight: 1.50, bend: 4 },
    { x0: -196, z0: -324, x1: -132, z1: -288, h0: 118, h1:  78, wLeft: 44, wRight: 40, pLeft: 1.55, pRight: 1.50, bend: -7 },
    { x0: -132, z0: -288, x1:  -50, z1: -248, h0:  78, h1:  12, wLeft: 38, wRight: 36, pLeft: 1.45, pRight: 1.45, bend: 6 },
    { x0: -196, z0: -324, x1: -246, z1: -272, h0: 112, h1:  24, wLeft: 46, wRight: 42, pLeft: 1.50, pRight: 1.55, bend: -5 },
    { x0: -196, z0: -324, x1: -148, z1: -346, h0: 116, h1:  58, wLeft: 48, wRight: 46, pLeft: 1.45, pRight: 1.45, bend: 4 },
    { x0: -148, z0: -346, x1: -112, z1: -356, h0:  58, h1:  88, wLeft: 46, wRight: 44, pLeft: 1.45, pRight: 1.45, bend: -3 },

    // --- MONUMENTAL CENTRAL PEAK: ONE Sovereign Absolute Summit (-8, -348, h=208 -> y≈490) with Multiple Dramatic Radiating Spines! ---
    { x0: -112, z0: -356, x1:  -62, z1: -344, h0:  78, h1: 108, wLeft: 52, wRight: 48, pLeft: 1.45, pRight: 1.50, bend: -5 },
    { x0:  -62, z0: -344, x1:   -8, z1: -348, h0: 108, h1: 208, wLeft: 66, wRight: 62, pLeft: 1.55, pRight: 1.58, bend: 6 },
    // Spine 1 (Front-Left Sweeping Arête descending cleanly from the single apex)
    { x0:   -8, z0: -348, x1:  -32, z1: -300, h0: 196, h1: 118, wLeft: 44, wRight: 42, pLeft: 1.66, pRight: 1.64, bend: -6 },
    { x0:  -32, z0: -300, x1:  -56, z1: -254, h0: 118, h1:  20, wLeft: 40, wRight: 38, pLeft: 1.52, pRight: 1.55, bend: 5 },
    { x0:  -32, z0: -300, x1:  -86, z1: -278, h0: 108, h1:  30, wLeft: 38, wRight: 36, pLeft: 1.50, pRight: 1.50, bend: -4 },
    // Spine 2 (Center-Front Knife-Edge Rib plunging straight toward the lake)
    { x0:   -8, z0: -348, x1:   12, z1: -294, h0: 190, h1: 102, wLeft: 40, wRight: 40, pLeft: 1.66, pRight: 1.64, bend: 5 },
    { x0:   12, z0: -294, x1:   20, z1: -250, h0: 102, h1:  16, wLeft: 36, wRight: 36, pLeft: 1.50, pRight: 1.50, bend: -3 },
    // Spine 5 (Extra Bold Front-Center-Left Arête plunging dramatically toward the frozen northern shore!)
    { x0:   -8, z0: -348, x1:  -12, z1: -286, h0: 194, h1: 114, wLeft: 38, wRight: 38, pLeft: 1.68, pRight: 1.66, bend: -5 },
    { x0:  -12, z0: -286, x1:  -18, z1: -234, h0: 114, h1:  18, wLeft: 34, wRight: 34, pLeft: 1.52, pRight: 1.52, bend:  4 },
    // Spine 3 (Sunlit Front-Right Diagonal Buttress cradling the half-eclipsed rising sun!)
    { x0:   -8, z0: -348, x1:   40, z1: -320, h0: 198, h1: 116, wLeft: 46, wRight: 46, pLeft: 1.62, pRight: 1.62, bend: 7 },
    { x0:   40, z0: -320, x1:   76, z1: -274, h0: 116, h1:  22, wLeft: 40, wRight: 40, pLeft: 1.48, pRight: 1.48, bend: -5 },
    // Spine 4 (Secondary Eastern Rib fanning off the sunlit shoulder without rivaling the summit)
    { x0:   28, z0: -332, x1:   60, z1: -300, h0: 120, h1:  70, wLeft: 40, wRight: 38, pLeft: 1.56, pRight: 1.56, bend: 4 },
    { x0:   60, z0: -300, x1:   96, z1: -260, h0:  70, h1:  14, wLeft: 36, wRight: 34, pLeft: 1.46, pRight: 1.46, bend: -3 },
    // Rear North Anchor Buttress
    { x0:   -8, z0: -348, x1:   -4, z1: -412, h0: 206, h1:  46, wLeft: 76, wRight: 76, pLeft: 1.44, pRight: 1.44, bend: 0 },

    // --- GLOWING SUN SADDLE CONNECTION ---
    { x0:   40, z0: -320, x1:   84, z1: -348, h0: 104, h1:  48, wLeft: 48, wRight: 48, pLeft: 1.40, pRight: 1.40, bend: -4 },
    { x0:   84, z0: -348, x1:  128, z1: -328, h0:  48, h1: 102, wLeft: 48, wRight: 48, pLeft: 1.40, pRight: 1.45, bend: 4 },

    // --- SUNLIT RIGHT PEAK (x≈+306, h≈257) ---
    { x0:  128, z0: -328, x1:  174, z1: -324, h0: 102, h1: 146, wLeft: 56, wRight: 58, pLeft: 1.52, pRight: 1.52, bend: -5 },
    { x0:  174, z0: -324, x1:  136, z1: -288, h0: 140, h1:  84, wLeft: 44, wRight: 42, pLeft: 1.58, pRight: 1.55, bend: 6 },
    { x0:  136, z0: -288, x1:   98, z1: -256, h0:  84, h1:  16, wLeft: 40, wRight: 38, pLeft: 1.46, pRight: 1.46, bend: -4 },
    { x0:  174, z0: -324, x1:  196, z1: -282, h0: 142, h1:  82, wLeft: 46, wRight: 46, pLeft: 1.58, pRight: 1.55, bend: -6 },
    { x0:  196, z0: -282, x1:  220, z1: -248, h0:  82, h1:  18, wLeft: 42, wRight: 40, pLeft: 1.46, pRight: 1.46, bend: 4 },
    { x0:  174, z0: -324, x1:  246, z1: -334, h0: 144, h1:  84, wLeft: 56, wRight: 54, pLeft: 1.48, pRight: 1.45, bend: 6 },
    { x0:  246, z0: -334, x1:  346, z1: -350, h0:  84, h1:  10, wLeft: 52, wRight: 50, pLeft: 1.38, pRight: 1.38, bend: -5 }
  ];

  // Transform all ridges to colossal scale pushed back to zCenter = -760 with subtle forward crescent wings (purple map!)
  const wingCurveZ = (xWorld) => Math.pow(Math.abs(xWorld) / 560.0, 2.0) * 58.0;
  const ridges = rawRidges.map((r) => {
    const x0 = r.x0 * scaleXZ;
    const x1 = r.x1 * scaleXZ;
    return {
      x0,
      z0: (r.z0 + 342) * scaleXZ + zCenter + wingCurveZ(x0),
      x1,
      z1: (r.z1 + 342) * scaleXZ + zCenter + wingCurveZ(x1),
      h0: r.h0 * scaleY,
      h1: r.h1 * scaleY,
      wLeft: r.wLeft * scaleXZ,
      wRight: r.wRight * scaleXZ,
      pLeft: r.pLeft,
      pRight: r.pRight,
      bend: r.bend * scaleXZ
    };
  });

  const evalRangeHeight = (x, z) => {
    let h = -22.0;
    for (let k = 0; k < ridges.length; k++) {
      h = smax(h, evalAsymRidge(x, z, ridges[k]), 13.0);
    }

    const elevMask = smoothstep(14.0, 110.0, h);
    // Keep the absolute Central Peak apex razor-pure (zero rival twin bumps!), while crags sculpt all radiating spines!
    const apexX = -8 * scaleXZ;
    const apexZ = (-348 + 342) * scaleXZ + zCenter + wingCurveZ(apexX);
    const apexClean = smoothstep(18.0, 95.0, Math.hypot(x - apexX, z - apexZ));
    const rmf = ridgedMultifractal2D(x * 0.0076, z * 0.0076, 67, 4);
    const crag = (rmf - 0.36) * 64.0 * elevMask * (0.28 + 0.72 * apexClean);
    const subtleVar = (fbm2D(x * 0.005, z * 0.005, 29, 3) - 0.48) * 26.0 * elevMask * (0.30 + 0.70 * apexClean);
    let y = h + crag + subtleVar - 12.0;

    const zMin = zCenter - depth * 0.5;
    const zMax = zCenter + depth * 0.5;
    const edgeFade = smoothstep(zMin, zMin + depth * 0.14, z)
      * smoothstep(zMax, zMax - depth * 0.15, z)
      * smoothstep(width * 0.5, width * 0.43, Math.abs(x));
    return lerp(-22.0, y, edgeFade);
  };

  const rng = mulberry32(8088);
  const cols = segX + 1;
  const rows = segZ + 1;
  const verts = new Array(rows * cols);

  for (let iz = 0; iz < rows; iz++) {
    for (let ix = 0; ix < cols; ix++) {
      const isBorder = ix === 0 || ix === segX || iz === 0 || iz === segZ;
      const jx = isBorder ? 0 : (rng() - 0.5) * cellX * 0.64;
      const jz = isBorder ? 0 : (rng() - 0.5) * cellZ * 0.64;
      const x = -width * 0.5 + ix * cellX + jx;
      const z = zCenter - depth * 0.5 + iz * cellZ + jz;
      const y = evalRangeHeight(x, z);
      verts[iz * cols + ix] = { x, y, z, hNorm: clamp01(y / MOUNTAIN_PEAK_HEIGHT) };
    }
  }

  const positions = [];
  const normals = [];
  const heightNorms = [];

  const vA = new THREE.Vector3();
  const vB = new THREE.Vector3();
  const vC = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const fn = new THREE.Vector3();

  const pushTri = (a, b, c) => {
    if (a.y < -16.0 && b.y < -16.0 && c.y < -16.0) return;
    vA.set(a.x, a.y, a.z);
    vB.set(b.x, b.y, b.z);
    vC.set(c.x, c.y, c.z);
    e1.subVectors(vB, vA);
    e2.subVectors(vC, vA);
    fn.crossVectors(e1, e2).normalize();

    positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    normals.push(fn.x, fn.y, fn.z, fn.x, fn.y, fn.z, fn.x, fn.y, fn.z);
    heightNorms.push(a.hNorm, b.hNorm, c.hNorm);
  };

  for (let iz = 0; iz < segZ; iz++) {
    for (let ix = 0; ix < segX; ix++) {
      const v00 = verts[iz * cols + ix];
      const v10 = verts[iz * cols + (ix + 1)];
      const v01 = verts[(iz + 1) * cols + ix];
      const v11 = verts[(iz + 1) * cols + (ix + 1)];

      if (v00.y + v11.y >= v10.y + v01.y) {
        pushTri(v00, v01, v11);
        pushTri(v00, v11, v10);
      } else {
        pushTri(v00, v01, v10);
        pushTri(v10, v01, v11);
      }
    }
  }

  const flatGeo = new THREE.BufferGeometry();
  flatGeo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  flatGeo.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  flatGeo.setAttribute("aHeightNorm", new THREE.Float32BufferAttribute(heightNorms, 1));

  group.add(new THREE.Mesh(flatGeo, mountainMat));

  const edgesGeo = new THREE.EdgesGeometry(flatGeo, 21);
  const edgesMesh = new THREE.LineSegments(edgesGeo, crestMat);
  edgesMesh.position.y = 0.35;
  group.add(edgesMesh);

  // =========================================================================
  // 2 SIMILAR CHISELED BACKGROUND SNOW MOUNTAINS IN BETWEEN THE FRONT PEAKS!
  // Peeking majestically through the left-middle saddle (x≈-265) & right-middle saddle (x≈+215)
  // further back at zCenter = -1140 using the exact same connected flat-shaded mountain design!
  // =========================================================================
  const buildBgMountain = (xCenter, zBgCenter, peakH, seedOffset) => {
    const bgW = 680;
    const bgD = 420;
    const bgSegX = 52;
    const bgSegZ = 34;
    const bgCellX = bgW / bgSegX;
    const bgCellZ = bgD / bgSegZ;

    const bgRidges = [
      // Main soaring pyramid summit & descending flanking wings
      { x0: -280, z0:   15, x1: -115, z1:  -12, h0:  20, h1: peakH * 0.56, wLeft: 108, wRight: 102, pLeft: 1.44, pRight: 1.48, bend: -14 },
      { x0: -115, z0:  -12, x1:    0, z1:  -22, h0: peakH * 0.56, h1: peakH, wLeft: 132, wRight: 126, pLeft: 1.54, pRight: 1.56, bend:  12 },
      { x0:    0, z0:  -22, x1:  125, z1:   -8, h0: peakH, h1: peakH * 0.52, wLeft: 124, wRight: 118, pLeft: 1.52, pRight: 1.50, bend: -10 },
      { x0:  125, z0:   -8, x1:  290, z1:   22, h0: peakH * 0.52, h1:  18, wLeft: 104, wRight: 100, pLeft: 1.42, pRight: 1.44, bend:  14 },
      // Dramatic chiseled foreground diagonal arête spurs (signature sharp glacier/sunlit facet split!)
      { x0:    0, z0:  -22, x1:  -62, z1:   88, h0: peakH * 0.96, h1: peakH * 0.42, wLeft: 92, wRight: 88, pLeft: 1.62, pRight: 1.60, bend: -16 },
      { x0:  -62, z0:   88, x1: -128, z1:  172, h0: peakH * 0.42, h1:  24, wLeft: 78, wRight: 74, pLeft: 1.48, pRight: 1.48, bend:  10 },
      { x0:    0, z0:  -22, x1:   68, z1:   82, h0: peakH * 0.94, h1: peakH * 0.40, wLeft: 94, wRight: 90, pLeft: 1.60, pRight: 1.58, bend:  14 },
      { x0:   68, z0:   82, x1:  136, z1:  168, h0: peakH * 0.40, h1:  20, wLeft: 78, wRight: 74, pLeft: 1.46, pRight: 1.46, bend: -10 },
      { x0:    0, z0:  -22, x1:   10, z1: -158, h0: peakH, h1:  68, wLeft: 155, wRight: 155, pLeft: 1.42, pRight: 1.42, bend:   0 }
    ];

    const evalBgH = (lx, lz) => {
      let h = -24.0;
      for (let k = 0; k < bgRidges.length; k++) {
        h = smax(h, evalAsymRidge(lx, lz, bgRidges[k]), 14.0);
      }
      const elevM = smoothstep(18.0, 125.0, h);
      const rmf = ridgedMultifractal2D((lx + xCenter) * 0.0072, (lz + zBgCenter) * 0.0072, 91 + seedOffset, 4);
      const crag = (rmf - 0.36) * 62.0 * elevM;
      const y = h + crag - 12.0;
      const edgeF = smoothstep(-bgD * 0.5, -bgD * 0.34, lz)
        * smoothstep(bgD * 0.5, bgD * 0.34, lz)
        * smoothstep(bgW * 0.5, bgW * 0.40, Math.abs(lx));
      return lerp(-24.0, y, edgeF);
    };

    const bgRng = mulberry32(9200 + seedOffset);
    const bCols = bgSegX + 1;
    const bRows = bgSegZ + 1;
    const bVerts = new Array(bRows * bCols);

    for (let iz = 0; iz < bRows; iz++) {
      for (let ix = 0; ix < bCols; ix++) {
        const isB = ix === 0 || ix === bgSegX || iz === 0 || iz === bgSegZ;
        const lx = -bgW * 0.5 + ix * bgCellX + (isB ? 0 : (bgRng() - 0.5) * bgCellX * 0.62);
        const lz = -bgD * 0.5 + iz * bgCellZ + (isB ? 0 : (bgRng() - 0.5) * bgCellZ * 0.62);
        const y = evalBgH(lx, lz);
        bVerts[iz * bCols + ix] = { x: lx + xCenter, y, z: lz + zBgCenter, hNorm: clamp01(y / peakH) };
      }
    }

    const bPos = [];
    const bNorm = [];
    const bH = [];
    const pTri = (a, b, c) => {
      if (a.y < -18.0 && b.y < -18.0 && c.y < -18.0) return;
      vA.set(a.x, a.y, a.z);
      vB.set(b.x, b.y, b.z);
      vC.set(c.x, c.y, c.z);
      e1.subVectors(vB, vA);
      e2.subVectors(vC, vA);
      fn.crossVectors(e1, e2).normalize();
      bPos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
      bNorm.push(fn.x, fn.y, fn.z, fn.x, fn.y, fn.z, fn.x, fn.y, fn.z);
      bH.push(a.hNorm, b.hNorm, c.hNorm);
    };

    for (let iz = 0; iz < bgSegZ; iz++) {
      for (let ix = 0; ix < bgSegX; ix++) {
        const v00 = bVerts[iz * bCols + ix];
        const v10 = bVerts[iz * bCols + (ix + 1)];
        const v01 = bVerts[(iz + 1) * bCols + ix];
        const v11 = bVerts[(iz + 1) * bCols + (ix + 1)];
        if (v00.y + v11.y >= v10.y + v01.y) {
          pTri(v00, v01, v11);
          pTri(v00, v11, v10);
        } else {
          pTri(v00, v01, v10);
          pTri(v10, v01, v11);
        }
      }
    }

    const bgGeo = new THREE.BufferGeometry();
    bgGeo.setAttribute("position", new THREE.Float32BufferAttribute(bPos, 3));
    bgGeo.setAttribute("normal", new THREE.Float32BufferAttribute(bNorm, 3));
    bgGeo.setAttribute("aHeightNorm", new THREE.Float32BufferAttribute(bH, 1));
    group.add(new THREE.Mesh(bgGeo, mountainMat));

    const bgEdges = new THREE.LineSegments(new THREE.EdgesGeometry(bgGeo, 21), crestMat);
    bgEdges.position.y = 0.35;
    group.add(bgEdges);
  };

  // Background Peak 1 & 2 positioned further outward to the left and right framing the wide alpine range!
  buildBgMountain(-385.0, -1140.0, 478.0, 17);
  buildBgMountain( 345.0, -1150.0, 468.0, 53);

  return group;
}

/**
 * Watertight sculpted alpine rock / shoreline boulder (receives dynamic sky/sun lighting).
 */
export function buildBoulder(THREE, {
  radius = 1.6,
  scaleX = 1.2,
  scaleY = 0.8,
  scaleZ = 1.0,
  seed = 1,
  detail = 1,
  snowTop = true
}) {
  const geo = new THREE.DodecahedronGeometry(radius, detail);
  const pos = geo.attributes.position;

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const len = Math.max(0.001, Math.hypot(x, y, z));
    const disp = 1.0 + smoothField3D((x / len) * 1.9, (y / len) * 1.9, (z / len) * 1.9, seed) * 0.25;
    const flatBase = (y / len) < -0.25 ? 0.72 : 1.0;
    pos.setXYZ(i, x * scaleX * disp, y * scaleY * disp * flatBase, z * scaleZ * disp);
  }

  const flatGeo = geo.toNonIndexed();
  geo.dispose();
  flatGeo.computeVertexNormals();

  const fPos = flatGeo.attributes.position;
  const fNorm = flatGeo.attributes.normal;
  const colors = new Float32Array(fPos.count * 3);
  const cDark = new THREE.Color("#2b363d");
  const cMid = new THREE.Color("#4a575f");
  const cSnow = new THREE.Color("#e8eff4");

  for (let i = 0; i < fPos.count; i += 3) {
    const ny = fNorm.getY(i);
    const col = new THREE.Color().copy(cDark).lerp(cMid, clamp01(ny * 0.45 + 0.48));
    if (snowTop && ny > 0.56) {
      col.lerp(cSnow, smoothstep(0.56, 0.86, ny) * 0.92);
    }
    for (let k = 0; k < 3; k++) {
      colors[(i + k) * 3] = col.r;
      colors[(i + k) * 3 + 1] = col.g;
      colors[(i + k) * 3 + 2] = col.b;
    }
  }

  flatGeo.setAttribute("color", new THREE.BufferAttribute(colors, 3));

  return new THREE.Mesh(
    flatGeo,
    new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.92,
      metalness: 0.04,
      flatShading: true
    })
  );
}

/**
 * Small fallen snow-dusted alpine timber log for rich narrow-cove foreground detail.
 */
function buildFallenSnowLog(THREE, length = 3.2, radius = 0.22) {
  const g = new THREE.Group();
  const barkMat = new THREE.MeshStandardMaterial({ color: "#4b3b2f", roughness: 0.94, flatShading: true });
  const cutMat = new THREE.MeshStandardMaterial({ color: "#9c8264", roughness: 0.88, flatShading: true });
  const snowMat = new THREE.MeshStandardMaterial({ color: "#e6eef6", roughness: 0.92, flatShading: true });

  const log = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.82, radius, length, 7), [barkMat, cutMat, cutMat]);
  log.rotation.z = Math.PI / 2;
  log.position.y = radius * 0.72;
  g.add(log);

  // Thin snow blanket resting cleanly along top of the fallen log
  const snowCap = new THREE.Mesh(new THREE.BoxGeometry(length * 0.82, radius * 0.42, radius * 1.15), snowMat);
  snowCap.position.set(0, radius * 1.38, 0);
  g.add(snowCap);
  return g;
}

/**
 * Compact snow-frosted alpine shrub cluster peeking naturally out of shoreline snowdrifts.
 */
function buildAlpineShrub(THREE, scale = 1.0, seed = 1) {
  const g = new THREE.Group();
  const rng = mulberry32(seed);
  const bushMat = new THREE.MeshStandardMaterial({ color: "#325247", roughness: 0.9, flatShading: true });
  const snowMat = new THREE.MeshStandardMaterial({ color: "#e4eef5", roughness: 0.92, flatShading: true });

  for (let i = 0; i < 3; i++) {
    const r = (0.34 + rng() * 0.24) * scale;
    const tuft = new THREE.Mesh(new THREE.DodecahedronGeometry(r, 0), bushMat);
    tuft.scale.set(1.2, 0.78, 1.15);
    tuft.position.set((rng() - 0.5) * 0.55 * scale, r * 0.42, (rng() - 0.5) * 0.55 * scale);
    tuft.rotation.y = rng() * Math.PI;
    g.add(tuft);
  }
  const frost = new THREE.Mesh(new THREE.DodecahedronGeometry(0.28 * scale, 0), snowMat);
  frost.scale.set(1.4, 0.35, 1.3);
  frost.position.y = 0.42 * scale;
  g.add(frost);
  return g;
}

/**
 * Re-adjusted grounded shoreline bluffs, snow-draped boulders, fallen snow logs, alpine shrubs
 * & translucent icy shore shelves matching the narrow-cove -> wide-amphitheater lake!
 */
export function buildShorelineEnvironment(THREE) {
  const group = new THREE.Group();
  const rng = mulberry32(20269);

  // Helper to seat every boulder/bluff FIRMLY into the lowest footprint point (ZERO floating rocks!)
  const placeGroundedRock = (x, z, opts) => {
    const r = opts.radius || 1.4;
    const minY = getMinFootprintHeight(x, z, r * 0.95);
    const rock = buildBoulder(THREE, opts);
    // Embed solidly down into slope so underside is always buried in terrain
    rock.position.set(x, minY + r * (opts.scaleY || 0.8) * 0.14 - r * 0.14, z);
    rock.rotation.y = rng() * Math.PI * 2;
    group.add(rock);
  };

  // Curving rocky bluffs & grounded talus clusters seated firmly ONTO dry snowbanks (moving choke-point boulders off the water!)
  const bluffZList = [34, 4, -38, -96, -162, -238, -318, -396];
  bluffZList.forEach((bz, idx) => {
    const { leftX, rightX } = getLakeBankEdges(bz);
    [-1, 1].forEach((side, sIdx) => {
      const isNear = bz > -15;
      const shoreX = side < 0 ? leftX : rightX;
      let bx = shoreX + side * (isNear ? 3.0 + rng() * 6.0 : 12.0 + rng() * 14.0);
      const mainR = isNear ? (1.8 + rng() * 1.7) : (3.6 + rng() * 4.2);

      // Push every non-near bluff (including the 2 choke-point exit boulders at z=-38 & z=-96!) firmly onto dry bank land!
      if (!isNear) {
        let steps = 0;
        while (getMinFootprintHeight(bx, bz, mainR * 0.9) < 1.35 && steps < 28) {
          bx += side * 2.5;
          steps++;
        }
      }

      placeGroundedRock(bx, bz, {
        radius: mainR,
        scaleX: 1.3 + rng() * 0.4,
        scaleY: isNear ? (0.62 + rng() * 0.3) : (0.82 + rng() * 0.45),
        scaleZ: 1.2 + rng() * 0.35,
        seed: 40 + idx * 17 + sIdx * 7,
        detail: 1,
        snowTop: true
      });

      for (let j = 0; j < 4; j++) {
        const sx = bx - side * (1.0 + rng() * 3.5) + (rng() - 0.5) * 8.0;
        const sz = bz + (rng() - 0.5) * 14.0;
        const sy = getBasinHeight(sx, sz);
        // Keep sub-boulders strictly on dry snowbank slopes too (never stranded out in open water!)
        if (sy < (isNear ? -0.15 : 0.65)) continue;
        const sr = 0.45 + rng() * 0.95;
        placeGroundedRock(sx, sz, {
          radius: sr,
          scaleX: 1.15 + rng() * 0.35,
          scaleY: 0.45 + rng() * 0.28,
          scaleZ: 1.0 + rng() * 0.32,
          seed: 300 + idx * 31 + sIdx * 11 + j * 5,
          detail: 0,
          snowTop: sy > 0.3 && sr > 0.62
        });
      }
    });
  });

  // Rich close-up details framing BOTH closer left (cabin) and right banks of the opening cove!
  const coveStones = [
    // Left cabin/jetty shore stones nestled cleanly outside the closer hut & connected dock
    [-11.2, 52.0, 0.85], [-9.4, 55.2, 0.55], [-8.6, 56.2, 0.52],
    [-3.8, 48.8, 0.44], [-0.1, 52.6, 0.40], [-13.4, 44.5, 1.12], [-15.4, 36.2, 1.38],
    // Close-up right opening cove shore boulders anchored onto the closer right bank!
    [12.4, 50.8, 0.90], [14.0, 47.2, 1.28], [13.0, 42.6, 0.68],
    [14.6, 37.8, 1.12], [15.4, 32.0, 1.35], [14.2, 26.8, 0.82], [15.2, 21.4, 1.38]
  ];
  coveStones.forEach(([sx, sz, sr], idx) => {
    placeGroundedRock(sx, sz, {
      radius: sr,
      scaleX: 1.25,
      scaleY: 0.48,
      scaleZ: 1.05,
      seed: 700 + idx * 13,
      detail: 1,
      snowTop: sr > 0.62
    });
  });

  // Subtle fallen snow-dusted logs along the narrow opening cove banks
  const logSpots = [
    [-11.8, 46.8, 3.0, 0.21, 0.55],
    [13.6, 45.2, 3.4, 0.23, -0.72],
    [15.8, 31.8, 2.8, 0.19, 0.42],
    [-16.4, 29.5, 3.3, 0.22, -0.35]
  ];
  logSpots.forEach(([lx, lz, len, rad, rotY]) => {
    const ly = getMinFootprintHeight(lx, lz, len * 0.35);
    if (ly < 0.05) return;
    const log = buildFallenSnowLog(THREE, len, rad);
    log.position.set(lx, ly - 0.04, lz);
    log.rotation.y = rotY;
    group.add(log);
  });

  // Subtle snow-frosted alpine shrubs peeking from snowdrifts on both narrow opening banks & headlands
  const shrubSpots = [
    [-9.6, 49.4, 1.05], [-12.6, 48.6, 0.9], [-14.2, 41.2, 1.15], [-16.6, 33.2, 1.1],
    [12.4, 48.2, 0.95], [14.2, 41.5, 1.15], [16.2, 35.8, 1.05], [17.8, 28.6, 1.2],
    [-18.8, 22.8, 1.25], [20.4, 20.5, 1.2]
  ];
  shrubSpots.forEach(([sx, sz, sc], idx) => {
    const sy = getMinFootprintHeight(sx, sz, 0.45);
    if (sy < 0.12) return;
    const shrub = buildAlpineShrub(THREE, sc, 55 + idx * 11);
    shrub.position.set(sx, sy - 0.03, sz);
    group.add(shrub);
  });

  // Translucent shallow shoreline ice & frozen foam shelves starting past the close foreground boat cove
  const iceMat = new THREE.MeshStandardMaterial({
    color: "#dcecf4",
    roughness: 0.35,
    metalness: 0.08,
    transparent: true,
    opacity: 0.30,
    depthWrite: false
  });

  [-1, 1].forEach((side) => {
    for (let z = 34; z >= -428; z -= 11.5) {
      const { leftX, rightX } = getLakeBankEdges(z);
      const shoreX = side < 0 ? leftX : rightX;
      const xEdge = shoreX - side * (1.8 + (rng() - 0.5) * 2.0);
      const segGeo = new THREE.PlaneGeometry(3.2 + rng() * 3.8, 12.2);
      segGeo.rotateX(-Math.PI / 2);
      const seg = new THREE.Mesh(segGeo, iceMat);
      seg.position.set(xEdge, 0.035 + rng() * 0.015, z);
      seg.rotation.y = (rng() - 0.5) * 0.52;
      group.add(seg);
    }
  });

  return group;
}

/**
 * Dense GPU-instanced alpine pine forests (~780 alternating broad & spire pines)
 * framing the narrow opening cove up close (keeping the 0% mountain range skyline unobstructed!)
 * and thickening across the sweeping widening shoreline banks & rolling hills.
 */
/**
 * Merge an array of non-indexed BufferGeometries (position, normal, color) into one fast draw-call mesh.
 */
function mergeWinterGeos(THREE, list) {
  let totalVerts = 0;
  for (let i = 0; i < list.length; i++) totalVerts += list[i].attributes.position.count;
  const pos = new Float32Array(totalVerts * 3);
  const norm = new Float32Array(totalVerts * 3);
  const col = new Float32Array(totalVerts * 3);
  let offset = 0;
  for (let i = 0; i < list.length; i++) {
    const g = list[i];
    const p = g.attributes.position.array;
    const n = g.attributes.normal.array;
    const c = g.attributes.color.array;
    pos.set(p, offset);
    norm.set(n, offset);
    col.set(c, offset);
    offset += p.length;
    g.dispose();
  }
  const merged = new THREE.BufferGeometry();
  merged.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  merged.setAttribute("normal", new THREE.BufferAttribute(norm, 3));
  merged.setAttribute("color", new THREE.BufferAttribute(col, 3));
  return merged;
}

let _winterTreeCache = null;

/**
 * Unified 4-Variant Low-Poly Winter Alpine Tree Prototype Library used across EVERY tree in the world:
 * - Variant 0 ("snowSpruce"): 4-tier scalloped snow-laden alpine spruce with thick winter snow mantles per tier
 * - Variant 1 ("tallFir"): Tall slender 5-tier frosted Dolomites mountain fir with snow-tipped crown
 * - Variant 2 ("broadCedar"): Sturdy broad 3-tier winter pine with chunky asymmetric snow-draped boughs
 * - Variant 3 ("winterBirch"): Pale silver-barked forked winter birch / frosted alpine tree with snowy ice-tuft crown
 */
function getWinterTreePrototypes(THREE) {
  if (_winterTreeCache) return _winterTreeCache;

  const paintPart = (rawGeo, cBottomHex, cTopHex, snowAmount = 0.0, snowThreshold = 0.42) => {
    const g = rawGeo.toNonIndexed();
    rawGeo.dispose();
    g.computeVertexNormals();
    const pos = g.attributes.position;
    const norm = g.attributes.normal;
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i);
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    const span = Math.max(0.001, maxY - minY);
    const colors = new Float32Array(pos.count * 3);
    const cBot = new THREE.Color(cBottomHex);
    const cTop = new THREE.Color(cTopHex);
    const cSnow = new THREE.Color("#e8f4fb");

    for (let i = 0; i < pos.count; i += 3) {
      const avgY = (pos.getY(i) + pos.getY(i + 1) + pos.getY(i + 2)) / 3;
      const hNorm = clamp01((avgY - minY) / span);
      const ny = norm.getY(i);
      const col = new THREE.Color().copy(cBot).lerp(cTop, hNorm * 0.82 + 0.14);
      if (snowAmount > 0 && ny > -0.05) {
        const snowM = smoothstep(snowThreshold, 0.96, hNorm * 0.72 + ny * 0.45) * snowAmount;
        col.lerp(cSnow, clamp01(snowM));
      }
      for (let k = 0; k < 3; k++) {
        colors[(i + k) * 3] = col.r;
        colors[(i + k) * 3 + 1] = col.g;
        colors[(i + k) * 3 + 2] = col.b;
      }
    }
    g.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    return g;
  };

  // Helper: Sculpt an organic scalloped star-fluted drooping alpine bough skirt (NOT a plain smooth traffic cone!)
  const makeDroopingBoughTier = (r, h, lobes, droop, phase, seed) => {
    const geo = new THREE.ConeGeometry(r, h, lobes * 2, 2, false);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      let vx = pos.getX(i);
      let vy = pos.getY(i);
      let vz = pos.getZ(i);
      const horiz = Math.hypot(vx, vz);
      if (horiz > 0.01) {
        const ang = Math.atan2(vz, vx);
        const hT = clamp01((vy + h * 0.5) / h); // 0 at bottom rim, 1 at tip
        const star = 1.0 + Math.cos(ang * lobes + phase) * 0.22 * (1.0 - hT * 0.72);
        const organic = 1.0 + smoothField3D(vx * 1.4, vy * 1.1, vz * 1.4, seed) * 0.14;
        vx *= star * organic;
        vz *= star * organic;
        // Gentle heavy winter-snow branch droop at the outer tips!
        vy -= (1.0 - hT) * (0.5 + 0.5 * Math.cos(ang * lobes + phase)) * droop;
      }
      pos.setXYZ(i, vx, vy, vz);
    }
    return geo;
  };

  // --- Variant 0 ("alpineSpruce"): Organic Star-Fluted Drooping Alpine Winter Spruce (no stiff striped collars!) ---
  const v0Fol = [];
  [
    [1.36, 1.85, 1.32, 6, 0.26, 0.0,  11, 0.48],
    [1.06, 1.72, 2.25, 6, 0.22, 0.52, 23, 0.60],
    [0.76, 1.55, 3.12, 5, 0.16, 1.05, 37, 0.74],
    [0.44, 1.28, 3.92, 5, 0.10, 0.35, 51, 0.88]
  ].forEach(([r, h, cy, lobes, droop, phase, sd, snowA]) => {
    const tier = makeDroopingBoughTier(r, h, lobes, droop, phase, sd);
    tier.translate(0, cy, 0);
    // Natural windward snow frosting blended right onto upward-facing branch facets (no floating white hats!)
    v0Fol.push(paintPart(tier, "#1c3d3c", "#3b6c63", snowA, 0.48));
  });
  // Short rugged flared trunk tucked naturally beneath low sweeping spruce boughs
  const v0Trunk = new THREE.CylinderGeometry(0.11, 0.22, 0.88, 6);
  v0Trunk.translate(0, 0.42, 0);

  // --- Variant 1 ("windsweptPine"): Organic Asymmetric Staggered Alpine Cedar / Mountain Pine ---
  // Breaks up the triangle-cone silhouette completely with sculpted tiered bough pads & angled branches!
  const v1Trunks = [];
  const mainT1 = new THREE.CylinderGeometry(0.08, 0.19, 3.85, 6);
  mainT1.rotateZ(0.05);
  mainT1.translate(0.06, 1.90, 0);
  v1Trunks.push(paintPart(mainT1, "#332822", "#4c3e35", 0.0, 1.0));
  const brA = new THREE.CylinderGeometry(0.04, 0.075, 1.15, 5);
  brA.rotateZ(0.88);
  brA.translate(-0.42, 2.05, 0.12);
  v1Trunks.push(paintPart(brA, "#352a23", "#4a3c33", 0.0, 1.0));
  const brB = new THREE.CylinderGeometry(0.04, 0.07, 1.05, 5);
  brB.rotateZ(-0.82);
  brB.rotateY(0.5);
  brB.translate(0.45, 2.75, -0.14);
  v1Trunks.push(paintPart(brB, "#352a23", "#4a3c33", 0.0, 1.0));

  const v1Fol = [];
  [
    [-0.58, 2.38,  0.16, 0.86, 1.28, 0.56, 1.08, 0.56],
    [ 0.62, 3.08, -0.18, 0.82, 1.26, 0.54, 1.06, 0.66],
    [-0.18, 3.72,  0.22, 0.78, 1.22, 0.58, 1.04, 0.76],
    [ 0.22, 4.35, -0.06, 0.66, 1.15, 0.64, 0.96, 0.86],
    [ 0.10, 4.92,  0.02, 0.42, 0.96, 0.92, 0.88, 0.92]
  ].forEach(([cx, cy, cz, rad, sx, sy, sz, snowA], idx) => {
    const pad = new THREE.DodecahedronGeometry(rad, 1);
    const pPos = pad.attributes.position;
    for (let i = 0; i < pPos.count; i++) {
      let x = pPos.getX(i), y = pPos.getY(i), z = pPos.getZ(i);
      const len = Math.max(0.001, Math.hypot(x, y, z));
      const d = 1.0 + smoothField3D((x / len) * 1.8, (y / len) * 1.8, (z / len) * 1.8, 70 + idx * 13) * 0.20;
      x *= sx * d;
      z *= sz * d;
      y = (y < 0 ? y * sy * 0.62 : y * sy * 1.15) * d; // flat shaded bough underside + pillowy snowy top!
      pPos.setXYZ(i, x, y, z);
    }
    pad.translate(cx, cy, cz);
    v1Fol.push(paintPart(pad, "#234a46", "#467a6e", snowA, 0.42));
  });

  // --- Variant 2 ("ancientFir"): Lush Full-Bodied Asymmetric Clustered Mountain Cypress / Fir ---
  const v2Fol = [];
  [
    [ 0.0,  1.45,  0.0,  1.22, 1.18, 0.92, 1.12, 0.44],
    [-0.45, 2.28,  0.28, 0.92, 1.08, 0.95, 1.02, 0.58],
    [ 0.42, 2.48, -0.25, 0.88, 1.06, 0.96, 1.00, 0.62],
    [ 0.04, 3.25,  0.06, 0.84, 1.02, 1.08, 0.96, 0.76],
    [-0.12, 4.02, -0.05, 0.56, 0.92, 1.18, 0.88, 0.88]
  ].forEach(([cx, cy, cz, rad, sx, sy, sz, snowA], idx) => {
    const cl = new THREE.IcosahedronGeometry(rad, 1);
    const pPos = cl.attributes.position;
    for (let i = 0; i < pPos.count; i++) {
      let x = pPos.getX(i), y = pPos.getY(i), z = pPos.getZ(i);
      const len = Math.max(0.001, Math.hypot(x, y, z));
      const d = 1.0 + smoothField3D((x / len) * 1.7, (y / len) * 1.7, (z / len) * 1.7, 130 + idx * 19) * 0.22;
      const taper = 1.0 - clamp01(y / rad) * 0.38; // gentle alpine evergreen upward taper!
      pPos.setXYZ(i, x * sx * d * taper, y * sy * d, z * sz * d * taper);
    }
    cl.translate(cx, cy, cz);
    v2Fol.push(paintPart(cl, "#1a3b38", "#35665d", snowA, 0.44));
  });
  const v2Trunk = new THREE.CylinderGeometry(0.13, 0.24, 1.12, 6);
  v2Trunk.translate(0, 0.52, 0);

  // --- Variant 3 ("winterBirch"): Pale Silver-Bark Winter Birch / Frosted Alpine Tree ---
  const v3Trunks = [];
  const mainStem = new THREE.CylinderGeometry(0.08, 0.15, 2.45, 6);
  mainStem.translate(0, 1.22, 0);
  v3Trunks.push(paintPart(mainStem, "#8f98a1", "#d6dde3", 0.25, 0.6));
  const forkA = new THREE.CylinderGeometry(0.05, 0.08, 1.35, 5);
  forkA.rotateZ(0.42);
  forkA.translate(-0.32, 2.52, 0.08);
  v3Trunks.push(paintPart(forkA, "#9da6af", "#dbe2e8", 0.25, 0.6));
  const forkB = new THREE.CylinderGeometry(0.05, 0.08, 1.25, 5);
  forkB.rotateZ(-0.38);
  forkB.rotateY(0.6);
  forkB.translate(0.28, 2.45, -0.10);
  v3Trunks.push(paintPart(forkB, "#9da6af", "#dbe2e8", 0.25, 0.6));

  const v3Fol = [];
  [
    [ 0.0,  3.45,  0.0,  0.88, 1.15, 0.85, 0.95],
    [-0.58, 2.95,  0.18, 0.68, 1.05, 0.78, 0.88],
    [ 0.56, 2.88, -0.16, 0.64, 1.02, 0.75, 0.88],
    [ 0.08, 4.02, -0.05, 0.52, 0.92, 0.68, 0.92]
  ].forEach(([cx, cy, cz, rad, sx, sy, sz]) => {
    const tuft = new THREE.DodecahedronGeometry(rad, 0);
    tuft.scale(sx, sy, sz);
    tuft.translate(cx, cy, cz);
    v3Fol.push(paintPart(tuft, "#8eaab8", "#eaf5fc", 0.82, 0.25));
  });

  const foliageMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.86,
    metalness: 0.02,
    flatShading: true
  });
  const darkBarkMat = new THREE.MeshStandardMaterial({
    color: "#3a3029",
    roughness: 0.95,
    flatShading: true
  });
  const vertexBarkMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.90,
    flatShading: true
  });

  _winterTreeCache = {
    foliageMat,
    darkBarkMat,
    birchBarkMat: vertexBarkMat,
    variants: [
      { name: "alpineSpruce",  foliageGeo: mergeWinterGeos(THREE, v0Fol), trunkGeo: v0Trunk, trunkMat: darkBarkMat },
      { name: "windsweptPine", foliageGeo: mergeWinterGeos(THREE, v1Fol), trunkGeo: mergeWinterGeos(THREE, v1Trunks), trunkMat: vertexBarkMat },
      { name: "ancientFir",    foliageGeo: mergeWinterGeos(THREE, v2Fol), trunkGeo: v2Trunk, trunkMat: darkBarkMat },
      { name: "winterBirch",   foliageGeo: mergeWinterGeos(THREE, v3Fol), trunkGeo: mergeWinterGeos(THREE, v3Trunks), trunkMat: vertexBarkMat }
    ]
  };
  return _winterTreeCache;
}

/**
 * Standalone multi-variant winter tree builder (used for foreground bank, islands & frozen ice islets!).
 */
function buildWinterTree(THREE, variantIdx = 0, scale = 1.0) {
  const lib = getWinterTreePrototypes(THREE);
  const v = lib.variants[((variantIdx % lib.variants.length) + lib.variants.length) % lib.variants.length];
  const g = new THREE.Group();
  g.add(new THREE.Mesh(v.trunkGeo, v.trunkMat));
  g.add(new THREE.Mesh(v.foliageGeo, lib.foliageMat));
  g.scale.setScalar(scale);
  return g;
}

/**
 * Dense GPU-instanced Winter Alpine Forests (~1,000+ trees across ALL 4 snow-draped winter tree variants!)
 * framing the narrowed opening cove up close and blanketing the wide lake banks & mountain foothills.
 */
export function buildInstancedForest(THREE, { mobile = false } = {}) {
  const group = new THREE.Group();
  const rng = mulberry32(90919);
  const lib = getWinterTreePrototypes(THREE);

  const zoneCount = 6; // 0:Start-L, 1:Start-R, 2:Mid-L, 3:Mid-R, 4:North-L, 5:North-R -> frustum-culled spatial forest chunks!
  const buckets = lib.variants.map(() => Array.from({ length: zoneCount }, () => []));

  const distToSeg2D = (px, pz, ax, az, bx, bz) => {
    const vx = bx - ax;
    const vz = bz - az;
    const t = clamp01(((px - ax) * vx + (pz - az) * vz) / Math.max(1e-5, vx * vx + vz * vz));
    return Math.hypot(px - (ax + vx * t), pz - (az + vz * t));
  };

  const tryPlaceTree = (x, z, minScale, maxScale, forceVariantIdx = null) => {
    // Keep closer cabin clearing, wooden jetty, opening firewood pile & narrowed opening water channel clean!
    if (Math.hypot(x + 5.0, z - 54.2) < 6.0) return;
    if (Math.hypot(x + 8.3, z - 54.2) < 2.6) return;
    if (x > -6.8 && x < 8.4 && z > 34.0 && z < 72.0) return;

    // Keep visible waterfront lake-bank rocky trails, signposts & hanging lamps unobstructed!
    if (
      distToSeg2D(x, z, -14.0, 42, -20.5, -24) < 5.5 ||
      distToSeg2D(x, z, -20.5, -24, -46.0, -82) < 6.5 ||
      distToSeg2D(x, z, 14.5, 42, 21.0, -24) < 5.5 ||
      distToSeg2D(x, z, 21.0, -24, 48.0, -84) < 6.5
    ) return;

    const y = getBasinHeight(x, z);
    if (y < 0.42 || y > 38.0) return;

    const gx = Math.abs(getBasinHeight(x + 1.5, z) - getBasinHeight(x - 1.5, z)) / 3.0;
    const gz = Math.abs(getBasinHeight(x, z + 1.5) - getBasinHeight(x, z - 1.5)) / 3.0;
    if (Math.hypot(gx, gz) > 0.74) return;

    const scale = lerp(minScale, maxScale, rng());
    const entry = {
      x,
      y: y - 0.16,
      z,
      sx: scale * (0.88 + rng() * 0.24),
      sy: scale * (0.88 + rng() * 0.30),
      sz: scale * (0.88 + rng() * 0.24),
      rotY: rng() * Math.PI * 2,
      tiltX: (rng() - 0.5) * 0.05,
      tiltZ: (rng() - 0.5) * 0.05,
      shade: 0.88 + rng() * 0.24
    };

    let vIdx;
    if (forceVariantIdx !== null) {
      vIdx = forceVariantIdx % lib.variants.length;
    } else {
      const r = rng();
      if (r < 0.34) vIdx = 0;      // 34% snow-laden tiered spruce
      else if (r < 0.64) vIdx = 1; // 30% tall frosted Dolomites fir
      else if (r < 0.87) vIdx = 2; // 23% broad snow-heavy winter pine
      else vIdx = 3;               // 13% pale silver-bark frosted winter birch!
    }
    const zZone = z > -35.0 ? 0 : (z > -265.0 ? 1 : 2);
    const xZone = x < 0 ? 0 : 1;
    buckets[vIdx][zZone * 2 + xZone].push(entry);
  };

  // 1) Curated close-up varied winter groves framing BOTH narrowed opening headlands!
  const heroTrees = [
    // Left cabin cove & extended headland
    [-11.8, 51.8, 1.15, 0], [-10.2, 54.0, 0.98, 1], [-14.0, 49.4, 1.22, 2],
    [-15.8, 52.8, 1.05, 3], [-19.5, 42.4, 1.22, 0], [-21.4, 38.6, 1.12, 1],
    [-21.5, 31.2, 1.28, 2], [-23.8, 25.5, 1.14, 0], [-25.4, 19.6, 1.18, 3],
    [-21.5, 22.0, 1.08, 1], [-22.2, 11.5, 1.15, 0],
    // Right narrowed opening bank & headland
    [13.4, 52.2, 1.10, 1], [15.8, 49.2, 1.22, 0], [18.5, 44.6, 1.02, 2],
    [20.8, 41.4, 1.24, 0], [20.4, 36.2, 1.08, 3], [22.4, 31.6, 1.25, 1],
    [24.0, 24.8, 1.18, 2], [25.8, 18.8, 1.24, 0], [21.2, 24.5, 1.08, 1], [21.8, 13.5, 1.14, 0]
  ];
  heroTrees.forEach(([x, z, sc, v]) => tryPlaceTree(x, z, sc * 0.96, sc * 1.04, v));

  // 2) Dense lush alpine winter forests tracing BOTH exact curved shorelines & wide hills (lighter budget on mobile!)
  const shoreForestCount = mobile ? 760 : 1480;
  for (let i = 0; i < shoreForestCount; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const z = 64.0 - rng() * 505.0;
    const { leftX, rightX } = getLakeBankEdges(z);
    const shoreX = side < 0 ? leftX : rightX;
    const nearStart = z > 10.0;
    const radialOffset = (nearStart ? 3.5 : 4.0) + Math.pow(rng(), 1.32) * (nearStart ? 82.0 : 148.0);
    const x = shoreX + side * radialOffset;
    tryPlaceTree(x, z, nearStart ? 0.85 : 1.05, nearStart ? 1.55 : 2.55);
  }

  // 3) Lush winter forest strip across the closed northern lake shore in front of the snow mountains
  const northForestCount = mobile ? 200 : 360;
  for (let i = 0; i < northForestCount; i++) {
    const x = (rng() - 0.5) * 620.0;
    const northEdgeZ = -452.0 + Math.pow(Math.abs(x) / 268.0, 2.2) * 56.0;
    const z = northEdgeZ - 8.0 - rng() * 92.0;
    // Keep a clean sightline corridor along the centered Y-shaped rocky trail under the Center Mountain feet!
    if (
      Math.hypot(x + 10.0, z + 472.0) < 14.0 ||
      distToSeg2D(x, z, -88, -468, -10, -472) < 9.5 ||
      distToSeg2D(x, z, -10, -472, 76, -468) < 9.5 ||
      distToSeg2D(x, z, -10, -472, -14, -518) < 9.5
    ) continue;
    tryPlaceTree(x, z, 1.35, 2.95);
  }

  const dummy = new THREE.Object3D();
  const tint = new THREE.Color();

  lib.variants.forEach((v, vIdx) => {
    buckets[vIdx].forEach((list) => {
      if (!list.length) return;
      const folInst = new THREE.InstancedMesh(v.foliageGeo, lib.foliageMat, list.length);
      const trkInst = new THREE.InstancedMesh(v.trunkGeo, v.trunkMat, list.length);

      for (let i = 0; i < list.length; i++) {
        const t = list[i];
        dummy.position.set(t.x, t.y, t.z);
        dummy.rotation.set(t.tiltX, t.rotY, t.tiltZ);
        dummy.scale.set(t.sx, t.sy, t.sz);
        dummy.updateMatrix();
        folInst.setMatrixAt(i, dummy.matrix);
        trkInst.setMatrixAt(i, dummy.matrix);

        tint.setRGB(t.shade, t.shade * 1.01, t.shade * 1.03);
        folInst.setColorAt(i, tint);
      }

      folInst.instanceMatrix.needsUpdate = true;
      trkInst.instanceMatrix.needsUpdate = true;
      if (folInst.instanceColor) folInst.instanceColor.needsUpdate = true;
      // Tight exact world bounding spheres enable true per-zone GPU frustum culling!
      folInst.computeBoundingBox();
      folInst.computeBoundingSphere();
      trkInst.computeBoundingBox();
      trkInst.computeBoundingSphere();
      folInst.frustumCulled = true;
      trkInst.frustumCulled = true;
      group.add(trkInst, folInst);
    });
  });

  return group;
}

/**
 * Helper to sculpt a flat-shaded low-poly faceted island mesh rooted solidly below lakebed (y <= -3.2)
 * using the unified sky-harmonized low-poly bank shader + whisper-subtle icy ridge edge catches.
 */
function buildFacetedIslandMesh(THREE, bankMat, {
  halfX = 20,
  halfZ = 20,
  segX = 28,
  segZ = 28,
  seed = 101,
  evalY
}) {
  const rng = mulberry32(seed);
  const cols = segX + 1;
  const rows = segZ + 1;
  const cellX = (halfX * 2) / segX;
  const cellZ = (halfZ * 2) / segZ;
  const verts = new Array(rows * cols);

  for (let iz = 0; iz < rows; iz++) {
    for (let ix = 0; ix < cols; ix++) {
      const isBorder = ix === 0 || ix === segX || iz === 0 || iz === segZ;
      const baseX = -halfX + ix * cellX;
      const baseZ = -halfZ + iz * cellZ;
      const j = isBorder ? 0.0 : 0.56;
      const x = baseX + (rng() - 0.5) * cellX * j;
      const z = baseZ + (rng() - 0.5) * cellZ * j;
      verts[iz * cols + ix] = { x, y: evalY(x, z), z };
    }
  }

  const positions = [];
  const normals = [];
  const facetTints = [];
  const faceYs = [];
  const vA = new THREE.Vector3();
  const vB = new THREE.Vector3();
  const vC = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const fn = new THREE.Vector3();

  const pushTri = (a, b, c) => {
    if (a.y < -3.05 && b.y < -3.05 && c.y < -3.05) return;
    vA.set(a.x, a.y, a.z);
    vB.set(b.x, b.y, b.z);
    vC.set(c.x, c.y, c.z);
    e1.subVectors(vB, vA);
    e2.subVectors(vC, vA);
    fn.crossVectors(e1, e2).normalize();
    const tint = 0.16 + rng() * 0.78;
    const avgY = (a.y + b.y + c.y) / 3.0;
    positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    normals.push(fn.x, fn.y, fn.z, fn.x, fn.y, fn.z, fn.x, fn.y, fn.z);
    facetTints.push(tint, tint, tint);
    faceYs.push(avgY, avgY, avgY);
  };

  for (let iz = 0; iz < segZ; iz++) {
    for (let ix = 0; ix < segX; ix++) {
      const v00 = verts[iz * cols + ix];
      const v10 = verts[iz * cols + (ix + 1)];
      const v01 = verts[(iz + 1) * cols + ix];
      const v11 = verts[(iz + 1) * cols + (ix + 1)];
      if (v00.y + v11.y >= v10.y + v01.y) {
        pushTri(v00, v01, v11);
        pushTri(v00, v11, v10);
      } else {
        pushTri(v00, v01, v10);
        pushTri(v10, v01, v11);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute("aFacetTint", new THREE.Float32BufferAttribute(facetTints, 1));
  geo.setAttribute("aFaceY", new THREE.Float32BufferAttribute(faceYs, 1));

  const meshGroup = new THREE.Group();
  meshGroup.add(new THREE.Mesh(geo, bankMat));

  const edges = new THREE.LineSegments(
    new THREE.EdgesGeometry(geo, 16),
    new THREE.LineBasicMaterial({
      color: new THREE.Color("#e8f5fc"),
      transparent: true,
      opacity: 0.20
    })
  );
  edges.position.y = 0.05;
  meshGroup.add(edges);

  return meshGroup;
}

let _islandTreeCounter = 0;

/**
 * Helper to create a rich multi-variant snow-draped winter alpine tree on islands & frozen islets!
 * Cycles smoothly across all 4 winter tree archetypes (snowSpruce, tallFir, broadCedar, winterBirch).
 */
function buildIslandPine(THREE, isSpire, scale) {
  const c = _islandTreeCounter++;
  let variantIdx;
  if (c % 7 === 5) variantIdx = 3; // occasional frosted silver winter birch for authentic winter contrast!
  else if (isSpire) variantIdx = (c % 2 === 0) ? 1 : 0; // tall frosted fir & tiered snow spruce
  else variantIdx = (c % 2 === 0) ? 2 : 0;              // broad winter pine & snow spruce
  return buildWinterTree(THREE, variantIdx, scale * 0.94);
}

/**
 * Handcrafted low-poly Alpine Gothic Cathedral Bell Tower (Lake Bled / Dolomites inspired):
 * - Stepped dark stone foundation plinth & front entry steps
 * - Attached miniature pitched-roof cathedral nave with side buttresses, snow-draped roof & glowing lancet windows
 * - Glowing octagonal Gothic rose window & recessed pointed-arch portal
 * - Stepped corner buttresses gripping a two-stage limestone bell tower shaft
 * - Open 4-arch glowing belfry chamber housing a gently swaying hanging bronze bell
 * - 4 corner stone Gothic pinnacles flanking a steep octagonal slate-and-snow spire + gilded finial cross
 */
function buildCathedralBellTower(THREE) {
  const group = new THREE.Group();

  const stoneMat = new THREE.MeshStandardMaterial({ color: "#bfc3c8", roughness: 0.90, flatShading: true });
  const trimMat = new THREE.MeshStandardMaterial({ color: "#8c939d", roughness: 0.88, flatShading: true });
  const plinthMat = new THREE.MeshStandardMaterial({ color: "#555e68", roughness: 0.94, flatShading: true });
  const roofMat = new THREE.MeshStandardMaterial({ color: "#364452", roughness: 0.78, metalness: 0.14, flatShading: true });
  const snowRoofMat = new THREE.MeshStandardMaterial({ color: "#e6eef6", roughness: 0.90, flatShading: true });
  const bronzeMat = new THREE.MeshStandardMaterial({ color: "#c29958", metalness: 0.72, roughness: 0.30, flatShading: true });
  const ironMat = new THREE.MeshStandardMaterial({ color: "#282e34", metalness: 0.60, roughness: 0.48, flatShading: true });
  const doorMat = new THREE.MeshStandardMaterial({ color: "#2a231e", roughness: 0.92, flatShading: true });
  const glowMat = new THREE.MeshBasicMaterial({ color: new THREE.Color("#ffe3a2") });

  // 1) Broad stepped ashlar stone foundation terrace sinking deep (-2.4) into the island summit pad
  const plinthLower = new THREE.Mesh(new THREE.BoxGeometry(4.6, 2.8, 7.8), plinthMat);
  plinthLower.position.set(0, -1.0, 1.5);
  group.add(plinthLower);

  const plinthUpper = new THREE.Mesh(new THREE.BoxGeometry(4.1, 0.42, 7.1), trimMat);
  plinthUpper.position.set(0, 0.52, 1.45);
  group.add(plinthUpper);

  // Grand stone entry stairs descending in front of the cathedral portal (+z face)
  for (let s = 0; s < 3; s++) {
    const step = new THREE.Mesh(new THREE.BoxGeometry(2.1 + s * 0.32, 0.24, 0.48), trimMat);
    step.position.set(0, 0.50 - s * 0.22, 5.22 + s * 0.38);
    group.add(step);
  }

  // 2) Main Two-Stage Square Gothic Bell Tower Shaft (centered at x=0, z=0)
  const lowerShaft = new THREE.Mesh(new THREE.BoxGeometry(3.05, 4.6, 3.05), stoneMat);
  lowerShaft.position.set(0, 2.95, 0);
  group.add(lowerShaft);

  const midStringCourse = new THREE.Mesh(new THREE.BoxGeometry(3.38, 0.24, 3.38), trimMat);
  midStringCourse.position.set(0, 5.26, 0);
  group.add(midStringCourse);

  const upperShaft = new THREE.Mesh(new THREE.BoxGeometry(2.68, 3.55, 2.68), stoneMat);
  upperShaft.position.set(0, 7.10, 0);
  group.add(upperShaft);

  const belfryCornice = new THREE.Mesh(new THREE.BoxGeometry(3.12, 0.28, 3.12), trimMat);
  belfryCornice.position.set(0, 8.92, 0);
  group.add(belfryCornice);

  // 4 Stepped Gothic Corner Buttresses with angled snow-capped weatherings
  [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sx, sz]) => {
    const lowerB = new THREE.Mesh(new THREE.BoxGeometry(0.68, 4.85, 0.68), trimMat);
    lowerB.position.set(sx * 1.46, 2.88, sz * 1.46);
    group.add(lowerB);

    const capL = new THREE.Mesh(new THREE.ConeGeometry(0.48, 0.46, 4), snowRoofMat);
    capL.position.set(sx * 1.46, 5.52, sz * 1.46);
    capL.rotation.y = Math.PI / 4;
    group.add(capL);

    const upperB = new THREE.Mesh(new THREE.BoxGeometry(0.46, 3.65, 0.46), trimMat);
    upperB.position.set(sx * 1.28, 7.10, sz * 1.28);
    group.add(upperB);
  });

  // Helper: Gothic pointed-arch glowing lancet window
  const addLancetWindow = (x, y, z, rotY, w = 0.42, h = 1.45) => {
    const wg = new THREE.Group();
    wg.position.set(x, y, z);
    wg.rotation.y = rotY;

    const frame = new THREE.Mesh(new THREE.BoxGeometry(w + 0.18, h + 0.14, 0.12), trimMat);
    wg.add(frame);
    const frameArch = new THREE.Mesh(new THREE.ConeGeometry((w + 0.20) * 0.72, 0.44, 4), trimMat);
    frameArch.position.set(0, h * 0.5 + 0.20, 0);
    frameArch.scale.set(1.0, 1.0, 0.24);
    frameArch.rotation.y = Math.PI / 4;
    wg.add(frameArch);

    const pane = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.15), glowMat);
    wg.add(pane);
    const paneArch = new THREE.Mesh(new THREE.ConeGeometry(w * 0.70, 0.36, 4), glowMat);
    paneArch.position.set(0, h * 0.5 + 0.14, 0.01);
    paneArch.scale.set(1.0, 1.0, 0.24);
    paneArch.rotation.y = Math.PI / 4;
    wg.add(paneArch);

    const mullion = new THREE.Mesh(new THREE.BoxGeometry(0.055, h + 0.24, 0.18), trimMat);
    mullion.position.set(0, 0.08, 0.01);
    wg.add(mullion);
    group.add(wg);
  };

  // Tall glowing lancet slit windows on all 4 faces of the upper tower shaft & rear/side lower shaft
  addLancetWindow(0, 7.15, 1.35, 0, 0.46, 1.65);
  addLancetWindow(0, 7.15, -1.35, Math.PI, 0.46, 1.65);
  addLancetWindow(1.35, 7.15, 0, Math.PI / 2, 0.46, 1.65);
  addLancetWindow(-1.35, 7.15, 0, -Math.PI / 2, 0.46, 1.65);

  addLancetWindow(1.53, 3.25, 0, Math.PI / 2, 0.44, 1.50);
  addLancetWindow(-1.53, 3.25, 0, -Math.PI / 2, 0.44, 1.50);
  addLancetWindow(0, 3.25, -1.53, Math.PI, 0.44, 1.50);

  // 3) Open 4-Arch Glowing Belfry Chamber (y = 9.06 .. 11.75) with Hanging Bronze Bell!
  const belfryFloor = new THREE.Mesh(new THREE.BoxGeometry(2.65, 0.22, 2.65), trimMat);
  belfryFloor.position.set(0, 9.10, 0);
  group.add(belfryFloor);

  // 4 slender stone corner piers framing the 4 open belfry arches
  [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sx, sz]) => {
    const pier = new THREE.Mesh(new THREE.BoxGeometry(0.48, 2.65, 0.48), trimMat);
    pier.position.set(sx * 1.05, 10.45, sz * 1.05);
    group.add(pier);
  });

  // 4 Gothic pointed gable pediments crowning the 4 open belfry faces
  const belfryGableShape = new THREE.Shape();
  belfryGableShape.moveTo(-1.35, 0);
  belfryGableShape.lineTo(1.35, 0);
  belfryGableShape.lineTo(0, 1.38);
  belfryGableShape.closePath();
  const belfryGableGeo = new THREE.ExtrudeGeometry(belfryGableShape, { depth: 0.24, bevelEnabled: false });
  belfryGableGeo.translate(0, 0, -0.12);

  [
    [0, 11.55, 1.18, 0],
    [0, 11.55, -1.18, Math.PI],
    [1.18, 11.55, 0, Math.PI / 2],
    [-1.18, 11.55, 0, -Math.PI / 2]
  ].forEach(([gx, gy, gz, rot]) => {
    const gable = new THREE.Mesh(belfryGableGeo, trimMat);
    gable.position.set(gx, gy, gz);
    gable.rotation.y = rot;
    group.add(gable);
  });

  // Iron crossbeam + Gently Swaying Sculpted Bronze Cathedral Bell inside the open belfry!
  const bellBeam = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.14, 0.16), ironMat);
  bellBeam.position.set(0, 11.20, 0);
  group.add(bellBeam);

  const bellPivot = new THREE.Group();
  bellPivot.position.set(0, 11.16, 0);

  const bellYoke = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.18, 0.22), ironMat);
  bellYoke.position.set(0, -0.06, 0);
  bellPivot.add(bellYoke);

  const bellCrown = new THREE.Mesh(new THREE.SphereGeometry(0.30, 8, 5, 0, Math.PI * 2, 0, Math.PI * 0.5), bronzeMat);
  bellCrown.position.set(0, -0.44, 0);
  bellPivot.add(bellCrown);

  const bellBody = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.44, 0.72, 9), bronzeMat);
  bellBody.position.set(0, -0.78, 0);
  bellPivot.add(bellBody);

  const bellLip = new THREE.Mesh(new THREE.CylinderGeometry(0.44, 0.56, 0.24, 9), bronzeMat);
  bellLip.position.set(0, -1.24, 0);
  bellPivot.add(bellLip);

  const bellClapper = new THREE.Mesh(new THREE.SphereGeometry(0.11, 6, 5), ironMat);
  bellClapper.position.set(0, -1.36, 0);
  bellPivot.add(bellClapper);
  group.add(bellPivot);

  // Subtle warm glowing belfry lantern core + real PointLight illuminating the open Gothic arches!
  const belfryBulb = new THREE.Mesh(new THREE.OctahedronGeometry(0.26, 0), glowMat);
  belfryBulb.position.set(0, 9.62, 0);
  group.add(belfryBulb);

  const belfryLight = new THREE.PointLight("#ffcf86", 13.5, 48, 1.45);
  belfryLight.position.set(0, 10.35, 0);
  group.add(belfryLight);

  // 4) Four Corner Gothic Stone Pinnacles flanking the main spire (signature cathedral silhouette!)
  [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sx, sz]) => {
    const pBase = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.85, 0.42), trimMat);
    pBase.position.set(sx * 1.12, 12.10, sz * 1.12);
    group.add(pBase);

    const pSpire = new THREE.Mesh(new THREE.ConeGeometry(0.30, 1.75, 4), stoneMat);
    pSpire.position.set(sx * 1.12, 13.38, sz * 1.12);
    pSpire.rotation.y = Math.PI / 4;
    group.add(pSpire);
  });

  // 5) Tall Octagonal Slate-Copper Gothic Spire + Winter Snow Ribs + Gilded Finial Cross!
  const spireBase = new THREE.Mesh(new THREE.CylinderGeometry(1.26, 1.38, 0.42, 8), trimMat);
  spireBase.position.set(0, 11.88, 0);
  group.add(spireBase);

  const mainSpire = new THREE.Mesh(new THREE.ConeGeometry(1.34, 6.2, 8), roofMat);
  mainSpire.position.set(0, 15.16, 0);
  group.add(mainSpire);

  // Crisp snow frosting dusting the lower half of the octagonal spire facets
  const spireSnow = new THREE.Mesh(new THREE.ConeGeometry(1.20, 3.6, 8), snowRoofMat);
  spireSnow.position.set(0, 14.32, 0);
  spireSnow.scale.set(0.98, 1.0, 0.98);
  spireSnow.rotation.y = Math.PI / 8;
  group.add(spireSnow);

  const finialOrb = new THREE.Mesh(new THREE.OctahedronGeometry(0.20, 1), bronzeMat);
  finialOrb.position.set(0, 18.35, 0);
  group.add(finialOrb);

  const crossV = new THREE.Mesh(new THREE.BoxGeometry(0.11, 1.25, 0.11), bronzeMat);
  crossV.position.set(0, 19.02, 0);
  group.add(crossV);

  const crossH = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.11, 0.11), bronzeMat);
  crossH.position.set(0, 19.22, 0);
  group.add(crossH);

  // 6) Attached Miniature Cathedral Nave / Sanctuary Wing (+z front side facing the lake!)
  const naveBody = new THREE.Mesh(new THREE.BoxGeometry(3.10, 3.25, 3.65), stoneMat);
  naveBody.position.set(0, 2.32, 3.18);
  group.add(naveBody);

  // Extruded steep Gothic gable wall + pitched slate roof + bright winter snow slopes
  const naveGableShape = new THREE.Shape();
  naveGableShape.moveTo(-1.55, 0);
  naveGableShape.lineTo(1.55, 0);
  naveGableShape.lineTo(0, 2.35);
  naveGableShape.closePath();
  const naveGableGeo = new THREE.ExtrudeGeometry(naveGableShape, { depth: 3.65, bevelEnabled: false });
  naveGableGeo.translate(0, 3.94, 1.35);
  group.add(new THREE.Mesh(naveGableGeo, stoneMat));

  const slopeLen = Math.hypot(1.88, 2.60);
  const slopeAngle = Math.atan2(2.60, 1.88);
  const naveRoofGeo = new THREE.BoxGeometry(slopeLen, 0.18, 4.08);
  const naveSnowGeo = new THREE.BoxGeometry(slopeLen * 0.88, 0.11, 3.96);

  [-1, 1].forEach((side) => {
    const roof = new THREE.Mesh(naveRoofGeo, roofMat);
    roof.position.set(side * 0.92, 5.04, 3.18);
    roof.rotation.z = -side * slopeAngle;
    group.add(roof);

    const snow = new THREE.Mesh(naveSnowGeo, snowRoofMat);
    snow.position.set(side * 0.88, 5.18, 3.18);
    snow.rotation.z = -side * slopeAngle;
    group.add(snow);
  });

  const naveRidge = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.22, 4.18), trimMat);
  naveRidge.position.set(0, 6.32, 3.18);
  group.add(naveRidge);

  // Small bronze sanctuary cross crowning the front nave gable
  const naveCrossV = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.68, 0.08), bronzeMat);
  naveCrossV.position.set(0, 6.72, 5.08);
  group.add(naveCrossV);
  const naveCrossH = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.08, 0.08), bronzeMat);
  naveCrossH.position.set(0, 6.84, 5.08);
  group.add(naveCrossH);

  // Stepped side wall buttresses + warm glowing Gothic lancet windows along both flanks of the nave
  [2.15, 3.45, 4.72].forEach((bz) => {
    [-1, 1].forEach((sx) => {
      const sb = new THREE.Mesh(new THREE.BoxGeometry(0.48, 3.2, 0.42), trimMat);
      sb.position.set(sx * 1.66, 2.25, bz);
      group.add(sb);
    });
  });
  [2.80, 4.08].forEach((wz) => {
    addLancetWindow(1.56, 2.55, wz, Math.PI / 2, 0.42, 1.32);
    addLancetWindow(-1.56, 2.55, wz, -Math.PI / 2, 0.42, 1.32);
  });

  // 7) Grand Front Gothic Portal & Glowing Stained-Glass Rose Window (+z front gable face!)
  const portalArchOuter = new THREE.Mesh(new THREE.BoxGeometry(1.58, 2.15, 0.28), trimMat);
  portalArchOuter.position.set(0, 1.78, 5.04);
  group.add(portalArchOuter);
  const portalGable = new THREE.Mesh(new THREE.ConeGeometry(1.12, 0.92, 4), trimMat);
  portalGable.position.set(0, 3.18, 5.04);
  portalGable.scale.set(1.0, 1.0, 0.28);
  portalGable.rotation.y = Math.PI / 4;
  group.add(portalGable);

  const doorBody = new THREE.Mesh(new THREE.BoxGeometry(1.04, 1.78, 0.34), doorMat);
  doorBody.position.set(0, 1.62, 5.05);
  group.add(doorBody);
  const doorArch = new THREE.Mesh(new THREE.ConeGeometry(0.74, 0.62, 4), doorMat);
  doorArch.position.set(0, 2.74, 5.05);
  doorArch.scale.set(1.0, 1.0, 0.30);
  doorArch.rotation.y = Math.PI / 4;
  group.add(doorArch);

  // Glowing Gothic Rose Window centered high in the front gable!
  const roseGroup = new THREE.Group();
  roseGroup.position.set(0, 4.52, 5.06);
  const roseRing = new THREE.Mesh(new THREE.TorusGeometry(0.58, 0.11, 6, 8), trimMat);
  roseGroup.add(roseRing);
  const roseGlass = new THREE.Mesh(new THREE.CylinderGeometry(0.52, 0.52, 0.08, 8), glowMat);
  roseGlass.rotation.x = Math.PI / 2;
  roseGroup.add(roseGlass);
  // Radial stone Gothic tracery wheel spokes
  for (let r = 0; r < 4; r++) {
    const spoke = new THREE.Mesh(new THREE.BoxGeometry(1.04, 0.06, 0.13), trimMat);
    spoke.rotation.z = (r * Math.PI) / 4;
    roseGroup.add(spoke);
  }
  const roseHub = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.14, 6), trimMat);
  roseHub.rotation.x = Math.PI / 2;
  roseGroup.add(roseHub);
  group.add(roseGroup);

  return {
    group,
    update(time, sunProgress) {
      const flicker = 0.94 + Math.sin(time * 3.1 + 0.8) * 0.035 + Math.cos(time * 7.2) * 0.02;
      const duskWarmth = lerp(1.25, 0.70, sunProgress);
      belfryLight.intensity = 13.5 * flicker * duskWarmth;
      glowMat.color.setRGB(1.0 * flicker, 0.89 * flicker, 0.63 * flicker);
      // Gentle alpine breeze sway on the hanging bronze bell
      bellPivot.rotation.z = Math.sin(time * 0.95) * 0.055;
    }
  };
}

/**
 * Ground any island/islet boulder strictly into solid dry terrain using a 5-point footprint minimum check.
 * Skips any boulder whose center or edge overhangs steep water drops — ZERO floating mushroom rocks!
 */
function placeIslandBoulder(THREE, parent, evalFn, bx, bz, opts) {
  const r = (opts.radius || 1.4) * Math.max(opts.scaleX || 1.2, opts.scaleZ || 1.1) * 0.72;
  const centerY = evalFn(bx, bz);
  if (centerY < 0.48) return;
  const minY = Math.min(
    centerY,
    evalFn(bx + r, bz),
    evalFn(bx - r, bz),
    evalFn(bx, bz + r),
    evalFn(bx, bz - r)
  );
  // Skip spots hovering over steep drop-offs or water edges
  if (minY < -0.25) return;

  const rock = buildBoulder(THREE, opts);
  const sy = opts.scaleY || 0.62;
  // Sink underside deeply into the lowest footprint point so zero gap can ever appear!
  rock.position.set(bx, minY + (opts.radius || 1.4) * sy * 0.06 - (opts.radius || 1.4) * 0.14, bz);
  rock.rotation.y = opts.rotY || 0;
  parent.add(rock);
}

/**
 * 2 Distinct, Staggered Low-Poly Mid-Lake Islands flanking the curved boat & camera corridor:
 * - Island 1 (Left, bigger & closer at (-52, -148)): Massive 4-tiered wild rocky & snow-draped pine crag + 2 skerries
 *   populating the entire left side of the screen as you scroll past!
 * - Island 2 (Right, moved further right & deeper back at (+36, -262)): Elongated staggered twin-knoll sanctuary island
 *   with icy cove, sparse spire pines, and a handcrafted Gothic Cathedral Bell Tower!
 * The camera & rowboat glide smoothly right between them through the middle open-water channel.
 */
export function buildLakeIslands(THREE, sharedUniforms) {
  const group = new THREE.Group();
  const bankMat = createLowPolyBankMaterial(THREE, sharedUniforms);

  // =========================================================================
  // ISLAND 1 (LEFT, BIGGER & CLOSER): Massive Multi-Tiered Rugged Pine Crag
  // =========================================================================
  const evalIsland1 = (lx, lz) => {
    const nWarp = (valueNoise2D(lx * 0.09 + 4.2, lz * 0.09 - 2.7, 307) - 0.5) * 2.5;

    // Tier 1: Towering west-center craggy peak (y ≈ 17.5)
    const dPeak = Math.hypot((lx + 5.2) / 13.4, (lz + 2.6) / 12.6) + nWarp * 0.08;
    const tierPeak = lerp(-3.6, 17.5, Math.pow(clamp01(1.0 - dPeak), 1.44));

    // Tier 2: Broad staggered mid-level snowy terrace offset east-south (y ≈ 7.8)
    const dMid = Math.hypot((lx - 4.4) / 13.8, (lz - 2.6) / 12.0) + nWarp * 0.07;
    const tierMid = lerp(-3.6, 7.8, smoothstep(1.0, 0.22, dMid));

    // Tier 3: Stepped north-east cliff shelf extending closer to the passing camera (y ≈ 3.6)
    const dStep = Math.hypot((lx - 10.6) / 9.2, (lz + 4.2) / 9.8) + nWarp * 0.06;
    const tierStep = lerp(-3.6, 3.6, smoothstep(1.0, 0.26, dStep));

    // Tier 4: Low stepped rocky east waterline shoal facing the camera (y ≈ 1.6)
    const dLow = Math.hypot((lx - 14.2) / 6.4, (lz - 1.6) / 7.4) + nWarp * 0.05;
    const tierLow = lerp(-3.6, 1.6, smoothstep(1.0, 0.28, dLow));

    // 2 Staggered detached rocky satellite skerries stepping out from south-east & north-west tips
    const dSkerrySE = Math.hypot((lx - 9.2) / 5.2, (lz - 17.8) / 4.8) + nWarp * 0.06;
    const skerrySE = lerp(-3.6, 3.1, Math.pow(clamp01(1.0 - dSkerrySE), 1.32));

    const dSkerryNW = Math.hypot((lx + 14.5) / 5.4, (lz + 15.6) / 4.8) + nWarp * 0.06;
    const skerryNW = lerp(-3.6, 3.6, Math.pow(clamp01(1.0 - dSkerryNW), 1.32));

    let y = smax(smax(tierPeak, tierMid, 1.45), smax(tierStep, tierLow, 1.0), 1.05);
    y = Math.max(y, skerrySE, skerryNW);

    if (y > 0.2) {
      y += (valueNoise2D(lx * 0.20, lz * 0.20, 419) - 0.5) * 1.45 * smoothstep(0.2, 5.0, y);
    }
    return y;
  };

  const island1 = new THREE.Group();
  island1.position.set(-44.0, 0.0, -138.0);
  island1.add(buildFacetedIslandMesh(THREE, bankMat, {
    halfX: 26,
    halfZ: 26,
    segX: 34,
    segZ: 34,
    seed: 6101,
    evalY: evalIsland1
  }));

  // Dense lush evergreen skyline (15 towering varied-height alternating broad & spire pines populating the left frame!)
  [
    [-6.4, -3.2, true,  2.55], [-3.2, -5.8, false, 2.25], [-9.2, -0.6, false, 2.15],
    [-2.0, -1.2, true,  2.35], [-6.8,  2.6, true,  2.10], [ 1.6,  2.4, false, 2.05],
    [ 5.4,  0.6, true,  1.95], [ 3.6,  6.2, true,  1.72], [-1.2,  6.8, false, 1.85],
    [ 8.2, -3.4, false, 1.68], [11.2, -2.0, true,  1.52], [ 6.8,  4.4, false, 1.58],
    [-9.8, -6.4, true,  1.88], [ 1.4, -7.8, true,  1.76], [ 9.4, -7.2, true,  1.45]
  ].forEach(([px, pz, isSpire, sc], idx) => {
    const py = evalIsland1(px, pz);
    if (py < 0.85) return;
    const pine = buildIslandPine(THREE, isSpire, sc);
    pine.position.set(px, py - 0.28, pz);
    pine.rotation.y = idx * 1.17;
    island1.add(pine);
  });

  // Firmly grounded shoreline boulders seated strictly on dry sloped ledges (zero floating rocks!)
  [
    [13.4, -1.6, 1.85], [11.2,  3.4, 1.55], [ 9.2, -7.2, 1.72],
    [ 9.2, 17.6, 1.65], [-14.2, -15.4, 1.80],
    [-11.4,  4.8, 1.75], [-13.2, -4.2, 1.90], [ 2.0, -9.8, 1.55],
    [ 9.4,  7.4, 1.38], [ 4.2,  9.8, 1.42], [-4.4, 10.6, 1.35]
  ].forEach(([bx, bz, br], idx) => {
    placeIslandBoulder(THREE, island1, evalIsland1, bx, bz, {
      radius: br,
      scaleX: 1.24,
      scaleY: 0.62,
      scaleZ: 1.08,
      seed: 1200 + idx * 19,
      detail: 1,
      snowTop: br > 1.25,
      rotY: idx * 0.95
    });
  });

  // Fallen snow-dusted alpine logs resting naturally across the stepped terraces
  [
    [7.2, 4.6, 4.6, 0.28, -0.58],
    [-2.4, 9.2, 4.0, 0.25, 0.42]
  ].forEach(([lx, lz, len, rad, rotY]) => {
    const ly = evalIsland1(lx, lz);
    if (ly < 0.7) return;
    const log = buildFallenSnowLog(THREE, len, rad);
    log.position.set(lx, ly - 0.10, lz);
    log.rotation.y = rotY;
    island1.add(log);
  });

  group.add(island1);

  // =========================================================================
  // ISLAND 2 (RIGHT, 4x SIZE OF LEFT ISLAND): Colossal Alpine Cathedral Sanctuary Island
  // - Four times the mass & scale (~132x132 bounds, ~98-unit broad shoreline) matching the map sketch!
  // - Multi-tiered acropolis (y=14.5), towering NE rocky peak backdrop (y=24.5), mid overlook terrace,
  //   forested SE/NW peninsulas, SW harbor bay & 4 staggered detached glacial skerries
  // - Monumental Gothic Cathedral Bell Tower (1.75x) + 2 Stone Abbey/Cloister Wings + Curtain Walls
  // - Grand 24-step lantern-lit stone staircase -> Lakeside Wooden Pier & Small Timber Boathouse Shelter
  // =========================================================================
  const evalIsland2 = (lx, lz) => {
    const nWarp = (valueNoise2D(lx * 0.042 - 3.1, lz * 0.042 + 5.4, 521) - 0.5) * 4.8;

    // 1) Central-West Grand Cathedral Acropolis Plateau (y ≈ 14.8)
    const dAcropolis = Math.hypot((lx + 3.0) / 34.0, (lz + 3.5) / 32.0) + nWarp * 0.05;
    const knollAcropolis = lerp(-4.4, 14.8, smoothstep(1.0, 0.28, dAcropolis));

    // 2) Towering Craggy North-East Alpine Peak Backdrop behind the Cathedral (y ≈ 24.5)
    const dRidge = Math.hypot((lx - 24.0) / 31.0, (lz + 22.0) / 28.0) + nWarp * 0.06;
    const knollRidge = lerp(-4.4, 24.5, Math.pow(clamp01(1.0 - dRidge), 1.38));

    // 3) Mid-Level Staggered Cloister Overlook Terrace stepping down SW toward the lake (y ≈ 8.2)
    const dMidTerrace = Math.hypot((lx + 21.0) / 25.0, (lz - 14.0) / 24.0) + nWarp * 0.05;
    const knollMid = lerp(-4.4, 8.2, smoothstep(1.0, 0.24, dMidTerrace));

    // 4) Low South-West Lakeside Harbor Landing Shelf anchoring the grand stairs & pier (y ≈ 1.55)
    const dLanding = Math.hypot((lx + 33.0) / 14.0, (lz - 26.0) / 13.5) + nWarp * 0.04;
    const knollLanding = lerp(-4.4, 1.55, smoothstep(1.0, 0.28, dLanding));

    // 5) Sweeping South-East Forested Snow Peninsula framing the eastern icy cove (y ≈ 9.6)
    const dPeninsula = Math.hypot((lx - 24.0) / 29.0, (lz - 20.5) / 25.0) + nWarp * 0.06;
    const knollPeninsula = lerp(-4.4, 9.6, smoothstep(1.0, 0.22, dPeninsula));

    // 6) Broad Western & North-Western Rocky Cliff Headlands
    const dWestStep = Math.hypot((lx + 32.0) / 21.0, (lz + 9.0) / 23.0) + nWarp * 0.06;
    const knollWest = lerp(-4.4, 6.8, smoothstep(1.0, 0.25, dWestStep));

    // 7) Four Staggered Detached Satellite Glacial Skerries (SW skerry nudged clear of the harbor dock channel!)
    const dSkerrySW = Math.hypot((lx + 26.0) / 7.5, (lz - 46.0) / 6.8) + nWarp * 0.04;
    const skerrySW = lerp(-4.4, 3.6, Math.pow(clamp01(1.0 - dSkerrySW), 1.3));

    const dSkerryNW = Math.hypot((lx + 38.0) / 8.5, (lz + 37.5) / 7.5) + nWarp * 0.04;
    const skerryNW = lerp(-4.4, 4.4, Math.pow(clamp01(1.0 - dSkerryNW), 1.3));

    const dSkerryE = Math.hypot((lx - 49.0) / 8.0, (lz - 5.0) / 8.2) + nWarp * 0.04;
    const skerryE = lerp(-4.4, 3.4, Math.pow(clamp01(1.0 - dSkerryE), 1.3));

    const dSkerryS = Math.hypot((lx + 6.0) / 7.4, (lz - 46.0) / 6.6) + nWarp * 0.04;
    const skerryS = lerp(-4.4, 2.8, Math.pow(clamp01(1.0 - dSkerryS), 1.3));

    // Sheltered eastern cove + clear south-west harbor bay around the landing pier
    const eastCove = Math.exp(-Math.pow((lx - 34.0) / 12.5, 2.0) - Math.pow((lz - 2.0) / 13.0, 2.0)) * 5.2;
    const pierBay = Math.exp(-Math.pow((lx + 41.5) / 8.0, 2.0) - Math.pow((lz - 34.5) / 8.0, 2.0)) * 4.0;

    let y = smax(smax(knollAcropolis, knollRidge, 2.8), smax(knollMid, knollPeninsula, 2.6), 2.6);
    y = smax(smax(y, knollWest, 2.2), knollLanding, 1.65) - eastCove - pierBay;
    y = Math.max(y, skerrySW, skerryNW, skerryE, skerryS);

    // Flatten the wide Cathedral & Abbey Courtyard Acropolis cleanly at y = 14.5!
    const padMask = smoothstep(19.5, 11.5, Math.hypot((lx + 1.5) * 0.90, (lz + 4.5) * 1.02));
    y = lerp(y, 14.5, padMask * 0.94);

    if (y > 0.25) {
      y += (valueNoise2D(lx * 0.11, lz * 0.11, 613) - 0.5) * 1.75 * smoothstep(0.25, 6.5, y) * (1.0 - padMask);
    }
    return y;
  };

  const island2 = new THREE.Group();
  island2.position.set(50.0, 0.0, -244.0);
  island2.rotation.y = -0.15;
  island2.add(buildFacetedIslandMesh(THREE, bankMat, {
    halfX: 66,
    halfZ: 66,
    segX: 56,
    segZ: 56,
    seed: 7202,
    evalY: evalIsland2
  }));

  // 1) Monumental Gothic Cathedral Bell Tower scaled up (1.75x) crowning the y=14.5 acropolis plateau!
  const cathedral = buildCathedralBellTower(THREE);
  cathedral.group.scale.setScalar(1.75);
  cathedral.group.position.set(-3.2, 14.5, -4.5);
  cathedral.group.rotation.y = -0.62;
  island2.add(cathedral.group);

  // Shared sanctuary architecture materials (cloister wings, walls, watch turrets, grand stairs, pier & boathouse)
  const sanctStoneMat = new THREE.MeshStandardMaterial({ color: "#b6bbc1", roughness: 0.90, flatShading: true });
  const sanctTrimMat = new THREE.MeshStandardMaterial({ color: "#808892", roughness: 0.88, flatShading: true });
  const sanctDarkMat = new THREE.MeshStandardMaterial({ color: "#525b65", roughness: 0.94, flatShading: true });
  const sanctRoofMat = new THREE.MeshStandardMaterial({ color: "#364452", roughness: 0.78, flatShading: true });
  const sanctSnowMat = new THREE.MeshStandardMaterial({ color: "#e6eef6", roughness: 0.90, flatShading: true });
  const sanctWoodMat = new THREE.MeshStandardMaterial({ color: "#4d3f34", roughness: 0.92, flatShading: true });
  const sanctIronMat = new THREE.MeshStandardMaterial({ color: "#282e34", metalness: 0.58, roughness: 0.48 });
  const sanctGlowMat = new THREE.MeshBasicMaterial({ color: new THREE.Color("#ffe3a2") });

  // Helper: Stone Alpine Abbey / Cloister Annex Hall
  const makeCloisterWing = (w, h, d, hasChimney = true) => {
    const cg = new THREE.Group();
    const pl = new THREE.Mesh(new THREE.BoxGeometry(w + 0.5, 2.8, d + 0.6), sanctDarkMat);
    pl.position.y = -1.0;
    cg.add(pl);
    const wl = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), sanctStoneMat);
    wl.position.y = h * 0.5 + 0.35;
    cg.add(wl);
    const gShape = new THREE.Shape();
    gShape.moveTo(-w * 0.5, 0);
    gShape.lineTo(w * 0.5, 0);
    gShape.lineTo(0, w * 0.52);
    gShape.closePath();
    const gGeo = new THREE.ExtrudeGeometry(gShape, { depth: d, bevelEnabled: false });
    gGeo.translate(0, h + 0.35, -d * 0.5);
    cg.add(new THREE.Mesh(gGeo, sanctStoneMat));
    const sL = Math.hypot(w * 0.58, w * 0.58);
    const sA = Math.atan2(w * 0.58, w * 0.58);
    [-1, 1].forEach((side) => {
      const rMesh = new THREE.Mesh(new THREE.BoxGeometry(sL, 0.18, d + 0.55), sanctRoofMat);
      rMesh.position.set(side * w * 0.28, h + 0.35 + w * 0.26, 0);
      rMesh.rotation.z = -side * sA;
      cg.add(rMesh);
      const snMesh = new THREE.Mesh(new THREE.BoxGeometry(sL * 0.86, 0.11, d + 0.35), sanctSnowMat);
      snMesh.position.set(side * w * 0.26, h + 0.48 + w * 0.26, 0);
      snMesh.rotation.z = -side * sA;
      cg.add(snMesh);
    });
    if (hasChimney) {
      const ch = new THREE.Mesh(new THREE.BoxGeometry(0.75, 2.2, 0.75), sanctTrimMat);
      ch.position.set(-w * 0.24, h + w * 0.42, -d * 0.22);
      cg.add(ch);
    }
    // Glowing arched/mullioned cloister windows
    [-d * 0.24, d * 0.24].forEach((wz) => {
      [-1, 1].forEach((sx) => {
        const wf = new THREE.Mesh(new THREE.BoxGeometry(0.16, 1.25, 0.85), sanctTrimMat);
        wf.position.set(sx * (w * 0.5 + 0.02), h * 0.58 + 0.3, wz);
        cg.add(wf);
        const wp = new THREE.Mesh(new THREE.BoxGeometry(0.20, 1.0, 0.62), sanctGlowMat);
        wp.position.set(sx * (w * 0.5 + 0.03), h * 0.58 + 0.3, wz);
        cg.add(wp);
      });
    });
    return cg;
  };

  // 2) Twin Abbey Cloister Wings framing the Cathedral Courtyard (East Sacristy + North Chapter House!)
  const eastCloister = makeCloisterWing(4.6, 3.4, 7.2, true);
  eastCloister.position.set(8.2, 14.45, -7.2);
  eastCloister.rotation.y = -0.62 + Math.PI * 0.5;
  island2.add(eastCloister);

  const northCloister = makeCloisterWing(4.0, 3.0, 5.8, false);
  northCloister.position.set(-0.8, 14.45, -13.8);
  northCloister.rotation.y = -0.62;
  island2.add(northCloister);

  // 3) Buttressed Stone Retaining Curtain Walls & Round Corner Watch Turrets gripping the Acropolis Rim!
  const wallSegments = [
    [-15.2,  -3.0, 0.90, 2.8, 10.5, -0.18],
    [-12.8, -11.8, 0.90, 2.8,  9.8, -0.78],
    [ -2.6,   8.0, 10.4, 2.8, 0.90, -0.32],
    [  7.2,   4.2, 10.2, 2.8, 0.90, -0.58],
    // Secondary lower terrace parapet wall flanking the mid-level overlook
    [-22.5,   9.5, 0.80, 2.2,  8.6, -0.45]
  ];
  wallSegments.forEach(([wx, wz, ww, wh, wd, wRot]) => {
    const wy = evalIsland2(wx, wz);
    const wall = new THREE.Mesh(new THREE.BoxGeometry(ww, wh + 2.8, wd), sanctDarkMat);
    wall.position.set(wx, wy + wh * 0.35 - 1.1, wz);
    wall.rotation.y = wRot;
    island2.add(wall);
    const coping = new THREE.Mesh(new THREE.BoxGeometry(ww + 0.22, 0.26, wd + 0.22), sanctTrimMat);
    coping.position.set(wx, wy + wh * 0.84, wz);
    coping.rotation.y = wRot;
    island2.add(coping);
  });

  // Two Compact Octagonal Stone Corner Watch Turrets with Snow-Dusted Conical Roofs flanking the acropolis cliffs!
  [[-15.8, -8.0], [11.8, 1.5]].forEach(([tx, tz]) => {
    const ty = evalIsland2(tx, tz);
    const tg = new THREE.Group();
    tg.position.set(tx, ty, tz);
    const body = new THREE.Mesh(new THREE.CylinderGeometry(1.55, 1.75, 5.4, 8), sanctStoneMat);
    body.position.y = 1.4;
    tg.add(body);
    const crown = new THREE.Mesh(new THREE.CylinderGeometry(1.78, 1.62, 0.45, 8), sanctTrimMat);
    crown.position.y = 4.15;
    tg.add(crown);
    const tRoof = new THREE.Mesh(new THREE.ConeGeometry(1.88, 2.8, 8), sanctRoofMat);
    tRoof.position.y = 5.75;
    tg.add(tRoof);
    const tSnow = new THREE.Mesh(new THREE.ConeGeometry(1.66, 1.6, 8), sanctSnowMat);
    tSnow.position.y = 5.45;
    tSnow.rotation.y = Math.PI / 8;
    tg.add(tSnow);
    const slit = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.85, 0.25), sanctGlowMat);
    slit.position.set(-1.1, 2.8, 1.1);
    slit.rotation.y = -0.78;
    tg.add(slit);
    island2.add(tg);
  });

  // Helper: Wrought-iron sanctuary lantern post
  const makeSanctuaryLantern = (postH = 2.8) => {
    const lg = new THREE.Group();
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.38, 0.52, 6), sanctTrimMat);
    base.position.y = 0.26;
    lg.add(base);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, postH, 6), sanctIronMat);
    pole.position.y = 0.42 + postH * 0.5;
    lg.add(pole);
    const cap = new THREE.Mesh(new THREE.ConeGeometry(0.26, 0.20, 6), sanctIronMat);
    cap.position.y = 0.46 + postH + 0.24;
    lg.add(cap);
    const glass = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.13, 0.34, 6), sanctGlowMat);
    glass.position.y = 0.46 + postH + 0.02;
    lg.add(glass);
    return lg;
  };

  // 4) Grand 24-Step Winding Alpine Stone Staircase (cathedral portal (-10.2, +5.4) -> mid terrace -> harbor (-34.0, +26.4)!)
  const stairCount = 24;
  const stairAngle = Math.atan2(-34.0 - (-10.2), 26.4 - 5.4); // ≈ -0.84 rad
  const perpX = Math.cos(stairAngle);
  const perpZ = -Math.sin(stairAngle);
  for (let i = 0; i < stairCount; i++) {
    const t = i / (stairCount - 1);
    const sx = lerp(-10.2, -34.0, t) + Math.sin(t * Math.PI) * 2.2;
    const sz = lerp(5.4, 26.4, t) - Math.sin(t * Math.PI) * 1.6;
    const sy = evalIsland2(sx, sz);

    const stepBlock = new THREE.Mesh(new THREE.BoxGeometry(3.2, 3.4, 1.55), sanctTrimMat);
    stepBlock.position.set(sx, sy - 1.42, sz);
    stepBlock.rotation.y = stairAngle;
    island2.add(stepBlock);

    if (i % 2 === 0) {
      [-1.72, 1.72].forEach((sideOff) => {
        const curb = new THREE.Mesh(new THREE.BoxGeometry(0.38, 1.25, 2.7), sanctDarkMat);
        curb.position.set(sx + perpX * sideOff, sy + 0.26, sz + perpZ * sideOff);
        curb.rotation.y = stairAngle;
        island2.add(curb);
      });
    }

    // 5 warm glowing wrought-iron lantern posts marking the full grand climb!
    if (i === 1 || i === 7 || i === 12 || i === 17 || i === 22) {
      const sideSign = i % 2 === 0 ? -2.0 : 2.0;
      const lamp = makeSanctuaryLantern(2.9);
      lamp.position.set(sx + perpX * sideSign, sy + 0.16, sz + perpZ * sideSign);
      island2.add(lamp);
    }
  }

  // 5) Lakeside Island Wooden Landing Pier + Small Weathered Harbor Boathouse Shelter jutting SW into bay!
  const pierGroup = new THREE.Group();
  pierGroup.position.set(-35.2, 0.0, 27.6);
  pierGroup.rotation.y = 2.36; // points local -z smoothly south-west (-x, +z) straight out into open water!
  const pDeckY = 0.62;
  const pLen = 11.4;
  [-1.15, 1.15].forEach((bx) => {
    const beam = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.24, pLen), sanctWoodMat);
    beam.position.set(bx, pDeckY - 0.16, -pLen * 0.5 + 0.8);
    pierGroup.add(beam);
  });
  const pAbut = new THREE.Mesh(new THREE.BoxGeometry(4.0, 2.8, 2.6), sanctDarkMat);
  pAbut.position.set(0, pDeckY - 1.25, 1.0);
  pierGroup.add(pAbut);
  for (let p = 0; p < 6; p++) {
    const pz = -0.5 - p * 1.95;
    [-1.32, 1.32].forEach((px) => {
      const topH = p === 5 ? 1.72 : pDeckY + 0.26;
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.18, topH + 3.8, 6), sanctWoodMat);
      post.position.set(px, topH - (topH + 3.8) * 0.5, pz);
      pierGroup.add(post);
    });
  }
  for (let k = 0; k < 24; k++) {
    const pz = 0.35 - (k / 23) * (pLen - 0.45);
    const plank = new THREE.Mesh(new THREE.BoxGeometry(2.95, 0.10, 0.40), sanctWoodMat);
    plank.position.set(0, pDeckY, pz);
    pierGroup.add(plank);
    if (k % 3 === 0) {
      const pSnow = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.04, 0.28), sanctSnowMat);
      pSnow.position.set((k % 2 === 0 ? -0.55 : 0.55), pDeckY + 0.07, pz);
      pierGroup.add(pSnow);
    }
  }
  // Small timber Harbor Shelter / Boathouse Shed tucked cleanly beside the pier entrance!
  const shed = new THREE.Group();
  shed.position.set(3.2, pDeckY + 0.35, 1.2);
  const shedWall = new THREE.Mesh(new THREE.BoxGeometry(2.8, 2.1, 3.2), sanctWoodMat);
  shedWall.position.y = 1.05;
  shed.add(shedWall);
  const shedRoofL = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.14, 3.6), sanctRoofMat);
  shedRoofL.position.set(-0.78, 2.55, 0);
  shedRoofL.rotation.z = 0.62;
  shed.add(shedRoofL);
  const shedRoofR = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.14, 3.6), sanctRoofMat);
  shedRoofR.position.set(0.78, 2.55, 0);
  shedRoofR.rotation.z = -0.62;
  shed.add(shedRoofR);
  const shedSnow = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.10, 3.5), sanctSnowMat);
  shedSnow.position.set(-0.72, 2.66, 0);
  shedSnow.rotation.z = 0.62;
  shed.add(shedSnow);
  const shedWin = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.68, 0.14), sanctGlowMat);
  shedWin.position.set(0, 1.25, -1.62);
  shed.add(shedWin);
  pierGroup.add(shed);

  const pierLamp = makeSanctuaryLantern(2.5);
  pierLamp.position.set(1.32, pDeckY + 0.24, -10.2);
  pierGroup.add(pierLamp);
  const pierLight = new THREE.PointLight("#ffcf86", 12.0, 50, 1.45);
  pierLight.position.set(1.32, pDeckY + 2.9, -10.2);
  pierGroup.add(pierLight);
  island2.add(pierGroup);

  // 6) Lush Alpine Sanctuary Forest (42 tall varied-height alternating broad & spire pines!)
  // Framing the towering NE peak ridge, sweeping SE peninsula & outer western cliffs while keeping
  // the monumental cathedral, rose window, grand staircase & harbor pier 100% open to the low camera!
  [
    // Tall north-east alpine peak ridge backdrop behind the abbey
    [22.0, -22.0, true,  3.40], [28.0, -18.5, false, 3.05], [17.5, -28.5, true,  3.15],
    [33.5, -24.5, true,  2.80], [25.5, -13.5, false, 2.75], [13.5, -23.5, true,  2.95],
    [36.5, -16.5, true,  2.55], [20.5, -16.8, true,  2.85], [ 8.5, -28.0, false, 2.70],
    [30.5, -31.5, false, 2.65], [ 3.0, -24.0, true,  2.60], [-6.5, -23.5, true,  2.75],
    [39.5, -21.5, true,  2.40], [16.5, -34.5, false, 2.50], [26.5, -27.5, true,  2.90],
    [ 0.5, -31.5, true,  2.45], [34.0,  -9.5, false, 2.35],
    // Outer north-west & western cliff headlands framing the left flank of the cathedral
    [-16.5, -21.5, false, 2.65], [-23.5, -15.5, true,  2.55], [-29.5, -9.5, false, 2.35],
    [-33.5,  -1.5, true,  2.25], [-26.5, -21.5, true,  2.45], [-36.5, -12.5, true, 2.15],
    [-19.5, -27.5, false, 2.30], [-30.5,   4.5, false, 2.10], [-38.5,  -5.5, true, 2.05],
    // Sweeping south-east forested peninsula framing the right side of the sanctuary & icy cove
    [21.5,  15.5, true,  2.85], [28.0,  19.5, false, 2.75], [16.5,  24.5, true,  2.60],
    [34.0,  14.5, true,  2.45], [24.5,  28.5, false, 2.40], [13.5,  14.5, false, 2.55],
    [37.5,  22.5, true,  2.25], [ 8.5,  22.5, true,  2.35], [19.5,   7.5, true,  2.45],
    [29.5,  25.5, true,  2.30], [12.5,  30.5, false, 2.15], [ 3.5,  27.5, true,  2.20],
    [32.5,   8.5, false, 2.25], [22.5,  33.5, true,  2.05], [-3.5,  22.5, true,  2.15],
    [-9.5,  27.5, false, 2.05]
  ].forEach(([px, pz, isSpire, sc], idx) => {
    const py = evalIsland2(px, pz);
    if (py < 0.9) return;
    const pine = buildIslandPine(THREE, isSpire, sc);
    pine.position.set(px, py - 0.34, pz);
    pine.rotation.y = idx * 1.37;
    island2.add(pine);
  });

  // 7) Snow-frosted alpine shrubs across the mid-terrace, stairs & forested headlands
  [
    [-22.5,  9.5, 1.95], [-16.5, 18.5, 1.80], [-25.5, 19.2, 1.75], [-8.5, 15.2, 1.88],
    [  4.2, 12.5, 1.92], [ 12.5,  9.5, 2.02], [ 19.5, -5.5, 1.95], [ 27.5,  8.5, 1.88],
    [-19.5, -8.8, 1.85], [-28.5,  5.5, 1.78], [ 11.5, 27.5, 1.80], [ 30.5, 28.5, 1.75],
    [ -2.5, 18.5, 1.72], [ 25.5, -14.5, 1.90], [-29.5, -16.5, 1.75], [ 16.5, 22.5, 1.85]
  ].forEach(([sx, sz, sc], idx) => {
    const sy = evalIsland2(sx, sz);
    if (sy < 0.5) return;
    const shrub = buildAlpineShrub(THREE, sc, 740 + idx * 17);
    shrub.position.set(sx, sy - 0.08, sz);
    island2.add(shrub);
  });

  // 8) Stacked timber log piles beside the harbor boathouse & cloister + fallen snow-dusted logs!
  const harborLogs = buildStackedLogPile(THREE, 1.45, true);
  harborLogs.position.set(-29.8, Math.max(evalIsland2(-29.8, 24.8), 1.2) - 0.06, 24.8);
  harborLogs.rotation.y = 0.78;
  island2.add(harborLogs);

  const abbeyLogs = buildStackedLogPile(THREE, 1.35, false);
  abbeyLogs.position.set(12.2, Math.max(evalIsland2(12.2, -4.6), 14.2) - 0.06, -4.6);
  abbeyLogs.rotation.y = -0.62;
  island2.add(abbeyLogs);

  [
    [17.5, 19.5, 6.2, 0.34,  0.48],
    [-25.5, 7.2, 5.4, 0.32, -0.62],
    [28.5, -10.5, 5.8, 0.32,  0.34],
    [ 6.5, 23.5, 5.0, 0.30, -0.25]
  ].forEach(([lx, lz, len, rad, rotY]) => {
    const ly = evalIsland2(lx, lz);
    if (ly < 0.8) return;
    const log = buildFallenSnowLog(THREE, len, rad);
    log.position.set(lx, ly - 0.14, lz);
    log.rotation.y = rotY;
    island2.add(log);
  });

  // 9) Firmly grounded low-poly boulders seated strictly onto dry island slopes & skerry crowns (ZERO floating rocks!)
  [
    [-26.0,  46.0, 2.45], [-38.0, -37.5, 2.65], [ 49.0,   5.0, 2.55], [ -6.0,  46.0, 2.25],
    [-36.5,  12.5, 2.45], [-35.5, -11.5, 2.65], [-20.5, -29.5, 2.45], [ -6.0, -32.5, 2.55],
    [ 15.5, -36.5, 2.75], [ 37.5, -28.5, 2.60], [ 41.5, -13.5, 2.50], [ 39.5,  20.5, 2.55],
    [ 28.5,  33.5, 2.45], [ 10.5,  32.5, 2.25], [ -8.5,  27.5, 2.15], [-20.5,  29.5, 2.05],
    [ 24.5,   1.5, 2.15], [-38.5,   2.5, 2.35], [ 35.5,  -4.5, 2.25], [ 20.5, -33.5, 2.35],
    [-13.5, -33.5, 2.20], [ 34.5,  26.5, 2.25]
  ].forEach(([bx, bz, br], idx) => {
    placeIslandBoulder(THREE, island2, evalIsland2, bx, bz, {
      radius: br,
      scaleX: 1.28,
      scaleY: 0.58,
      scaleZ: 1.10,
      seed: 1600 + idx * 23,
      detail: 1,
      snowTop: true,
      rotY: idx * 1.1
    });
  });

  // 10) Broad translucent shallow ice shelves hugging Island 2's sheltered coves & skerries!
  const coveIceMat = new THREE.MeshStandardMaterial({
    color: "#dcecf4",
    roughness: 0.34,
    metalness: 0.08,
    transparent: true,
    opacity: 0.35,
    depthWrite: false
  });
  [
    [ 31.5,   2.5, 18.5, 14.5,  0.32],
    [ 22.5,  13.5, 13.5, 11.0, -0.24],
    [ 38.5,  -6.5, 12.5, 10.5,  0.48],
    [-38.5,  35.5, 12.8, 10.5,  0.54],
    [-31.5, -32.5, 12.2,  9.8, -0.42]
  ].forEach(([ix, iz, iw, id, rot]) => {
    const shelfGeo = new THREE.PlaneGeometry(iw, id);
    shelfGeo.rotateX(-Math.PI / 2);
    const shelf = new THREE.Mesh(shelfGeo, coveIceMat);
    shelf.position.set(ix, 0.04, iz);
    shelf.rotation.y = rot;
    island2.add(shelf);
  });

  group.add(island2);

  return {
    group,
    island1,
    island2,
    update(time, sunProgress) {
      cathedral.update(time, sunProgress);
      const flicker = 0.93 + Math.sin(time * 3.6 + 1.4) * 0.04 + Math.cos(time * 7.8) * 0.025;
      const duskWarmth = lerp(1.24, 0.72, sunProgress);
      pierLight.intensity = 12.0 * flicker * duskWarmth;
      sanctGlowMat.color.setRGB(1.0 * flicker, 0.89 * flicker, 0.63 * flicker);
    }
  };
}

/**
 * Handcrafted Abandoned Ice-Fishing Camp resting on the light-blue cracked frozen lake ice:
 * - Chiseled circular dark-water fishing hole ringed by translucent ice-auger shavings & 3D radial cracks
 * - Propped ice-fishing rod with reel & taut line dangling straight into the hole + bobber float
 * - Upright spiral metal ice auger stabbed into the ice beside the hole
 * - Slightly askew weathered wooden camp stool, open galvanized bucket with silvery fish, open red tackle box
 * - Wooden pull-sled with gear pack, faint boot-print trail leaving the camp & warm flickering camp lantern!
 */
function buildIceFishingCamp(THREE) {
  const group = new THREE.Group();

  const woodMat = new THREE.MeshStandardMaterial({ color: "#684d37", roughness: 0.90, flatShading: true });
  const darkWoodMat = new THREE.MeshStandardMaterial({ color: "#433224", roughness: 0.92, flatShading: true });
  const bucketMat = new THREE.MeshStandardMaterial({ color: "#6f8699", metalness: 0.45, roughness: 0.48, flatShading: true });
  const tackleRedMat = new THREE.MeshStandardMaterial({ color: "#b63b36", roughness: 0.55, flatShading: true });
  const augerBlueMat = new THREE.MeshStandardMaterial({ color: "#2d6e96", metalness: 0.52, roughness: 0.42, flatShading: true });
  const steelMat = new THREE.MeshStandardMaterial({ color: "#9fb0bd", metalness: 0.72, roughness: 0.34, flatShading: true });
  const iceChunkMat = new THREE.MeshStandardMaterial({
    color: "#bce9fa",
    roughness: 0.28,
    metalness: 0.05,
    transparent: true,
    opacity: 0.88,
    flatShading: true
  });
  const fishMat = new THREE.MeshStandardMaterial({ color: "#9eb8c7", metalness: 0.38, roughness: 0.36, flatShading: true });
  const snowMat = new THREE.MeshStandardMaterial({ color: "#e6f2fa", roughness: 0.90, flatShading: true });
  const lanternGlowMat = new THREE.MeshBasicMaterial({ color: new THREE.Color("#ffe5a4") });
  const brassMat = new THREE.MeshStandardMaterial({ color: "#cfa55c", metalness: 0.72, roughness: 0.30 });

  // 1) Chiseled Circular Dark-Water Ice Fishing Hole (local origin 0, 0) + ice-auger shavings & crisp rim!
  const holeWater = new THREE.Mesh(
    new THREE.CircleGeometry(0.76, 14),
    new THREE.MeshBasicMaterial({ color: "#0b2233" })
  );
  holeWater.rotation.x = -Math.PI / 2;
  holeWater.position.y = 0.025;
  group.add(holeWater);

  const holeRim = new THREE.Mesh(new THREE.TorusGeometry(0.79, 0.085, 5, 14), iceChunkMat);
  holeRim.rotation.x = Math.PI / 2;
  holeRim.position.y = 0.04;
  group.add(holeRim);

  // Scattered chiseled ice chunks & auger slush piled around the rim
  const rng = mulberry32(4821);
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2 + rng() * 0.35;
    const rad = 0.88 + rng() * 0.55;
    const chunk = new THREE.Mesh(new THREE.DodecahedronGeometry(0.11 + rng() * 0.12, 0), iceChunkMat);
    chunk.scale.set(1.2, 0.55, 1.0);
    chunk.position.set(Math.cos(a) * rad, 0.05, Math.sin(a) * rad);
    chunk.rotation.set(rng(), rng() * 3, rng());
    group.add(chunk);
  }

  // 2) Propped Ice-Fishing Rod Leaning Over the Hole (still fishing!) + Taut Line + Red/White Bobber!
  const rodGroup = new THREE.Group();
  rodGroup.position.set(1.38, 0.0, 0.58);
  rodGroup.rotation.y = Math.atan2(-1.38, -0.58); // aimed straight over the dark fishing hole!

  // Wooden Y-fork rest stick jammed into the ice holding the rod up
  const restStick = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.04, 0.72, 5), darkWoodMat);
  restStick.position.set(0, 0.34, 0.62);
  restStick.rotation.x = -0.18;
  rodGroup.add(restStick);
  [-0.14, 0.14].forEach((fx) => {
    const fork = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.028, 0.24, 5), darkWoodMat);
    fork.position.set(fx * 0.55, 0.72, 0.55);
    fork.rotation.z = -fx * 2.2;
    rodGroup.add(fork);
  });

  // Fishing rod handle, brass reel & gently arched tapered rod extending cleanly over the hole
  const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.05, 0.46, 6), woodMat);
  handle.rotation.x = Math.PI / 2 - 0.34;
  handle.position.set(0, 0.42, 0.18);
  rodGroup.add(handle);

  const reel = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.08, 8), brassMat);
  reel.rotation.z = Math.PI / 2;
  reel.position.set(0.07, 0.44, 0.32);
  rodGroup.add(reel);

  const rodShaftA = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.032, 1.05, 5), darkWoodMat);
  rodShaftA.rotation.x = Math.PI / 2 - 0.34;
  rodShaftA.position.set(0, 0.66, 0.84);
  rodGroup.add(rodShaftA);

  const rodTip = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.018, 0.56, 5), steelMat);
  rodTip.rotation.x = Math.PI / 2 - 0.06; // subtle bend downward from weighted fishing line!
  rodTip.position.set(0, 0.86, 1.54);
  rodGroup.add(rodTip);
  group.add(rodGroup);

  // Crisp taut fishing line dropping straight from rod tip into the dark ice hole + red-and-white bobber!
  const lineGeo = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(0.04, 0.87, 0.02),
    new THREE.Vector3(0.0, 0.04, 0.0)
  ]);
  group.add(new THREE.Line(lineGeo, new THREE.LineBasicMaterial({ color: "#eef8ff", transparent: true, opacity: 0.78 })));

  const bobberRed = new THREE.Mesh(
    new THREE.SphereGeometry(0.085, 8, 6, 0, Math.PI * 2, 0, Math.PI * 0.5),
    tackleRedMat
  );
  bobberRed.position.set(0.0, 0.045, 0.0);
  group.add(bobberRed);
  const bobberWhite = new THREE.Mesh(
    new THREE.SphereGeometry(0.085, 8, 6, 0, Math.PI * 2, Math.PI * 0.5, Math.PI * 0.5),
    snowMat
  );
  bobberWhite.position.set(0.0, 0.045, 0.0);
  group.add(bobberWhite);

  // 3) Upright Spiral Metal Hand Ice Auger stabbed right into the ice beside the hole!
  const augerGroup = new THREE.Group();
  augerGroup.position.set(-1.18, 0.0, -0.78);
  augerGroup.rotation.z = 0.09;
  const aShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, 1.95, 6), augerBlueMat);
  aShaft.position.y = 0.98;
  augerGroup.add(aShaft);
  // Helical spiral auger blades stacked cleanly along lower shaft
  for (let b = 0; b < 5; b++) {
    const blade = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.04, 8), augerBlueMat);
    blade.position.y = 0.14 + b * 0.17;
    blade.rotation.x = 0.24;
    blade.rotation.y = b * 1.05;
    augerGroup.add(blade);
  }
  // Crank offset + dual black grip handles
  const aCrank = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.055, 0.055), steelMat);
  aCrank.position.set(0.24, 1.92, 0);
  augerGroup.add(aCrank);
  const aTopGrip = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.24, 6), darkWoodMat);
  aTopGrip.position.set(0, 2.04, 0);
  augerGroup.add(aTopGrip);
  const aSideGrip = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.26, 6), darkWoodMat);
  aSideGrip.position.set(0.50, 2.06, 0);
  augerGroup.add(aSideGrip);
  group.add(augerGroup);

  // 4) Weathered Wooden Camp Stool left slightly askew beside the hole!
  const stool = new THREE.Group();
  stool.position.set(-1.35, 0.0, 1.15);
  stool.rotation.y = 0.42;
  const seat = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.09, 0.68), woodMat);
  seat.position.y = 0.74;
  stool.add(seat);
  const seatSnow = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.04, 0.42), snowMat);
  seatSnow.position.set(-0.08, 0.80, 0.05);
  stool.add(seatSnow);
  [[-0.36, -0.24], [0.36, -0.24], [-0.36, 0.24], [0.36, 0.24]].forEach(([lx, lz]) => {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.045, 0.78, 5), darkWoodMat);
    leg.position.set(lx, 0.37, lz);
    leg.rotation.z = lx > 0 ? 0.12 : -0.12;
    stool.add(leg);
  });
  group.add(stool);

  // 5) Open Galvanized Catch Bucket (with 2 low-poly silvery alpine trout!) + Open Red Tackle Box
  const bucket = new THREE.Group();
  bucket.position.set(1.65, 0.0, -0.92);
  const bBody = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.34, 0.68, 9), bucketMat);
  bBody.position.y = 0.34;
  bucket.add(bBody);
  const bRim = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.032, 5, 9), steelMat);
  bRim.rotation.x = Math.PI / 2;
  bRim.position.y = 0.68;
  bucket.add(bRim);
  // Silvery fish tail peeking out of the bucket + second caught fish lying on the ice beside it!
  const makeFish = (sc = 1.0) => {
    const fg = new THREE.Group();
    const fBody = new THREE.Mesh(new THREE.OctahedronGeometry(0.16, 0), fishMat);
    fBody.scale.set(2.4, 0.72, 0.55);
    fg.add(fBody);
    const fTail = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.22, 4), fishMat);
    fTail.rotation.z = -Math.PI / 2;
    fTail.position.x = -0.36;
    fg.add(fTail);
    fg.scale.setScalar(sc);
    return fg;
  };
  const fishInBucket = makeFish(1.0);
  fishInBucket.position.set(0.12, 0.72, 0.06);
  fishInBucket.rotation.set(0.2, 0.4, 1.05);
  bucket.add(fishInBucket);
  const fishOnIce = makeFish(1.1);
  fishOnIce.position.set(-0.62, 0.07, 0.48);
  fishOnIce.rotation.set(Math.PI / 2, 0.15, 0.62);
  bucket.add(fishOnIce);
  group.add(bucket);

  // Open Red Metal Tackle Box sitting next to the stool!
  const tackle = new THREE.Group();
  tackle.position.set(-0.22, 0.0, 1.72);
  tackle.rotation.y = -0.34;
  const tBase = new THREE.Mesh(new THREE.BoxGeometry(0.74, 0.32, 0.42), tackleRedMat);
  tBase.position.y = 0.16;
  tackle.add(tBase);
  const tLid = new THREE.Mesh(new THREE.BoxGeometry(0.74, 0.09, 0.42), tackleRedMat);
  tLid.position.set(0, 0.48, -0.22);
  tLid.rotation.x = -1.15; // propped open as if the angler left in a hurry!
  tackle.add(tLid);
  const tTray = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.06, 0.30), steelMat);
  tTray.position.set(0, 0.31, -0.02);
  tackle.add(tTray);
  group.add(tackle);

  // 6) Weathered Wooden Ice-Fishing Pull-Sled + Gear Crate + Warm Flickering Camp Lantern Left Behind!
  const sled = new THREE.Group();
  sled.position.set(-2.95, 0.0, -1.65);
  sled.rotation.y = 0.58;
  [-0.52, 0.52].forEach((rx) => {
    const runner = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.12, 2.25), darkWoodMat);
    runner.position.set(rx, 0.08, 0);
    sled.add(runner);
    const curl = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.12, 0.44), darkWoodMat);
    curl.position.set(rx, 0.18, 1.24);
    curl.rotation.x = -0.58;
    sled.add(curl);
  });
  for (let p = 0; p < 5; p++) {
    const slat = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.06, 0.34), woodMat);
    slat.position.set(0, 0.24, -0.82 + p * 0.41);
    sled.add(slat);
  }
  const crate = new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.64, 0.88), darkWoodMat);
  crate.position.set(0, 0.58, -0.25);
  sled.add(crate);

  // Warm glowing brass camp lantern resting right atop the wooden sled crate!
  const lBase = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.20, 0.16, 7), brassMat);
  lBase.position.set(0.05, 0.98, -0.22);
  sled.add(lBase);
  const lGlass = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.12, 0.30, 7), lanternGlowMat);
  lGlass.position.set(0.05, 1.20, -0.22);
  sled.add(lGlass);
  const lCap = new THREE.Mesh(new THREE.ConeGeometry(0.20, 0.14, 7), brassMat);
  lCap.position.set(0.05, 1.42, -0.22);
  sled.add(lCap);

  const campLight = new THREE.PointLight("#ffd085", 8.5, 24, 1.6);
  campLight.position.set(0.05, 1.26, -0.22);
  sled.add(campLight);
  group.add(sled);

  // 7) Subtle dark boot-print trail heading away across the cracked ice (someone walked off!)
  const bootMat = new THREE.MeshBasicMaterial({ color: "#4d7894", transparent: true, opacity: 0.55 });
  for (let s = 0; s < 9; s++) {
    const bx = -2.4 - s * 1.05 + (s % 2 === 0 ? -0.18 : 0.18);
    const bz = -2.8 - s * 1.15;
    const print = new THREE.Mesh(new THREE.CircleGeometry(0.16, 6), bootMat);
    print.rotation.x = -Math.PI / 2;
    print.scale.set(0.75, 1.45, 1.0);
    print.position.set(bx, 0.02, bz);
    group.add(print);
  }

  return {
    group,
    update(time, sunProgress) {
      const flicker = 0.93 + Math.sin(time * 4.2 + 0.5) * 0.045 + Math.cos(time * 8.4) * 0.025;
      const duskWarmth = lerp(1.22, 0.72, sunProgress);
      campLight.intensity = 8.5 * flicker * duskWarmth;
      lanternGlowMat.color.setRGB(1.0 * flicker, 0.90 * flicker, 0.65 * flicker);
      // Gentle tiny bob on the fishing bobber inside the ice hole!
      const bobY = 0.045 + Math.sin(time * 2.4) * 0.012;
      bobberRed.position.y = bobY;
      bobberWhite.position.y = bobY;
    }
  };
}

/**
 * Light-Blue Cracked Frozen Lake Ice Sheet matching the user's top-down cyan sketch:
 * - Sweeps wide down the western lake behind the Left Island (with the signature S-bend bay!)
 * - Stretches across the northern lake head right in front of the boat at z ≈ -332..346
 * - Curves back around behind the huge 4x Right Cathedral Island to the far-right shore
 * - Thick 3D stepped light-blue ice shelf with Voronoi cracks, detached floating broken ice floes,
 *   and the handcrafted Abandoned Ice-Fishing Camp right near the foreground edge!
 */
export function buildFrozenLakeIce(THREE, sharedUniforms, { mobile = false } = {}) {
  const group = new THREE.Group();
  const iceMat = createFrozenIceMaterial(THREE, sharedUniforms);

  // Exact signed distance inside the frozen cyan ice region (> 0 = solid ice, < 0 = open water!)
  // Matches the user's cyan blueprint curve:
  // - Far-left lobe extending down to z ≈ -212 behind the Left Island (-52, -148)
  // - Signature S-bend receding cove around (-84, -298)
  // - Northern head shelf sitting right at z ≈ -332 in front of the rowboat (-2, -326)
  // - Curves cleanly around behind the giant 4x Right Island (+78, -248) to right shore (z ≈ -268)!
  const evalIceSignedDist = (x, z) => {
    // Base northern ice boundary across full lake width
    const centerAdvance = Math.exp(-Math.pow((x + 6.0) / 68.0, 2.0)) * 13.0; // advances to z≈-332 in center!
    const rightCurveSouth = smoothstep(105.0, 268.0, x) * 76.0; // curves down-right around back of 4x island!
    const jagged = (valueNoise2D(x * 0.048 + 2.1, z * 0.048 - 1.7, 941) - 0.5) * 14.0
                 + (valueNoise2D(x * 0.14, z * 0.14, 977) - 0.5) * 4.5;
    const northEdgeZ = -345.0 + centerAdvance + rightCurveSouth + jagged;
    const dNorth = northEdgeZ - z;

    // Protruding western frozen ice shelf behind Left Island (x < -82, z < -210)
    const westEdgeZ = -212.0 - smoothstep(-155.0, -78.0, x) * 38.0 + jagged * 0.85;
    const westEastWall = -78.0 - smoothstep(-252.0, -312.0, z) * 28.0 + jagged * 0.65;
    const dWestLobe = Math.min(westEdgeZ - z, westEastWall - x);

    // Smooth S-bend open-water bay notch on left-center (exact signature curve from sketch!)
    const sBayNotch = Math.exp(-Math.pow((x + 92.0) / 34.0, 2.0) - Math.pow((z + 302.0) / 32.0, 2.0)) * 28.0;

    let d = Math.max(dNorth, dWestLobe) - sBayNotch;

    // Extend a natural, modest frozen ice apron (~20-26 units) gently around BOTH curved outer banks of the oval lake
    // (tapering off smoothly before z = -115 so the opening inlet & both islands remain wide open reflective water!)
    const { leftX, rightX } = getLakeBankEdges(z);
    const ovalFade = smoothstep(-115.0, -162.0, z);
    const apronWidth = (22.0 + jagged * 0.55) * ovalFade;
    const dLeftApron  = (leftX + apronWidth) - x;
    const dRightApron = x - (rightX - apronWidth);
    const dSideRim = Math.max(dLeftApron, dRightApron);
    if (ovalFade > 0.01) {
      d = Math.max(d, dSideRim);
    }

    // Extend seamlessly +24 units under the surrounding snowy lake shores so there is NEVER a gap!
    const northShoreZ = -458.0 + Math.pow(Math.abs(x) / 268.0, 2.2) * 56.0;
    const dBanks = Math.min(x - (leftX - 24.0), (rightX + 24.0) - x, z - (northShoreZ - 24.0));
    return Math.min(d, dBanks);
  };

  // Build crisp jittered low-poly faceted 3D ice sheet covering north head + gentle left/right lake perimeter rims!
  const xMin = -292;
  const xMax = 292;
  const zMin = -478;
  const zMax = -112;
  const segX = mobile ? 76 : 120;
  const segZ = mobile ? 54 : 84;
  const cellX = (xMax - xMin) / segX;
  const cellZ = (zMax - zMin) / segZ;

  const rng = mulberry32(8421);
  const cols = segX + 1;
  const rows = segZ + 1;
  const verts = new Array(rows * cols);

  for (let iz = 0; iz < rows; iz++) {
    for (let ix = 0; ix < cols; ix++) {
      const isBorder = ix === 0 || ix === segX || iz === 0 || iz === segZ;
      const baseX = xMin + ix * cellX;
      const baseZ = zMin + iz * cellZ;
      // Keep the hero ice-fishing camp pad super clean & level!
      const nearCamp = Math.hypot(baseX + 14.5, baseZ + 339.5) < 12.0;
      const j = (isBorder || nearCamp) ? 0.0 : 0.48;
      const x = baseX + (rng() - 0.5) * cellX * j;
      const z = baseZ + (rng() - 0.5) * cellZ * j;
      const sd = evalIceSignedDist(x, z);

      // Thick 3D ice slab (+0.26 top with tiny pressure ridge ripples) dropping sharply at edge sd=0 -> y=-0.38!
      const slabMask = smoothstep(-2.4, 2.2, sd);
      const ridge = (valueNoise2D(x * 0.08, z * 0.08, 331) - 0.5) * 0.12 * smoothstep(2.0, 14.0, sd);
      const y = lerp(-0.42, 0.26 + ridge * (nearCamp ? 0.0 : 1.0), slabMask);
      verts[iz * cols + ix] = { x, y, z, sd: Math.max(0.0, sd) };
    }
  }

  const positions = [];
  const normals = [];
  const edgeDists = [];
  const vA = new THREE.Vector3();
  const vB = new THREE.Vector3();
  const vC = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const fn = new THREE.Vector3();

  const pushTri = (a, b, c) => {
    if (a.y < -0.35 && b.y < -0.35 && c.y < -0.35) return;
    vA.set(a.x, a.y, a.z);
    vB.set(b.x, b.y, b.z);
    vC.set(c.x, c.y, c.z);
    e1.subVectors(vB, vA);
    e2.subVectors(vC, vA);
    fn.crossVectors(e1, e2).normalize();
    positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    normals.push(fn.x, fn.y, fn.z, fn.x, fn.y, fn.z, fn.x, fn.y, fn.z);
    edgeDists.push(a.sd, b.sd, c.sd);
  };

  for (let iz = 0; iz < segZ; iz++) {
    for (let ix = 0; ix < segX; ix++) {
      const v00 = verts[iz * cols + ix];
      const v10 = verts[iz * cols + (ix + 1)];
      const v01 = verts[(iz + 1) * cols + ix];
      const v11 = verts[(iz + 1) * cols + (ix + 1)];
      if (v00.y + v11.y >= v10.y + v01.y) {
        pushTri(v00, v01, v11);
        pushTri(v00, v11, v10);
      } else {
        pushTri(v00, v01, v10);
        pushTri(v10, v01, v11);
      }
    }
  }

  const iceGeo = new THREE.BufferGeometry();
  iceGeo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  iceGeo.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  iceGeo.setAttribute("aEdgeDist", new THREE.Float32BufferAttribute(edgeDists, 1));
  group.add(new THREE.Mesh(iceGeo, iceMat));

  // Crisp glowing light-blue/white pressure-crack lines etched cleanly onto the front foreground ice shelf!
  const crackLineMat = new THREE.LineBasicMaterial({
    color: new THREE.Color("#e8faff"),
    transparent: true,
    opacity: 0.72
  });
  const heroCracks = [
    [[-14.5, -339.5], [-10.2, -337.2], [-6.2, -335.4], [-3.0, -333.2]],
    [[-14.5, -339.5], [-18.4, -337.8], [-22.2, -335.6], [-26.5, -336.8]],
    [[-14.5, -339.5], [-16.8, -344.2], [-21.6, -349.0], [-19.2, -356.5]],
    [[-14.5, -339.5], [ -9.0, -343.6], [ -2.5, -346.2], [ 4.8, -343.5], [12.0, -348.0]],
    [[-6.2, -335.4], [-2.8, -339.8], [1.5, -337.0]],
    [[-18.4, -337.8], [-20.0, -332.8]],
    [[-28.0, -340.0], [-34.5, -345.5], [-42.0, -342.0], [-50.5, -349.0]]
  ];
  heroCracks.forEach((pts) => {
    const vecs = pts.map(([cx, cz]) => new THREE.Vector3(cx, 0.285, cz));
    group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(vecs), crackLineMat));
  });

  // 18 Detached Floating Broken Light-Blue Ice Floes drifting in open water just off the jagged ice edge!
  const floeMat = new THREE.MeshStandardMaterial({
    color: "#9fdcf4",
    roughness: 0.30,
    metalness: 0.08,
    flatShading: true
  });
  const floeSpots = [
    [-16.5, -327.0, 2.8, 0.3], [-24.5, -331.5, 3.6, 1.1], [ 11.2, -327.5, 3.2, 0.8],
    [ 19.5, -331.0, 4.1, 2.0], [ 28.0, -335.0, 2.9, 0.5], [-36.0, -336.5, 3.8, 1.6],
    [-48.0, -338.0, 4.5, 0.2], [-66.0, -328.0, 3.5, 2.4], [-72.0, -296.0, 4.2, 0.9],
    [-68.0, -242.0, 4.8, 1.7], [-96.0, -214.0, 4.4, 0.4], [-138.0, -206.0, 5.2, 2.1],
    [ 44.0, -339.0, 3.8, 1.3], [ 68.0, -340.5, 4.6, 0.6], [108.0, -337.0, 4.2, 1.9],
    [146.0, -326.0, 4.8, 0.3], [186.0, -304.0, 4.4, 2.2], [-11.5, -329.5, 1.9, 1.2]
  ];
  const floes = [];
  floeSpots.forEach(([fx, fz, fr, rot], idx) => {
    const floe = new THREE.Mesh(new THREE.CylinderGeometry(fr * 0.88, fr, 0.30, 6 + (idx % 3)), floeMat);
    floe.scale.set(1.25, 1.0, 0.78 + (idx % 3) * 0.14);
    floe.position.set(fx, 0.06, fz);
    floe.rotation.y = rot;
    group.add(floe);
    floes.push({ mesh: floe, baseY: 0.06, phase: idx * 0.9 });
  });

  // Handcrafted Abandoned Ice-Fishing Camp positioned right beside the S-curve boat finish (-14.5, 0.26, -339.5)!
  const fishingCamp = buildIceFishingCamp(THREE);
  fishingCamp.group.position.set(-14.5, 0.26, -339.5);
  fishingCamp.group.rotation.y = 0.34;
  group.add(fishingCamp.group);

  // =========================================================================
  // CLEAN LEFT-SIDE END-OF-LAKE FROZEN DETAILS (Zero overlapping boulders/trees!)
  // 1) Ice-locked tilted wooden skiff resting cleanly among flat cracked ice plates at (-25, -345)
  // 2) Ice-fisherman's timber windbreak shelter, stacked firewood & glowing hearth embers + smoke at (-42, -368)
  // 3) 2 proper low-poly faceted snow-and-rock mini-islets seated firmly INSIDE the frozen ice sheet
  //    at (-68, -388) and (-114, -264) — trees grow strictly on snowy upper terraces, rocks sit outside them!
  // =========================================================================
  const leftWoodMat = new THREE.MeshStandardMaterial({ color: "#584231", roughness: 0.92, flatShading: true });
  const leftDarkWood = new THREE.MeshStandardMaterial({ color: "#3d2e23", roughness: 0.94, flatShading: true });
  const leftSnowMat = new THREE.MeshStandardMaterial({ color: "#e6f2fa", roughness: 0.90, flatShading: true });
  const leftStoneMat = new THREE.MeshStandardMaterial({ color: "#4e5862", roughness: 0.94, flatShading: true });
  const plateIceMat = new THREE.MeshStandardMaterial({
    color: "#9ce0f8",
    roughness: 0.26,
    metalness: 0.08,
    flatShading: true
  });
  const emberMat = new THREE.MeshBasicMaterial({ color: new THREE.Color("#ff8e3c") });
  const shelterGlowMat = new THREE.MeshBasicMaterial({ color: new THREE.Color("#ffe4a0") });

  // Helper: Low flat broken crystalline ice plates resting naturally along fracture lines (no weird vertical pillars!)
  const makeFlatIcePlates = (scale = 1.0, seed = 1) => {
    const cg = new THREE.Group();
    const r = mulberry32(seed);
    for (let i = 0; i < 5; i++) {
      const rad = (0.65 + r() * 0.95) * scale;
      const plate = new THREE.Mesh(new THREE.CylinderGeometry(rad * 0.85, rad, 0.16 * scale, 5 + (i % 2)), plateIceMat);
      plate.scale.set(1.25, 1.0, 0.82);
      plate.position.set((r() - 0.5) * 2.6 * scale, 0.06 * scale, (r() - 0.5) * 2.0 * scale);
      plate.rotation.set((r() - 0.5) * 0.24, r() * Math.PI, (r() - 0.5) * 0.24);
      cg.add(plate);
    }
    return cg;
  };

  // 1) Frozen-In Abandoned Wooden Skiff tilted gently on the left front ice shelf (-25.0, 0.24, -345.0)!
  const skiffGroup = new THREE.Group();
  skiffGroup.position.set(-25.0, 0.24, -345.0);
  skiffGroup.rotation.set(0.10, 0.52, -0.22);

  const skHull = new THREE.Mesh(new THREE.BoxGeometry(1.55, 0.56, 3.95), leftDarkWood);
  skHull.position.y = 0.24;
  skiffGroup.add(skHull);
  const skBow = new THREE.Mesh(new THREE.ConeGeometry(0.96, 1.35, 4), leftDarkWood);
  skBow.rotation.set(-Math.PI / 2, Math.PI / 4, 0);
  skBow.scale.set(0.84, 1.0, 0.44);
  skBow.position.set(0, 0.30, -2.55);
  skiffGroup.add(skBow);
  const skInside = new THREE.Mesh(new THREE.BoxGeometry(1.26, 0.30, 3.45), leftWoodMat);
  skInside.position.y = 0.42;
  skiffGroup.add(skInside);
  [-0.95, 0.45].forEach((bz) => {
    const bench = new THREE.Mesh(new THREE.BoxGeometry(1.38, 0.08, 0.36), leftWoodMat);
    bench.position.set(0, 0.52, bz);
    skiffGroup.add(bench);
  });
  const skSnow = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.14, 2.2), leftSnowMat);
  skSnow.position.set(-0.08, 0.54, 0.35);
  skSnow.rotation.z = 0.12;
  skiffGroup.add(skSnow);
  const skOar = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 3.2, 5), leftWoodMat);
  skOar.rotation.set(Math.PI / 2 - 0.12, 0.28, 0);
  skOar.position.set(0.32, 0.66, -0.25);
  skiffGroup.add(skOar);
  group.add(skiffGroup);

  const skiffIce = makeFlatIcePlates(1.15, 3101);
  skiffIce.position.set(-24.2, 0.24, -344.2);
  group.add(skiffIce);

  // 2) Ice-Fisherman's Timber Windbreak Shelter + Woodpile + Glowing Hearth Embers & Smoke at (-42.0, 0.26, -368.0)!
  const shelterGroup = new THREE.Group();
  shelterGroup.position.set(-42.0, 0.26, -368.0);
  shelterGroup.rotation.y = 0.62;

  [-1.65, 1.65].forEach((rx) => {
    const runner = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.18, 3.4), leftDarkWood);
    runner.position.set(rx, 0.09, 0);
    shelterGroup.add(runner);
  });
  const sFloor = new THREE.Mesh(new THREE.BoxGeometry(3.6, 0.12, 3.0), leftWoodMat);
  sFloor.position.set(0, 0.22, 0);
  shelterGroup.add(sFloor);
  const sBack = new THREE.Mesh(new THREE.BoxGeometry(3.5, 2.2, 0.16), leftDarkWood);
  sBack.position.set(0, 1.35, -1.42);
  shelterGroup.add(sBack);
  [-1.72, 1.72].forEach((wx) => {
    const sideW = new THREE.Mesh(new THREE.BoxGeometry(0.16, 2.55, 2.9), leftWoodMat);
    sideW.position.set(wx, 1.52, 0);
    shelterGroup.add(sideW);
  });
  const sRoof = new THREE.Mesh(new THREE.BoxGeometry(4.1, 0.16, 3.55), leftDarkWood);
  sRoof.position.set(0, 2.74, 0.08);
  sRoof.rotation.x = -0.22;
  shelterGroup.add(sRoof);
  const sRoofSnow = new THREE.Mesh(new THREE.BoxGeometry(3.9, 0.18, 3.35), leftSnowMat);
  sRoofSnow.position.set(0, 2.88, 0.08);
  sRoofSnow.rotation.x = -0.22;
  shelterGroup.add(sRoofSnow);
  const sLantern = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.12, 0.34, 6), shelterGlowMat);
  sLantern.position.set(0.85, 2.25, 1.05);
  shelterGroup.add(sLantern);
  for (let r = 0; r < 3; r++) {
    for (let j = 0; j < 4 - (r === 2 ? 1 : 0); j++) {
      const log = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.12, 0.9, 6), leftWoodMat);
      log.rotation.z = Math.PI / 2;
      log.position.set(2.22, 0.18 + r * 0.20, -0.6 + j * 0.26 + (r % 2) * 0.11);
      shelterGroup.add(log);
    }
  }
  const hearthX = -0.35;
  const hearthZ = 2.65;
  for (let h = 0; h < 8; h++) {
    const ha = (h / 8) * Math.PI * 2;
    const stone = new THREE.Mesh(new THREE.DodecahedronGeometry(0.24, 0), leftStoneMat);
    stone.scale.set(1.15, 0.65, 1.0);
    stone.position.set(hearthX + Math.cos(ha) * 0.72, 0.14, hearthZ + Math.sin(ha) * 0.72);
    shelterGroup.add(stone);
  }
  [-0.55, 0.55].forEach((ang) => {
    const fLog = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.09, 1.15, 5), leftDarkWood);
    fLog.rotation.set(Math.PI / 2, ang, 0);
    fLog.position.set(hearthX, 0.16, hearthZ);
    shelterGroup.add(fLog);
  });
  const emberBed = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.54, 0.14, 7), emberMat);
  emberBed.position.set(hearthX, 0.10, hearthZ);
  shelterGroup.add(emberBed);

  const smokeMat = new THREE.MeshBasicMaterial({ color: "#eaf2f8", transparent: true, opacity: 0.24, depthWrite: false });
  const hearthSmoke = [];
  for (let k = 0; k < 6; k++) {
    const puff = new THREE.Mesh(new THREE.DodecahedronGeometry(0.42, 0), smokeMat);
    puff.position.set(hearthX, 0.6 + k * 0.9, hearthZ);
    shelterGroup.add(puff);
    hearthSmoke.push({ mesh: puff, offset: k / 6 });
  }
  group.add(shelterGroup);

  // Stacked firewood log pile resting beside the ice-fisherman's timber shelter on the frozen ice!
  const iceShelterLogs = buildStackedLogPile(THREE, 1.15, true);
  iceShelterLogs.position.set(-37.6, 0.25, -366.2);
  iceShelterLogs.rotation.y = -0.35;
  group.add(iceShelterLogs);

  // 3) Proper Low-Poly Snowy Mini-Islets seated cleanly INSIDE the frozen left ice sheet!
  // Trees stand cleanly on snowy terraces; shoreline boulders rest separately along the outer rim (ZERO clipping!)
  const reefBankMat = createLowPolyBankMaterial(THREE, sharedUniforms);
  const addCleanSnowyIceIslet = (rx, rz, scale, seed) => {
    const evalIslet = (lx, lz) => {
      const nw = (valueNoise2D(lx * 0.12 + seed, lz * 0.12 - seed, seed) - 0.5) * 1.8;
      const dMain = Math.hypot((lx + 1.2 * scale) / (9.2 * scale), (lz + 0.6 * scale) / (8.4 * scale)) + nw * 0.06;
      const dShelf = Math.hypot((lx - 4.2 * scale) / (6.8 * scale), (lz - 2.4 * scale) / (6.2 * scale)) + nw * 0.06;
      const mainH = lerp(-3.4, 5.4 * scale, smoothstep(1.0, 0.22, dMain));
      const shelfH = lerp(-3.4, 2.2 * scale, smoothstep(1.0, 0.28, dShelf));
      return smax(mainH, shelfH, 1.0);
    };

    const rg = new THREE.Group();
    rg.position.set(rx, 0.0, rz);
    rg.add(buildFacetedIslandMesh(THREE, reefBankMat, {
      halfX: 13 * scale,
      halfZ: 12 * scale,
      segX: 16,
      segZ: 16,
      seed,
      evalY: evalIslet
    }));

    // Pines planted strictly on the flat snowy upper plateau (radius < 4.5*scale -> zero overlap with outer boulders!)
    [
      [-2.2, -1.2, true,  1.85],
      [ 0.8, -2.4, false, 1.62],
      [-0.4,  1.4, true,  1.68],
      [-3.8,  1.0, false, 1.45],
      [ 2.8,  0.4, true,  1.38]
    ].forEach(([px, pz, isSpire, sc], idx) => {
      const py = evalIslet(px * scale, pz * scale);
      if (py < 1.2) return;
      const pine = buildIslandPine(THREE, isSpire, sc * scale);
      pine.position.set(px * scale, py - 0.18, pz * scale);
      pine.rotation.y = idx * 1.25;
      rg.add(pine);
    });

    // Firmly grounded boulders seated strictly onto dry snow edges (zero floating stones!)
    [
      [ 6.2,  2.2, 1.15],
      [ 4.6, -4.8, 1.05],
      [-6.4,  3.0, 1.20],
      [-5.6, -4.4, 1.10]
    ].forEach(([bx, bz, br], idx) => {
      placeIslandBoulder(THREE, rg, evalIslet, bx * scale, bz * scale, {
        radius: br * scale,
        scaleX: 1.24,
        scaleY: 0.50,
        scaleZ: 1.08,
        seed: seed + 40 + idx * 19,
        detail: 1,
        snowTop: true,
        rotY: idx * 1.1
      });
    });

    // Fallen snow-dusted log on the lower sunny shelf
    const logY = evalIslet(4.4 * scale, 2.8 * scale);
    if (logY > 0.6) {
      const log = buildFallenSnowLog(THREE, 3.2 * scale, 0.22 * scale);
      log.position.set(4.4 * scale, logY - 0.06, 2.8 * scale);
      log.rotation.y = -0.52;
      rg.add(log);
    }

    group.add(rg);
  };

  // Both islets rest firmly inside solid frozen light-blue ice (zero awkward gaps!)
  addCleanSnowyIceIslet(-68.0, -388.0, 1.15, 4201);
  addCleanSnowyIceIslet(-114.0, -264.0, 1.05, 4307);

  // 4) Low flat cracked ice plates resting cleanly along the left ice sheet
  [
    [-16.0, -354.0, 1.15, 5011],
    [-36.0, -342.0, 1.25, 5023],
    [-56.0, -356.0, 1.35, 5039],
    [-108.0, -234.0, 1.45, 5077]
  ].forEach(([ix, iz, sc, sd]) => {
    const cl = makeFlatIcePlates(sc, sd);
    cl.position.set(ix, 0.24, iz);
    group.add(cl);
  });

  return {
    group,
    update(time, sunProgress) {
      fishingCamp.update(time, sunProgress);
      const flicker = 0.92 + Math.sin(time * 4.8 + 1.2) * 0.05 + Math.cos(time * 9.1) * 0.03;
      emberMat.color.setRGB(1.0 * flicker, 0.54 * flicker, 0.22 * flicker);
      shelterGlowMat.color.setRGB(1.0 * flicker, 0.89 * flicker, 0.62 * flicker);
      for (let i = 0; i < hearthSmoke.length; i++) {
        const s = hearthSmoke[i];
        const life = (time * 0.14 + s.offset) % 1.0;
        s.mesh.position.set(
          hearthX + Math.sin(life * 4.5 + i) * 0.45 + life * 1.35,
          0.45 + life * 6.2,
          hearthZ + Math.cos(life * 3.2 + i) * 0.35
        );
        const sc = lerp(0.45, 2.2, life);
        s.mesh.scale.setScalar(sc);
      }
      for (let i = 0; i < floes.length; i++) {
        const f = floes[i];
        f.mesh.position.y = f.baseY + Math.sin(time * 1.15 + f.phase) * 0.025;
      }
    }
  };
}

/**
 * Handcrafted Medieval Alpine Trails, Direction Signposts & Hanging Roadside Lanterns:
 * - Winding snow-dusted cobblestone / flagstone trails along BOTH opening cove banks
 *   AND a grand mountain-foot pilgrimage road directly under the Center Mountain feet!
 * - Medieval oak-and-iron pointed arrow direction signposts seated on stone plinths
 * - Gothic wrought-iron gallows hanging roadside lamps with peaked pagoda hoods, ornamental scroll brackets,
 *   warm flickering lantern glass & glowing halo sprites (including a hero crossroads shrine at the Center Mountain foot!)
 */
export function buildMedievalPathsAndLanterns(THREE, glowTex) {
  const group = new THREE.Group();

  const stoneMat = new THREE.MeshStandardMaterial({ color: "#58606a", roughness: 0.94, flatShading: true });
  const stoneLightMat = new THREE.MeshStandardMaterial({ color: "#767e88", roughness: 0.92, flatShading: true });
  const oakMat = new THREE.MeshStandardMaterial({ color: "#4d3a2c", roughness: 0.90, flatShading: true });
  const darkOakMat = new THREE.MeshStandardMaterial({ color: "#35281f", roughness: 0.93, flatShading: true });
  const ironMat = new THREE.MeshStandardMaterial({ color: "#262b31", metalness: 0.62, roughness: 0.44, flatShading: true });
  const snowMat = new THREE.MeshStandardMaterial({ color: "#e8f3fa", roughness: 0.90, flatShading: true });
  const lampGlassMat = new THREE.MeshBasicMaterial({ color: new THREE.Color("#ffe096") });

  const animatedHalos = [];
  const animatedLights = [];

  // 1) Medieval Wooden Direction Signpost (stone base + chamfered oak post + iron finial cap + 3 angled arrow boards!)
  const makeMedievalSignpost = (scale = 1.0, angles = [-0.55, 0.85, 2.35]) => {
    const sg = new THREE.Group();

    const plinth = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.62, 0.82, 6), stoneMat);
    plinth.position.y = 0.16;
    sg.add(plinth);
    const plinthCap = new THREE.Mesh(new THREE.CylinderGeometry(0.50, 0.50, 0.14, 6), stoneLightMat);
    plinthCap.position.y = 0.60;
    sg.add(plinthCap);

    const post = new THREE.Mesh(new THREE.BoxGeometry(0.24, 3.55, 0.24), darkOakMat);
    post.position.y = 2.28;
    sg.add(post);

    // Pointed medieval iron rooflet cap crowning the signpost
    const cap = new THREE.Mesh(new THREE.ConeGeometry(0.32, 0.34, 4), ironMat);
    cap.position.y = 4.20;
    cap.rotation.y = Math.PI / 4;
    sg.add(cap);
    const finial = new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.26, 4), ironMat);
    finial.position.y = 4.46;
    sg.add(finial);

    // Extruded pointed medieval arrow plank shape
    const arrowShape = new THREE.Shape();
    arrowShape.moveTo(-0.18, -0.18);
    arrowShape.lineTo(1.18, -0.18);
    arrowShape.lineTo(1.52,  0.00);
    arrowShape.lineTo(1.18,  0.18);
    arrowShape.lineTo(-0.18, 0.18);
    arrowShape.closePath();
    const arrowGeo = new THREE.ExtrudeGeometry(arrowShape, { depth: 0.08, bevelEnabled: false });
    arrowGeo.translate(0, 0, -0.04);

    angles.forEach((ang, idx) => {
      const boardG = new THREE.Group();
      boardG.position.y = 3.55 - idx * 0.46;
      boardG.rotation.y = ang;

      boardG.add(new THREE.Mesh(arrowGeo, oakMat));
      // Forged iron strap band & snow strip along upper arrow edge
      const strap = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.40, 0.12), ironMat);
      strap.position.set(0.12, 0, 0);
      boardG.add(strap);
      const snowTop = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.06, 0.09), snowMat);
      snowTop.position.set(0.54, 0.20, 0);
      boardG.add(snowTop);
      sg.add(boardG);
    });

    sg.scale.setScalar(scale);
    return sg;
  };

  // 2) Medieval Wrought-Iron & Timber Hanging Roadside Lamp Post (stone base + scroll bracket + hanging cage lantern!)
  const makeMedievalLampPost = (scale = 1.0, addPointLight = false) => {
    const lg = new THREE.Group();

    // Hexagonal ashlar stone pedestal rooted firmly into snowy ground
    const pedBase = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.66, 1.05, 6), stoneMat);
    pedBase.position.y = 0.24;
    lg.add(pedBase);
    const pedRing = new THREE.Mesh(new THREE.CylinderGeometry(0.54, 0.50, 0.18, 6), stoneLightMat);
    pedRing.position.y = 0.82;
    lg.add(pedRing);

    // Tall timber-and-iron lamp shaft with decorative iron bands
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.15, 4.15, 6), darkOakMat);
    pole.position.y = 2.86;
    lg.add(pole);
    [1.65, 3.25, 4.65].forEach((by) => {
      const band = new THREE.Mesh(new THREE.CylinderGeometry(0.155, 0.155, 0.12, 6), ironMat);
      band.position.y = by;
      lg.add(band);
    });
    const spireCap = new THREE.Mesh(new THREE.ConeGeometry(0.18, 0.48, 6), ironMat);
    spireCap.position.y = 5.15;
    lg.add(spireCap);

    // Forged wrought-iron horizontal gallows arm + ornate diagonal scroll bracket!
    const arm = new THREE.Mesh(new THREE.BoxGeometry(1.48, 0.10, 0.10), ironMat);
    arm.position.set(0.68, 4.62, 0);
    lg.add(arm);
    const brace = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.08, 0.08), ironMat);
    brace.position.set(0.44, 4.22, 0);
    brace.rotation.z = 0.72;
    lg.add(brace);
    // Decorative forged iron scroll curl beneath the arm
    const scroll = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.036, 5, 10), ironMat);
    scroll.position.set(0.52, 4.38, 0);
    lg.add(scroll);

    // Short hanging iron chain link + Hexagonal Medieval Gothic Iron Cage Lantern!
    const lx = 1.28;
    const chain = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.36, 5), ironMat);
    chain.position.set(lx, 4.40, 0);
    lg.add(chain);

    const hood = new THREE.Mesh(new THREE.ConeGeometry(0.38, 0.34, 6), ironMat);
    hood.position.set(lx, 4.10, 0);
    lg.add(hood);
    const hoodSnow = new THREE.Mesh(new THREE.ConeGeometry(0.32, 0.16, 6), snowMat);
    hoodSnow.position.set(lx, 4.18, 0);
    lg.add(hoodSnow);

    const glass = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.16, 0.52, 6), lampGlassMat);
    glass.position.set(lx, 3.68, 0);
    lg.add(glass);

    // 4 slender wrought-iron cage ribs framing the glowing lantern pane
    for (let r = 0; r < 4; r++) {
      const ra = (r * Math.PI) / 2;
      const rib = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.56, 0.035), ironMat);
      rib.position.set(lx + Math.cos(ra) * 0.23, 3.68, Math.sin(ra) * 0.23);
      lg.add(rib);
    }

    const baseCup = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.10, 0.18, 6), ironMat);
    baseCup.position.set(lx, 3.34, 0);
    lg.add(baseCup);
    const tailSpike = new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.22, 5), ironMat);
    tailSpike.rotation.x = Math.PI;
    tailSpike.position.set(lx, 3.16, 0);
    lg.add(tailSpike);

    // Soft warm translucent lantern halo sprite so medieval roadside lamps shine warmly even from across the lake!
    if (glowTex) {
      const haloMat = new THREE.SpriteMaterial({
        map: glowTex,
        color: "#ffd68a",
        transparent: true,
        opacity: 0.65,
        depthWrite: false
      });
      const halo = new THREE.Sprite(haloMat);
      halo.position.set(lx, 3.68, 0);
      halo.scale.set(2.4, 2.4, 1);
      lg.add(halo);
      animatedHalos.push({ sprite: halo, baseScale: 2.4, phase: animatedHalos.length * 1.17 });
    }

    if (addPointLight) {
      const pt = new THREE.PointLight("#ffcf82", 14.0, 56, 1.45);
      pt.position.set(lx, 3.68, 0);
      lg.add(pt);
      animatedLights.push({ light: pt, baseIntensity: 14.0, phase: animatedLights.length * 1.3 });
    }

    lg.scale.setScalar(scale);
    return lg;
  };

  // Spatial cull zones (4 tight zones) so off-screen paths, signposts, lamps & PointLights never render!
  const openingZone = new THREE.Group();
  const leftNearZone = new THREE.Group();
  const rightNearZone = new THREE.Group();
  const endYZone = new THREE.Group();
  group.add(openingZone, leftNearZone, rightNearZone, endYZone);

  // Subtle weathered winter alpine granite tones (harmonious & understated against the snow, NOT loud or dark!)
  const rockDarkMat = new THREE.MeshStandardMaterial({ color: "#656e7a", roughness: 0.95, flatShading: true });
  const rockMidMat = new THREE.MeshStandardMaterial({ color: "#7b8490", roughness: 0.93, flatShading: true });
  const rockPaleMat = new THREE.MeshStandardMaterial({ color: "#929ba6", roughness: 0.91, flatShading: true });
  const rockMats = [rockDarkMat, rockMidMat, rockPaleMat];

  // Build 4 reusable chiseled 3D low-poly flat-topped stepping rock geometries (tapered faceted stone blocks with rugged sides!)
  const rockGeos = [0, 1, 2, 3].map((v) => {
    const rRng = mulberry32(8111 + v * 97);
    const sides = v % 2 === 0 ? 7 : 6;
    const g = new THREE.CylinderGeometry(0.86, 1.18, 1.35, sides, 2);
    const pos = g.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      let vx = pos.getX(i);
      let vy = pos.getY(i);
      let vz = pos.getZ(i);
      const ang = Math.atan2(vz, vx);
      const radNoise = 1.0 + Math.sin(ang * 2.0 + v * 1.9) * 0.14 + Math.cos(ang * 3.0 - v * 1.1) * 0.10;
      vx *= radNoise * (v % 2 === 0 ? 1.18 : 1.06);
      vz *= radNoise * (v % 2 === 0 ? 0.88 : 0.96);
      if (vy > 0.35) {
        vy += (rRng() - 0.45) * 0.14;
      } else if (vy > -0.35) {
        vx *= 1.05 + (rRng() - 0.5) * 0.10;
        vz *= 1.05 + (rRng() - 0.5) * 0.10;
      }
      pos.setXYZ(i, vx, vy, vz);
    }
    const flat = g.toNonIndexed();
    g.dispose();
    flat.computeVertexNormals();
    flat.computeBoundingSphere();
    return flat;
  });

  // Strict 5-point dry-ground footprint evaluator using getVisibleGroundY (includes hut shore & headlands!)
  const getMinVisibleY = (x, z, r = 1.0) => Math.min(
    getVisibleGroundY(x, z),
    getVisibleGroundY(x + r, z),
    getVisibleGroundY(x - r, z),
    getVisibleGroundY(x, z + r),
    getVisibleGroundY(x, z - r)
  );

  // Push any left (-1) or right (+1) bank coordinate strictly onto SOLID DRY snowbank slopes (ZERO floating on the lake!)
  const snapToDryShore = (z, side, minDryY = 1.85, extraInland = 3.5) => {
    const { leftX, rightX } = getLakeBankEdges(z);
    let x = (side < 0 ? leftX : rightX) + side * extraInland;
    let guard = 0;
    while (getMinVisibleY(x, z, 1.4) < minDryY && guard < 44) {
      x += side * 1.5;
      guard++;
    }
    return x;
  };

  // Helper: Sculpt a subtle, natural 3D Rocky Alpine Footpath (chiseled low-poly stepping rocks seated firmly into dry snow!)
  const lay3DRockyPath = (targetGroup, ctrlPts, stepCount, rockScale, seed, {
    lateralSpread = 0.40,
    topClearance = 0.26,
    minGroundY = 0.45
  } = {}) => {
    const curve = new THREE.CatmullRomCurve3(ctrlPts.map(([x, z]) => new THREE.Vector3(x, 0, z)));
    const rng = mulberry32(seed);

    for (let i = 0; i < stepCount; i++) {
      const t = i / Math.max(1, stepCount - 1);
      const p = curve.getPointAt(t);
      const tan = curve.getTangentAt(t);
      const len = Math.max(1e-5, Math.hypot(tan.x, tan.z));
      const nx = -tan.z / len;
      const nz = tan.x / len;

      const weave = (i % 2 === 0 ? -1 : 1) * rockScale * lateralSpread * (0.4 + rng() * 0.5);
      const rx = p.x + nx * weave + (rng() - 0.5) * rockScale * 0.3;
      const rz = p.z + nz * weave + (rng() - 0.5) * rockScale * 0.3;
      const minY = getMinVisibleY(rx, rz, rockScale * 0.65);
      if (minY < minGroundY) continue;

      const sx = rockScale * (0.85 + rng() * 0.30);
      const sy = rockScale * (0.50 + rng() * 0.22);
      const sz = rockScale * (0.76 + rng() * 0.26);

      const rock = new THREE.Mesh(rockGeos[i % rockGeos.length], rockMats[(i + seed) % rockMats.length]);
      rock.scale.set(sx, sy, sz);
      // Embed deep into the lowest footprint point so rock sits naturally low & grounded with ZERO floating!
      rock.position.set(rx, minY + topClearance - sy * 0.58, rz);
      rock.rotation.set((rng() - 0.5) * 0.12, Math.atan2(tan.x, tan.z) + (rng() - 0.5) * 0.65, (rng() - 0.5) * 0.12);
      targetGroup.add(rock);

      // Occasional smaller companion stone (sparse & subtle!)
      if (i % 3 === 1) {
        const oppSide = weave >= 0 ? -1 : 1;
        const cx = p.x + nx * oppSide * rockScale * (0.75 + rng() * 0.35);
        const cz = p.z + nz * oppSide * rockScale * (0.75 + rng() * 0.35);
        const cMinY = getMinVisibleY(cx, cz, rockScale * 0.4);
        if (cMinY >= minGroundY) {
          const cs = rockScale * (0.46 + rng() * 0.20);
          const comp = new THREE.Mesh(rockGeos[(i + 2) % rockGeos.length], rockMats[(i + 1) % rockMats.length]);
          comp.scale.set(cs * 1.08, cs * 0.56, cs * 0.90);
          comp.position.set(cx, cMinY + topClearance * 0.8 - cs * 0.38, cz);
          comp.rotation.set((rng() - 0.5) * 0.15, rng() * Math.PI, (rng() - 0.5) * 0.15);
          targetGroup.add(comp);
        }
      }
    }
  };

  // Helper: Strictly ground any signpost, lamp, or log pile deep into solid dry snow (NEVER floats over water!)
  const placeInZone = (targetGroup, obj, x, z, rotY = 0, yOffset = -0.22) => {
    const minY = getMinVisibleY(x, z, 0.9);
    if (minY < 0.35) return; // Refuse to float on water or steep underwater drop-offs!
    obj.position.set(x, minY + yOffset, z);
    obj.rotation.y = rotY;
    targetGroup.add(obj);
  };

  // =========================================================================
  // 1) SUBTLE CENTERED LEFT-TO-RIGHT Y-SHAPED 3D ROCKY TRAIL UNDER THE CENTER MOUNTAIN FEET!
  //    (Removed the elevated outer-side paths — keeps a clean, natural, understated rocky Y right below the mountain!)
  // =========================================================================
  lay3DRockyPath(endYZone, [
    [-86, -468], [-54, -471], [-10, -472]
  ], 14, 1.60, 7101, { lateralSpread: 0.46, topClearance: 0.36, minGroundY: 1.2 });
  lay3DRockyPath(endYZone, [
    [-10, -472], [32, -472], [74, -468]
  ], 14, 1.60, 7113, { lateralSpread: 0.46, topClearance: 0.36, minGroundY: 1.2 });
  lay3DRockyPath(endYZone, [
    [-10, -472], [-11, -488], [-13, -504], [-14, -518]
  ], 10, 1.55, 7127, { lateralSpread: 0.42, topClearance: 0.38, minGroundY: 1.2 });

  // Subtle 3D stepping-stone crossroads cluster uniting the 3 Y-arms directly beneath the Center Mountain
  [
    [0, 0, 1.95, 0], [-2.8, -1.0, 1.45, 1], [2.7, -0.7, 1.50, 2], [-1.8, 2.2, 1.40, 3], [2.0, 2.0, 1.35, 1]
  ].forEach(([ox, oz, sc, vIdx], idx) => {
    const sy = getMinVisibleY(-10.0 + ox, -472.0 + oz, sc * 0.55);
    if (sy < 1.2) return;
    const r = new THREE.Mesh(rockGeos[vIdx], rockMats[idx % rockMats.length]);
    r.scale.set(sc, sc * 0.52, sc * 0.9);
    r.position.set(-10.0 + ox, sy + 0.36 - sc * 0.30, -472.0 + oz);
    r.rotation.y = idx * 0.95;
    endYZone.add(r);
  });

  // Hero Y-Junction Medieval Landmarks rooted firmly into the snowy slope (zero floating!)
  placeInZone(endYZone, makeMedievalSignpost(2.10, [-0.08, 1.60, 3.05]), -10.6, -471.5, 0.08, -0.26);
  placeInZone(endYZone, makeMedievalLampPost(2.20, true), -3.8, -470.8, Math.PI * 0.85, -0.28);
  placeInZone(endYZone, buildStackedLogPile(THREE, 1.65, false), -16.4, -470.0, 0.42, -0.18);
  placeInZone(endYZone, makeMedievalLampPost(1.85, false), -52.0, -469.5, 0.16, -0.28);
  placeInZone(endYZone, makeMedievalLampPost(1.85, false),  40.0, -470.5, Math.PI * 0.92, -0.28);
  placeInZone(endYZone, makeMedievalLampPost(1.90, true),  -10.2, -510.0, Math.PI * 0.82, -0.28);

  // =========================================================================
  // 2) SUBTLE OPENING FOREGROUND 3D ROCKY PATHS (firmly grounded right beside hut & dock!)
  // =========================================================================
  lay3DRockyPath(openingZone, [
    [-14.5, 60.5], [-10.0, 58.2], [-6.2, 57.6], [-2.8, 55.6], [-1.6, 53.0]
  ], 9, 0.54, 7205, { lateralSpread: 0.24, topClearance: 0.10, minGroundY: 0.32 });
  lay3DRockyPath(openingZone, [
    [-2.8, 55.6], [1.8, 58.0], [6.8, 56.4], [10.4, 53.4], [12.4, 46.5], [14.0, 36.0]
  ], 11, 0.52, 7219, { lateralSpread: 0.24, topClearance: 0.10, minGroundY: 0.32 });
  lay3DRockyPath(openingZone, [
    [-10.0, 58.2], [-10.8, 50.5], [-12.5, 40.0], [-14.2, 28.0]
  ], 8, 0.52, 7237, { lateralSpread: 0.24, topClearance: 0.10, minGroundY: 0.32 });

  placeInZone(openingZone, makeMedievalSignpost(0.86, [-0.35, 1.35]), -9.2, 56.6, 0.28, -0.14);
  placeInZone(openingZone, makeMedievalLampPost(0.90, false), -8.6, 51.6, -0.18, -0.14);
  placeInZone(openingZone, makeMedievalLampPost(0.90, false),  9.8, 54.6, Math.PI + 0.24, -0.14);

  // =========================================================================
  // 3) VISIBLE WATERFRONT LEFT & RIGHT LAKE BANK 3D ROCKY PATHS, DIRECTION POSTS & HANGING LAMPS!
  //    (Every single point strictly snapped onto SOLID DRY snowbanks via snapToDryShore -> ZERO floating on the lake!)
  // =========================================================================
  const leftNearPts = [28, 6, -16, -42, -68, -92].map((z) => [snapToDryShore(z, -1, 1.95, 5.0), z]);
  lay3DRockyPath(leftNearZone, leftNearPts, 18, 0.96, 7401, { lateralSpread: 0.34, topClearance: 0.24, minGroundY: 0.8 });
  const lPost1X = snapToDryShore(-14.0, -1, 2.2, 6.0);
  const lLamp1X = snapToDryShore(-22.0, -1, 2.2, 6.0);
  const lPost2X = snapToDryShore(-70.0, -1, 2.4, 7.0);
  const lLamp2X = snapToDryShore(-64.0, -1, 2.4, 7.0);
  placeInZone(leftNearZone, makeMedievalSignpost(1.16, [-0.45, 1.25, 2.75]), lPost1X, -14.0, 0.35, -0.24);
  placeInZone(leftNearZone, makeMedievalLampPost(1.24, false), lLamp1X, -22.0, -0.22, -0.24);
  placeInZone(leftNearZone, makeMedievalSignpost(1.36, [-0.55, 1.15, 2.65]), lPost2X, -70.0, 0.48, -0.26);
  placeInZone(leftNearZone, makeMedievalLampPost(1.44, false), lLamp2X, -64.0, -0.28, -0.26);

  const rightNearPts = [34, 8, -16, -44, -70, -94].map((z) => [snapToDryShore(z, 1, 1.95, 5.0), z]);
  lay3DRockyPath(rightNearZone, rightNearPts, 18, 0.96, 7429, { lateralSpread: 0.34, topClearance: 0.24, minGroundY: 0.8 });
  const rPost1X = snapToDryShore(-12.0, 1, 2.2, 6.0);
  const rLamp1X = snapToDryShore(-20.0, 1, 2.2, 6.0);
  const rPost2X = snapToDryShore(-72.0, 1, 2.4, 7.0);
  const rLamp2X = snapToDryShore(-66.0, 1, 2.4, 7.0);
  placeInZone(rightNearZone, makeMedievalSignpost(1.16, [0.42, 2.05, -1.35]), rPost1X, -12.0, -0.35, -0.24);
  placeInZone(rightNearZone, makeMedievalLampPost(1.24, false), rLamp1X, -20.0, Math.PI + 0.22, -0.24);
  placeInZone(rightNearZone, makeMedievalSignpost(1.36, [0.48, 2.15, -1.25]), rPost2X, -72.0, -0.48, -0.26);
  placeInZone(rightNearZone, makeMedievalLampPost(1.44, false), rLamp2X, -66.0, Math.PI + 0.28, -0.26);

  return {
    group,
    cullZones: [
      { obj: openingZone, center: [0, 3, 46], radius: 34 },
      { obj: leftNearZone, center: [-48, 6, -38], radius: 92 },
      { obj: rightNearZone, center: [48, 6, -38], radius: 92 },
      { obj: endYZone, center: [-8, 16, -485], radius: 118 }
    ],
    update(time, sunProgress) {
      const duskWarmth = lerp(1.26, 0.74, sunProgress);
      const baseFlicker = 0.94 + Math.sin(time * 3.7) * 0.04 + Math.cos(time * 7.9) * 0.02;
      lampGlassMat.color.setRGB(1.0 * baseFlicker, 0.88 * baseFlicker, 0.58 * baseFlicker);

      for (let i = 0; i < animatedHalos.length; i++) {
        const h = animatedHalos[i];
        const f = 0.92 + Math.sin(time * 3.9 + h.phase) * 0.06;
        const sc = h.baseScale * f * lerp(1.15, 0.78, sunProgress);
        h.sprite.scale.set(sc, sc, 1);
        h.sprite.material.opacity = lerp(0.72, 0.38, sunProgress) * f;
      }
      for (let i = 0; i < animatedLights.length; i++) {
        const l = animatedLights[i];
        const f = 0.93 + Math.sin(time * 3.5 + l.phase) * 0.05;
        l.light.intensity = l.baseIntensity * f * duskWarmth;
      }
    }
  };
}
