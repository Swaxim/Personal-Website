import { createCRTPass } from "./crt-shader.js";
import {
  buildAlpineMountainRange,
  buildCliffCluster,
  buildDetailedBoat,
  buildDetailedCabin,
  buildDetailedPineTree,
  buildGeometricClouds,
  buildMooringPost,
  buildShorelineDetails,
  clamp01,
  getBaseTerrainHeight,
  lerp,
  mulberry32,
  smoothstep
} from "./world-assets.js";

/**
 * Soft circular radial texture for drifting snow, chimney smoke & boat spray mist.
 */
function createSoftDiscTexture(THREE, innerAlpha = 0.95) {
  const size = 64;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const ctx = c.getContext("2d");
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0.0, `rgba(255, 255, 255, ${innerAlpha})`);
  g.addColorStop(0.38, `rgba(244, 251, 255, ${innerAlpha * 0.58})`);
  g.addColorStop(1.0, "rgba(240, 249, 255, 0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Sweeping snowy shore/bank terrain mesh curving accurately around the lake channel.
 */
function buildSnowTerrain(THREE) {
  const segX = 56;
  const segZ = 52;
  const width = 190;
  const depth = 180;
  const geo = new THREE.PlaneGeometry(width, depth, segX, segZ);
  geo.rotateX(-Math.PI / 2);

  const pos = geo.attributes.position;
  const rng = mulberry32(42);

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i) - 36;
    pos.setZ(i, z);

    let y = getBaseTerrainHeight(x, z);
    y += (rng() - 0.5) * (y > 0.2 ? 0.3 : 0.08);
    pos.setY(i, y);
  }

  const flatGeo = geo.toNonIndexed();
  geo.dispose();
  flatGeo.computeVertexNormals();

  const fPos = flatGeo.attributes.position;
  const fNorm = flatGeo.attributes.normal;
  const colors = new Float32Array(fPos.count * 3);
  const cWaterBed = new THREE.Color("#447d8c");
  const cSnowCool = new THREE.Color("#b4d7e2");
  const cSnowMid = new THREE.Color("#dceef4");
  const cSnowSun = new THREE.Color("#f6f2e8");
  const sunDir = new THREE.Vector3(0.8, 0.52, 0.2).normalize();

  for (let i = 0; i < fPos.count; i += 3) {
    const avgY = (fPos.getY(i) + fPos.getY(i + 1) + fPos.getY(i + 2)) / 3;
    const n = new THREE.Vector3(fNorm.getX(i), fNorm.getY(i), fNorm.getZ(i)).normalize();
    const lit = smoothstep(-0.1, 0.85, n.dot(sunDir));
    let col = new THREE.Color().copy(cSnowCool).lerp(cSnowMid, smoothstep(-0.1, 4.5, avgY));
    col.lerp(cSnowSun, lit * 0.56 * smoothstep(0.0, 2.2, avgY));
    if (avgY < 0.0) {
      col.lerp(cWaterBed, smoothstep(0.0, -1.0, avgY) * 0.85);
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
      roughness: 0.94,
      metalness: 0.0,
      flatShading: true
    })
  );
}

/**
 * Custom GLSL bright sky dome with painted angular crepuscular sunrise rays.
 */
