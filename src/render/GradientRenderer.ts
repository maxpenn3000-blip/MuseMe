/**
 * WebGL2 gradient field.
 *
 * Pass 1 (splat): every track is an instanced Gaussian splat additively
 * blended into two half-float targets at reduced resolution:
 *   A = Σw·colour, Σw          B = Σw·discovery, Σw·highlight, Σw·texture, Σw·motion
 * Cost scales with covered area, not tracks × pixels, so large libraries stay
 * smooth. This pass only re-runs when the camera or the points change.
 *
 * Pass 2 (resolve, every frame): normalises the field, domain-warps it with
 * slow flow noise (organic movement), applies the mood lens, discovery
 * shimmer, timbre grain, atmosphere and outputs sRGB.
 */
import type { CameraState, FieldRenderer, FieldUniforms, RenderPoint } from './types';

const SPLAT_VS = `#version 300 es
precision highp float;
layout(location=0) in vec2 aPos;
layout(location=1) in vec3 aColor;
layout(location=2) in vec4 aParams; // presence, highlight, texture, motion
layout(location=3) in float aDiscovery;
uniform vec2 uCam;      // world centre
uniform float uScale;   // px per world unit
uniform vec2 uView;     // css px
uniform float uSigma;   // world units
uniform float uMood;    // 1 when a mood lens is active
out vec2 vQ;
out vec3 vColor;
out vec4 vParams;
out float vDisc;
void main() {
  vec2 corner = vec2(float(gl_VertexID & 1), float((gl_VertexID >> 1) & 1)) * 2.0 - 1.0;
  float radius = uSigma * 3.0;
  vec2 world = aPos + corner * radius;
  vec2 px = (world - uCam) * uScale;
  vec2 ndc = px / (uView * 0.5);
  gl_Position = vec4(ndc, 0.0, 1.0);
  vQ = corner;
  vColor = aColor;
  vParams = aParams;
  vDisc = aDiscovery;
}`;

