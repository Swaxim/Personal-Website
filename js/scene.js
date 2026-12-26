import { createAtmosphereController } from "./atmosphere.js";
import { createCRTPass } from "./crt-shader.js";
import {
  buildDolomitesRange,
  buildFrozenLakeIce,
  buildInstancedForest,
  buildLakeBasinTerrain,
  buildLakeIslands,
  buildMedievalPathsAndLanterns,
  buildShorelineEnvironment,
  MOUNTAIN_PEAK_HEIGHT
} from "./terrain.js";
import {
  buildDetailedCabin,
  buildGeometricClouds,
  buildWatertightBoat,
  buildWoodenJetty,
  clamp01,
  lerp,
  mulberry32,
  smoothstep
} from "./world-assets.js";

/**
 * Soft circular radial texture for drifting snow, chimney smoke & oar splash mist.
 */
function createSoftDiscTexture(THREE, innerAlpha = 0.95) {
  const size = 64;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const ctx = c.getContext("2d");
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0.0, `rgba(255, 255, 255, ${innerAlpha})`);
  g.addColorStop(0.38, `rgba(246, 251, 255, ${innerAlpha * 0.56})`);
  g.addColorStop(1.0, "rgba(240, 249, 255, 0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Vibrant twilight-dusk -> golden sunrise sky dome with rich smooth multi-band fades
 * and sweeping crepuscular sunbeams behind the Dolomites.
 */
function buildSkyDome(THREE, sharedUniforms) {
  const uniforms = {
    uSkyZenith: sharedUniforms.uSkyZenith,
    uSkyMid: sharedUniforms.uSkyMid,
    uSkyHorizon: sharedUniforms.uSkyHorizon,
    uSunColor: sharedUniforms.uSunColor,
    uAlpenglow: sharedUniforms.uAlpenglow,
    uSunDir: sharedUniforms.uSunDir,
    uSunProgress: sharedUniforms.uSunProgress,
    uTime: sharedUniforms.uTime
  };

  const vertexShader = /* glsl */ `
    varying vec3 vWorldDir;
    void main() {
      vec4 wp = modelMatrix * vec4(position, 1.0);
      vWorldDir = normalize(position);
      gl_Position = projectionMatrix * viewMatrix * wp;
    }
  `;

  const fragmentShader = /* glsl */ `
    uniform vec3 uSkyZenith;
    uniform vec3 uSkyMid;
    uniform vec3 uSkyHorizon;
    uniform vec3 uSunColor;
    uniform vec3 uAlpenglow;
    uniform vec3 uSunDir;
    uniform float uSunProgress;
    uniform float uTime;

    varying vec3 vWorldDir;

    void main() {
      vec3 dir = normalize(vWorldDir);
      float h = clamp(dir.y, -0.18, 1.0);

      // Vibrant violet-to-yellow dusk -> sunrise gradient sky!
      // Lower band glows warm golden-yellow -> mid band transitions through soft rose-violet -> upper sky deepens to dusk violet-indigo
      vec3 col = mix(uSkyHorizon, mix(uSkyHorizon, uSkyMid, 0.55), smoothstep(-0.02, 0.14, h));
      col = mix(col, uSkyMid, smoothstep(0.11, 0.30, h));
      col = mix(col, uSkyZenith, smoothstep(0.26, 0.72, h));

      // Vibrant warm golden-yellow horizon ribbon hugging the mountain silhouette
      float belt = exp(-pow((h - 0.03) * 5.6, 2.0));
      col += mix(uSunColor, uAlpenglow, 0.35) * belt * mix(0.28, 0.42, uSunProgress);

      // Radiant golden solar atmosphere halo locked onto live rising sun direction
      vec3 sunDir = normalize(uSunDir);
      float sunDot = max(dot(dir, sunDir), 0.0);
      col += uAlpenglow * pow(sunDot, 3.0) * mix(0.24, 0.44, uSunProgress);
      col += uSunColor * pow(sunDot, 12.0) * mix(0.32, 0.62, uSunProgress);

      // Sweeping visible golden crepuscular sun-shine shafts fanning dramatically across the violet-gold sky!
      float ang = atan(dir.y - sunDir.y, dir.x - sunDir.x);
      float rayA = pow(sin(ang * 8.0 + uTime * 0.03) * 0.5 + 0.5, 3.2);
      float rayB = pow(sin(ang * 14.0 - uTime * 0.02 + 1.4) * 0.5 + 0.5, 4.2);
      float rayC = pow(sin(ang * 22.0 + uTime * 0.04 + 0.5) * 0.5 + 0.5, 6.0);
      float rayFade = smoothstep(-0.02, 0.24, -dir.z) * smoothstep(0.88, 0.06, h) * pow(sunDot, 1.35);
      col += mix(uAlpenglow, vec3(1.0, 0.94, 0.68), 0.72) * (rayA * 0.55 + rayB * 0.35 + rayC * 0.32) * rayFade * mix(0.24, 0.50, uSunProgress);

      gl_FragColor = vec4(col, 1.0);
    }
  `;

  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader,
    fragmentShader,
    side: THREE.BackSide,
    depthWrite: false
  });

  return { mesh: new THREE.Mesh(new THREE.SphereGeometry(3200, 44, 24), mat), uniforms };
}

/**
 * Radiant vibrant rising sun: blazing white-gold molten core, fiery coral-amber corona,
 * and rotating luminous solar rays ascending dramatically from behind the central Dolomite saddle.
 */