function buildSkyDome(THREE) {
  const uniforms = {
    uSunRise: { value: 0.0 },
    uTime: { value: 0.0 }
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
    uniform float uSunRise;
    uniform float uTime;
    varying vec3 vWorldDir;

    void main() {
      vec3 dir = normalize(vWorldDir);
      float h = clamp(dir.y, -0.15, 1.0);

      vec3 zenithStart = vec3(0.65, 0.80, 0.86);
      vec3 zenithEnd   = vec3(0.54, 0.76, 0.86);
      vec3 midStart    = vec3(0.84, 0.90, 0.91);
      vec3 midEnd      = vec3(0.82, 0.91, 0.95);
      vec3 horStart    = vec3(0.95, 0.85, 0.73);
      vec3 horEnd      = vec3(0.99, 0.89, 0.74);

      vec3 zenith = mix(zenithStart, zenithEnd, uSunRise);
      vec3 mid    = mix(midStart, midEnd, uSunRise);
      vec3 hor    = mix(horStart, horEnd, uSunRise);

      vec3 col = mix(hor, mid, smoothstep(-0.02, 0.28, h));
      col = mix(col, zenith, smoothstep(0.24, 0.78, h));

      vec3 sunCenter = normalize(vec3(0.08, mix(0.11, 0.36, uSunRise), -1.0));
      float sunDot = max(dot(dir, sunCenter), 0.0);
      col += vec3(1.0, 0.90, 0.72) * pow(sunDot, 5.0) * mix(0.24, 0.42, uSunRise);
      col += vec3(1.0, 0.95, 0.84) * pow(sunDot, 22.0) * mix(0.18, 0.50, uSunRise);

      float ang = atan(dir.y - sunCenter.y * 0.65, dir.x - sunCenter.x);
      float rays = sin(ang * 10.0 + sin(uTime * 0.05) * 0.08) * 0.5 + 0.5;
      rays = smoothstep(0.42, 0.92, rays);
      float rayMask = smoothstep(-0.02, 0.42, -dir.z) * (1.0 - smoothstep(0.35, 0.82, h));
      col += vec3(0.98, 0.95, 0.88) * rays * rayMask * mix(0.07, 0.16, uSunRise);

      gl_FragColor = vec4(pow(max(col, 0.0), vec3(2.2)), 1.0);
    }
  `;

  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader,
    fragmentShader,
    side: THREE.BackSide,
    depthWrite: false
  });
  return { mesh: new THREE.Mesh(new THREE.SphereGeometry(240, 32, 20), mat), uniforms };
}

/**
 * Rising Sun disc, warm corona, and soft god-ray halo positioned behind the central peak shoulder.
 */
function buildRisingSun(THREE) {
  const group = new THREE.Group();
  const uniforms = {
    uTime: { value: 0.0 },
    uSunRise: { value: 0.0 }
  };

  const vertexShader = /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv * 2.0 - 1.0;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `;

  const fragmentShader = /* glsl */ `
    uniform float uTime;
    uniform float uSunRise;
    varying vec2 vUv;

    void main() {
      float d = length(vUv);
      float core = 1.0 - smoothstep(0.115, 0.145, d);
      float innerHalo = exp(-d * 4.5) * 0.72;
      float outerHalo = exp(-d * 2.2) * 0.34;

      float ang = atan(vUv.y, vUv.x);
      float rayPattern = 0.5 + 0.5 * sin(ang * 12.0 + uTime * 0.09);
      float rays = pow(rayPattern, 3.0) * smoothstep(0.95, 0.15, d) * smoothstep(0.06, 0.22, d);

      vec3 colCore = vec3(1.0, 0.98, 0.92);
      vec3 colHalo = vec3(1.0, 0.85, 0.62);

      vec3 col = colHalo * (innerHalo + outerHalo + rays * 0.26) + colCore * core * 1.15;
      float alpha = clamp((core + innerHalo * 0.82 + outerHalo * 0.45 + rays * 0.22) * smoothstep(0.0, 0.22, 0.16 + uSunRise), 0.0, 1.0);
      alpha *= smoothstep(1.0, 0.72, d);

      vec3 linearCol = pow(max(col, 0.0), vec3(2.2)) * (1.0 + core * 0.65);
      gl_FragColor = vec4(linearCol, alpha);
    }
  `;

  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader,
    fragmentShader,
    transparent: true,
    depthWrite: false
  });

  group.add(new THREE.Mesh(new THREE.PlaneGeometry(90, 90), mat));
  group.position.set(11.5, 22.0, -138.0);
  return { group, uniforms };
}

/**
 * Upgraded alpine lake combining:
 * - Real-time mirrored planar reflection texture (mountains, cabin, pines, rising sun!)
 * - Subtle vertex-displaced calm lake swells
 * - Crisp animated horizontal white reflection streaks from the reference image
 * - Multi-layered V-shaped wake foam ripples behind the moving rowboat
 * - Soft golden sunlight sparkle ribbon
 */