const SPLAT_FS = `#version 300 es
precision highp float;
in vec2 vQ;
in vec3 vColor;
in vec4 vParams;
in float vDisc;
uniform float uMood;
layout(location=0) out vec4 oA;
layout(location=1) out vec4 oB;
void main() {
  float r2 = dot(vQ, vQ);
  if (r2 > 1.0) discard;
  float presence = vParams.x;
  float hl = vParams.y;
  // mood lens: matching regions keep their weight, others recede
  float moodW = mix(1.0, mix(0.28, 1.25, hl), uMood);
  // discovery recommendations are a lighter veil, never overpowering the library
  float discW = mix(1.0, 0.55, vDisc);
  float fall = 1.0 - r2;
  float w = exp(-4.0 * r2) * fall * fall * presence * moodW * discW;
  oA = vec4(vColor * w, w);
  oB = vec4(vDisc * w, hl * w, vParams.z * w, vParams.w * w);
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
uniform sampler2D uAmb;
uniform float uTime;
uniform float uAnimate;
uniform float uMood;
uniform vec3 uMean;
uniform vec3 uTint;
uniform float uExposure;
uniform vec2 uRes;
out vec4 outColor;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
}
vec2 flow(vec2 p, float t) {
  return vec2(noise(p + vec2(t * 0.11, t * 0.07)), noise(p + vec2(5.2 - t * 0.09, 1.3 + t * 0.05))) - 0.5;
}
vec3 toSrgb(vec3 c) {
  c = clamp(c, 0.0, 1.0);
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}
void main() {
  vec4 a0 = texture(uA, vUv);
  vec4 b0 = texture(uB, vUv);
  float motion = a0.w > 1e-4 ? b0.w / a0.w : 0.0;
  // organic movement: domain warp, faster where the music is faster
  vec2 aspect = vec2(uRes.x / uRes.y, 1.0);
  vec2 warp = flow(vUv * aspect * 2.4, uTime * (0.35 + motion * 0.9)) * (0.018 + 0.02 * motion) * uAnimate;
  vec2 uv = vUv + warp;
  vec4 A = texture(uA, uv);
  vec4 B = texture(uB, uv);
  float W = A.w;
  vec3 col = W > 1e-5 ? A.rgb / W : uMean;
  float hl = W > 1e-5 ? B.g / W : 1.0;
  float disc = W > 1e-5 ? B.r / W : 0.0;
  float tex = W > 1e-5 ? B.b / W : 0.0;

  // coverage: dense areas are vivid, sparse areas fall back to a dim atmosphere
  float cover = 1.0 - exp(-W * 2.2);
  // ambient: a very blurred copy of the field (high mip) fills the whole
  // screen, so the landscape stays one continuous gradient edge to edge
  vec4 amb = texture(uAmb, uv);
  const float K = 0.06;
  vec3 bg = (amb.rgb * 0.42 + uMean * 0.16 * K) / (amb.w + K) + vec3(0.004, 0.003, 0.008);
  // subtle ridges where colour regions meet — reveals structure as you zoom
  vec3 c = mix(bg, col, cover);

  // mood lens
  float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float lit = smoothstep(0.25, 0.75, hl);
  vec3 dim = mix(vec3(luma), c, 0.4) * 0.42;
  c = mix(c, mix(dim, c * 1.12, lit), uMood);

  // discovery veil: pearlescent, slowly drifting speckle
  float sp = noise(gl_FragCoord.xy * 0.35 + uTime * 6.0 * uAnimate);
  float sheen = 0.5 + 0.5 * sin((vUv.x + vUv.y) * 9.0 + uTime * 0.6 * uAnimate);
  c = mix(c, c * 0.8 + vec3(0.05, 0.055, 0.07) + 0.06 * sheen, disc * 0.55);
  c += disc * smoothstep(0.82, 0.98, sp) * 0.12 * cover;

  // atmosphere (time of day) + exposure
  c *= uTint * uExposure;

  // soft vignette
  vec2 d = vUv - 0.5;
  c *= 1.0 - dot(d, d) * 0.55;

  vec3 s = toSrgb(c);
  // timbre grain — rougher music, grainier surface
  float g = hash(gl_FragCoord.xy + fract(uTime * 7.0) * 100.0 * uAnimate) - 0.5;
  s += g * (0.018 + 0.055 * tex);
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
  /** Tiny, very blurred copy of the field: fills the screen edge to edge. */
  private ambFbo: WebGLFramebuffer | null = null;
  private texAmb: WebGLTexture | null = null;
  private ambW = 48;
  private ambH = 32;
  private accW = 1;
  private accH = 1;
  private cssW = 1;
  private cssH = 1;
  private uSplat: Record<string, WebGLUniformLocation | null> = {};
  private uResolve: Record<string, WebGLUniformLocation | null> = {};

  constructor(private canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, premultipliedAlpha: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error('WebGL2 unavailable');
    // Half-float render targets are required for additive accumulation.
    if (!gl.getExtension('EXT_color_buffer_float') && !gl.getExtension('EXT_color_buffer_half_float'))
      throw new Error('Float render targets unavailable');
    this.gl = gl;
    this.splatProg = program(gl, SPLAT_VS, SPLAT_FS);
    this.resolveProg = program(gl, QUAD_VS, RESOLVE_FS);
    for (const n of ['uCam', 'uScale', 'uView', 'uSigma', 'uMood']) this.uSplat[n] = gl.getUniformLocation(this.splatProg, n);
    for (const n of ['uA', 'uB', 'uAmb', 'uTime', 'uAnimate', 'uMood', 'uMean', 'uTint', 'uExposure', 'uRes'])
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
    // The field is smooth, so it is accumulated at a fraction of the resolution.
    const long = Math.max(cssW, cssH);
    const accScale = Math.min(0.5, 560 / long);
    this.accW = Math.max(16, Math.round(cssW * accScale));
    this.accH = Math.max(16, Math.round(cssH * accScale));

    if (this.texA) gl.deleteTexture(this.texA);
    if (this.texB) gl.deleteTexture(this.texB);
    if (this.fbo) gl.deleteFramebuffer(this.fbo);
    if (this.texAmb) gl.deleteTexture(this.texAmb);
    if (this.ambFbo) gl.deleteFramebuffer(this.ambFbo);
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
    this.fbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.texA, 0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, this.texB, 0);
    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    this.texAmb = mk(this.ambW, this.ambH);
    this.ambFbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.ambFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.texAmb, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (status !== gl.FRAMEBUFFER_COMPLETE) throw new Error('Accumulation framebuffer incomplete: ' + status);
  }

  render(points: RenderPoint[], cam: CameraState, u: FieldUniforms, splatsDirty: boolean) {
    const gl = this.gl;
    if (splatsDirty) {
      // pack instances
      let n = 0;
      const need = points.length * FLOATS_PER_INSTANCE;
      if (this.instData.length < need) this.instData = new Float32Array(need * 2);
      const d = this.instData;
      for (const p of points) {
        if (p.presence < 0.004) continue;
        const o = n * FLOATS_PER_INSTANCE;
        d[o] = p.x;
        d[o + 1] = p.y;
        d[o + 2] = p.color[0];
        d[o + 3] = p.color[1];
        d[o + 4] = p.color[2];
        d[o + 5] = p.presence;
        d[o + 6] = p.highlight;
        d[o + 7] = p.texture;
        d[o + 8] = p.motion;
        d[o + 9] = p.discovery;
        n++;
      }
      for (const pass of [0, 1]) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, pass === 0 ? this.fbo : this.ambFbo);
        gl.drawBuffers(pass === 0 ? [gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1] : [gl.COLOR_ATTACHMENT0]);
        gl.viewport(0, 0, pass === 0 ? this.accW : this.ambW, pass === 0 ? this.accH : this.ambH);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        if (n === 0) continue;
        gl.useProgram(this.splatProg);
        gl.uniform2f(this.uSplat.uCam, cam.x, cam.y);
        gl.uniform1f(this.uSplat.uScale, cam.scale);
        gl.uniform2f(this.uSplat.uView, this.cssW, this.cssH);
        // the ambient pass uses a much broader kernel
        gl.uniform1f(this.uSplat.uSigma, pass === 0 ? u.sigma : Math.max(u.sigma * 2.6, Math.min(this.cssW, this.cssH) / cam.scale / 5));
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
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.texA);
    gl.uniform1i(this.uResolve.uA, 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.texB);
    gl.uniform1i(this.uResolve.uB, 1);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.texAmb);
    gl.uniform1i(this.uResolve.uAmb, 2);
    gl.uniform1f(this.uResolve.uTime, u.time);
    gl.uniform1f(this.uResolve.uAnimate, u.animate ? 1 : 0);
    gl.uniform1f(this.uResolve.uMood, u.moodActive ? 1 : 0);
    gl.uniform3fv(this.uResolve.uMean, u.meanColor);
    gl.uniform3fv(this.uResolve.uTint, u.tint);
    gl.uniform1f(this.uResolve.uExposure, u.exposure);
    gl.uniform2f(this.uResolve.uRes, this.canvas.width, this.canvas.height);
    gl.bindVertexArray(this.quadVao);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindVertexArray(null);
  }

  dispose() {
    this.gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}