function buildRisingSun(THREE, sharedUniforms) {
  const group = new THREE.Group();
  const uniforms = {
    uTime: sharedUniforms.uTime,
    uSunProgress: sharedUniforms.uSunProgress,
    uSunColor: sharedUniforms.uSunColor,
    uAlpenglow: sharedUniforms.uAlpenglow,
    uClipY: sharedUniforms.uClipY
  };

  const vertexShader = /* glsl */ `
    varying vec2 vUv;
    varying vec3 vWorldPos;
    void main() {
      vUv = uv * 2.0 - 1.0;
      vec4 wp = modelMatrix * vec4(position, 1.0);
      vWorldPos = wp.xyz;
      gl_Position = projectionMatrix * viewMatrix * wp;
    }
  `;

  const fragmentShader = /* glsl */ `
    uniform float uTime;
    uniform float uSunProgress;
    uniform vec3 uSunColor;
    uniform vec3 uAlpenglow;
    uniform float uClipY;
    varying vec2 vUv;
    varying vec3 vWorldPos;

    void main() {
      if (vWorldPos.y < uClipY) discard;
      float d = length(vUv);

      // 1) Razor-sharp luminous white-gold solar disc standing out boldly against the golden sky
      float core = 1.0 - smoothstep(0.088, 0.095, d);
      // 2) Crisp fiery amber-coral outline rim hugging the disc edge so the circle silhouette POPS!
      float rimOutline = exp(-pow((d - 0.098) * 52.0, 2.0));
      float innerEdgeContrast = exp(-pow((d - 0.108) * 38.0, 2.0)) * 0.45;
      // 3) Atmospheric 22-deg luminous halo ring + pulsing concentric solar shine ring!
      float haloRing = exp(-pow((d - 0.195) * 28.0, 2.0)) * (0.52 + 0.10 * sin(uTime * 1.4));
      float outerRing = exp(-pow((d - 0.310) * 18.0, 2.0)) * 0.25;

      // 4) Soft inner & outer coronas + long dramatic shimmering golden sun-shine shafts & starburst needles!
      float innerCorona = exp(-d * 4.4) * mix(0.62, 1.05, uSunProgress);
      float outerCorona = exp(-d * 1.90) * mix(0.32, 0.58, uSunProgress);

      float ang = atan(vUv.y, vUv.x);
      float shineBroad  = pow(0.5 + 0.5 * cos(ang * 8.0 + uTime * 0.08), 5.0);
      float shineNeedle = pow(0.5 + 0.5 * cos(ang * 16.0 - uTime * 0.06 + 0.8), 10.0);
      float shineFine   = pow(0.5 + 0.5 * sin(ang * 24.0 + uTime * 0.05 + 1.5), 14.0);
      float rayEnvelope = smoothstep(0.98, 0.14, d) * smoothstep(0.07, 0.14, d);
      float sunShines = (shineBroad * 0.72 + shineNeedle * 0.85 + shineFine * 0.55) * rayEnvelope * mix(0.65, 1.25, uSunProgress);

      // Crisp 4-way & subtle diagonal diamond star-shine optical flares radiating far from the sun!
      float flareH = exp(-abs(vUv.y) * 42.0) * exp(-abs(vUv.x) * 1.85) * smoothstep(0.06, 0.11, d);
      float flareV = exp(-abs(vUv.x) * 46.0) * exp(-abs(vUv.y) * 2.40) * smoothstep(0.06, 0.11, d);
      vec2 diagUv = vec2(vUv.x + vUv.y, vUv.x - vUv.y) * 0.7071;
      float flareD = (exp(-abs(diagUv.y) * 48.0) * exp(-abs(diagUv.x) * 3.1)
                    + exp(-abs(diagUv.x) * 48.0) * exp(-abs(diagUv.y) * 3.1)) * smoothstep(0.07, 0.13, d) * 0.58;
      float starFlare = (flareH * 1.05 + flareV * 0.72 + flareD) * mix(0.55, 1.05, uSunProgress);

      vec3 colCore = vec3(2.35, 2.20, 1.66);
      vec3 colOutline = vec3(1.58, 0.58, 0.22);
      vec3 colContrast = vec3(0.72, 0.26, 0.28);
      vec3 colShine = vec3(1.55, 1.38, 0.86);
      vec3 colRing = mix(uSunColor, vec3(1.0, 0.95, 0.74), 0.60) * 1.42;
      vec3 colHalo = mix(uAlpenglow * 1.15, uSunColor * 1.20, 0.58);

      vec3 col = colHalo * (innerCorona + outerCorona)
               + colShine * sunShines
               + colRing * (haloRing + outerRing + starFlare)
               + colOutline * rimOutline * 1.28;
      col = mix(col, colContrast, innerEdgeContrast * (1.0 - core));
      col = mix(col, colCore, core);

      float alpha = clamp(
        core + rimOutline * 0.96 + innerEdgeContrast * 0.68 + haloRing * 0.68 + outerRing * 0.36
        + starFlare * 0.85 + sunShines * 0.72 + innerCorona * 0.78 + outerCorona * 0.42,
        0.0, 1.0
      );
      alpha *= smoothstep(1.0, 0.62, d);

      gl_FragColor = vec4(col, alpha);
    }
  `;

  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader,
    fragmentShader,
    transparent: true,
    depthWrite: false
  });

  // Expansive radiant sunrise billboard (1560x1560) so long golden sun-shines & god-rays stretch grandly across the sky!
  group.add(new THREE.Mesh(new THREE.PlaneGeometry(1560, 1560), mat));
  group.position.set(168.0, 205.0, -1520.0);
  return { group, uniforms };
}

/**
 * Expansive real-time reflective alpine lake:
 * - Perspective-correct planar mirror reflection of sky, Dolomites, clouds, pine forests, cabin & dock lantern
 * - Gentle 3D vertex wave swells
 * - Sky-harmonized glacial water depth color (twilight indigo-teal -> luminous turquoise-azure)
 * - Crisp animated horizontal reflection streaks + shimmering golden sun corridor
 * - Multi-layered V-wake ripples behind moving boat + live concentric splash rings where oars plunge in!
 */
