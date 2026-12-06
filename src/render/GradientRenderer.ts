/**
 * WebGL2 gradient field — perceptual (OKLab) blending.
 *
 * Pass 1 (splat): every track is an instanced Gaussian influence field,
 * additively blended into half-float targets at reduced resolution:
 *   A = Σw·L, Σw·a, Σw·b, Σw          (OKLab — blends perceptually)
 *   B = Σw·discovery, Σw·highlight, Σw·texture, Σw·motion
 *   C = Σw·chroma                      (for chroma-preserving blends)
 * Broad, overlapping kernels; no thresholds, so there are no blob edges.
 * Points outside the view (plus kernel radius) are culled on the CPU, so
 * each pixel only sums its nearby anchors. This pass re-runs only when the
 * camera or the points change.
 *
 * Pass 2 (resolve, every frame): normalise; optional chroma preservation
 * (C = mix(|ā,b̄|, mean C, k)); bounded two-octave simplex domain warp;
 * playback expression around the playing track; in-shader gamut mapping
 * (chroma reduction at constant L and h); mood lens, discovery veil,
 * atmosphere; sRGB with triangular dither against banding.
 */
import type { CameraState, FieldRenderer, FieldUniforms, RenderPoint } from './types';

const SPLAT_VS = `#version 300 es
precision highp float;
layout(location=0) in vec2 aPos;
layout(location=1) in vec3 aLab;
layout(location=2) in vec4 aParams; // presence, highlight, texture, motion
layout(location=3) in float aDiscovery;
uniform vec2 uCam;
uniform float uScale;
uniform vec2 uView;
uniform float uSigma;
out vec2 vQ;
out vec3 vLab;
out vec4 vParams;
out float vDisc;
void main() {
  vec2 corner = vec2(float(gl_VertexID & 1), float((gl_VertexID >> 1) & 1)) * 2.0 - 1.0;
  float radius = uSigma * 3.0;
  vec2 world = aPos + corner * radius;
  vec2 px = (world - uCam) * uScale;
  gl_Position = vec4(px / (uView * 0.5), 0.0, 1.0);
  vQ = corner;
  vLab = aLab;
  vParams = aParams;
  vDisc = aDiscovery;
}`;

const SPLAT_FS = `#version 300 es
precision highp float;
in vec2 vQ;
in vec3 vLab;
in vec4 vParams;
in float vDisc;
uniform float uMood;
layout(location=0) out vec4 oA;
layout(location=1) out vec4 oB;
layout(location=2) out vec4 oC;
void main() {
  float r2 = dot(vQ, vQ);
  if (r2 > 1.0) discard;
  float presence = vParams.x;
  float hl = vParams.y;
  float moodW = mix(1.0, mix(0.28, 1.25, hl), uMood);
  float discW = mix(1.0, 0.55, vDisc);
  float fall = 1.0 - r2;
  float w = exp(-4.0 * r2) * fall * fall * presence * moodW * discW;
  oA = vec4(vLab * w, w);
  oB = vec4(vDisc * w, hl * w, vParams.z * w, vParams.w * w);
  oC = vec4(length(vLab.yz) * w, 0.0, 0.0, w);
}`;

