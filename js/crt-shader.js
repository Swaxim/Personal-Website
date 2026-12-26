/**
 * Anti-aliased CRT post-processing pass:
 * - Enables 4x MSAA on WebGL2 so polygon edges, pine cones & cabin lines render razor smooth
 * - Keeps screen curvature gentle (matching the uploaded reference image)
 * - Keeps RGB chromatic aberration virtually ZERO across the center (only delicate far-corner tint)
 * - Crisp, clearly visible horizontal CRT scanline stripes + subtle warm halation bloom
 */
export function createCRTPass(THREE, width, height, { mobile = false, isWebGL2 = true } = {}) {
  const renderTarget = new THREE.WebGLRenderTarget(width, height, {
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    format: THREE.RGBAFormat,
    type: THREE.UnsignedByteType,
    // 4x MSAA on desktop WebGL2; 0 on mobile for rock-solid iOS Safari / Android GPU performance
    samples: isWebGL2 ? (mobile ? 0 : 4) : 0
  });

  const postScene = new THREE.Scene();
  const postCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  const uniforms = {
    tDiffuse: { value: renderTarget.texture },
    uResolution: { value: new THREE.Vector2(width, height) },
    uTime: { value: 0 },
    uEnabled: { value: 1.0 },
    uCurvature: { value: mobile ? 0.011 : 0.025 },
    uScanlineStrength: { value: mobile ? 0.11 : 0.14 },
    // Tiny outer-corner-only fringe so trees, cabin, and central mountain stay silky smooth
    uAberration: { value: mobile ? 0.0007 : 0.0011 },
    uVignette: { value: mobile ? 0.22 : 0.28 },
    uGrain: { value: mobile ? 0.006 : 0.011 },
    uBloom: { value: mobile ? 0.0 : 0.28 }
  };

  const vertexShader = /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = vec4(position.xy, 0.0, 1.0);
    }
  `;

  const fragmentShader = /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform vec2 uResolution;
    uniform float uTime;
    uniform float uEnabled;
    uniform float uCurvature;
    uniform float uAberration;
    uniform float uScanlineStrength;
    uniform float uVignette;
    uniform float uGrain;
    uniform float uBloom;

    varying vec2 vUv;

    vec2 barrelCurve(vec2 uv, float k) {
      vec2 centered = uv * 2.0 - 1.0;
      float r2 = dot(centered, centered);
      centered *= 1.0 + k * r2;
      return centered * 0.5 + 0.5;
    }

    float hash(vec2 p) {
      return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
    }

    vec3 sampleSoftBloom(vec2 uv, vec2 texel) {
      vec3 acc = vec3(0.0);
      vec2 offsets[8];
      offsets[0] = vec2( 2.0,  0.0);
      offsets[1] = vec2(-2.0,  0.0);
      offsets[2] = vec2( 0.0,  2.0);
      offsets[3] = vec2( 0.0, -2.0);
      offsets[4] = vec2( 3.2,  3.2);
      offsets[5] = vec2(-3.2,  3.2);
      offsets[6] = vec2( 3.2, -3.2);
      offsets[7] = vec2(-3.2, -3.2);

      for (int i = 0; i < 8; i++) {
        vec2 sUv = clamp(uv + offsets[i] * texel * 2.1, 0.001, 0.999);
        vec3 s = texture2D(tDiffuse, sUv).rgb;
        float lum = dot(s, vec3(0.299, 0.587, 0.114));
        float weight = smoothstep(0.50, 0.96, lum);
        acc += s * weight;
      }
      return acc * 0.125;
    }

    void main() {
      vec2 rawUv = vUv;
      vec2 curvedUv = barrelCurve(rawUv, uCurvature * uEnabled);

      vec2 edgeDist = abs(curvedUv - 0.5) * 2.0;
      float outerMask = 1.0;
      if (uEnabled > 0.001) {
        vec2 corner = max(edgeDist - 0.978, 0.0);
        float cLen = length(corner);
        float maskCurved = 1.0 - smoothstep(0.006, 0.044, cLen);
        float bounds = step(0.0, curvedUv.x) * step(curvedUv.x, 1.0)
                     * step(0.0, curvedUv.y) * step(curvedUv.y, 1.0);
        outerMask = mix(1.0, maskCurved * bounds, uEnabled);
      }

      vec2 safeUv = clamp(curvedUv, 0.001, 0.999);

      // Virtually zero chromatic aberration in the center & mid frame — only far corners carry a soft tint
      vec2 dir = safeUv - 0.5;
      float distFromCenter = length(dir);
      float abAmount = uAberration * uEnabled * pow(clamp(distFromCenter * 1.42, 0.0, 1.15), 3.0);
      vec2 abOffset = dir * abAmount * 5.5;

      float r = texture2D(tDiffuse, clamp(safeUv + abOffset, 0.001, 0.999)).r;
      float g = texture2D(tDiffuse, safeUv).g;
      float b = texture2D(tDiffuse, clamp(safeUv - abOffset, 0.001, 0.999)).b;
      vec3 color = vec3(r, g, b);

      // Soft warm halation bloom on desktop (skipped cleanly on mobile phones to save 8 texture fetches/pixel!)
      if (uBloom > 0.01) {
        vec2 texel = 1.0 / max(uResolution, vec2(1.0));
        vec3 bloom = sampleSoftBloom(safeUv, texel);
        color += bloom * vec3(1.06, 1.01, 0.94) * (uBloom * mix(0.45, 1.0, uEnabled));
      }

      // Self-contained ACES filmic tone mapping & sRGB encode
      vec3 exposed = color * 1.05;
      vec3 mapped = clamp((exposed * (2.51 * exposed + 0.03)) / (exposed * (2.43 * exposed + 0.59) + 0.14), 0.0, 1.0);
      vec3 postCol = pow(mapped, vec3(1.0 / 2.2));

      // Crisp rhythmic horizontal CRT scanline stripes matching the uploaded image
      float rowPx = gl_FragCoord.y;
      float stripeFine = 0.5 + 0.5 * sin(rowPx * 1.95);
      float stripeMask = 1.0 - (uScanlineStrength * uEnabled) * (1.0 - smoothstep(0.08, 0.92, stripeFine));

      // Ultra-gentle broad analog drift band
      float rollBand = sin((safeUv.y * 4.5 + uTime * 0.065) * 6.2831853) * 0.5 + 0.5;
      float broadShade = 1.0 - (0.022 * uEnabled) * (1.0 - rollBand);
      postCol *= stripeMask * broadShade;

      // Subtle analog film grain (no harsh static)
      float slowTime = floor(uTime * 12.0) * 0.037;
      float noise = hash(gl_FragCoord.xy * 0.65 + slowTime) - 0.5;
      postCol += noise * uGrain * uEnabled;

      // Smooth outer-corner vignette
      float vig = smoothstep(0.48, 1.18, distFromCenter * 1.44);
      postCol *= 1.0 - vig * uVignette * uEnabled;

      // Gentle curved bezel edge border
      vec3 bezelColor = vec3(0.09, 0.14, 0.17);
      postCol = mix(bezelColor, postCol, outerMask);

      gl_FragColor = vec4(postCol, 1.0);
    }
  `;

  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader,
    fragmentShader,
    depthTest: false,
    depthWrite: false,
    toneMapped: false
  });

  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  postScene.add(quad);

  return {
    renderTarget,
    uniforms,
    render(renderer, scene, camera) {
      renderer.setRenderTarget(renderTarget);
      renderer.render(scene, camera);
      renderer.setRenderTarget(null);
      renderer.render(postScene, postCamera);
    },
    setSize(newWidth, newHeight) {
      renderTarget.setSize(newWidth, newHeight);
      uniforms.uResolution.value.set(newWidth, newHeight);
    },
    dispose() {
      renderTarget.dispose();
      quad.geometry.dispose();
      material.dispose();
    }
  };
}