function buildReflectiveLake(THREE, reflTexture, sharedUniforms, { mobile = false } = {}) {
  const uniforms = {
    uTime: sharedUniforms.uTime,
    uSunProgress: sharedUniforms.uSunProgress,
    uSunDir: sharedUniforms.uSunDir,
    uSunColor: sharedUniforms.uSunColor,
    uAlpenglow: sharedUniforms.uAlpenglow,
    uSkyHorizon: sharedUniforms.uSkyHorizon,
    uAmbientCool: sharedUniforms.uAmbientCool,
    uFogColor: sharedUniforms.uFogColor,
    uFogDensity: sharedUniforms.uFogDensity,
    uReflTex: { value: reflTexture },
    uReflMatrix: { value: new THREE.Matrix4() },
    uBoatPos: { value: new THREE.Vector2(2.65, 46.2) },
    uBoatDir: { value: new THREE.Vector2(0.0, -1.0) },
    uWakeIntensity: { value: 0.0 },
    uLeftOarPos: { value: new THREE.Vector2(0.0, 46.2) },
    uRightOarPos: { value: new THREE.Vector2(5.0, 46.2) },
    uOarSplash: { value: 0.0 }
  };

  const vertexShader = /* glsl */ `
    uniform float uTime;
    uniform mat4 uReflMatrix;
    varying vec3 vWorldPos;
    varying vec4 vReflPos;
    varying float vSwell;

    void main() {
      vec4 wp = modelMatrix * vec4(position, 1.0);
      // 4 non-aligned crossing alpine wind-wave swells for natural surface undulation
      float w1 = sin(dot(wp.xz, vec2( 0.14,  0.11)) + uTime * 1.10) * 0.055;
      float w2 = sin(dot(wp.xz, vec2(-0.09,  0.22)) - uTime * 0.92) * 0.042;
      float w3 = sin(dot(wp.xz, vec2( 0.28, -0.16)) + uTime * 1.45) * 0.024;
      float w4 = sin(dot(wp.xz, vec2(-0.24, -0.31)) - uTime * 1.72) * 0.016;
      float swell = w1 + w2 + w3 + w4;
      wp.y += swell;
      vSwell = swell;
      vWorldPos = wp.xyz;
      vReflPos = uReflMatrix * wp;
      gl_Position = projectionMatrix * viewMatrix * wp;
    }
  `;

  const fragmentShader = /* glsl */ `
    uniform float uTime;
    uniform float uSunProgress;
    uniform vec3 uSunDir;
    uniform vec3 uSunColor;
    uniform vec3 uAlpenglow;
    uniform vec3 uSkyHorizon;
    uniform vec3 uAmbientCool;
    uniform vec3 uFogColor;
    uniform float uFogDensity;
    uniform sampler2D uReflTex;
    uniform vec2 uBoatPos;
    uniform vec2 uBoatDir;
    uniform float uWakeIntensity;
    uniform vec2 uLeftOarPos;
    uniform vec2 uRightOarPos;
    uniform float uOarSplash;

    varying vec3 vWorldPos;
    varying vec4 vReflPos;
    varying float vSwell;

    // Realistic 5-octave multi-directional Gerstner-inspired wind-ripple normal gradient
    vec3 evalWaterNormal(vec2 p, float t, float distAtten) {
      vec2 grad = vec2(0.0);

      // Octave 1: Primary cross-lake wind swell
      vec2 d1 = vec2( 0.84,  0.54);
      float ph1 = dot(p, d1) * 0.42 + t * 1.15 + sin(p.y * 0.08) * 0.6;
      grad += d1 * cos(ph1) * 0.036;

      // Octave 2: Oblique crossing swell
      vec2 d2 = vec2(-0.62,  0.78);
      float ph2 = dot(p, d2) * 0.74 - t * 1.48 + cos(p.x * 0.09) * 0.5;
      grad += d2 * cos(ph2) * 0.032;

      // Octave 3: Mid-frequency chopping breeze ripples
      vec2 d3 = vec2( 0.36, -0.93);
      float ph3 = dot(p, d3) * 1.38 + t * 2.05;
      grad += d3 * cos(ph3) * 0.026;

      // Octave 4 & 5: Fine capillary ripples (smoothly attenuated with distance to stay silky & alias-free!)
      vec2 d4 = vec2(-0.91, -0.41);
      float ph4 = dot(p, d4) * 2.55 - t * 2.75;
      grad += d4 * cos(ph4) * 0.020 * distAtten;

      vec2 d5 = vec2( 0.52,  0.85);
      float ph5 = dot(p, d5) * 4.35 + t * 3.40;
      grad += d5 * cos(ph5) * 0.015 * distAtten;

      // Natural slow moving wind-gust patch variation across the lake surface
      float gust = 0.68 + 0.32 * sin(p.x * 0.035 + t * 0.25) * cos(p.y * 0.032 - t * 0.22);
      grad *= gust;

      return normalize(vec3(-grad.x, 1.0, -grad.y));
    }

    void main() {
      vec2 p = vWorldPos.xz;
      float camDist = length(cameraPosition - vWorldPos);
      vec3 V = normalize(cameraPosition - vWorldPos);
      float detailFade = smoothstep(320.0, 25.0, camDist);

      // Physically-inspired multi-octave wave normal & Schlick Fresnel
      vec3 waveN = evalWaterNormal(p, uTime, detailFade);
      float ndv = max(dot(waveN, V), 0.001);
      float fresnel = 0.08 + 0.92 * pow(1.0 - ndv, 4.0);

      // Deep alpine glacial water body harmonized with twilight violet-dusk -> golden sunrise!
      vec3 deepDusk = vec3(0.06, 0.11, 0.22);
      vec3 deepDawn = vec3(0.07, 0.20, 0.32);
      vec3 waterBase = mix(deepDusk, deepDawn, uSunProgress);
      waterBase = mix(waterBase, uAmbientCool * 0.48, 0.36);

      // Subtle translucent crest highlight where thin wave crests catch sky light
      float crest = smoothstep(0.02, 0.11, vSwell);
      waterBase += mix(uAmbientCool, uSkyHorizon, 0.35) * crest * 0.06;

      // Perspective-attenuated planar mirror reflection distorted organically by real wave slopes!
      vec2 reflUv = (vReflPos.xy / max(vReflPos.w, 0.0001)) * 0.5 + 0.5;
      float distortAmp = mix(0.014, 0.042, detailFade);
      vec2 waveDistort = vec2(waveN.x * distortAmp * 1.45, waveN.z * distortAmp * 0.95);
      vec3 reflCol = texture2D(uReflTex, clamp(reflUv + waveDistort, 0.003, 0.997)).rgb;

      float reflMix = clamp(0.32 + fresnel * 0.60, 0.32, 0.90);
      vec3 col = mix(waterBase, reflCol, reflMix);

      // Realistic dual-lobe sparkling sunlit water reflection corridor (broad sheen + crisp dancing wave glints!)
      vec3 L = normalize(uSunDir);
      vec3 R = reflect(-V, waveN);
      float rdl = max(dot(R, L), 0.0);
      float sunBroad = pow(rdl, 10.0);
      float sunMid   = pow(rdl, 48.0);
      float sunSparkle = pow(rdl, 180.0) * (0.65 + 0.35 * detailFade);
      col += uAlpenglow * sunBroad * mix(0.22, 0.44, uSunProgress);
      col += uSunColor * sunMid * mix(0.55, 1.35, uSunProgress);
      col += vec3(1.0, 0.97, 0.85) * sunSparkle * mix(0.85, 2.15, uSunProgress);

      // Multi-layered V-shaped wake foam ripples trailing behind the moving rowboat
      vec2 fDir = normalize(uBoatDir);
      vec2 rDir = vec2(-fDir.y, fDir.x);
      vec2 rel = p - uBoatPos;
      float behind = -dot(rel, fDir);
      float across = abs(dot(rel, rDir));

      if (behind > 0.3 && behind < 36.0 && uWakeIntensity > 0.01) {
        float spreadOut = behind * 0.36 + 0.65;
        float spreadIn  = behind * 0.19 + 0.34;
        float dOut = abs(across - spreadOut);
        float dIn  = abs(across - spreadIn);
        float ripOut = cos(dOut * 5.2 - uTime * 4.8) * 0.5 + 0.5;
        float ripIn  = cos(dIn * 6.0 - uTime * 5.4) * 0.5 + 0.5;
        float wakeOut = smoothstep(1.5, 0.12, dOut) * smoothstep(36.0, 1.4, behind) * smoothstep(0.3, 2.0, behind);
        float wakeIn  = smoothstep(1.0, 0.10, dIn)  * smoothstep(22.0, 1.2, behind) * smoothstep(0.3, 1.5, behind);
        float wakeAlpha = (wakeOut * (0.45 + 0.55 * ripOut) + wakeIn * (0.35 + 0.65 * ripIn) * 0.72) * uWakeIntensity * 0.48;
        vec3 foamCol = mix(vec3(0.84, 0.90, 0.96), uSkyHorizon * 1.12, 0.42);
        col = mix(col, foamCol, clamp(wakeAlpha, 0.0, 0.76));
      }

      // Live concentric circular splash ripples directly where both rowing oar blades dip into the water!
      if (uOarSplash > 0.01) {
        float dL = length(p - uLeftOarPos);
        float dR = length(p - uRightOarPos);
        float ringL = smoothstep(3.8, 0.2, dL) * (0.5 + 0.5 * cos(dL * 6.2 - uTime * 8.5)) * smoothstep(0.1, 0.5, dL);
        float ringR = smoothstep(3.8, 0.2, dR) * (0.5 + 0.5 * cos(dR * 6.2 - uTime * 8.5)) * smoothstep(0.1, 0.5, dR);
        float coreL = smoothstep(0.85, 0.1, dL) * 0.65;
        float coreR = smoothstep(0.85, 0.1, dR) * 0.65;
        float splashAlpha = clamp((ringL + ringR + coreL + coreR) * uOarSplash * 0.68, 0.0, 0.85);
        vec3 splashCol = mix(vec3(0.9, 0.95, 1.0), uSunColor * 1.1, 0.35);
        col = mix(col, splashCol, splashAlpha);
      }

      // Subtle cold-lake surface mist & horizon aerial perspective blend
      float fogF = clamp(1.0 - exp(-pow(camDist * uFogDensity * 1.02, 1.40)), 0.0, 0.84);
      vec3 lakeMistCol = mix(uFogColor, uSkyHorizon, 0.50);
      col = mix(col, lakeMistCol, fogF);

      gl_FragColor = vec4(col, 0.97);
    }
  `;

  const lakeSegs = mobile ? 64 : 120;
  const geo = new THREE.PlaneGeometry(760, 620, lakeSegs, lakeSegs);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader,
    fragmentShader,
    transparent: true
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(0, 0, -205);
  return { mesh, uniforms };
}

/**
 * Visible yet delicate alpine lake fog / drifting low-lying surface mist:
 * - Layered drifting horizontal FBM mist veils skimming low over the cold water surface
 * - 24 tall-feathered volumetric mist billows hovering along the choke-point exit, flanking both islands,
 *   and drifting across the frozen northern ice & foothills so real 3D lake fog reads clearly from water level!
 */