const QUAD_VS = `#version 300 es
precision highp float;
out vec2 vUv;
void main() {
  vec2 p = vec2(float(gl_VertexID & 1), float((gl_VertexID >> 1) & 1));
  vUv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

const RESOLVE_FS = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uA;
uniform sampler2D uB;
uniform sampler2D uC;
uniform sampler2D uAmb;
uniform sampler2D uAmbB;
uniform sampler2D uAmbC;
uniform float uTime;
uniform float uAnimate;
uniform float uMood;
uniform vec3 uMeanLab;
uniform vec3 uTint;
uniform float uExposure;
uniform vec2 uRes;
uniform float uPreserve;
uniform vec4 uPlay;   // xy: uv of playing track, z: radius (uv, y-scaled), w: amount
uniform vec3 uModLCH; // lightness delta, chroma scale, hue degrees
uniform vec4 uModFx;  // bass, ripple, pulse, gain (1 estimated, >1.5 measured)
out vec4 outColor;

// ── 2D simplex noise (Gustavson / McEwan, public domain) ──
vec3 permute(vec3 x) { return mod(((x * 34.0) + 1.0) * x, 289.0); }
float snoise(vec2 v) {
  const vec4 C = vec4(0.211324865405187, 0.366025403784439, -0.577350269189626, 0.024390243902439);
  vec2 i = floor(v + dot(v, C.yy));
  vec2 x0 = v - i + dot(i, C.xx);
  vec2 i1 = (x0.x > x0.y) ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
  vec4 x12 = x0.xyxy + C.xxzz;
  x12.xy -= i1;
  i = mod(i, 289.0);
  vec3 p = permute(permute(i.y + vec3(0.0, i1.y, 1.0)) + i.x + vec3(0.0, i1.x, 1.0));
  vec3 m = max(0.5 - vec3(dot(x0, x0), dot(x12.xy, x12.xy), dot(x12.zw, x12.zw)), 0.0);
  m = m * m; m = m * m;
  vec3 x = 2.0 * fract(p * C.www) - 1.0;
  vec3 h = abs(x) - 0.5;
  vec3 ox = floor(x + 0.5);
  vec3 a0 = x - ox;
  m *= 1.79284291400159 - 0.85373472095314 * (a0 * a0 + h * h);
  vec3 g;
  g.x = a0.x * x0.x + h.x * x0.y;
  g.yz = a0.yz * x12.xz + h.yz * x12.yw;
  return 130.0 * dot(m, g);
}
// two octaves, returns roughly -1..1 per axis
vec2 warp2(vec2 p, float t) {
  vec2 o1 = vec2(snoise(p + vec2(t * 0.11, t * 0.07)), snoise(p + vec2(5.2 - t * 0.09, 1.3 + t * 0.05)));
  vec2 q = p * 2.03 + o1 * 0.35;
  vec2 o2 = vec2(snoise(q + vec2(-t * 0.17, 3.1)), snoise(q + vec2(7.7, t * 0.13)));
  return o1 * 0.67 + o2 * 0.33;
}
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }

vec3 labToLinear(vec3 c) {
  float l_ = c.x + 0.3963377774 * c.y + 0.2158037573 * c.z;
  float m_ = c.x - 0.1055613458 * c.y - 0.0638541728 * c.z;
  float s_ = c.x - 0.0894841775 * c.y - 1.2914855480 * c.z;
  vec3 lms = vec3(l_ * l_ * l_, m_ * m_ * m_, s_ * s_ * s_);
  return vec3(
     4.0767416621 * lms.x - 3.3077115913 * lms.y + 0.2309699292 * lms.z,
    -1.2684380046 * lms.x + 2.6097574011 * lms.y - 0.3413193965 * lms.z,
    -0.0041960863 * lms.x - 0.7034186147 * lms.y + 1.7076147010 * lms.z);
}
bool inGamut(vec3 c) { return all(greaterThanEqual(c, vec3(-0.001))) && all(lessThanEqual(c, vec3(1.001))); }
// gamut mapping: keep L and hue, reduce chroma (binary search)
vec3 labToLinearMapped(vec3 lab) {
  vec3 rgb = labToLinear(lab);
  if (inGamut(rgb)) return rgb;
  float lo = 0.0, hi = 1.0;
  for (int i = 0; i < 8; i++) {
    float mid = 0.5 * (lo + hi);
    if (inGamut(labToLinear(vec3(lab.x, lab.yz * mid)))) lo = mid; else hi = mid;
  }
  return clamp(labToLinear(vec3(lab.x, lab.yz * lo)), 0.0, 1.0);
}
vec3 toSrgb(vec3 c) {
  c = clamp(c, 0.0, 1.0);
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}
// chroma-preserving normalisation of an accumulated OKLab sample
vec3 resolveLab(vec4 A, float Csum, float k) {
  vec3 lab = A.xyz / A.w;
  float mag = length(lab.yz);
  float Cmean = Csum / A.w;
  // Where opposing hues cancel, the mean hue is undefined; restoring chroma
  // there would create a sharp pinwheel. Fade preservation out as the
  // vectors cancel (mag/Cmean → 0), back to plain OKLab.
  float keff = k * smoothstep(0.12, 0.45, mag / max(1e-5, Cmean));
  if (keff > 0.0 && mag > 1e-5) {
    float target = mix(mag, Cmean, keff);
    lab.yz *= target / mag;
  }
  return lab;
}
mat2 rot(float d) { float r = radians(d); return mat2(cos(r), sin(r), -sin(r), cos(r)); }

void main() {
  vec2 aspect = vec2(uRes.x / uRes.y, 1.0);
  vec4 a0 = texture(uA, vUv);
  vec4 b0 = texture(uB, vUv);
  float motion = a0.w > 1e-4 ? b0.w / a0.w : 0.0;

  // playback influence (0 outside the playing track's neighbourhood)
  vec2 dp = (vUv - uPlay.xy) * aspect;
  float dist = length(dp);
  float infl = uPlay.w * exp(-dist * dist / max(1e-4, uPlay.z * uPlay.z));

  // bounded two-octave simplex domain warp — organic, never turbulent
  float amp = min(0.03, (0.012 + 0.014 * motion) * uAnimate);
  vec2 warp = warp2(vUv * aspect * 2.2, uTime * (0.3 + motion * 0.7)) * amp;
  // bass → broad, slow radial waves; highs → fine ripples (bounded)
  vec2 dir = dist > 1e-4 ? dp / dist : vec2(0.0);
  warp += dir * sin(dist * 18.0 - uTime * 2.2) * 0.010 * uModFx.w * uModFx.x * infl * uAnimate;
  warp += vec2(snoise(vUv * aspect * 38.0 + uTime * 1.4), snoise(vUv * aspect * 38.0 - uTime * 1.2)) * 0.0025 * uModFx.w * uModFx.y * infl * uAnimate;
  // measured audio only (gain > 1): the view breathes with the bass
  float live = step(1.5, uModFx.w);
  warp += (vUv - 0.5) * (-0.07 * live * uModFx.x * infl * uAnimate);
  vec2 uv = vUv + warp;

  vec4 A = texture(uA, uv);
  vec4 B = texture(uB, uv);
  float Csum = texture(uC, uv).r;
  float W = A.w;
  vec4 amb = texture(uAmb, uv);
  float ambC = texture(uAmbC, uv).r;
  vec3 ambLab = amb.w > 1e-5 ? resolveLab(amb, ambC, uPreserve) : uMeanLab;
  // Multi-scale interpolation: far from every anchor, the normalised fine
  // field degenerates into hard Voronoi-like cells (the ratio of two tiny
  // Gaussians changes exponentially). There, take colour from the broad
  // ambient field instead; near anchors the fine field takes over.
  float conf = smoothstep(0.03, 0.6, W);
  vec3 lab = mix(ambLab, W > 1e-5 ? resolveLab(A, Csum, uPreserve) : ambLab, conf);
  // the same multi-scale rule for every normalised channel
  vec4 ambB = texture(uAmbB, uv);
  vec3 coarse = amb.w > 1e-5 ? vec3(ambB.g, ambB.r, ambB.b) / amb.w : vec3(1.0, 0.0, 0.0);
  vec3 fine = W > 1e-5 ? vec3(B.g, B.r, B.b) / W : coarse;
  vec3 ch = mix(coarse, fine, conf);
  float hl = ch.x;
  float disc = ch.y;
  float tex = ch.z;

  // playback expression: bounded lightness / chroma / hue modulation + pulse
  lab.x += (uModLCH.x + uModFx.z * 0.025) * infl;
  // measured audio: beats lift the light, bass deepens the colour (bounded: ≤ +0.09 L, ≤ ×1.15 chroma)
  lab.x += 0.09 * live * uModFx.z * infl * uAnimate;
  lab.yz *= 1.0 + 0.15 * live * uModFx.x * infl * uAnimate;
  lab.yz = rot(uModLCH.z * infl) * lab.yz * mix(1.0, uModLCH.y, infl);

  float cover = 1.0 - exp(-W * 2.2);
  const float K = 0.06;
  vec3 bg = labToLinearMapped(ambLab) * 0.42 * (amb.w / (amb.w + K)) + labToLinearMapped(uMeanLab) * 0.16 * (K / (amb.w + K)) + vec3(0.004, 0.003, 0.008);
  vec3 c = mix(bg, labToLinearMapped(lab), cover);

  // mood lens
  float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float lit = smoothstep(0.25, 0.75, hl);
  vec3 dim = mix(vec3(luma), c, 0.4) * 0.42;
  c = mix(c, mix(dim, c * 1.12, lit), uMood);

  // discovery veil
  float sp = hash(floor(gl_FragCoord.xy * 0.35) + floor(uTime * 6.0 * uAnimate));
  float sheen = 0.5 + 0.5 * sin((vUv.x + vUv.y) * 9.0 + uTime * 0.6 * uAnimate);
  c = mix(c, c * 0.8 + vec3(0.05, 0.055, 0.07) + 0.06 * sheen, disc * 0.55);
  c += disc * smoothstep(0.82, 0.98, sp) * 0.12 * cover;

  c *= uTint * uExposure;
  vec2 d = vUv - 0.5;
  c *= 1.0 - dot(d, d) * 0.55;

  vec3 s = toSrgb(c);
  // timbre grain — rougher music, grainier surface
  float g = hash(gl_FragCoord.xy + fract(uTime * 7.0) * 100.0 * uAnimate) - 0.5;
  s += g * (0.012 + 0.045 * tex);
  // triangular-PDF dither (±1 LSB) against banding in slow gradients
  float d1 = hash(gl_FragCoord.xy * 1.37 + 3.1);
  float d2 = hash(gl_FragCoord.xy * 0.71 + 7.9);
  s += (d1 + d2 - 1.0) / 255.0;
  outColor = vec4(s, 1.0);
}`;