function buildReflectiveLake(THREE, reflTexture) {
  const uniforms = {
    uTime: { value: 0.0 },
    uReflTex: { value: reflTexture },
    uReflMatrix: { value: new THREE.Matrix4() },
    uBoatPos: { value: new THREE.Vector2(2.35, 20.0) },
    uWakeIntensity: { value: 0.0 },
    uSunRise: { value: 0.0 }
  };

  const vertexShader = /* glsl */ `
    uniform float uTime;
    uniform mat4 uReflMatrix;
    varying vec3 vWorldPos;
    varying vec4 vReflPos;
    varying float vSwell;

    void main() {
      vec4 wp = modelMatrix * vec4(position, 1.0);
      // Gentle calm surface wave swells
      float swell = sin(wp.x * 0.28 + uTime * 0.9) * cos(wp.z * 0.22 - uTime * 0.75) * 0.045
                  + sin(wp.z * 0.62 + uTime * 1.25) * 0.02;
      wp.y += swell;
      vSwell = swell;
      vWorldPos = wp.xyz;
      vReflPos = uReflMatrix * wp;
      gl_Position = projectionMatrix * viewMatrix * wp;
    }
  `;

  const fragmentShader = /* glsl */ `
    uniform float uTime;
    uniform sampler2D uReflTex;
    uniform vec2 uBoatPos;
    uniform float uWakeIntensity;
    uniform float uSunRise;
    varying vec3 vWorldPos;
    varying vec4 vReflPos;
    varying float vSwell;

    float hash(vec2 p) {
      return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
    }

    void main() {
      vec2 p = vWorldPos.xz;
      float zNorm = clamp((p.y + 85.0) / 120.0, 0.0, 1.0);

      // Base glacial-teal water tint (linear space)
      vec3 nearTint = pow(vec3(0.32, 0.59, 0.65), vec3(2.2));
      vec3 midTint  = pow(vec3(0.47, 0.74, 0.77), vec3(2.2));
      vec3 farTint  = pow(vec3(0.72, 0.87, 0.86), vec3(2.2));
      vec3 waterTint = mix(farTint, midTint, smoothstep(0.0, 0.58, zNorm));
      waterTint = mix(waterTint, nearTint, smoothstep(0.62, 1.0, zNorm));

      // Perspective-correct real-time planar mirror reflection of mountains, cabin, pines & sun
      vec2 reflUv = (vReflPos.xy / max(vReflPos.w, 0.0001)) * 0.5 + 0.5;
      vec2 wobble = vec2(
        sin(p.y * 1.15 + uTime * 1.55) * 0.0042,
        cos(p.x * 0.72 - uTime * 1.1) * 0.0032
      ) + vec2(vSwell * 0.03, vSwell * 0.015);
      vec2 safeReflUv = clamp(reflUv + wobble, 0.003, 0.997);
      vec3 reflCol = texture2D(uReflTex, safeReflUv).rgb;

      // Blend real reflection with glacial-teal lake depth
      float reflStrength = mix(0.58, 0.42, smoothstep(0.15, 0.92, zNorm));
      vec3 col = mix(waterTint, reflCol, reflStrength);

      // Warm golden sunlit reflection corridor down the valley center
      float centerGlow = exp(-pow(p.x - 1.5, 2.0) / mix(115.0, 210.0, uSunRise));
      col = mix(col, pow(vec3(0.99, 0.90, 0.72), vec3(2.2)), centerGlow * mix(0.14, 0.36, uSunRise));

      // Crisp animated horizontal white reflection streaks (signature look from uploaded image)
      float rowId = floor(p.y * 1.05);
      float rowRand = hash(vec2(rowId, 7.1));
      float rowSpeed = (rowRand - 0.5) * 1.45;
      float lineY = abs(fract(p.y * 1.05) - 0.5);
      float band = smoothstep(0.105, 0.025, lineY);
      float segMask = smoothstep(0.28, 0.76, sin((p.x + rowSpeed * uTime + rowRand * 24.0) * (0.28 + rowRand * 0.34)));
      float centerFade = smoothstep(34.0, 2.5, abs(p.x));
      float lineAlpha = band * segMask * centerFade * (0.30 + rowRand * 0.36);
      col = mix(col, pow(vec3(0.97, 0.99, 1.0), vec3(2.2)), lineAlpha * 0.72);

      // Fine sparkling caustic glints down the sunlit water ribbon
      float glintRow = smoothstep(0.15, 0.035, abs(fract(p.y * 1.55 - uTime * 0.22) - 0.5));
      float glintX = smoothstep(0.66, 0.96, sin(p.x * 1.2 + uTime * 0.75 + rowRand * 10.0));
      col += pow(vec3(1.0, 0.94, 0.80), vec3(2.2)) * glintRow * glintX * centerGlow * (0.16 + uSunRise * 0.38);

      // Multi-layered V-shaped wake foam ripples trailing behind the moving rowboat
      vec2 rel = p - uBoatPos;
      if (rel.y > 0.2 && rel.y < 26.0 && uWakeIntensity > 0.01) {
        float spreadOuter = rel.y * 0.38 + 0.58;
        float spreadInner = rel.y * 0.21 + 0.32;
        float distOut = abs(abs(rel.x) - spreadOuter);
        float distIn = abs(abs(rel.x) - spreadInner);
        float ripOut = cos(distOut * 5.8 - uTime * 4.6) * 0.5 + 0.5;
        float ripIn = cos(distIn * 6.5 - uTime * 5.2) * 0.5 + 0.5;

        float wakeOut = smoothstep(1.35, 0.1, distOut) * smoothstep(26.0, 1.1, rel.y) * smoothstep(0.2, 1.6, rel.y);
        float wakeIn = smoothstep(0.95, 0.08, distIn) * smoothstep(18.0, 1.0, rel.y) * smoothstep(0.2, 1.2, rel.y);
        float wakeAlpha = (wakeOut * (0.45 + 0.55 * ripOut) + wakeIn * (0.35 + 0.65 * ripIn) * 0.7) * uWakeIntensity * 0.52;
        col = mix(col, pow(vec3(0.98, 0.995, 1.0), vec3(2.2)), clamp(wakeAlpha, 0.0, 0.85));
      }

      gl_FragColor = vec4(col, 0.93);
    }
  `;

  const geo = new THREE.PlaneGeometry(190, 175, 56, 56);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader,
    fragmentShader,
    transparent: true
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(0, 0, -34);
  return { mesh, uniforms };
}