function buildLakeSurfaceMist(THREE, sharedUniforms, mistTex, { mobile = false } = {}) {
  const group = new THREE.Group();

  const mistMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: sharedUniforms.uTime,
      uFogColor: sharedUniforms.uFogColor,
      uSkyHorizon: sharedUniforms.uSkyHorizon,
      uSunColor: sharedUniforms.uSunColor,
      uSunProgress: sharedUniforms.uSunProgress,
      uClipY: sharedUniforms.uClipY
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vWorldPos;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uFogColor;
      uniform vec3 uSkyHorizon;
      uniform vec3 uSunColor;
      uniform float uSunProgress;
      uniform float uClipY;
      varying vec2 vUv;
      varying vec3 vWorldPos;

      float hash21(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }

      float noise2(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
          mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      void main() {
        if (vWorldPos.y < uClipY) discard;

        vec2 centered = (vUv - 0.5) * 2.0;
        float edgeMask = smoothstep(1.0, 0.14, length(centered));

        vec2 p = vWorldPos.xz * 0.020;
        float n1 = noise2(p + vec2(uTime * 0.032, -uTime * 0.014));
        float n2 = noise2(p * 2.15 + vec2(-uTime * 0.020, uTime * 0.024) + 4.3);
        float wisp = smoothstep(0.24, 0.78, n1 * 0.62 + n2 * 0.38);

        float camDist = length(cameraPosition - vWorldPos);
        float nearFade = smoothstep(14.0, 52.0, camDist);
        float farFade = smoothstep(580.0, 260.0, camDist);

        vec3 mistCol = mix(uFogColor, mix(uSkyHorizon, uSunColor, 0.35), 0.48);
        float alpha = edgeMask * wisp * nearFade * farFade * mix(0.32, 0.24, uSunProgress);
        gl_FragColor = vec4(mistCol, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide
  });

  // 8 gentle layered horizontal mist blankets skimming low above the cold water
  const sheets = [
    { x:    0, y: 0.9, z:  -48, w: 120, d:  85 },
    { x:  -12, y: 1.4, z: -105, w: 195, d: 125 },
    { x:  -62, y: 2.1, z: -175, w: 245, d: 145 },
    { x:   58, y: 1.9, z: -215, w: 265, d: 155 },
    { x:  -34, y: 2.6, z: -295, w: 320, d: 175 },
    { x:   18, y: 3.1, z: -365, w: 390, d: 185 },
    { x: -135, y: 2.4, z: -265, w: 240, d: 165 },
    { x:  145, y: 2.6, z: -325, w: 250, d: 165 }
  ];
  sheets.forEach((s, idx) => {
    const g = new THREE.PlaneGeometry(s.w, s.d);
    g.rotateX(-Math.PI / 2);
    const m = new THREE.Mesh(g, mistMat);
    m.position.set(s.x, s.y, s.z);
    m.rotation.y = (idx - 3.5) * 0.18;
    group.add(m);
  });

  // 24 volumetric soft mist billows with real vertical thickness (8-16 units tall) so lake fog reads unmistakably at y=6!
  const puffs = [];
  if (mistTex) {
    const puffSpecs = [
      // Choke-point exit & opening cove mist
      [-10, 2.2,  -45, 34,  9, 0.16], [ 14, 2.4,  -68, 38, 10, 0.15],
      [ -4, 2.6,  -95, 44, 11, 0.17], [-32, 2.8, -118, 46, 12, 0.18],
      // Wrapping softly around Left Island & western lake bays
      [-76, 3.0, -148, 52, 13, 0.19], [-24, 2.5, -158, 42, 10, 0.15],
      [-92, 3.2, -198, 56, 14, 0.20], [-56, 2.8, -222, 48, 12, 0.17],
      // Hugging the base & harbor bay of the 4x Cathedral Sanctuary Island
      [ 16, 2.7, -212, 46, 11, 0.16], [ 92, 3.4, -224, 58, 14, 0.19],
      [ 22, 2.9, -278, 50, 12, 0.17], [116, 3.6, -288, 62, 15, 0.20],
      // Cold frozen northern lake & outer bays mist (keeping central sightline to the Y-shaped mountain-foot road crystal clear!)
      [-118, 3.4, -298, 60, 14, 0.20], [-68, 3.0, -335, 54, 12, 0.17],
      [ -42, 2.5, -354, 46, 10, 0.13], [ 38, 2.8, -360, 52, 12, 0.16],
      [  86, 3.4, -368, 62, 14, 0.19], [-108, 3.6, -392, 66, 15, 0.20],
      [-124, 3.5, -422, 68, 15, 0.19], [ 112, 3.6, -424, 68, 15, 0.19],
      [  82, 3.6, -414, 62, 14, 0.18], [ 140, 3.8, -382, 66, 15, 0.20],
      [-152, 3.6, -355, 64, 15, 0.20], [-158, 3.8, -404, 72, 15, 0.19]
    ];
    const activePuffs = mobile ? puffSpecs.filter((_, idx) => idx % 2 === 0) : puffSpecs;
    activePuffs.forEach(([px, py, pz, sw, sh, baseOp], idx) => {
      const mat = new THREE.SpriteMaterial({
        map: mistTex,
        color: "#e6d8e4",
        transparent: true,
        opacity: baseOp,
        depthWrite: false
      });
      const sp = new THREE.Sprite(mat);
      sp.position.set(px, py, pz);
      sp.scale.set(sw, sh, 1);
      group.add(sp);
      puffs.push({ sprite: sp, baseX: px, baseY: py, baseOp, phase: idx * 0.87, speed: 0.25 + (idx % 5) * 0.08 });
    });
  }

  const mistTintCol = new THREE.Color();
  return {
    group,
    update(time, camPos, atmState) {
      mistTintCol.copy(atmState.fogColor).lerp(atmState.horizon, 0.42);
      for (let i = 0; i < puffs.length; i++) {
        const pf = puffs[i];
        pf.sprite.position.x = pf.baseX + Math.sin(time * 0.14 * pf.speed + pf.phase) * 9.5;
        pf.sprite.position.y = pf.baseY + Math.cos(time * 0.18 * pf.speed + pf.phase) * 0.45;
        const dist = pf.sprite.position.distanceTo(camPos);
        const nearFade = smoothstep(14.0, 48.0, dist);
        pf.sprite.material.color.copy(mistTintCol);
        pf.sprite.material.opacity = pf.baseOp * nearFade * lerp(1.12, 0.85, atmState.progress);
      }
    }
  };
}

/**
 * Minor multi-depth falling snow tinted dynamically by the live twilight-dusk -> sunrise sky.
 */
function buildFallingSnow(THREE, snowTex, count) {
  const rng = mulberry32(999);
  const positions = new Float32Array(count * 3);
  const speeds = new Float32Array(count);
  const phases = new Float32Array(count);
  const swayAmps = new Float32Array(count);

  const boxW = 54;
  const boxH = 28;
  const boxD = 48;

  for (let i = 0; i < count; i++) {
    positions[i * 3] = (rng() - 0.5) * boxW;
    positions[i * 3 + 1] = rng() * boxH;
    positions[i * 3 + 2] = (rng() - 0.5) * boxD;
    speeds[i] = 0.45 + rng() * 0.65;
    phases[i] = rng() * Math.PI * 2;
    swayAmps[i] = 0.25 + rng() * 0.55;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));

  const mat = new THREE.PointsMaterial({
    map: snowTex,
    color: new THREE.Color("#f2edf8"),
    size: 0.27,
    transparent: true,
    opacity: 0.58,
    depthWrite: false,
    sizeAttenuation: true
  });

  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;

  return {
    points,
    update(dt, time, cameraPos, atmState) {
      // Harmonize snowflake glint subtly with live sky dusk lavender -> sunrise gold
      mat.color.copy(atmState.horizon).lerp(new THREE.Color("#ffffff"), 0.64);

      const arr = geo.attributes.position.array;
      for (let i = 0; i < count; i++) {
        const ix = i * 3;
        let x = arr[ix];
        let y = arr[ix + 1];
        let z = arr[ix + 2];

        y -= speeds[i] * dt;
        x += Math.sin(time * 0.45 + phases[i]) * swayAmps[i] * dt;

        if (y < cameraPos.y - 9) y += boxH;
        if (y > cameraPos.y + boxH - 9) y -= boxH;
        while (x < cameraPos.x - boxW * 0.5) x += boxW;
        while (x > cameraPos.x + boxW * 0.5) x -= boxW;
        while (z < cameraPos.z - boxD * 0.78) z += boxD;
        while (z > cameraPos.z + boxD * 0.22) z -= boxD;

        arr[ix] = x;
        arr[ix + 1] = y;
        arr[ix + 2] = z;
      }
      geo.attributes.position.needsUpdate = true;
    }
  };
}

