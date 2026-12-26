/**
 * Unified twilight-dusk -> vibrant golden sunrise atmosphere system.
 * Drives sky, rising sun, directional/hemisphere lights, aerial fog, geometric clouds,
 * lake water reflections, custom sculpted Dolomites rock/snow shader, and HUD glass tint
 * from ONE synchronized color curve so every object shares harmonious lighting at every scroll moment.
 */

function clamp01(v) {
  return Math.max(0, Math.min(1, v));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function smoothstep(e0, e1, x) {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}

/**
 * Evaluate multi-stop vibrant dusk -> dawn -> radiant golden sunrise colors.
 * t = 0.0 (serene twilight-dusk first light)
 * t = 0.5 (vivid pastel coral / rose-lavender dawn)
 * t = 1.0 (radiant amber-gold sunrise & luminous azure sky)
 */
export function createAtmosphereController(THREE) {
  const stops = {
    // Vibrant Alpine Dusk -> Sunrise Gradient: rich violet-indigo zenith -> luminous orchid-violet -> golden-yellow horizon!
    zenith0: new THREE.Color("#4a4286"),
    zenith1: new THREE.Color("#5462a6"),
    zenith2: new THREE.Color("#4f74b8"),

    // Rich slightly-violet dusk mid-sky melting smoothly into warm rose-apricot
    mid0: new THREE.Color("#966da8"),
    mid1: new THREE.Color("#c68ca8"),
    mid2: new THREE.Color("#e6a89c"),

    // Vibrant warm golden-yellow horizon creating a crisp violet -> yellow sky gradient!
    hor0: new THREE.Color("#f5c47a"),
    hor1: new THREE.Color("#ffd076"),
    hor2: new THREE.Color("#ffe178"),

    // Radiant sunlit golden-yellow direct solar light
    sun0: new THREE.Color("#ffe08e"),
    sun1: new THREE.Color("#ffe794"),
    sun2: new THREE.Color("#fff3a8"),

    // Luminous violet-rose dusk -> golden-amber sunrise alpenglow kissing snow ridges
    alpen0: new THREE.Color("#ee989c"),
    alpen1: new THREE.Color("#ffad82"),
    alpen2: new THREE.Color("#ffd078"),

    // Harmonized bright twilight-violet -> glacier-blue shadow ambient fill
    ambCool0: new THREE.Color("#6a6c9e"),
    ambCool1: new THREE.Color("#7a88b4"),
    ambCool2: new THREE.Color("#829fc2"),

    // Crisp lifted snow/lake bounce fill
    ground0: new THREE.Color("#697b96"),
    ground1: new THREE.Color("#7d95ad"),
    ground2: new THREE.Color("#8eaec2"),

    // Atmospheric violet-rose dusk mist -> glowing pale golden morning haze
    fog0: new THREE.Color("#c6a4bd"),
    fog1: new THREE.Color("#e4beaa"),
    fog2: new THREE.Color("#f5d7a4")
  };

  const state = {
    zenith: new THREE.Color(),
    mid: new THREE.Color(),
    horizon: new THREE.Color(),
    sunColor: new THREE.Color(),
    alpenglow: new THREE.Color(),
    ambientCool: new THREE.Color(),
    groundFill: new THREE.Color(),
    fogColor: new THREE.Color(),
    sunDir: new THREE.Vector3(0.16, 0.14, -0.97).normalize(),
    sunIntensity: 1.45,
    hemiIntensity: 1.05,
    fogDensity: 0.00145,
    progress: 0
  };

  const triBlend = (out, c0, c1, c2, t) => {
    if (t < 0.5) {
      out.copy(c0).lerp(c1, smoothstep(0.0, 0.5, t));
    } else {
      out.copy(c1).lerp(c2, smoothstep(0.5, 1.0, t));
    }
    return out;
  };

  // Shared shader uniforms consumed by mountains, lake-basin banks, and rocky bluffs
  const sharedUniforms = {
    uSunDir: { value: state.sunDir.clone() },
    uSkyZenith: { value: state.zenith.clone() },
    uSkyMid: { value: state.mid.clone() },
    uSkyHorizon: { value: state.horizon.clone() },
    uSunColor: { value: state.sunColor.clone() },
    uAlpenglow: { value: state.alpenglow.clone() },
    uAmbientCool: { value: state.ambientCool.clone() },
    uFogColor: { value: state.fogColor.clone() },
    uFogDensity: { value: state.fogDensity },
    uSunProgress: { value: 0.0 },
    uTime: { value: 0.0 },
    uClipY: { value: -9999.0 }
  };

  function update(scrollProgress, elapsed) {
    // Smooth sky arc: gentle dusk glow through the first half, blooming richly toward the sunrise finale
    const t = clamp01(scrollProgress * 0.58 + smoothstep(0.52, 1.0, scrollProgress) * 0.42);
    state.progress = t;

    triBlend(state.zenith, stops.zenith0, stops.zenith1, stops.zenith2, t);
    triBlend(state.mid, stops.mid0, stops.mid1, stops.mid2, t);
    triBlend(state.horizon, stops.hor0, stops.hor1, stops.hor2, t);
    triBlend(state.sunColor, stops.sun0, stops.sun1, stops.sun2, t);
    triBlend(state.alpenglow, stops.alpen0, stops.alpen1, stops.alpen2, t);
    triBlend(state.ambientCool, stops.ambCool0, stops.ambCool1, stops.ambCool2, t);
    triBlend(state.groundFill, stops.ground0, stops.ground1, stops.ground2, t);
    triBlend(state.fogColor, stops.fog0, stops.fog1, stops.fog2, t);

    // Sun climbs smoothly behind the gigantic alpine saddle up to ~39deg at 100% (only ~25% blocked by the peak!)
    // so the sky dome's golden corona & sunbeams stay locked onto the raised rising sun disc!
    const sunElev = lerp(0.12, 0.68, smoothstep(0.0, 1.0, t));
    const sunAzim = lerp(0.10, 0.086, t);
    state.sunDir.set(sunAzim, sunElev, -0.96).normalize();

    state.sunIntensity = lerp(1.62, 2.48, t);
    state.hemiIntensity = lerp(1.26, 1.58, t);
    // Crisp low fog density calibrated for colossal distant mountains at z = -760 & background peaks at z = -1145
    state.fogDensity = lerp(0.00043, 0.00032, t);

    sharedUniforms.uSunDir.value.copy(state.sunDir);
    sharedUniforms.uSkyZenith.value.copy(state.zenith);
    sharedUniforms.uSkyMid.value.copy(state.mid);
    sharedUniforms.uSkyHorizon.value.copy(state.horizon);
    sharedUniforms.uSunColor.value.copy(state.sunColor);
    sharedUniforms.uAlpenglow.value.copy(state.alpenglow);
    sharedUniforms.uAmbientCool.value.copy(state.ambientCool);
    sharedUniforms.uFogColor.value.copy(state.fogColor);
    sharedUniforms.uFogDensity.value = state.fogDensity;
    sharedUniforms.uSunProgress.value = t;
    sharedUniforms.uTime.value = elapsed;

    return state;
  }

  update(0, 0);

  return { state, sharedUniforms, update };
}

/**
 * Custom GLSL unified material for sculpted Dolomites / Alps rock & snow massifs and lake basin banks.
 * - Zero wireframe artifacts & zero baked static colors
 * - Per-pixel limestone strata bands, cliff crevices, slope/altitude snow accumulation, and snow sparkle
 * - Dynamically harmonized with live twilight-dusk -> vibrant sunrise sky, alpenglow & aerial perspective
 */
export function createAlpineTerrainMaterial(THREE, sharedUniforms, {
  snowBaseHeight = 2.0,
  snowSlopeMin = 0.56,
  rockScale = 0.045,
  isBasin = false,
  aerialBoost = 1.0,
  snowCoverageBoost = 0.0
} = {}) {
  const uniforms = {
    ...sharedUniforms,
    uSnowBaseHeight: { value: snowBaseHeight },
    uSnowSlopeMin: { value: snowSlopeMin },
    uRockScale: { value: rockScale },
    uIsBasin: { value: isBasin ? 1.0 : 0.0 },
    uAerialBoost: { value: aerialBoost },
    uSnowCoverageBoost: { value: snowCoverageBoost }
  };

  const vertexShader = /* glsl */ `
    varying vec3 vWorldPos;
    varying vec3 vWorldNormal;

    void main() {
      vec4 wp = modelMatrix * vec4(position, 1.0);
      vWorldPos = wp.xyz;
      vWorldNormal = normalize(mat3(modelMatrix) * normal);
      gl_Position = projectionMatrix * viewMatrix * wp;
    }
  `;

  const fragmentShader = /* glsl */ `
    uniform vec3 uSunDir;
    uniform vec3 uSkyZenith;
    uniform vec3 uSkyMid;
    uniform vec3 uSkyHorizon;
    uniform vec3 uSunColor;
    uniform vec3 uAlpenglow;
    uniform vec3 uAmbientCool;
    uniform vec3 uFogColor;
    uniform float uFogDensity;
    uniform float uSunProgress;
    uniform float uClipY;
    uniform float uSnowBaseHeight;
    uniform float uSnowSlopeMin;
    uniform float uRockScale;
    uniform float uIsBasin;
    uniform float uAerialBoost;
    uniform float uSnowCoverageBoost;

    varying vec3 vWorldPos;
    varying vec3 vWorldNormal;

    float hash31(vec3 p) {
      p = fract(p * 0.1031);
      p += dot(p, p.yzx + 33.33);
      return fract((p.x + p.y) * p.z);
    }

    float noise3(vec3 x) {
      vec3 i = floor(x);
      vec3 f = fract(x);
      f = f * f * (3.0 - 2.0 * f);
      return mix(
        mix(mix(hash31(i + vec3(0,0,0)), hash31(i + vec3(1,0,0)), f.x),
            mix(hash31(i + vec3(0,1,0)), hash31(i + vec3(1,1,0)), f.x), f.y),
        mix(mix(hash31(i + vec3(0,0,1)), hash31(i + vec3(1,0,1)), f.x),
            mix(hash31(i + vec3(0,1,1)), hash31(i + vec3(1,1,1)), f.x), f.y),
        f.z
      );
    }

    float fbm3(vec3 p) {
      float v = 0.0;
      float amp = 0.5;
      for (int i = 0; i < 4; i++) {
        v += amp * noise3(p);
        p = p * 2.07 + vec3(13.1, 7.7, 5.3);
        amp *= 0.5;
      }
      return v;
    }

    void main() {
      if (vWorldPos.y < uClipY) discard;
      vec3 baseN = normalize(vWorldNormal);
      vec3 p = vWorldPos * uRockScale;

      // Multi-scale Dolomites tilted limestone strata & fractured cliff couloirs
      float tiltStrata = sin((vWorldPos.y * 0.44 + vWorldPos.x * 0.09) + fbm3(p * 1.45) * 5.6) * 0.5 + 0.5;
      float fineRock = fbm3(p * 2.8);
      float microCrag = 1.0 - abs(noise3(p * 4.4) * 2.0 - 1.0);
      float crevice = smoothstep(0.24, 0.74, fineRock * 0.62 + tiltStrata * 0.38);

      // World-space rocky normal detail accentuates cliff striations, cracks & jagged alpine facets
      vec3 nPerturb = vec3(
        noise3(p * 3.5 + vec3(4.1, 0.0, 0.0)) - 0.5,
        (tiltStrata - 0.5) * 0.85,
        noise3(p * 3.5 + vec3(0.0, 0.0, 8.7)) - 0.5
      ) * mix(0.32, 0.08, uIsBasin);
      vec3 N = normalize(baseN + nPerturb * (1.0 - smoothstep(0.66, 0.94, baseN.y)));

      // Realistic Dolomites pale-warm limestone & dark Alpine granite crevices
      vec3 rockDark  = vec3(0.09, 0.11, 0.16);
      vec3 rockMid   = vec3(0.26, 0.28, 0.34);
      vec3 rockLight = vec3(0.54, 0.52, 0.53);
      vec3 rockCol = mix(rockDark, rockMid, crevice);
      rockCol = mix(rockCol, rockLight, smoothstep(0.42, 0.88, tiltStrata * 0.58 + microCrag * 0.42) * 0.68);
      // Darken fractured vertical gullies slightly for crisp mountain contrast
      rockCol *= mix(0.76, 1.04, smoothstep(0.18, 0.72, microCrag));

      // Slope + altitude + snow-couloir accumulation (rear ranges receive thicker winter snow coverage!)
      float couloirSnow = smoothstep(0.46, 0.82, 1.0 - fineRock) * smoothstep(0.32, 0.68, baseN.y);
      float slopeSnow = smoothstep(uSnowSlopeMin - 0.14, uSnowSlopeMin + 0.16, N.y + (fineRock - 0.5) * 0.24 + uSnowCoverageBoost * 0.22);
      float altSnow = smoothstep(uSnowBaseHeight, uSnowBaseHeight + 28.0, vWorldPos.y + (fineRock - 0.5) * 14.0);
      float snowMask;
      if (uIsBasin > 0.5) {
        float shoreSlope = smoothstep(0.44, 0.74, N.y + (fineRock - 0.5) * 0.18);
        snowMask = shoreSlope * smoothstep(-0.22, 0.72, vWorldPos.y);
      } else {
        float sheerRock = smoothstep(0.56, 0.26, baseN.y) * (1.0 - uSnowCoverageBoost * 0.55);
        snowMask = clamp(slopeSnow * 0.88 + altSnow * 0.34 + couloirSnow * 0.32 + uSnowCoverageBoost * 0.34 - sheerRock * 0.56, 0.0, 1.0);
        snowMask = smoothstep(0.26, 0.66, snowMask);
      }

      // Base snow albedo (pure bright winter snow modulated cleanly by sky light below)
      vec3 snowAlbedo = mix(vec3(0.76, 0.83, 0.89), vec3(0.96, 0.97, 0.99), smoothstep(0.2, 0.8, fineRock));
      vec3 albedo = mix(rockCol, snowAlbedo, snowMask);

      // Wet shoreline / submerged lakebed transition on basin banks
      if (uIsBasin > 0.5) {
        float underwater = smoothstep(0.45, -1.6, vWorldPos.y);
        vec3 wetBank = vec3(0.08, 0.16, 0.21);
        albedo = mix(albedo, wetBank, underwater * 0.86);
      }

      // ---- Unified Dynamic Sky / Dusk / Sunrise Lighting ----
      vec3 V = normalize(cameraPosition - vWorldPos);
      vec3 L = normalize(uSunDir);
      // Secondary cross-grazing sunlight from right-east accentuates Dolomite spires even when sun is directly behind!
      vec3 Lkey = normalize(vec3(0.68, mix(0.28, 0.52, uSunProgress), -0.42));

      float ndlMain = max(dot(N, L), 0.0);
      float ndlKey  = max(dot(N, Lkey), 0.0);
      float wrapSun = clamp((dot(N, L) + 0.35) / 1.35, 0.0, 1.0);

      // Sky hemisphere ambient (harmonized 100% with live twilight-lavender -> sunrise-azure sky!)
      float hemiMix = clamp(N.y * 0.5 + 0.5, 0.0, 1.0);
      vec3 skyAmbient = mix(uAmbientCool * 0.68, mix(uSkyMid, uSkyZenith, 0.45) * 0.92, hemiMix);

      // Direct vibrant sunlight + high-altitude rose-gold alpenglow!
      float altBoost = smoothstep(14.0, 115.0, vWorldPos.y);
      vec3 directLight = uSunColor * (ndlMain * 0.82 + ndlKey * 0.62) * mix(0.85, 1.32, uSunProgress);
      vec3 alpenLight = uAlpenglow * wrapSun * (0.28 + altBoost * 0.85) * mix(0.62, 1.05, uSunProgress);

      // Rim backlight glow along high snow & spire ridges facing the rising sun
      float rim = pow(1.0 - max(dot(N, V), 0.0), 3.0) * max(dot(V, -L), 0.0);
      vec3 rimGlow = uSunColor * rim * (0.28 + altBoost * 0.65) * mix(0.55, 1.25, uSunProgress);

      // Subtle snow specular sheen & grazing sunlight glint
      vec3 H = normalize(Lkey + V);
      float spec = pow(max(dot(N, H), 0.0), 36.0) * snowMask * (0.18 + uSunProgress * 0.25);

      vec3 litColor = albedo * (skyAmbient * 0.88 + directLight + alpenLight) + rimGlow + uSunColor * spec;

      // Height-aware atmospheric aerial perspective blending distant Dolomite layers cleanly into the vibrant sky!
      float dist = length(cameraPosition - vWorldPos);
      float heightAtten = exp(-max(vWorldPos.y, 0.0) * 0.0042);
      float fogFactor = 1.0 - exp(-pow(dist * uFogDensity * uAerialBoost * (0.65 + 0.45 * heightAtten), 1.48));
      fogFactor = clamp(fogFactor, 0.0, 0.90);

      // Aerial mist takes the live sky color along the view ray's elevation
      vec3 viewDir = normalize(vWorldPos - cameraPosition);
      vec3 aerialCol = mix(uFogColor, mix(uSkyHorizon, uSkyMid, smoothstep(0.0, 0.24, viewDir.y)), 0.58);
      // Warm sun-scattering bloom through valley mist around the rising sun
      float sunScatter = pow(max(dot(viewDir, L), 0.0), 4.0);
      aerialCol += uSunColor * sunScatter * mix(0.24, 0.52, uSunProgress);

      vec3 finalCol = mix(litColor, aerialCol, fogFactor);
      gl_FragColor = vec4(finalCol, 1.0);
    }
  `;

  return new THREE.ShaderMaterial({
    uniforms,
    vertexShader,
    fragmentShader
  });
}

/**
 * Dedicated Chiseled Snow Mountain Shader matching Image 2 (poster.jpg):
 * - High-contrast raking cross-valley lighting from the glowing central-right sunrise saddle
 * - Crisp rich glacier-blue / slate-cyan shadow facets (NEVER washed-out pink mush!)
 * - Luminous warm golden-peach sunlit facets on saddle-facing flanks
 * - Bright icy snow highlights on upper crests and snowfields, harmonized live with dusk -> sunrise
 */
export function createChiseledSnowMountainMaterial(THREE, sharedUniforms) {
  const uniforms = {
    uSunDir: sharedUniforms.uSunDir,
    uSkyZenith: sharedUniforms.uSkyZenith,
    uSkyMid: sharedUniforms.uSkyMid,
    uSkyHorizon: sharedUniforms.uSkyHorizon,
    uSunColor: sharedUniforms.uSunColor,
    uAlpenglow: sharedUniforms.uAlpenglow,
    uAmbientCool: sharedUniforms.uAmbientCool,
    uFogColor: sharedUniforms.uFogColor,
    uFogDensity: sharedUniforms.uFogDensity,
    uSunProgress: sharedUniforms.uSunProgress,
    uClipY: sharedUniforms.uClipY
  };

  const vertexShader = /* glsl */ `
    attribute float aHeightNorm;
    varying vec3 vWorldPos;
    varying vec3 vFacetNormal;
    varying float vHeightNorm;

    void main() {
      vec4 wp = modelMatrix * vec4(position, 1.0);
      vWorldPos = wp.xyz;
      vFacetNormal = normalize(mat3(modelMatrix) * normal);
      vHeightNorm = aHeightNorm;
      gl_Position = projectionMatrix * viewMatrix * wp;
    }
  `;

  const fragmentShader = /* glsl */ `
    uniform vec3 uSunDir;
    uniform vec3 uSkyZenith;
    uniform vec3 uSkyMid;
    uniform vec3 uSkyHorizon;
    uniform vec3 uSunColor;
    uniform vec3 uAlpenglow;
    uniform vec3 uAmbientCool;
    uniform vec3 uFogColor;
    uniform float uFogDensity;
    uniform float uSunProgress;
    uniform float uClipY;

    varying vec3 vWorldPos;
    varying vec3 vFacetNormal;
    varying float vHeightNorm;

    void main() {
      if (vWorldPos.y < uClipY) discard;

      vec3 N = normalize(vFacetNormal);
      vec3 V = normalize(cameraPosition - vWorldPos);
      vec3 Lsun = normalize(uSunDir);

      // True raking cross-valley light radiating from the glowing sunrise saddle of the gigantic z=-760 range
      vec3 saddleAnchor = vec3(172.0, mix(290.0, 470.0, uSunProgress), -760.0);
      vec3 toSaddle = saddleAnchor - vWorldPos;
      vec3 Lkey = normalize(vec3(toSaddle.x, max(toSaddle.y * 0.42, 62.0), 34.0));

      float sunDot = dot(N, Lkey);
      // Sharp crisp facet threshold across ridge spines (approx 55% rich glacier shadow vs 45% sunlit gold/snow)
      float litMask = smoothstep(0.06, 0.44, sunDot);
      float strongSun = smoothstep(0.32, 0.78, sunDot);

      // ---- Rich Glacier-Blue & Icy-Cyan Shadow Flanks (signature Image 2 palette!) ----
      // Subtle twilight periwinkle harmony at dusk (0%) -> vivid alpine glacier-cyan at sunrise (100%)
      vec3 deepShadow   = mix(vec3(0.05, 0.14, 0.26), vec3(0.06, 0.19, 0.30), uSunProgress);
      vec3 midGlacier   = mix(vec3(0.15, 0.35, 0.52), vec3(0.18, 0.46, 0.60), uSunProgress);
      vec3 brightIce    = mix(vec3(0.46, 0.72, 0.85), vec3(0.56, 0.84, 0.92), uSunProgress);
      vec3 crestWhite   = vec3(0.86, 0.96, 1.0);

      // Shade cool facets cleanly by upward tilt & elevation (steep deep folds get rich dark alpine slate-blue!)
      float steepness = 1.0 - clamp(N.y, 0.0, 1.0);
      float coolLift = clamp(N.y * 0.65 + vHeightNorm * 0.55 - steepness * 0.32, 0.0, 1.0);
      vec3 coolCol = mix(deepShadow, midGlacier, smoothstep(0.08, 0.58, coolLift));
      coolCol = mix(coolCol, brightIce, smoothstep(0.48, 0.92, coolLift));
      coolCol = mix(coolCol, crestWhite, smoothstep(0.74, 0.98, vHeightNorm) * smoothstep(0.35, 0.75, N.y) * 0.62);

      // ---- Sunlit Flanks: Luminous Snow catching Golden-Peach -> Radiant Amber Sunrise ----
      vec3 warmShadow   = mix(vec3(0.44, 0.46, 0.48), vec3(0.62, 0.54, 0.44), uSunProgress);
      vec3 warmGold     = mix(uAlpenglow * 0.98, uSunColor * 1.10, 0.38 + uSunProgress * 0.45);
      vec3 warmCream    = mix(vec3(0.95, 0.86, 0.72), vec3(1.0, 0.95, 0.82), uSunProgress);
      vec3 warmCol = mix(warmShadow, warmGold, smoothstep(0.05, 0.65, strongSun * 0.65 + vHeightNorm * 0.45));
      warmCol = mix(warmCol, warmCream, smoothstep(0.52, 0.96, strongSun * 0.5 + N.y * 0.4 + vHeightNorm * 0.35));

      // Combine sharp shadow & sunlit planes
      vec3 col = mix(coolCol, warmCol, litMask);

      // Luminous golden backlight rim-shine catching the snow peak crests where the rising sun peeks behind them!
      float rim = pow(1.0 - max(dot(N, V), 0.0), 2.8) * max(dot(V, -Lsun), 0.0);
      col += uSunColor * rim * (0.26 + vHeightNorm * 0.60) * mix(0.55, 1.25, uSunProgress);

      // Gentle valley mist right along the bottom skirt where mountains meet snowbanks & lake
      float baseMist = smoothstep(0.16, 0.0, vHeightNorm);
      vec3 valleyCol = mix(vec3(0.54, 0.72, 0.80), uFogColor, 0.45);
      col = mix(col, valleyCol, baseMist * 0.62);

      // Restrained atmospheric haze so distant gigantic peaks keep crisp glacier-blue contrast!
      float dist = length(cameraPosition - vWorldPos);
      float fogF = clamp(1.0 - exp(-pow(dist * uFogDensity * 0.42, 1.4)), 0.0, 0.26);
      vec3 skyTint = mix(uFogColor, uSkyHorizon, 0.45);
      gl_FragColor = vec4(mix(col, skyTint, fogF), 1.0);
    }
  `;

  return new THREE.ShaderMaterial({
    uniforms,
    vertexShader,
    fragmentShader
  });
}

/**
 * Crisp Low-Poly Flat-Shaded Lake Bank Material matching the chiseled snow mountains & geometric art style:
 * - Strictly PER-POLYGON flat shading via centroid height (aFaceY) + geometric facet hash (aFacetTint) —
 *   ZERO smooth smeared per-pixel gradient bands across triangles!
 * - Distinct faceted winter snow plains, cool pale glacier-blue shadow facets, dark slate-rock cliff facets
 *   on steeper shore drops, crisp stepped sunlit vs shaded facet contrast, and calm bright sky harmony!
 */
export function createLowPolyBankMaterial(THREE, sharedUniforms) {
  const uniforms = {
    uSunDir: sharedUniforms.uSunDir,
    uSkyZenith: sharedUniforms.uSkyZenith,
    uSkyMid: sharedUniforms.uSkyMid,
    uSkyHorizon: sharedUniforms.uSkyHorizon,
    uSunColor: sharedUniforms.uSunColor,
    uAlpenglow: sharedUniforms.uAlpenglow,
    uAmbientCool: sharedUniforms.uAmbientCool,
    uFogColor: sharedUniforms.uFogColor,
    uFogDensity: sharedUniforms.uFogDensity,
    uSunProgress: sharedUniforms.uSunProgress,
    uClipY: sharedUniforms.uClipY
  };

  const vertexShader = /* glsl */ `
    attribute float aFacetTint;
    attribute float aFaceY;
    varying vec3 vWorldPos;
    varying vec3 vFacetNormal;
    varying float vFacetTint;
    varying float vFaceY;

    void main() {
      vec4 wp = modelMatrix * vec4(position, 1.0);
      vWorldPos = wp.xyz;
      vFacetNormal = normalize(mat3(modelMatrix) * normal);
      vFacetTint = aFacetTint;
      vFaceY = aFaceY;
      gl_Position = projectionMatrix * viewMatrix * wp;
    }
  `;

  const fragmentShader = /* glsl */ `
    uniform vec3 uSunDir;
    uniform vec3 uSkyZenith;
    uniform vec3 uSkyMid;
    uniform vec3 uSkyHorizon;
    uniform vec3 uSunColor;
    uniform vec3 uAlpenglow;
    uniform vec3 uAmbientCool;
    uniform vec3 uFogColor;
    uniform float uFogDensity;
    uniform float uSunProgress;
    uniform float uClipY;

    varying vec3 vWorldPos;
    varying vec3 vFacetNormal;
    varying float vFacetTint;
    varying float vFaceY;

    void main() {
      if (vWorldPos.y < uClipY) discard;

      vec3 N = normalize(vFacetNormal);
      vec3 Lsun = normalize(uSunDir);
      vec3 Lkey = normalize(vec3(0.76, mix(0.38, 0.56, uSunProgress), -0.34));

      // Crisp flat-polygon directional shading (per-face normal + stepped facet tone so every triangle reads distinctly!)
      float rawLit = dot(N, Lkey) * 0.72 + dot(N, Lsun) * 0.28;
      float facetLight = clamp(rawLit * 0.58 + 0.44 + (vFacetTint - 0.5) * 0.26, 0.0, 1.0);
      // Quantize gently into clean stylized low-poly lighting planes
      float steppedLit = mix(facetLight, floor(facetLight * 5.0 + 0.5) / 5.0, 0.48);

      // Strict per-triangle classification (ZERO smooth gradient bands smeared inside a polygon!)
      float isSubmerged = step(vFaceY, -0.35);
      float isRockFacet = step(N.y + (vFacetTint - 0.5) * 0.14, 0.66) * step(0.15, vFaceY);

      // Clean bright low-poly alpine snow & cool glacier-slate facet tones (less saturated, brighter & crisper!)
      vec3 snowCool   = vec3(0.74, 0.81, 0.89);
      vec3 snowBright = vec3(0.95, 0.97, 0.99);
      vec3 rockDark   = vec3(0.24, 0.29, 0.36);
      vec3 rockLight  = vec3(0.42, 0.47, 0.54);
      vec3 wetBed     = vec3(0.16, 0.27, 0.35);

      vec3 snowCol = mix(snowCool, snowBright, smoothstep(0.18, 0.86, steppedLit));
      vec3 rockCol = mix(rockDark, rockLight, vFacetTint * 0.75 + steppedLit * 0.25);

      vec3 albedo = mix(snowCol, rockCol, isRockFacet);
      albedo = mix(albedo, wetBed, isSubmerged * 0.88);

      // Calm bright daylight-dusk -> soft sunrise shading harmonized cleanly with the sky
      float hemi = clamp(N.y * 0.5 + 0.5, 0.0, 1.0);
      vec3 skyAmb = mix(uAmbientCool * 0.78, mix(uSkyMid, uSkyZenith, 0.40) * 1.02, hemi);
      vec3 direct = uSunColor * steppedLit * mix(0.62, 0.88, uSunProgress);
      vec3 alpen  = uAlpenglow * mix(0.10, 0.20, uSunProgress);

      vec3 col = albedo * (skyAmb * 0.82 + direct + alpen);

      // Gentle distance aerial blend
      float dist = length(cameraPosition - vWorldPos);
      float fogF = clamp(1.0 - exp(-pow(dist * uFogDensity * 0.78, 1.42)), 0.0, 0.65);
      vec3 aerial = mix(uFogColor, uSkyHorizon, 0.42);
      gl_FragColor = vec4(mix(col, aerial, fogF), 1.0);
    }
  `;

  return new THREE.ShaderMaterial({
    uniforms,
    vertexShader,
    fragmentShader
  });
}

/**
 * Delicate luminous ridge-fold highlights along sharp chiseled dihedral mountain creases (Image 2 signature!).
 */
export function createRidgeCrestMaterial(THREE, sharedUniforms) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uSunColor: sharedUniforms.uSunColor,
      uSkyHorizon: sharedUniforms.uSkyHorizon,
      uSunProgress: sharedUniforms.uSunProgress,
      uClipY: sharedUniforms.uClipY
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunColor;
      uniform vec3 uSkyHorizon;
      uniform float uSunProgress;
      uniform float uClipY;
      varying vec3 vWorldPos;

      void main() {
        if (vWorldPos.y < uClipY) discard;
        // Fade gracefully near the snowy valley floor, glow crisply along sculpted ridges & peaks!
        float heightFade = smoothstep(12.0, 118.0, vWorldPos.y);
        // Slightly warm-tinted near the glowing saddle, crisp icy-cyan-white on outer shadow ridges
        float nearSaddle = exp(-pow((vWorldPos.x - 172.0) / 340.0, 2.0));
        vec3 icyLine = vec3(0.82, 0.96, 1.0);
        vec3 warmLine = mix(uSkyHorizon, uSunColor, 0.55) * 1.18;
        vec3 col = mix(icyLine, warmLine, nearSaddle * (0.45 + uSunProgress * 0.35));
        gl_FragColor = vec4(col, heightFade * 0.48);
      }
    `,
    transparent: true,
    depthWrite: false
  });
}

/**
 * Light-Blue Cracked Glacial Lake Ice Sheet Shader:
 * - Translucent pale sky-blue / glacial cyan ice body with crisp beveled 3D thickness lip
 * - Multi-scale Voronoi cellular fracture cracks with BOTH bright frosted surface seams
 *   and offset deep-ice dark-turquoise parallax shadow cracks!
 * - Extra spiderweb stress cracks radiating around the abandoned ice-fishing hole & broken ice edge
 * - Glossy sunrise specular sheen & unified twilight-dusk -> golden sunrise sky harmony!
 */
export function createFrozenIceMaterial(THREE, sharedUniforms) {
  const uniforms = {
    uSunDir: sharedUniforms.uSunDir,
    uSkyZenith: sharedUniforms.uSkyZenith,
    uSkyMid: sharedUniforms.uSkyMid,
    uSkyHorizon: sharedUniforms.uSkyHorizon,
    uSunColor: sharedUniforms.uSunColor,
    uAlpenglow: sharedUniforms.uAlpenglow,
    uAmbientCool: sharedUniforms.uAmbientCool,
    uFogColor: sharedUniforms.uFogColor,
    uFogDensity: sharedUniforms.uFogDensity,
    uSunProgress: sharedUniforms.uSunProgress,
    uClipY: sharedUniforms.uClipY,
    uHolePos: { value: new THREE.Vector2(-14.5, -339.5) }
  };

  const vertexShader = /* glsl */ `
    attribute float aEdgeDist;
    varying vec3 vWorldPos;
    varying vec3 vNormal;
    varying float vEdgeDist;

    void main() {
      vec4 wp = modelMatrix * vec4(position, 1.0);
      vWorldPos = wp.xyz;
      vNormal = normalize(mat3(modelMatrix) * normal);
      vEdgeDist = aEdgeDist;
      gl_Position = projectionMatrix * viewMatrix * wp;
    }
  `;

  const fragmentShader = /* glsl */ `
    uniform vec3 uSunDir;
    uniform vec3 uSkyZenith;
    uniform vec3 uSkyMid;
    uniform vec3 uSkyHorizon;
    uniform vec3 uSunColor;
    uniform vec3 uAlpenglow;
    uniform vec3 uAmbientCool;
    uniform vec3 uFogColor;
    uniform float uFogDensity;
    uniform float uSunProgress;
    uniform float uClipY;
    uniform vec2 uHolePos;

    varying vec3 vWorldPos;
    varying vec3 vNormal;
    varying float vEdgeDist;

    vec2 hash22(vec2 p) {
      p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
      return fract(sin(p) * 43758.5453);
    }

    float hash21(vec2 p) {
      return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
    }

    float vNoise(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      vec2 u = f * f * (3.0 - 2.0 * f);
      return mix(
        mix(hash21(i + vec2(0.0, 0.0)), hash21(i + vec2(1.0, 0.0)), u.x),
        mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
        u.y
      );
    }

    // Returns distance to closest Voronoi cell border (0.0 directly on a jagged fracture crack!)
    float voronoiEdge(vec2 x) {
      vec2 n = floor(x);
      vec2 f = fract(x);
      vec2 mg, mr;
      float md = 8.0;
      for (int j = -1; j <= 1; j++) {
        for (int i = -1; i <= 1; i++) {
          vec2 g = vec2(float(i), float(j));
          vec2 o = hash22(n + g);
          vec2 r = g + o - f;
          float d = dot(r, r);
          if (d < md) {
            md = d;
            mr = r;
            mg = g;
          }
        }
      }
      md = 8.0;
      for (int j = -1; j <= 1; j++) {
        for (int i = -1; i <= 1; i++) {
          vec2 g = mg + vec2(float(i), float(j));
          vec2 o = hash22(n + g);
          vec2 r = g + o - f;
          if (dot(mr - r, mr - r) > 0.0001) {
            md = min(md, dot(0.5 * (mr + r), normalize(r - mr)));
          }
        }
      }
      return md;
    }

    void main() {
      if (vWorldPos.y < uClipY) discard;

      vec2 p = vWorldPos.xz;
      vec3 N = normalize(vNormal);
      vec3 V = normalize(cameraPosition - vWorldPos);
      vec3 Lsun = normalize(uSunDir);
      vec3 Lkey = normalize(vec3(0.66, mix(0.32, 0.56, uSunProgress), -0.44));

      // Organic domain warp so fracture lines zig-zag sharply like real frozen alpine lake ice!
      vec2 warp = vec2(vNoise(p * 0.14 + 3.1) - 0.5, vNoise(p * 0.14 - 5.7) - 0.5) * 2.4;
      vec2 pw = p + warp;

      // Multi-scale cellular pressure cracks + subtle parallax subsurface depth cracks
      float majorD = voronoiEdge(pw * 0.048);
      float subD   = voronoiEdge((pw + V.xz * 0.85) * 0.048);
      float fineD  = voronoiEdge(pw * 0.145 + vec2(11.3, 4.7));

      float majorCrack = 1.0 - smoothstep(0.008, 0.036, majorD);
      float subCrack   = (1.0 - smoothstep(0.012, 0.055, subD)) * 0.72;
      float fineCrack  = (1.0 - smoothstep(0.006, 0.028, fineD)) * 0.58;

      // Extra radial spiderweb stress cracks around the ice-fishing hole & broken southern shelf edge!
      vec2 toHole = p - uHolePos;
      float holeDist = length(toHole);
      float holeAng = atan(toHole.y, toHole.x);
      float spokeSig = abs(sin(holeAng * 5.0 + vNoise(p * 0.5) * 1.4));
      float holeCracks = (1.0 - smoothstep(0.02, 0.11, spokeSig)) * smoothstep(9.5, 0.8, holeDist) * smoothstep(0.45, 0.85, holeDist);
      float edgeStress = (1.0 - smoothstep(0.005, 0.034, fineD)) * smoothstep(14.0, 0.5, vEdgeDist) * 0.75;

      float totalWhiteCrack = clamp(majorCrack + fineCrack * 0.72 + holeCracks * 0.95 + edgeStress, 0.0, 1.0);

      // Light-Blue Glacial Lake Ice Palette (crisp unmistakable pale glacier blue, never washed muddy pink!)
      float frostNoise = vNoise(p * 0.055) * 0.62 + vNoise(p * 0.19) * 0.38;
      vec3 deepGlacier  = vec3(0.38, 0.74, 0.89);
      vec3 paleIceBlue  = vec3(0.64, 0.88, 0.97);
      vec3 brightFrost  = vec3(0.86, 0.95, 0.99);
      vec3 crackWhite   = vec3(0.97, 0.99, 1.00);
      vec3 edgeLipCyan  = vec3(0.46, 0.84, 0.96);

      vec3 iceCol = mix(deepGlacier, paleIceBlue, smoothstep(0.22, 0.78, frostNoise));
      float snowDrift = smoothstep(0.66, 0.90, frostNoise) * smoothstep(2.0, 10.0, vEdgeDist);
      iceCol = mix(iceCol, brightFrost, snowDrift * 0.45);

      // Deep refracted subsurface glacier-teal crack shadow underneath the crisp white surface fracture!
      iceCol = mix(iceCol, vec3(0.16, 0.48, 0.66), subCrack * 0.72);
      // Crisp bright frosted white fracture seams on top!
      iceCol = mix(iceCol, crackWhite, totalWhiteCrack * 0.92);

      // Glowing crisp beveled 3D cyan ice shelf edge where the ice slab breaks into dark water
      float sideFace = 1.0 - smoothstep(0.45, 0.82, N.y);
      float rimGlow = smoothstep(2.4, 0.0, vEdgeDist) * 0.55;
      iceCol = mix(iceCol, edgeLipCyan, clamp(sideFace * 0.78 + rimGlow * 0.38, 0.0, 0.84));
      iceCol = mix(iceCol, crackWhite, sideFace * smoothstep(-0.05, 0.24, vWorldPos.y) * 0.44);

      // Calm bright cool-white illumination preserving genuine pale glacier light-blue under dusk & sunrise!
      float ndl = max(dot(N, Lkey), 0.0);
      float ndlSun = max(dot(N, Lsun), 0.0);
      float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.4);

      vec3 neutralLight = vec3(0.94, 0.97, 1.00);
      vec3 skyTintLight = mix(neutralLight, mix(uSkyMid, uSunColor, 0.45), 0.34);
      vec3 H = normalize(Lsun + V);
      float spec = pow(max(dot(N, H), 0.0), 46.0) * (1.0 - snowDrift * 0.75) * mix(0.45, 0.95, uSunProgress);
      vec3 reflTint = mix(vec3(0.75, 0.92, 0.99), uSkyHorizon, 0.32) * fresnel * 0.30;

      vec3 lit = iceCol * skyTintLight * (0.88 + (ndl * 0.30 + ndlSun * 0.22) * mix(0.85, 1.15, uSunProgress))
               + uSunColor * spec + reflTint;

      float dist = length(cameraPosition - vWorldPos);
      float fogF = clamp(1.0 - exp(-pow(dist * uFogDensity * 0.76, 1.42)), 0.0, 0.62);
      vec3 aerial = mix(uFogColor, uSkyHorizon, 0.42);
      gl_FragColor = vec4(mix(lit, aerial, fogF), 1.0);
    }
  `;

  return new THREE.ShaderMaterial({
    uniforms,
    vertexShader,
    fragmentShader,
    transparent: false
  });
}