/**
 * Minor multi-depth falling snow wrapping seamlessly around the camera.
 */
function buildFallingSnow(THREE, snowTex, count) {
  const rng = mulberry32(999);
  const positions = new Float32Array(count * 3);
  const speeds = new Float32Array(count);
  const phases = new Float32Array(count);
  const swayAmps = new Float32Array(count);

  const boxW = 46;
  const boxH = 26;
  const boxD = 42;

  for (let i = 0; i < count; i++) {
    positions[i * 3] = (rng() - 0.5) * boxW;
    positions[i * 3 + 1] = rng() * boxH;
    positions[i * 3 + 2] = (rng() - 0.5) * boxD;
    speeds[i] = 0.45 + rng() * 0.68;
    phases[i] = rng() * Math.PI * 2;
    swayAmps[i] = 0.25 + rng() * 0.55;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));

  const mat = new THREE.PointsMaterial({
    map: snowTex,
    color: new THREE.Color("#f7fcfe"),
    size: 0.28,
    transparent: true,
    opacity: 0.64,
    depthWrite: false,
    sizeAttenuation: true
  });

  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;

  return {
    points,
    update(dt, time, cameraPos, sunRise) {
      mat.color.setRGB(
        lerp(0.99, 0.96, sunRise),
        lerp(0.97, 0.99, sunRise),
        lerp(0.94, 1.0, sunRise)
      );

      const arr = geo.attributes.position.array;
      for (let i = 0; i < count; i++) {
        const ix = i * 3;
        let x = arr[ix];
        let y = arr[ix + 1];
        let z = arr[ix + 2];

        y -= speeds[i] * dt;
        x += Math.sin(time * 0.45 + phases[i]) * swayAmps[i] * dt;

        if (y < cameraPos.y - 8) y += boxH;
        if (y > cameraPos.y + boxH - 8) y -= boxH;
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
 * Subtle water spray & oar-splash mist particles trailing beside the moving rowboat.
 */
function buildBoatSpray(THREE, sprayTex, count = 28) {
  const sprites = [];
  for (let i = 0; i < count; i++) {
    const mat = new THREE.SpriteMaterial({
      map: sprayTex,
      color: "#f4fbfd",
      transparent: true,
      opacity: 0,
      depthWrite: false
    });
    const sprite = new THREE.Sprite(mat);
    sprites.push({
      sprite,
      offset: i / count,
      side: i % 2 === 0 ? -1 : 1,
      spread: 0.35 + (i % 5) * 0.14
    });
  }

  return {
    sprites,
    update(time, boatPos, wakeIntensity) {
      for (let i = 0; i < sprites.length; i++) {
        const s = sprites[i];
        const life = (time * 0.75 + s.offset) % 1.0;
        s.sprite.position.set(
          boatPos.x + s.side * (0.68 + life * s.spread * 2.2),
          0.08 + Math.sin(life * Math.PI) * 0.26 * wakeIntensity,
          boatPos.z + 0.4 + life * 2.6
        );
        const scale = lerp(0.18, 0.72, life);
        s.sprite.scale.set(scale, scale, 1);
        s.sprite.material.opacity = Math.sin(life * Math.PI) * 0.34 * wakeIntensity;
      }
    }
  };
}

/**
 * Initialize and manage the upgraded 3D alpine CRT scene with real-time planar lake reflections.
 */
export async function initAlpineScene(canvas, timeline, { onReady, onError } = {}) {
  try {
    const THREE = await import("three");
    const isMobile = window.matchMedia("(max-width: 900px)").matches;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      powerPreference: "high-performance"
    });
    const dpr = Math.min(window.devicePixelRatio || 1, isMobile ? 1.5 : 2);
    renderer.setPixelRatio(dpr);
    renderer.setSize(window.innerWidth, window.innerHeight, false);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.04;

    const scene = new THREE.Scene();
    const fogColorStart = new THREE.Color("#d9eaee");
    const fogColorEnd = new THREE.Color("#e9eef0");
    scene.fog = new THREE.FogExp2(fogColorStart.getHex(), 0.0044);

    const camera = new THREE.PerspectiveCamera(46, window.innerWidth / window.innerHeight, 0.2, 420);
    const reflCamera = camera.clone();
    const waterClipPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0.08);
    const reflScale = isMobile ? 0.4 : 0.55;

    const renderW = Math.floor(window.innerWidth * dpr);
    const renderH = Math.floor(window.innerHeight * dpr);

    // Offscreen planar reflection target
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

    // Upgraded CRT shader with 4x MSAA anti-aliasing, smooth edges & crisp scanline stripes
    const isWebGL2 = renderer.capabilities.isWebGL2;
    const crtPass = createCRTPass(THREE, renderW, renderH, { mobile: isMobile, isWebGL2 });

    // Light-themed morning illumination
    const hemiLight = new THREE.HemisphereLight("#e5f4f8", "#6d8c93", 1.15);
    scene.add(hemiLight);

    const sunLight = new THREE.DirectionalLight("#ffe8c2", 1.6);
    sunLight.position.set(42, 34, 18);
    scene.add(sunLight);

    const fillLight = new THREE.DirectionalLight("#b8dfea", 0.55);
    fillLight.position.set(-40, 22, 30);
    scene.add(fillLight);

    const softDiscTex = createSoftDiscTexture(THREE, 0.92);

    // Sky dome + Rising Sun behind central mountain shoulder + Geometric floating clouds
    const sky = buildSkyDome(THREE);
    scene.add(sky.mesh);

    const risingSun = buildRisingSun(THREE);
    scene.add(risingSun.group);

    const clouds = buildGeometricClouds(THREE);
    scene.add(clouds.group);

    // Sculpted snowy terrain + shoreline translucent ice & watertight boulders
    scene.add(buildSnowTerrain(THREE));
    const shoreline = buildShorelineDetails(THREE);
    scene.add(shoreline);

    // Real-time reflective lake surface
    const lake = buildReflectiveLake(THREE, reflectionTarget.texture);
    scene.add(lake.mesh);

    // Continuous sculpted alpine mountain range matching Image 5 (high-contrast alternating sunlit/shadow ridges)
    const mountains = buildAlpineMountainRange(THREE);
    scene.add(mountains.group);
    const mountainEdgeMats = mountains.edgeMats;

    // Watertight dark rocky foreground & mid-lake cliffs
    scene.add(buildCliffCluster(THREE, { side: -1, zBase: 16.5, seed: 11 }));
    scene.add(buildCliffCluster(THREE, { side: 1, zBase: 15.8, seed: 29 }));
    scene.add(buildCliffCluster(THREE, { side: -1, zBase: -20.5, seed: 53 }));
    scene.add(buildCliffCluster(THREE, { side: 1, zBase: -25.0, seed: 71 }));

    // Alternating low-poly pine trees matching Images 2 ("broad") and 3 ("spire")
    const pineEdgeMat = new THREE.LineBasicMaterial({
      color: new THREE.Color("#eadfbf"),
      transparent: true,
      opacity: 0.36
    });
    const pineSpots = [
      // Hero pair beside the cabin (Image 2 style broad + Image 3 style spire!)
      [-6.2, 20.8, 3.85, 0.86, "broad", 1],
      [-4.85, 22.05, 3.15, 0.78, "spire", 2],
      // Left mid/far snowbanks (alternating clusters)
      [-13.8, -6.5, 3.55, 0.78, "broad", 3],
      [-11.8, -9.8, 2.95, 0.72, "spire", 4],
      [-15.9, -28.0, 4.15, 0.88, "broad", 5],
      [-13.9, -31.8, 3.45, 0.80, "spire", 6],
      [-17.5, -33.2, 3.65, 0.82, "broad", 7],
      [-12.6, -49.5, 3.45, 0.78, "spire", 8],
      [-14.6, -53.2, 3.05, 0.72, "broad", 9],
      // Right mid/far snowbanks (alternating clusters)
      [12.8, -11.5, 3.55, 0.80, "spire", 10],
      [14.7, -14.8, 3.05, 0.74, "broad", 11],
      [16.0, -27.2, 4.25, 0.88, "spire", 12],
      [18.0, -30.5, 3.65, 0.82, "broad", 13],
      [13.8, -32.2, 3.45, 0.78, "spire", 14],
      [12.2, -50.8, 3.6, 0.80, "broad", 15],
      [14.1, -54.0, 3.1, 0.74, "spire", 16]
    ];
    pineSpots.forEach(([x, z, h, r, variant, s]) => {
      const y = Math.max(0.22, getBaseTerrainHeight(x, z) - 0.08);
      const tree = buildDetailedPineTree(THREE, { height: h, radius: r, variant, seed: s, edgeMat: pineEdgeMat });
      tree.position.set(x, y, z);
      scene.add(tree);
    });

    // Detailed cabin on left-center snowy shore
    const cabin = buildDetailedCabin(THREE, softDiscTex);
    cabin.group.position.set(-2.75, 0.24, 19.8);
    cabin.group.rotation.y = 0.44;
    scene.add(cabin.group);

    // Mooring post & rope cleanly positioned beside the moored rowboat
    const mooringPost = buildMooringPost(THREE);
    mooringPost.position.set(0.85, 0.08, 18.6);
    scene.add(mooringPost);

    const ropeMat = new THREE.LineBasicMaterial({
      color: new THREE.Color("#d4ba8b"),
      transparent: true,
      opacity: 0.9
    });
    const ropeGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0.85, 0.92, 18.6),
      new THREE.Vector3(1.38, 0.62, 18.95),
      new THREE.Vector3(1.82, 0.64, 19.25)
    ]);
    const mooringRope = new THREE.Line(ropeGeo, ropeMat);
    scene.add(mooringRope);

    // Detailed hollow wooden rowboat positioned with generous clearance from cabin & stump
    const boat = buildDetailedBoat(THREE);
    boat.group.position.set(2.35, 0.06, 20.0);
    boat.group.rotation.y = 0.42;
    scene.add(boat.group);

    // Subtle trailing water spray particles behind moving boat
    const spray = buildBoatSpray(THREE, softDiscTex, isMobile ? 16 : 28);
    spray.sprites.forEach((s) => scene.add(s.sprite));

    // Minor multi-depth falling snow
    const snow = buildFallingSnow(THREE, softDiscTex, isMobile ? 190 : 340);
    scene.add(snow.points);

    // Graceful boat spline path: parked beside cabin → middle of lake → approaching the mountain peak
    const boatCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(2.35, 0.06, 20.0),
      new THREE.Vector3(1.2, 0.06, 9.2),
      new THREE.Vector3(-1.2, 0.06, -10.5),
      new THREE.Vector3(1.1, 0.06, -29.0),
      new THREE.Vector3(0.2, 0.06, -47.0),
      new THREE.Vector3(0.0, 0.06, -54.0)
    ]);

    const camPosCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0.0, 5.1, 34.6),   // Opening vista matching uploaded image
      new THREE.Vector3(-0.9, 4.4, 22.8),  // Pushing off past the cabin
      new THREE.Vector3(0.6, 4.2, 3.6),    // Middle of the lake
      new THREE.Vector3(-1.0, 4.5, -16.5), // Approaching mountain valley
      new THREE.Vector3(0.2, 3.9, -35.8),  // Valley entrance
      new THREE.Vector3(0.6, 3.2, -45.5)   // Foot of peak before lifting
    ]);

    const lookBasePos = new THREE.Vector3();
    const boatPos = new THREE.Vector3();
    const boatAhead = new THREE.Vector3();
    const camTarget = new THREE.Vector3();
    const camPos = new THREE.Vector3();
    const reflMatrix = new THREE.Matrix4();
    const mouseTarget = new THREE.Vector2(0, 0);
    const mouseSmooth = new THREE.Vector2(0, 0);

    let scrollProgress = 0;
    let prevTravelT = 0;
    let wakeIntensity = 0;
    let crtTargetEnabled = 1.0;
    let crtCurrentEnabled = 1.0;
    let rafId = null;
    let disposed = false;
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
      const nextDpr = Math.min(window.devicePixelRatio || 1, w <= 900 ? 1.5 : 2);
      const nextScale = w <= 900 ? 0.4 : 0.55;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      reflCamera.aspect = camera.aspect;
      reflCamera.updateProjectionMatrix();
      renderer.setPixelRatio(nextDpr);
      renderer.setSize(w, h, false);
      crtPass.setSize(Math.floor(w * nextDpr), Math.floor(h * nextDpr));
      reflectionTarget.setSize(
        Math.max(256, Math.floor(w * nextDpr * nextScale)),
        Math.max(180, Math.floor(h * nextDpr * nextScale))
      );
    };

    window.addEventListener("pointermove", handlePointerMove, { passive: true });
    window.addEventListener("resize", handleResize);

    const renderFrame = (dt) => {
      elapsed += dt;

      crtCurrentEnabled = lerp(crtCurrentEnabled, crtTargetEnabled, Math.min(1, dt * 8));
      crtPass.uniforms.uEnabled.value = crtCurrentEnabled;
      crtPass.uniforms.uTime.value = elapsed;

      mouseSmooth.x = lerp(mouseSmooth.x, mouseTarget.x, Math.min(1, dt * 3.5));
      mouseSmooth.y = lerp(mouseSmooth.y, mouseTarget.y, Math.min(1, dt * 3.5));

      const travelT = smoothstep(timeline.movementStart, timeline.movementEnd, scrollProgress);
      const finaleT = smoothstep(timeline.sunriseStart, timeline.sunriseEnd, scrollProgress);

      const travelDelta = Math.abs(travelT - prevTravelT) / Math.max(dt, 0.001);
      prevTravelT = travelT;
      const desiredWake = clamp01(travelDelta * 3.4 + (travelT > 0.01 && travelT < 0.99 ? 0.28 : 0.0));
      wakeIntensity = lerp(wakeIntensity, desiredWake, Math.min(1, dt * 4.5));

      boatCurve.getPointAt(travelT, boatPos);
      boatCurve.getPointAt(Math.min(1, travelT + 0.018), boatAhead);

      const bob = reducedMotion ? 0 : Math.sin(elapsed * 1.45) * 0.055;
      const roll = reducedMotion ? 0 : Math.sin(elapsed * 1.05 + 0.6) * 0.03;
      const pitch = reducedMotion ? 0 : Math.cos(elapsed * 1.2) * 0.018;

      boat.group.position.set(boatPos.x, boatPos.y + bob, boatPos.z);

      const travelHeading = Math.atan2(-(boatAhead.x - boatPos.x), -(boatAhead.z - boatPos.z));
      boat.group.rotation.y = lerp(0.42, travelHeading, smoothstep(0.0, 0.14, travelT));
      boat.group.rotation.z = roll;
      boat.group.rotation.x = pitch;

      // Mooring rope smoothly fades away as the boat leaves the shore post
      ropeMat.opacity = (1.0 - smoothstep(0.0, 0.045, travelT)) * 0.9;
      mooringRope.visible = ropeMat.opacity > 0.02;

      const oarActive = smoothstep(0.0, 0.08, travelT) * (1.0 - smoothstep(0.92, 1.0, travelT));
      const strokePhase = travelT * 30.0 + (reducedMotion ? 0 : elapsed * 0.55 * oarActive);
      const sweep = Math.sin(strokePhase) * 0.36 * oarActive;
      const dip = Math.cos(strokePhase) * 0.11 * oarActive;
      boat.leftOar.rotation.y = lerp(0.18, sweep, oarActive);
      boat.leftOar.rotation.z = lerp(-0.14, -0.05 + dip, oarActive);
      boat.rightOar.rotation.y = lerp(-0.18, -sweep, oarActive);
      boat.rightOar.rotation.z = lerp(0.14, 0.05 - dip, oarActive);

      // Camera gliding along spline, then lifting up toward peak for rising sun finale
      camPosCurve.getPointAt(travelT, camPos);
      camPos.x += mouseSmooth.x * 0.38;
      camPos.y += -mouseSmooth.y * 0.22 + finaleT * 5.2;
      camPos.z -= finaleT * 3.5;

      lookBasePos.set(
        lerp(0.0, boatPos.x * 0.5, travelT) + mouseSmooth.x * 0.25,
        lerp(6.4, 8.6, travelT),
        lerp(-38.0, -108.0, travelT)
      );
      camTarget.copy(lookBasePos);
      camTarget.y = lerp(lookBasePos.y, 29.2, finaleT);
      camTarget.x = lerp(lookBasePos.x, 3.6, finaleT);
      camTarget.z = lerp(lookBasePos.z, -112.0, finaleT);

      camera.position.copy(camPos);
      camera.lookAt(camTarget);
      camera.rotation.z += Math.sin(travelT * Math.PI * 2.0) * 0.012 * (1.0 - finaleT);

      // Rising sun slowly emerges from behind the central snow peak shoulder during finale
      risingSun.group.position.set(lerp(11.5, 9.5, finaleT), lerp(22.0, 56.5, finaleT), -138.0);
      risingSun.uniforms.uTime.value = elapsed;
      risingSun.uniforms.uSunRise.value = finaleT;
      risingSun.group.lookAt(camera.position);

      sky.uniforms.uSunRise.value = finaleT;
      sky.uniforms.uTime.value = elapsed;

      scene.fog.color.copy(fogColorStart).lerp(fogColorEnd, finaleT);
      scene.fog.density = lerp(0.0044, 0.0034, finaleT);

      sunLight.intensity = lerp(1.6, 2.08, finaleT);
      sunLight.position.set(lerp(42, 18, finaleT), lerp(34, 48, finaleT), lerp(18, -32, finaleT));
      hemiLight.intensity = lerp(1.15, 1.32, finaleT);

      const edgeCool = new THREE.Color("#d9f5fb");
      const edgeWarm = new THREE.Color("#ffeec9");
      const blendedEdge = edgeCool.lerp(edgeWarm, finaleT * 0.72);
      for (let i = 0; i < mountainEdgeMats.length; i++) {
        mountainEdgeMats[i].color.copy(blendedEdge);
      }

      cabin.update(elapsed);
      clouds.update(elapsed);
      spray.update(elapsed, boatPos, wakeIntensity);
      if (!reducedMotion) {
        snow.update(dt, elapsed, camPos, finaleT);
      }

      // ---- Planar Real-Time Lake Reflection Pass ----
      reflCamera.fov = camera.fov;
      reflCamera.aspect = camera.aspect;
      reflCamera.position.set(camPos.x, -camPos.y, camPos.z);
      reflCamera.up.set(0, 1, 0);
      reflCamera.lookAt(camTarget.x, -camTarget.y, camTarget.z);
      reflCamera.updateMatrixWorld();
      reflCamera.updateProjectionMatrix();

      reflMatrix.multiplyMatrices(reflCamera.projectionMatrix, reflCamera.matrixWorldInverse);
      lake.uniforms.uReflMatrix.value.copy(reflMatrix);
      lake.uniforms.uTime.value = elapsed;
      lake.uniforms.uBoatPos.value.set(boatPos.x, boatPos.z);
      lake.uniforms.uWakeIntensity.value = wakeIntensity;
      lake.uniforms.uSunRise.value = finaleT;

      lake.mesh.visible = false;
      snow.points.visible = false;
      renderer.clippingPlanes = [waterClipPlane];
      renderer.setRenderTarget(reflectionTarget);
      renderer.render(scene, reflCamera);
      renderer.setRenderTarget(null);
      renderer.clippingPlanes = [];
      lake.mesh.visible = true;
      snow.points.visible = true;

      // ---- Final Scene + Crisp CRT Shader Pass ----
      crtPass.render(renderer, scene, camera);
    };

    const animate = (now) => {
      if (disposed) return;
      const dt = Math.min((now - lastTime) / 1000, 0.05);
      lastTime = now;
      renderFrame(dt);
      rafId = requestAnimationFrame(animate);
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