/**
 * Localized water splash mist droplets bursting softly right where both oar blades plunge into the lake.
 */
function buildOarSplashMist(THREE, mistTex, count = 24) {
  const sprites = [];
  for (let i = 0; i < count; i++) {
    const mat = new THREE.SpriteMaterial({
      map: mistTex,
      color: "#f4f6fa",
      transparent: true,
      opacity: 0,
      depthWrite: false
    });
    const sprite = new THREE.Sprite(mat);
    sprites.push({
      sprite,
      offset: i / count,
      side: i % 2 === 0 ? -1 : 1,
      jitterX: ((i * 37) % 11 - 5) * 0.08,
      jitterZ: ((i * 53) % 11 - 5) * 0.09
    });
  }

  return {
    sprites,
    update(time, leftOarWorld, rightOarWorld, splashIntensity, atmState) {
      for (let i = 0; i < sprites.length; i++) {
        const s = sprites[i];
        const anchor = s.side < 0 ? leftOarWorld : rightOarWorld;
        const life = (time * 1.25 + s.offset) % 1.0;
        s.sprite.position.set(
          anchor.x + s.jitterX * (1 + life * 2.2),
          0.05 + Math.sin(life * Math.PI) * 0.42 * splashIntensity,
          anchor.z + s.jitterZ * (1 + life * 2.2) + life * 0.85
        );
        const scale = lerp(0.16, 0.78, life);
        s.sprite.scale.set(scale, scale, 1);
        s.sprite.material.color.copy(atmState.horizon).lerp(new THREE.Color("#ffffff"), 0.65);
        s.sprite.material.opacity = Math.sin(life * Math.PI) * 0.42 * splashIntensity;
      }
    }
  };
}

/**
 * Initialize and manage the vast Dolomites / Alps CRT 3D scene.
 */