function compile(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const s = gl.createShader(type)!;
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error('Shader compile failed: ' + gl.getShaderInfoLog(s));
  return s;
}

function program(gl: WebGL2RenderingContext, vs: string, fs: string): WebGLProgram {
  const p = gl.createProgram()!;
  gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, vs));
  gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('Program link failed: ' + gl.getProgramInfoLog(p));
  return p;
}

const FLOATS_PER_INSTANCE = 2 + 3 + 4 + 1;

/** Shared linear-sRGB → OKLab used for the mean background colour. */
function linToLab(r: number, g: number, b: number): [number, number, number] {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}

export class WebGLGradientRenderer implements FieldRenderer {
  readonly kind = 'webgl2' as const;
  private gl: WebGL2RenderingContext;
  private splatProg: WebGLProgram;
  private resolveProg: WebGLProgram;
  private vao: WebGLVertexArrayObject;
  private quadVao: WebGLVertexArrayObject;
  private instBuf: WebGLBuffer;
  private instData = new Float32Array(FLOATS_PER_INSTANCE * 256);
  private fbo: WebGLFramebuffer | null = null;
  private texA: WebGLTexture | null = null;
  private texB: WebGLTexture | null = null;
  private texC: WebGLTexture | null = null;
  /** Tiny, very blurred copy of the field: fills the screen edge to edge. */
  private ambFbo: WebGLFramebuffer | null = null;
  private texAmb: WebGLTexture | null = null;
  private texAmbB: WebGLTexture | null = null;
  private texAmbC: WebGLTexture | null = null;
  private ambW = 48;
  private ambH = 32;
  private accW = 1;
  private accH = 1;
  private cssW = 1;
  private cssH = 1;
  private lastCam: CameraState = { x: 0, y: 0, scale: 1 };
  /** Instances drawn in the last splat pass (after culling) — for diagnostics. */
  drawn = 0;
  private uSplat: Record<string, WebGLUniformLocation | null> = {};
  private uResolve: Record<string, WebGLUniformLocation | null> = {};