export async function initAlpineScene(canvas, timeline, { onReady, onError, onAtmosphere } = {}) {
  try {
    const THREE = await import("three");
    const isMobile = window.matchMedia("(max-width: 900px), (pointer: coarse)").matches;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: !isMobile,
      alpha: false,
      powerPreference: isMobile ? "default" : "high-performance"
    });
    // Cap DPR cleanly on phones (1.25x vs 3x native) so WebGL stays buttery smooth & battery-friendly!
    const dpr = Math.min(window.devicePixelRatio || 1, isMobile ? 1.25 : 2);
    renderer.setPixelRatio(dpr);
    renderer.setSize(window.innerWidth, window.innerHeight, false);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;

    const scene = new THREE.Scene();

    // Unified twilight-dusk -> vibrant sunrise atmosphere controller
    const atmosphere = createAtmosphereController(THREE);
    const { sharedUniforms } = atmosphere;
    scene.fog = new THREE.FogExp2(atmosphere.state.fogColor.getHex(), atmosphere.state.fogDensity);

    // Portrait-phone responsive FOV: widens smoothly up to 66deg on tall phone screens so hut, dock, boat & islands never crop!
    const computeResponsiveFov = (w, h) => {
      const aspect = w / Math.max(1, h);
      return aspect < 1.0 ? lerp(66, 48, clamp01((aspect - 0.45) / 0.55)) : 48;
    };

    const camera = new THREE.PerspectiveCamera(
      computeResponsiveFov(window.innerWidth, window.innerHeight),
      window.innerWidth / window.innerHeight,
      0.25,
      4200
    );
    const reflCamera = camera.clone();
    const waterClipPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0.08);
    const reflScale = isMobile ? 0.28 : 0.54;

    const renderW = Math.floor(window.innerWidth * dpr);
    const renderH = Math.floor(window.innerHeight * dpr);

    const reflectionTarget = new THREE.WebGLRenderTarget(
      Math.max(256, Math.floor(renderW * reflScale)),
      Math.max(180, Math.floor(renderH * reflScale)),
      {
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        format: THREE.RGBAFormat,
        type: THREE.UnsignedByteType,
        samples: 0
      }
    );

    const isWebGL2 = renderer.capabilities.isWebGL2;
    const crtPass = createCRTPass(THREE, renderW, renderH, { mobile: isMobile, isWebGL2 });

    // Dynamic lights synced 100% with the live sky palette every frame
    const hemiLight = new THREE.HemisphereLight(atmosphere.state.mid, atmosphere.state.groundFill, 1.1);
    scene.add(hemiLight);

    const sunLight = new THREE.DirectionalLight(atmosphere.state.sunColor, 1.5);
    sunLight.position.set(120, 80, -300);
    scene.add(sunLight);

    // Subtle grazing warm key light from right-east to sculpt cabin, jetty, boat & pine facets
    const grazeLight = new THREE.DirectionalLight(atmosphere.state.alpenglow, 0.72);
    grazeLight.position.set(180, 90, 40);
    scene.add(grazeLight);

    const fillLight = new THREE.DirectionalLight(atmosphere.state.ambientCool, 0.55);
    fillLight.position.set(-140, 65, 110);
    scene.add(fillLight);

    const softDiscTex = createSoftDiscTexture(THREE, 0.92);

    // Sky dome + Vibrant rising sun + Sky-harmonized geometric clouds
    const sky = buildSkyDome(THREE, sharedUniforms);
    scene.add(sky.mesh);

    const risingSun = buildRisingSun(THREE, sharedUniforms);
    scene.add(risingSun.group);

    const clouds = buildGeometricClouds(THREE, sharedUniforms);
    scene.add(clouds.group);

    // Vast lake basin terrain (8 spatial chunks + cullable headlands) + 2 islands + frozen ice + Dolomites
    const basin = buildLakeBasinTerrain(THREE, sharedUniforms, { mobile: isMobile });
    scene.add(basin.group);
    const islands = buildLakeIslands(THREE, sharedUniforms);
    scene.add(islands.group);
    const frozenIce = buildFrozenLakeIce(THREE, sharedUniforms, { mobile: isMobile });
    scene.add(frozenIce.group);
    scene.add(buildDolomitesRange(THREE, sharedUniforms, { mobile: isMobile }));

    // Detailed shoreline bluffs, snow-draped cove boulders & translucent shallow ice shelves
    scene.add(buildShorelineEnvironment(THREE));

    // Medieval cobblestone trails, arrow signposts & glowing wrought-iron roadside hanging lamps (incl. Center Mountain foot!)
    const medievalPaths = buildMedievalPathsAndLanterns(THREE, softDiscTex);
    scene.add(medievalPaths.group);

    // Dense GPU-instanced alpine pine forests (mobile-scaled snow-draped 4-variant winter trees)
    scene.add(buildInstancedForest(THREE, { mobile: isMobile }));

    // Expansive real-time reflective alpine lake + atmospheric drifting alpine lake fog & volumetric mist
    const lake = buildReflectiveLake(THREE, reflectionTarget.texture, sharedUniforms, { mobile: isMobile });
    scene.add(lake.mesh);

    const lakeMist = buildLakeSurfaceMist(THREE, sharedUniforms, softDiscTex, { mobile: isMobile });
    scene.add(lakeMist.group);

    // Closer Red Hut (Cabin) nestled warmly on the foreground snowy bank
    const cabin = buildDetailedCabin(THREE, softDiscTex);
    cabin.group.position.set(-5.0, 0.58, 54.2);
    cabin.group.rotation.y = 0.28;
    scene.add(cabin.group);

    // Weathered wooden jetty/pier solidly anchored into the snowy bank across its full width
    const jetty = buildWoodenJetty(THREE);
    jetty.group.position.set(-1.6, 0.0, 52.4);
    scene.add(jetty.group);

    // Green Rowboat moored cleanly right of center beside the jetty (exact blueprint positions!)
    const boat = buildWatertightBoat(THREE);
    boat.group.position.set(2.1, 0.05, 47.6);
    boat.group.rotation.y = 0.18;
    scene.add(boat.group);

    // Slack mooring rope tying the jetty bollard to the rowboat bow eye (unties & fades on launch)
    const ropeMat = new THREE.LineBasicMaterial({
      color: new THREE.Color("#d4ba8b"),
      transparent: true,
      opacity: 0.92
    });
    const bollardWorld = jetty.bollardLocalPos.clone().add(jetty.group.position);
    const ropeGeo = new THREE.BufferGeometry().setFromPoints([
      bollardWorld,
      new THREE.Vector3(0.50, 0.62, 44.86),
      new THREE.Vector3(1.68, 0.72, 45.32)
    ]);
    const mooringRope = new THREE.Line(ropeGeo, ropeMat);
    scene.add(mooringRope);

    // Localized oar-blade splash mist + gentle falling snow
    const oarMist = buildOarSplashMist(THREE, softDiscTex, isMobile ? 16 : 26);
    oarMist.sprites.forEach((s) => scene.add(s.sprite));

    const snow = buildFallingSnow(THREE, softDiscTex, isMobile ? 180 : 320);
    scene.add(snow.points);

    // Earlier, natural sweeping Centripetal S-shaped Boat Path: begins drifting smoothly into each island's lane well ahead of time (never abrupt!), then glides past its side!
    const boatCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(  2.1, 0.05,   47.6), // Moored beside opening wooden jetty
      new THREE.Vector3(  0.6, 0.05,   -8.0), // Gliding cleanly out of narrowed opening cove
      new THREE.Vector3( -6.5, 0.05,  -72.0), // Early gentle leftward drift right as cove widens
      new THREE.Vector3(-19.5, 0.05, -104.0), // Earlier relaxed alignment ahead of Left Island (-44, -138)
      new THREE.Vector3(-13.0, 0.05, -138.0), // Gliding naturally past Left Island's right side & already starting smooth drift right
      new THREE.Vector3(  9.5, 0.05, -172.0), // Earlier relaxed alignment well ahead of 4x Bell Tower Island (+50, -244)
      new THREE.Vector3( -4.8, 0.05, -214.0), // Passing gently along the left side right beside the Bell Tower harbor pier
      new THREE.Vector3( -8.2, 0.05, -264.0), // Clearing western sanctuary cliffs cleanly
      new THREE.Vector3( -8.0, 0.05, -326.0)  // Centered finale facing frozen ice, fishing camp & rocky Y-path
    ], false, "centripetal");

    // Matching earlier, effortless Centripetal S-shaped Camera Path: moves ahead of each island earlier & further back so it feels completely natural rather than forced!
    const camPosCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(  0.0, 5.8,   73.5),  // Opening shot right behind hut, paths, log pile, dock & boat
      new THREE.Vector3(  1.0, 6.0,    8.0),  // Low intimate glide through narrowed opening inlet
      new THREE.Vector3( -4.0, 6.2,  -52.0),  // Early smooth drift left out of the choke point
      new THREE.Vector3(-22.0, 6.3,  -84.0),  // Earlier natural approach in front of Left Island (54 units ahead)
      new THREE.Vector3(-14.0, 6.3, -120.0),  // Smoothly slipping past Left Island's right side & drifting right early
      new THREE.Vector3( 14.0, 6.2, -154.0),  // Earlier natural approach well in front of 4x Cathedral Bell Tower Island
      new THREE.Vector3( -3.8, 6.2, -196.0),  // Gently gliding past the Bell Tower Island's left harbor pier side
      new THREE.Vector3( -8.2, 6.1, -248.0),  // Smooth glide along western sanctuary cliffs
      new THREE.Vector3( -8.0, 6.0, -304.0)   // Centered finale facing frozen ice, fishing camp, rocky Y-path & Center Mountain
    ], false, "centripetal");

    // Preallocated frustum-culling structures (zero per-frame GC allocations -> off-screen landmarks, lights & clouds are never rendered!)
    const frustum = new THREE.Frustum();
    const projScreenMatrix = new THREE.Matrix4();
    const tmpSphere = new THREE.Sphere();
    const cullTargets = [
      { obj: cabin.group, x: -5.0, y: 3.0, z: 54.2, r: 16.0 },
      { obj: jetty.group, x: -1.6, y: 1.5, z: 48.0, r: 12.0 },
      { obj: basin.hutShoreLand, x: 0.0, y: 1.5, z: 53.0, r: 28.0 },
      { obj: basin.leftHeadland, x: -16.5, y: 3.0, z: 19.0, r: 34.0 },
      { obj: basin.rightHeadland, x: 17.5, y: 3.0, z: 20.0, r: 34.0 },
      { obj: islands.island1, x: -44.0, y: 12.0, z: -138.0, r: 38.0 },
      { obj: islands.island2, x: 50.0, y: 22.0, z: -244.0, r: 88.0 },
      { obj: frozenIce.group, x: 0.0, y: 4.0, z: -345.0, r: 320.0 },
      ...medievalPaths.cullZones.map((z) => ({
        obj: z.obj,
        x: z.center[0],
        y: z.center[1],
        z: z.center[2],
        r: z.radius
      }))
    ];

    const applyFrustumCulling = (activeCam) => {
      activeCam.updateMatrixWorld();
      projScreenMatrix.multiplyMatrices(activeCam.projectionMatrix, activeCam.matrixWorldInverse);
      frustum.setFromProjectionMatrix(projScreenMatrix);

      for (let i = 0; i < cullTargets.length; i++) {
        const ct = cullTargets[i];
        tmpSphere.center.set(ct.x, ct.y, ct.z);
        tmpSphere.radius = ct.r;
        ct.obj.visible = frustum.intersectsSphere(tmpSphere);
      }
      if (clouds.items) {
        for (let i = 0; i < clouds.items.length; i++) {
          const cl = clouds.items[i];
          tmpSphere.center.set(cl.obj.position.x, cl.baseY, cl.baseZ);
          tmpSphere.radius = cl.radius;
          cl.obj.visible = frustum.intersectsSphere(tmpSphere);
        }
      }
    };

    const lookBasePos = new THREE.Vector3();
    const boatPos = new THREE.Vector3();
    const boatAhead = new THREE.Vector3();
    const boatDir2D = new THREE.Vector2(0, -1);
    const leftBladeWorld = new THREE.Vector3();
    const rightBladeWorld = new THREE.Vector3();
    const camTarget = new THREE.Vector3();
    const camPos = new THREE.Vector3();
    const reflMatrix = new THREE.Matrix4();
    const mouseTarget = new THREE.Vector2(0, 0);
    const mouseSmooth = new THREE.Vector2(0, 0);

    let scrollProgress = 0;
    let prevTravelT = 0;
    let wakeIntensity = 0;
    let oarPhase = 0;
    let oarEnergy = 0;
    let oarSplashSmooth = 0;
    let crtTargetEnabled = 1.0;
    let crtCurrentEnabled = 1.0;
    let rafId = null;
    let disposed = false;
    let contextLost = false;
    let frameIndex = 0;
    let lastTime = performance.now();
    let elapsed = 0;

    const handlePointerMove = (e) => {
      if (isMobile || reducedMotion) return;
      mouseTarget.x = (e.clientX / window.innerWidth) * 2 - 1;
      mouseTarget.y = (e.clientY / window.innerHeight) * 2 - 1;
    };

    const handleResize = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      const mobileNow = window.matchMedia("(max-width: 900px), (pointer: coarse)").matches;
      const nextDpr = Math.min(window.devicePixelRatio || 1, mobileNow ? 1.25 : 2);
      const nextScale = mobileNow ? 0.28 : 0.54;
      camera.fov = computeResponsiveFov(w, h);
      camera.aspect = w / Math.max(1, h);
      camera.updateProjectionMatrix();
      reflCamera.fov = camera.fov;
      reflCamera.aspect = camera.aspect;
      reflCamera.updateProjectionMatrix();
      renderer.setPixelRatio(nextDpr);
      renderer.setSize(w, h, false);
      crtPass.setSize(Math.floor(w * nextDpr), Math.floor(h * nextDpr));
      reflectionTarget.setSize(
        Math.max(192, Math.floor(w * nextDpr * nextScale)),
        Math.max(144, Math.floor(h * nextDpr * nextScale))
      );
    };

    const handleContextLost = (e) => {
      e.preventDefault();
      contextLost = true;
      onError?.(new Error("WebGL context lost"));
    };

    const handleVisibilityChange = () => {
      if (!document.hidden) lastTime = performance.now();
    };

    window.addEventListener("pointermove", handlePointerMove, { passive: true });
    window.addEventListener("resize", handleResize);
    canvas.addEventListener("webglcontextlost", handleContextLost, false);
    document.addEventListener("visibilitychange", handleVisibilityChange);

    const renderFrame = (dt) => {
      elapsed += dt;

      // Update unified twilight-dusk -> vibrant sunrise atmosphere across EVERY shader & light
      const atm = atmosphere.update(scrollProgress, elapsed);
      onAtmosphere?.(atm);

      scene.fog.color.copy(atm.fogColor);
      scene.fog.density = atm.fogDensity;

      hemiLight.color.copy(atm.mid).lerp(atm.zenith, 0.35);
      hemiLight.groundColor.copy(atm.groundFill);
      hemiLight.intensity = atm.hemiIntensity;

      sunLight.color.copy(atm.sunColor);
      sunLight.intensity = atm.sunIntensity;
      sunLight.position.copy(atm.sunDir).multiplyScalar(520);

      grazeLight.color.copy(atm.alpenglow);
      grazeLight.intensity = lerp(0.58, 1.02, atm.progress);

      fillLight.color.copy(atm.ambientCool);
      fillLight.intensity = lerp(0.55, 0.72, atm.progress);

      crtCurrentEnabled = lerp(crtCurrentEnabled, crtTargetEnabled, Math.min(1, dt * 8));
      crtPass.uniforms.uEnabled.value = crtCurrentEnabled;
      crtPass.uniforms.uTime.value = elapsed;

      mouseSmooth.x = lerp(mouseSmooth.x, mouseTarget.x, Math.min(1, dt * 3.5));
      mouseSmooth.y = lerp(mouseSmooth.y, mouseTarget.y, Math.min(1, dt * 3.5));

      const travelT = smoothstep(timeline.movementStart, timeline.movementEnd, scrollProgress);
      // Camera stays low at water level for the entire journey — after clearly presenting the frozen ice & Y-shaped mountain-foot path,
      // it tilts smoothly upward (lookUpT: 0.75 -> 1.00) to crown the finale with the towering peaks & 75%-revealed rising sun!
      const lookUpT = smoothstep(0.75, 1.00, scrollProgress);

      // Scroll-distance-driven calm rowing stroke (fixed dt bug! Strictly capped <= ~0.4 serene strokes/sec even on rapid flings!)
      const deltaTravel = travelT - prevTravelT;
      const signedVel = deltaTravel / Math.max(dt, 0.001);
      prevTravelT = travelT;
      const speedAbs = Math.abs(signedVel);

      const isOnOpenWater = smoothstep(0.015, 0.075, travelT) * (1.0 - smoothstep(0.95, 1.0, travelT));
      const targetEnergy = clamp01(speedAbs * 3.8) * isOnOpenWater;
      oarEnergy = lerp(oarEnergy, targetEnergy, Math.min(1, dt * (targetEnergy > oarEnergy ? 5.5 : 2.4)));

      if (Math.abs(deltaTravel) > 0.00004) {
        // ~2.6 gentle full rowing strokes across the entire lake, speed-capped so oars NEVER swing wildly!
        const rawStep = deltaTravel * 16.5;
        const maxStep = dt * 2.5;
        oarPhase += Math.max(-maxStep, Math.min(maxStep, rawStep));
      } else if (oarEnergy > 0.02) {
        // Coast smoothly to a natural poised recovery finish (cos ≈ 0, blade lifted gently above water)
        const targetRestPhase = Math.round((oarPhase + Math.PI * 0.5) / (Math.PI * 2)) * (Math.PI * 2) - Math.PI * 0.5;
        oarPhase = lerp(oarPhase, targetRestPhase, Math.min(1, dt * 2.8));
      }

      const desiredWake = clamp01(speedAbs * 4.5 + oarEnergy * 0.38 + (isOnOpenWater > 0.1 ? 0.14 : 0.0));
      wakeIntensity = lerp(wakeIntensity, desiredWake, Math.min(1, dt * 4.2));

      // Boat position & smooth natural heading along lake spline
      boatCurve.getPointAt(travelT, boatPos);
      boatCurve.getPointAt(Math.min(1, travelT + 0.014), boatAhead);
      const dirX = boatAhead.x - boatPos.x;
      const dirZ = boatAhead.z - boatPos.z;
      const dirLen = Math.max(0.0001, Math.hypot(dirX, dirZ));
      boatDir2D.set(dirX / dirLen, dirZ / dirLen);

      // Gentle buoy bobbing + slight realistic forward surge/pitch during each rowing pull stroke
      const pullForce = Math.max(0, Math.sin(oarPhase)) * oarEnergy;
      const bob = reducedMotion ? 0 : Math.sin(elapsed * 1.45) * 0.055;
      const roll = reducedMotion ? 0 : Math.sin(elapsed * 1.05 + 0.6) * 0.028;
      const pitch = (reducedMotion ? 0 : Math.cos(elapsed * 1.2) * 0.016) + pullForce * 0.024;

      boat.group.position.set(boatPos.x, boatPos.y + bob, boatPos.z);

      const travelHeading = Math.atan2(-dirX, -dirZ);
      boat.group.rotation.y = lerp(0.18, travelHeading, smoothstep(0.0, 0.12, travelT));
      boat.group.rotation.z = roll;
      boat.group.rotation.x = pitch;

      // Untie & fade mooring rope cleanly once the boat pulls away from the wooden jetty
      ropeMat.opacity = (1.0 - smoothstep(0.0, 0.032, travelT)) * 0.92;
      mooringRope.visible = ropeMat.opacity > 0.02;

      // ---- Calm Graceful 3D Elliptical Rowing Stroke (gentle ~34deg sweep + smooth water dip!) ----
      const deployT = smoothstep(0.0, 0.065, travelT); // 0 = tucked neatly beside jetty, 1 = deployed in open lake
      const strokeSweep = Math.cos(oarPhase) * 0.30 * Math.max(oarEnergy, 0.12);
      const inWaterSignal = Math.sin(oarPhase); // > 0 on power pull stroke, < 0 on lifted recovery
      const activeDip = lerp(0.14, 0.42, smoothstep(-0.18, 0.36, inWaterSignal));
      const poisedDip = 0.14; // Resting gently clear above water when paused mid-lake
      const deployedDip = lerp(poisedDip, activeDip, oarEnergy);
      const featherAngle = lerp(0.0, 0.85, smoothstep(0.12, -0.35, inWaterSignal)) * oarEnergy;

      // Moored tucked pose keeps left oar completely clear of the wooden jetty pilings
      const finalSweep = lerp(-1.12, strokeSweep, deployT);
      const finalDip = lerp(0.08, deployedDip, deployT);

      // Symmetric yaw (+forward toward bow on both sides) & symmetric downward plunge into water!
      boat.leftOar.yawPivot.rotation.y = -finalSweep;
      boat.leftOar.pitchPivot.rotation.z = finalDip;
      boat.leftOar.featherPivot.rotation.x = featherAngle;

      boat.rightOar.yawPivot.rotation.y = finalSweep;
      boat.rightOar.pitchPivot.rotation.z = -finalDip;
      boat.rightOar.featherPivot.rotation.x = -featherAngle;

      boat.group.updateMatrixWorld(true);
      boat.leftOar.bladeTip.getWorldPosition(leftBladeWorld);
      boat.rightOar.bladeTip.getWorldPosition(rightBladeWorld);

      // Trigger splash ripples & mist whenever oar blades genuinely plunge below the lake surface!
      const bladeSubmersion = clamp01((-Math.min(leftBladeWorld.y, rightBladeWorld.y) + 0.04) * 3.8);
      const targetSplash = bladeSubmersion * oarEnergy * deployT;
      oarSplashSmooth = lerp(oarSplashSmooth, targetSplash, Math.min(1, dt * (targetSplash > oarSplashSmooth ? 12.0 : 3.2)));

      // ---- Grounded Water-Level Finale: NO vertical lift! Camera stays low (y≈6) and smoothly finishes looking UP at the towering mountains & half-eclipsed sun! ----
      camPosCurve.getPointAt(travelT, camPos);
      camPos.x += mouseSmooth.x * 0.75;
      camPos.y -= mouseSmooth.y * 0.35;

      // Keep the Center Mountain centered the ENTIRE journey (NO artificial panning to islands!) —
      // instead, our S-shaped dolly position glides directly in front of each island so it fills the screen briefly,
      // then sweeps cleanly around its side while keeping the snow mountain majestically centered ahead!
      const horizonT = smoothstep(0.0, 0.90, travelT);
      lookBasePos.set(
        lerp(0.0, -10.0, horizonT) + mouseSmooth.x * 1.1,
        lerp(56.0, 48.0, horizonT) - mouseSmooth.y * 0.45,
        lerp(-520.0, -760.0, horizonT)
      );

      camTarget.copy(lookBasePos);
      camTarget.y = lerp(lookBasePos.y, 302.0, lookUpT);
      camTarget.x = lerp(lookBasePos.x, 26.0, lookUpT);
      camTarget.z = lerp(lookBasePos.z, -760.0, lookUpT);

      camera.position.copy(camPos);
      camera.lookAt(camTarget);
      camera.rotation.z += Math.sin(travelT * Math.PI * 2.0) * 0.006 * (1.0 - lookUpT);

      // Rising Sun climbs to (128, 990, -1520) -> from water-level cam (-8, 6, -304), its ray crosses z=-760 at (43.5, 375)
      // putting only the bottom ~25% behind the sunlit mountain shoulder (y≈356) and 75% blazing proudly above the ridge!
      const sunY = lerp(260.0, 990.0, smoothstep(0.0, 1.0, atm.progress));
      const sunX = lerp(176.0, 128.0, atm.progress);
      risingSun.group.position.set(sunX, sunY, -1520.0);
      risingSun.group.lookAt(camera.position);

      // Update animated world systems (skip off-screen opening cabin/jetty animations when far past opening cove!)
      if (camPos.z > 24.0) {
        cabin.update(elapsed, atm.progress);
        jetty.update(elapsed, atm.progress);
      }
      if (camPos.z > -300.0 && camPos.z < 55.0) {
        islands.update(elapsed, atm.progress);
      }
      if (camPos.z < -80.0) {
        frozenIce.update(elapsed, atm.progress);
      }
      medievalPaths.update(elapsed, atm.progress);
      lakeMist.update(elapsed, camPos, atm);
      boat.updateLantern(elapsed, atm.progress);
      clouds.update(elapsed);
      oarMist.update(elapsed, leftBladeWorld, rightBladeWorld, oarSplashSmooth, atm);
      if (!reducedMotion) {
        snow.update(dt, elapsed, camPos, atm);
      }

      // ---- Planar Real-Time Lake Reflection Pass (skip completely when camera pitches up past horizon & lake is off-screen!) ----
      const camPitch = Math.atan2(camTarget.y - camPos.y, Math.max(1, Math.hypot(camTarget.x - camPos.x, camTarget.z - camPos.z)));
      const halfVRad = (camera.fov * Math.PI) / 360.0;
      const lakeVisible = (camPitch - halfVRad) < 0.03;
      lake.mesh.visible = lakeVisible;
      const shouldUpdateRefl = lakeVisible && (!isMobile || (frameIndex % 2 === 0));
      frameIndex++;
      if (shouldUpdateRefl) {
        reflCamera.fov = camera.fov;
        reflCamera.aspect = camera.aspect;
        reflCamera.position.set(camPos.x, -camPos.y, camPos.z);
        reflCamera.up.set(0, 1, 0);
        reflCamera.lookAt(camTarget.x, -camTarget.y, camTarget.z);
        reflCamera.updateMatrixWorld();
        reflCamera.updateProjectionMatrix();

        reflMatrix.multiplyMatrices(reflCamera.projectionMatrix, reflCamera.matrixWorldInverse);
        lake.uniforms.uReflMatrix.value.copy(reflMatrix);

        applyFrustumCulling(reflCamera);
        lake.mesh.visible = false;
        lakeMist.group.visible = false;
        snow.points.visible = false;
        sharedUniforms.uClipY.value = -0.05;
        renderer.clippingPlanes = [waterClipPlane];
        renderer.setRenderTarget(reflectionTarget);
        renderer.render(scene, reflCamera);
        renderer.setRenderTarget(null);
        renderer.clippingPlanes = [];
        sharedUniforms.uClipY.value = -9999.0;
        lake.mesh.visible = true;
        lakeMist.group.visible = true;
        snow.points.visible = true;
      }
      // Hide lake surface mist too when looking high up above the horizon
      lakeMist.group.visible = lakeVisible;
      lake.uniforms.uBoatPos.value.set(boatPos.x, boatPos.z);
      lake.uniforms.uBoatDir.value.copy(boatDir2D);
      lake.uniforms.uWakeIntensity.value = wakeIntensity;
      lake.uniforms.uLeftOarPos.value.set(leftBladeWorld.x, leftBladeWorld.z);
      lake.uniforms.uRightOarPos.value.set(rightBladeWorld.x, rightBladeWorld.z);
      lake.uniforms.uOarSplash.value = oarSplashSmooth;

      // ---- Final Scene + Crisp Anti-Aliased CRT Shader Pass (frustum-culled strictly to main camera!) ----
      applyFrustumCulling(camera);
      crtPass.render(renderer, scene, camera);
    };

    const animate = (now) => {
      if (disposed || contextLost) return;
      rafId = requestAnimationFrame(animate);
      if (document.hidden) return; // Pause rendering when phone/browser tab is backgrounded
      const dt = Math.min((now - lastTime) / 1000, 0.05);
      lastTime = now;
      renderFrame(dt);
    };

    renderFrame(0.016);
    onReady?.();
    rafId = requestAnimationFrame(animate);

    return {
      setProgress(p) {
        scrollProgress = clamp01(p);
      },
      setCrtEnabled(enabled) {
        crtTargetEnabled = enabled ? 1.0 : 0.0;
      },
      dispose() {
        disposed = true;
        if (rafId) cancelAnimationFrame(rafId);
        window.removeEventListener("pointermove", handlePointerMove);
        window.removeEventListener("resize", handleResize);
        canvas.removeEventListener("webglcontextlost", handleContextLost);
        document.removeEventListener("visibilitychange", handleVisibilityChange);
        reflectionTarget.dispose();
        crtPass.dispose();
        renderer.dispose();
      }
    };
  } catch (err) {
    onError?.(err);
    return null;
  }
}