  constructor(private canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, premultipliedAlpha: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error('WebGL2 unavailable');
    if (!gl.getExtension('EXT_color_buffer_float') && !gl.getExtension('EXT_color_buffer_half_float'))
      throw new Error('Float render targets unavailable');
    this.gl = gl;
    this.splatProg = program(gl, SPLAT_VS, SPLAT_FS);
    this.resolveProg = program(gl, QUAD_VS, RESOLVE_FS);
    for (const n of ['uCam', 'uScale', 'uView', 'uSigma', 'uMood']) this.uSplat[n] = gl.getUniformLocation(this.splatProg, n);
    for (const n of ['uA', 'uB', 'uC', 'uAmb', 'uAmbB', 'uAmbC', 'uTime', 'uAnimate', 'uMood', 'uMeanLab', 'uTint', 'uExposure', 'uRes', 'uPreserve', 'uPlay', 'uModLCH', 'uModFx'])
      this.uResolve[n] = gl.getUniformLocation(this.resolveProg, n);

    this.vao = gl.createVertexArray()!;
    this.instBuf = gl.createBuffer()!;
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instBuf);
    const stride = FLOATS_PER_INSTANCE * 4;
    const attr = (loc: number, size: number, offset: number) => {
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, stride, offset * 4);
      gl.vertexAttribDivisor(loc, 1);
    };
    attr(0, 2, 0);
    attr(1, 3, 2);
    attr(2, 4, 5);
    attr(3, 1, 9);
    gl.bindVertexArray(null);
    this.quadVao = gl.createVertexArray()!;
  }

  resize(cssW: number, cssH: number, dpr: number) {
    const gl = this.gl;
    this.cssW = cssW;
    this.cssH = cssH;
    const ratio = Math.min(dpr, 1.5);
    this.canvas.width = Math.max(1, Math.round(cssW * ratio));
    this.canvas.height = Math.max(1, Math.round(cssH * ratio));
    const long = Math.max(cssW, cssH);
    const accScale = Math.min(0.5, 560 / long);
    this.accW = Math.max(16, Math.round(cssW * accScale));
    this.accH = Math.max(16, Math.round(cssH * accScale));

    for (const t of [this.texA, this.texB, this.texC, this.texAmb, this.texAmbB, this.texAmbC]) if (t) gl.deleteTexture(t);
    for (const f of [this.fbo, this.ambFbo]) if (f) gl.deleteFramebuffer(f);
    this.ambW = Math.max(8, Math.round(cssW / 28));
    this.ambH = Math.max(8, Math.round(cssH / 28));
    const mk = (w = this.accW, h = this.accH) => {
      const t = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return t;
    };
    this.texA = mk();
    this.texB = mk();
    this.texC = mk();
    this.fbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.texA, 0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, this.texB, 0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT2, gl.TEXTURE_2D, this.texC, 0);
    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    this.texAmb = mk(this.ambW, this.ambH);
    this.texAmbB = mk(this.ambW, this.ambH);
    this.texAmbC = mk(this.ambW, this.ambH);
    this.ambFbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.ambFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.texAmb, 0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, this.texAmbB, 0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT2, gl.TEXTURE_2D, this.texAmbC, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (status !== gl.FRAMEBUFFER_COMPLETE) throw new Error('Accumulation framebuffer incomplete: ' + status);
  }

  render(points: RenderPoint[], cam: CameraState, u: FieldUniforms, splatsDirty: boolean) {
    const gl = this.gl;
    if (splatsDirty) {
      this.lastCam = { ...cam };
      const ambSigma = Math.max(u.sigma * 2.6, Math.min(this.cssW, this.cssH) / cam.scale / 5);
      // CPU culling: keep only anchors whose (broadest) kernel reaches the view
      const reach = ambSigma * 3;
      const hx = this.cssW / 2 / cam.scale + reach;
      const hy = this.cssH / 2 / cam.scale + reach;
      let n = 0;
      const need = points.length * FLOATS_PER_INSTANCE;
      if (this.instData.length < need) this.instData = new Float32Array(need * 2);
      const d = this.instData;
      for (const p of points) {
        if (p.presence < 0.004) continue;
        if (Math.abs(p.x - cam.x) > hx || Math.abs(p.y - cam.y) > hy) continue;
        const o = n * FLOATS_PER_INSTANCE;
        d[o] = p.x;
        d[o + 1] = p.y;
        d[o + 2] = p.lab[0];
        d[o + 3] = p.lab[1];
        d[o + 4] = p.lab[2];
        d[o + 5] = p.presence;
        d[o + 6] = p.highlight;
        d[o + 7] = p.texture;
        d[o + 8] = p.motion;
        d[o + 9] = p.discovery;
        n++;
      }
      this.drawn = n;
      for (const pass of [0, 1]) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, pass === 0 ? this.fbo : this.ambFbo);
        gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1, gl.COLOR_ATTACHMENT2]);
        gl.viewport(0, 0, pass === 0 ? this.accW : this.ambW, pass === 0 ? this.accH : this.ambH);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        if (n === 0) continue;
        gl.useProgram(this.splatProg);
        gl.uniform2f(this.uSplat.uCam, cam.x, cam.y);
        gl.uniform1f(this.uSplat.uScale, cam.scale);
        gl.uniform2f(this.uSplat.uView, this.cssW, this.cssH);
        gl.uniform1f(this.uSplat.uSigma, pass === 0 ? u.sigma : ambSigma);
        gl.uniform1f(this.uSplat.uMood, u.moodActive ? 1 : 0);
        gl.bindVertexArray(this.vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.instBuf);
        if (pass === 0) gl.bufferData(gl.ARRAY_BUFFER, d.subarray(0, n * FLOATS_PER_INSTANCE), gl.DYNAMIC_DRAW);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n);
        gl.disable(gl.BLEND);
        gl.bindVertexArray(null);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }

    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.useProgram(this.resolveProg);
    const bind = (unit: number, tex: WebGLTexture | null, name: string) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.uniform1i(this.uResolve[name], unit);
    };
    bind(0, this.texA, 'uA');
    bind(1, this.texB, 'uB');
    bind(2, this.texC, 'uC');
    bind(3, this.texAmb, 'uAmb');
    bind(4, this.texAmbC, 'uAmbC');
    bind(5, this.texAmbB, 'uAmbB');
    gl.uniform1f(this.uResolve.uTime, u.time);
    gl.uniform1f(this.uResolve.uAnimate, u.animate ? 1 : 0);
    gl.uniform1f(this.uResolve.uMood, u.moodActive ? 1 : 0);
    gl.uniform3fv(this.uResolve.uMeanLab, linToLab(...u.meanColor));
    gl.uniform3fv(this.uResolve.uTint, u.tint);
    gl.uniform1f(this.uResolve.uExposure, u.exposure);
    gl.uniform2f(this.uResolve.uRes, this.canvas.width, this.canvas.height);
    gl.uniform1f(this.uResolve.uPreserve, u.chromaPreserve);
    // playing track, in the uv space of the LAST splat pass (the field texture)
    const pl = u.play;
    if (pl.at && pl.amount > 0) {
      const c = this.lastCam;
      const ux = 0.5 + ((pl.at.x - c.x) * c.scale) / this.cssW;
      const uy = 0.5 + ((pl.at.y - c.y) * c.scale) / this.cssH;
      gl.uniform4f(this.uResolve.uPlay, ux, uy, (pl.radius * c.scale) / this.cssH, pl.amount);
    } else gl.uniform4f(this.uResolve.uPlay, 0, 0, 0.1, 0);
    gl.uniform3f(this.uResolve.uModLCH, pl.lightness, pl.chroma, pl.hueDeg);
    gl.uniform4f(this.uResolve.uModFx, pl.bass, pl.ripple, pl.pulse, Math.min(3, Math.max(0, pl.fxGain)));
    gl.bindVertexArray(this.quadVao);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindVertexArray(null);
  }

  dispose() {
    this.gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}
