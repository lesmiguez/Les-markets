import { useEffect, useRef, useState, type ReactNode } from 'react';
import { landRings, borderLines } from '../../viz/world';
import { orthoVec, orthoInverse, greatCircle, traceRing } from '../../viz/ortho';
import { subsolarPoint } from '../../core/astro';
import { palette, useSettings } from '../../core/settings';
import { clamp, norm180 } from '../../core/geo';
import { Icon, reducedMotion, useSize } from '../../ui';
import type { AuroraGrid, StormTrack } from '../../sources/planet';
import { CAT_SHAPE } from './filters';
import { catColor, glyph, type Marker } from './WorldMap';

interface Props {
  markers: Marker[];
  selected?: string | null;
  onSelect(id: string): void;
  me: { lat: number; lon: number; gps: boolean };
  /** Change `n` to fly to a point. */
  focus?: { lat: number; lon: number; n: number } | null;
  /** Instant the scene is drawn for (sunlight follows it). */
  time: number;
  aurora?: AuroraGrid | null;
  zones?: boolean;
  tracks?: StormTrack[];
  /** A point picked on the surface, drawn as a pin. */
  place?: { lat: number; lon: number } | null;
  onPlace?(lat: number, lon: number): void;
  /** WebGL could not start; the caller should fall back to the flat map. */
  onUnavailable(): void;
  children?: ReactNode;
}

const VERT = 'attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}';
const FRAG = (prec: string) => `
precision ${prec} float;
uniform vec2 uC; uniform float uR; uniform float uLat0; uniform float uLon0; uniform vec3 uSun;
uniform sampler2D uLand; uniform sampler2D uAur; uniform float uAurOn; uniform float uZones; uniform float uZoneLon;
uniform float uDegPx; uniform float uStep;
uniform vec3 cBg; uniform vec3 cOcean; uniform vec3 cLand; uniform vec3 cGrid; uniform vec3 cAtmo; uniform vec3 cAur;
const float PI = 3.14159265358979;
float gline(float v, float step, float w){ float d = abs(fract(v/step+.5)-.5)*step; return 1.-smoothstep(w*.5, w*1.6, d); }
void main(){
  vec2 p = (gl_FragCoord.xy - uC)/uR;
  float r2 = dot(p,p);
  if (r2 > 1.) {
    float d = sqrt(r2)-1.;
    float lit = .25+.75*smoothstep(-.5,.7,dot(normalize(p), uSun.xy)*(1.-abs(uSun.z)*.6)+uSun.z*.5);
    float halo = exp(-d*uR/max(uR*.035,5.))*.5*lit;
    gl_FragColor = vec4(mix(cBg, cAtmo, halo), 1.);
    return;
  }
  float z = sqrt(1.-r2);
  float sl = sin(uLat0), cl = cos(uLat0);
  float lat = asin(clamp(z*sl + p.y*cl, -1., 1.));
  float lon = uLon0 + atan(p.x, z*cl - p.y*sl);
  vec2 uv = vec2(fract(lon/(2.*PI)+.5), lat/PI+.5);
  float land = texture2D(uLand, uv).r;
  float sunAlt = dot(vec3(p, z), uSun);
  // Civil-to-astronomical twilight spans sun altitudes of 0 to -18 degrees.
  float day = smoothstep(-.309, .035, sunAlt);
  float latd = lat*180./PI, lond = lon*180./PI;
  float grid = max(gline(latd, uStep, uDegPx), gline(lond, uStep, uDegPx/max(cos(lat), .08))*step(abs(latd), 84.));
  vec3 base = mix(cOcean, cLand, land);
  if (uZones > .5) {
    float band = floor((lond+7.5)/15.);
    base *= 1. + .16*mod(band, 2.);
    float own = 1.-step(.5, abs(band - floor((uZoneLon+7.5)/15.)));
    base = mix(base, cAtmo, own*.14);
  }
  float shade = mix(.46, .86+.24*max(sunAlt, 0.), day);
  vec3 col = base*shade;
  col = mix(col, cGrid, grid*(.11+.15*day));
  // Thin band of scattered light along the terminator.
  float tw = exp(-pow((sunAlt+.06)/.085, 2.));
  col += cAtmo*tw*.07;
  if (uAurOn > .5) {
    float a = texture2D(uAur, vec2(fract(lon/(2.*PI)), lat/PI+.5)).r;
    col += cAur*smoothstep(.02, .55, a)*(1.-day*.8)*.95;
  }
  float rim = pow(1.-z, 3.);
  col += cAtmo*rim*(.1+.5*day);
  col *= .62+.38*sqrt(z);
  gl_FragColor = vec4(col, 1.);
}`;

/** Resolve any CSS colour to linear 0–1 RGB via a scratch canvas. */
function rgb(css: string): [number, number, number] {
  const c = (rgb as any).c ?? ((rgb as any).c = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true }));
  c.clearRect(0, 0, 1, 1);
  c.fillStyle = '#000';
  c.fillStyle = css;
  c.fillRect(0, 0, 1, 1);
  const d = c.getImageData(0, 0, 1, 1).data;
  return [d[0] / 255, d[1] / 255, d[2] / 255];
}
const mix3 = (a: number[], b: number[], t: number): [number, number, number] => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

function landTexture(size: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size / 2;
  const x = c.getContext('2d')!;
  x.fillStyle = '#000';
  x.fillRect(0, 0, c.width, c.height);
  x.fillStyle = '#fff';
  const k = size / 360;
  x.beginPath();
  for (const ring of landRings) {
    for (let i = 0; i < ring.length; i++) {
      const px = (ring[i][0] + 180) * k, py = (90 - ring[i][1]) * k;
      if (i) x.lineTo(px, py); else x.moveTo(px, py);
    }
    x.closePath();
  }
  x.fill();
  return c;
}

/** Resample the 360×181 OVATION grid to a power-of-two luminance texture (row 0 = 90°S, column 0 = 0°E). */
function auroraPixels(g: AuroraGrid): Uint8Array {
  const W = 512, H = 256, out = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    const lat = (y / (H - 1)) * 180, la0 = Math.min(179, Math.floor(lat)), fy = lat - la0;
    for (let x = 0; x < W; x++) {
      const lon = (x / W) * 360, lo0 = Math.floor(lon) % 360, lo1 = (lo0 + 1) % 360, fx = lon - Math.floor(lon);
      const v = (g.grid[la0 * 360 + lo0] * (1 - fx) + g.grid[la0 * 360 + lo1] * fx) * (1 - fy) + (g.grid[(la0 + 1) * 360 + lo0] * (1 - fx) + g.grid[(la0 + 1) * 360 + lo1] * fx) * fy;
      out[y * W + x] = Math.min(255, Math.round(v * 2.55));
    }
  }
  return out;
}

const fmtLL = (lat: number, lon: number) => `${Math.abs(lat).toFixed(1)}°${lat >= 0 ? 'N' : 'S'} ${Math.abs(lon).toFixed(1)}°${lon >= 0 ? 'E' : 'W'}`;
const MIN_Z = 0.8, MAX_Z = 7;

interface Api {
  redraw(): void;
  zoomBy(f: number): void;
  flyTo(lat: number, lon: number, z?: number): void;
}

/**
 * Orthographic Earth in WebGL. The sphere, sunlight, twilight band, atmosphere, graticule,
 * time-zone bands and aurora are shaded per pixel; coastlines, markers and tracks are drawn
 * as vectors on a 2D layer above so they stay crisp at any zoom. Frames are produced only
 * while something changes — an idle globe costs nothing.
 */
export function Globe({ markers, selected, onSelect, me, focus, time, aurora, zones, tracks, place, onPlace, onUnavailable, children }: Props) {
  const s = useSettings();
  const [wrapRef, size] = useSize<HTMLDivElement>();
  const glRef = useRef<HTMLCanvasElement>(null);
  const ovRef = useRef<HTMLCanvasElement>(null);
  const view = useRef({ lat: clamp(me.lat, -60, 60), lon: me.lon, z: 1 });
  const props = useRef({ markers, selected, me, time, aurora, zones, tracks, place });
  props.current = { markers, selected, me, time, aurora, zones, tracks, place };
  const cb = useRef({ onSelect, onPlace, onUnavailable });
  cb.current = { onSelect, onPlace, onUnavailable };
  const api = useRef<Api>({ redraw() {}, zoomBy() {}, flyTo() {} });
  const auroraDirty = useRef(true);
  const [readout, setReadout] = useState('');
  const [tip, setTip] = useState<{ x: number; y: number; text: string } | null>(null);
  const [epoch, setEpoch] = useState(0);

  useEffect(() => {
    const glc = glRef.current, ov = ovRef.current;
    const { w, h } = size;
    if (!glc || !ov || w < 40 || h < 40) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    for (const c of [glc, ov]) {
      c.width = Math.round(w * dpr);
      c.height = Math.round(h * dpr);
    }
    const gl = (glc.getContext('webgl', { antialias: false, alpha: false, powerPreference: 'low-power' }) ?? glc.getContext('experimental-webgl')) as WebGLRenderingContext | null;
    if (!gl) {
      cb.current.onUnavailable();
      return;
    }
    const ctx = ov.getContext('2d')!;
    const p = palette();
    const v = view.current;
    const still = reducedMotion();

    // ── Program ──
    const compile = (type: number, src: string) => {
      const sh = gl.createShader(type)!;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      return gl.getShaderParameter(sh, gl.COMPILE_STATUS) ? sh : null;
    };
    const hp = gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT);
    const vs = compile(gl.VERTEX_SHADER, VERT), fs = compile(gl.FRAGMENT_SHADER, FRAG(hp && hp.precision > 0 ? 'highp' : 'mediump'));
    const prog = gl.createProgram()!;
    if (vs && fs) {
      gl.attachShader(prog, vs);
      gl.attachShader(prog, fs);
      gl.linkProgram(prog);
    }
    if (!vs || !fs || !gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      cb.current.onUnavailable();
      return;
    }
    gl.useProgram(prog);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, 'a');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    const U = (n: string) => gl.getUniformLocation(prog, n);
    const u = { C: U('uC'), R: U('uR'), lat0: U('uLat0'), lon0: U('uLon0'), sun: U('uSun'), land: U('uLand'), aur: U('uAur'), aurOn: U('uAurOn'), zones: U('uZones'), zoneLon: U('uZoneLon'), degPx: U('uDegPx'), step: U('uStep') };

    // ── Textures ──
    const texSize = Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE) as number, w * dpr > 1100 ? 4096 : 2048);
    const landTex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, landTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, gl.LUMINANCE, gl.UNSIGNED_BYTE, landTexture(texSize));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const aurTex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, aurTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, 1, 1, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, new Uint8Array([0]));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.uniform1i(u.land, 0);
    gl.uniform1i(u.aur, 1);
    auroraDirty.current = true;

    // ── Colours from the active theme ──
    const bg = rgb(p.bg0), ac = rgb(p.ac), blue = rgb(p.blue);
    gl.uniform3fv(U('cBg'), bg);
    gl.uniform3fv(U('cOcean'), mix3(mix3(rgb(p.bg1), blue, 0.16), ac, 0.05));
    gl.uniform3fv(U('cLand'), mix3(rgb(p.bg4), rgb(p.tx3), 0.42));
    gl.uniform3fv(U('cGrid'), rgb(p.tx2));
    gl.uniform3fv(U('cAtmo'), mix3(ac, blue, 0.35));
    gl.uniform3fv(U('cAur'), rgb(p.ok));
    gl.viewport(0, 0, glc.width, glc.height);

    const R = () => Math.min(w, h) * 0.46 * v.z;
    const cx = w / 2, cy = h / 2;
    let hits: { x: number; y: number; r: number; m: Marker }[] = [];
    let raf = 0;
    let onScreen = true;
    let vel = { lon: 0, lat: 0 };
    let fly: { t0: number; dur: number; from: typeof v; to: { lat: number; lon: number; z: number } } | null = null;
    let lost = false;

    const fix = () => {
      v.z = clamp(v.z, MIN_Z, MAX_Z);
      v.lat = clamp(v.lat, -88, 88);
      v.lon = norm180(v.lon);
    };

    const drawGl = () => {
      const cur = props.current;
      if (auroraDirty.current) {
        auroraDirty.current = false;
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, aurTex);
        if (cur.aurora) gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, 512, 256, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, auroraPixels(cur.aurora));
      }
      const sub = subsolarPoint(cur.time);
      const r = R();
      gl.uniform2f(u.C, cx * dpr, (h - cy) * dpr);
      gl.uniform1f(u.R, r * dpr);
      gl.uniform1f(u.lat0, (v.lat * Math.PI) / 180);
      gl.uniform1f(u.lon0, (v.lon * Math.PI) / 180);
      gl.uniform3fv(u.sun, orthoVec(v, sub.lat, sub.lon));
      gl.uniform1f(u.aurOn, cur.aurora ? 1 : 0);
      gl.uniform1f(u.zones, cur.zones ? 1 : 0);
      gl.uniform1f(u.zoneLon, cur.me.lon);
      gl.uniform1f(u.degPx, 180 / Math.PI / (r * dpr) * 0.8);
      gl.uniform1f(u.step, v.z >= 3.2 ? 10 : v.z >= 1.5 ? 15 : 30);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    };

    const drawOverlay = () => {
      const cur = props.current;
      const r = R();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      const P = (lat: number, lon: number) => {
        const q = orthoVec(v, lat, lon);
        return { x: cx + q[0] * r, y: cy - q[1] * r, z: q[2] };
      };
      // Coastlines and borders
      ctx.lineJoin = 'round';
      ctx.strokeStyle = p.tx2;
      ctx.globalAlpha = 0.75;
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      for (const ring of landRings) traceRing(ctx, v, ring, cx, cy, r, true);
      ctx.stroke();
      ctx.globalAlpha = 0.3;
      ctx.lineWidth = 0.7;
      ctx.beginPath();
      for (const line of borderLines) traceRing(ctx, v, line, cx, cy, r, false);
      ctx.stroke();
      ctx.globalAlpha = 1;
      // Limb
      ctx.strokeStyle = p.line3;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.stroke();

      // Storm tracks
      for (const t of cur.tracks ?? []) {
        if (t.points.length < 2) continue;
        ctx.strokeStyle = p.crit;
        ctx.globalAlpha = t.open ? 0.9 : 0.4;
        ctx.lineWidth = 1.4;
        ctx.setLineDash(t.open ? [] : [3, 3]);
        ctx.beginPath();
        traceRing(ctx, v, t.points.map((q) => [q.lon, q.lat]), cx, cy, r, false);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = p.crit;
        for (const q of t.points) {
          const s2 = P(q.lat, q.lon);
          if (s2.z > 0.02) ctx.fillRect(s2.x - 1, s2.y - 1, 2, 2);
        }
      }
      ctx.globalAlpha = 1;

      // Subsolar point
      const sub = subsolarPoint(cur.time);
      const ss = P(sub.lat, sub.lon);
      if (ss.z > 0.05) {
        ctx.strokeStyle = p.warn;
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.arc(ss.x, ss.y, 4, 0, Math.PI * 2);
        for (let a = 0; a < 8; a++) {
          const an = (a * Math.PI) / 4;
          ctx.moveTo(ss.x + Math.cos(an) * 6.5, ss.y + Math.sin(an) * 6.5);
          ctx.lineTo(ss.x + Math.cos(an) * 9, ss.y + Math.sin(an) * 9);
        }
        ctx.stroke();
      }

      // Great circle from the observer to the selection
      const selM = cur.selected ? cur.markers.find((m) => m.id === cur.selected) : null;
      const target = selM ?? cur.place ?? null;
      if (target) {
        ctx.strokeStyle = p.ac;
        ctx.globalAlpha = 0.55;
        ctx.lineWidth = 1;
        ctx.setLineDash([2, 4]);
        ctx.beginPath();
        traceRing(ctx, v, greatCircle(cur.me.lat, cur.me.lon, target.lat, target.lon, 64).map((q) => [q[1], q[0]]), cx, cy, r, false);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.globalAlpha = 1;
      }

      // Markers, least significant first
      hits = [];
      const labels: { x: number; y: number; text: string; c: string }[] = [];
      const ordered = [...cur.markers].sort((a, b) => a.sig - b.sig || a.time - b.time);
      for (const m of ordered) {
        const q = P(m.lat, m.lon);
        if (q.z <= 0.03) continue;
        const col = catColor(p, m.cat);
        const shape = CAT_SHAPE[m.cat];
        const rr = (m.mag !== undefined ? clamp(1.2 + (m.mag - 2) * 1.35, 2, 11) : 2.4 + m.sig * 1.2) * (0.85 + Math.min(0.5, Math.log2(Math.max(1, v.z)) * 0.22));
        const a = (m.alpha ?? 1) * Math.min(1, q.z * 4);
        ctx.globalAlpha = a * (shape === 'ring' ? 0.14 : 0.12 + m.sig * 0.1);
        ctx.fillStyle = col;
        glyph(ctx, shape, q.x, q.y, rr);
        if (shape !== 'cross') ctx.fill();
        ctx.globalAlpha = a;
        ctx.strokeStyle = col;
        ctx.lineWidth = m.sig >= 3 ? 1.5 : 1;
        ctx.stroke();
        if (m.sig >= 4) {
          ctx.globalAlpha = a * 0.4;
          ctx.beginPath();
          ctx.arc(q.x, q.y, rr + 4, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.globalAlpha = 1;
        hits.push({ x: q.x, y: q.y, r: rr, m });
        if (m.sig >= 3 && v.z >= 1.8 && q.z > 0.3) labels.push({ x: q.x + rr + 4, y: q.y, text: m.title.length > 28 ? m.title.slice(0, 27) + '…' : m.title, c: col });
      }
      // Labels, skipping collisions
      ctx.font = `500 9.5px ${p.mono}`;
      ctx.textBaseline = 'middle';
      const used: { x: number; y: number; w: number }[] = [];
      for (const l of labels.reverse().slice(0, 14)) {
        const tw = ctx.measureText(l.text).width;
        if (l.x + tw > w - 4 || used.some((o) => Math.abs(o.y - l.y) < 11 && l.x < o.x + o.w && o.x < l.x + tw)) continue;
        used.push({ x: l.x, y: l.y, w: tw });
        ctx.fillStyle = p.bg0;
        ctx.globalAlpha = 0.7;
        ctx.fillRect(l.x - 2, l.y - 6, tw + 4, 12);
        ctx.globalAlpha = 1;
        ctx.fillStyle = p.tx0;
        ctx.fillText(l.text, l.x, l.y);
      }

      // Picked place
      if (cur.place) {
        const q = P(cur.place.lat, cur.place.lon);
        if (q.z > 0.03) {
          ctx.strokeStyle = p.tx0;
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.moveTo(q.x - 9, q.y); ctx.lineTo(q.x - 3, q.y); ctx.moveTo(q.x + 3, q.y); ctx.lineTo(q.x + 9, q.y);
          ctx.moveTo(q.x, q.y - 9); ctx.lineTo(q.x, q.y - 3); ctx.moveTo(q.x, q.y + 3); ctx.lineTo(q.x, q.y + 9);
          ctx.stroke();
        }
      }
      // Selection reticle
      if (selM) {
        const q = P(selM.lat, selM.lon);
        if (q.z > 0.03) {
          ctx.strokeStyle = p.tx0;
          ctx.lineWidth = 1.2;
          const k = 11;
          ctx.beginPath();
          for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
            ctx.moveTo(q.x + sx * k, q.y + sy * (k - 5));
            ctx.lineTo(q.x + sx * k, q.y + sy * k);
            ctx.lineTo(q.x + sx * (k - 5), q.y + sy * k);
          }
          ctx.stroke();
        }
      }
      // Observer
      const o = P(cur.me.lat, cur.me.lon);
      if (o.z > 0.03) {
        ctx.strokeStyle = p.ac;
        ctx.fillStyle = p.ac;
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.arc(o.x, o.y, 5.5, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(o.x, o.y, 1.8, 0, Math.PI * 2);
        ctx.fill();
        if (!cur.me.gps) {
          ctx.globalAlpha = 0.5;
          ctx.setLineDash([2, 2]);
          ctx.beginPath();
          ctx.arc(o.x, o.y, 9, 0, Math.PI * 2);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.globalAlpha = 1;
        }
      }
      setReadout(`CTR ${fmtLL(v.lat, v.lon)} · SUN ${fmtLL(sub.lat, sub.lon)}`);
    };

    const draw = () => {
      if (lost) return;
      fix();
      drawGl();
      drawOverlay();
    };
    const frame = (now: number) => {
      raf = 0;
      if (document.hidden || !onScreen) return;
      let again = false;
      if (fly) {
        const k = Math.min(1, (now - fly.t0) / fly.dur);
        const e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
        v.lat = fly.from.lat + (fly.to.lat - fly.from.lat) * e;
        v.lon = fly.from.lon + norm180(fly.to.lon - fly.from.lon) * e;
        // Pull back slightly mid-flight on long hops so the route reads as travel.
        const hop = Math.min(1, (Math.abs(norm180(fly.to.lon - fly.from.lon)) + Math.abs(fly.to.lat - fly.from.lat)) / 120);
        v.z = (fly.from.z + (fly.to.z - fly.from.z) * e) * (1 - 0.3 * hop * Math.sin(Math.PI * k));
        if (k >= 1) fly = null; else again = true;
      } else if (Math.abs(vel.lon) + Math.abs(vel.lat) > 0.01) {
        v.lon += vel.lon;
        v.lat += vel.lat;
        vel = { lon: vel.lon * 0.93, lat: vel.lat * 0.93 };
        again = true;
      }
      draw();
      if (again) raf = requestAnimationFrame(frame);
    };
    const kick = () => {
      if (!raf) raf = requestAnimationFrame(frame);
    };
    const flyTo = (lat: number, lon: number, z?: number) => {
      vel = { lon: 0, lat: 0 };
      const to = { lat: clamp(lat, -88, 88), lon, z: clamp(z ?? Math.max(v.z, 1.9), MIN_Z, MAX_Z) };
      if (still) {
        Object.assign(v, to);
        fly = null;
      } else fly = { t0: performance.now(), dur: 720, from: { ...v }, to };
      kick();
    };
    api.current = {
      redraw: kick,
      zoomBy(f) {
        fly = null;
        v.z = clamp(v.z * f, MIN_Z, MAX_Z);
        kick();
      },
      flyTo,
    };
    kick();

    // ── Pointer handling ──
    const pts = new Map<number, { x: number; y: number }>();
    let moved = 0, multi = false, pinch = 0;
    let lastMove = 0;
    let lastTap = { t: 0, x: 0, y: 0 };
    const local = (e: { clientX: number; clientY: number }) => {
      const b = ov.getBoundingClientRect();
      return { x: e.clientX - b.left, y: e.clientY - b.top };
    };
    const nearest = (x: number, y: number, slop: number) => {
      let best: (typeof hits)[number] | null = null, bd = Infinity;
      for (const hh of hits) {
        const d = Math.hypot(hh.x - x, hh.y - y) - hh.r;
        if (d < slop && d - hh.m.sig * 1.5 < bd) { best = hh; bd = d - hh.m.sig * 1.5; }
      }
      return best;
    };
    const down = (e: PointerEvent) => {
      ov.setPointerCapture(e.pointerId);
      pts.set(e.pointerId, local(e));
      if (pts.size === 1) { moved = 0; multi = false; }
      else { multi = true; pinch = 0; }
      vel = { lon: 0, lat: 0 };
      fly = null;
      setTip(null);
    };
    const move = (e: PointerEvent) => {
      const c = local(e);
      const prev = pts.get(e.pointerId);
      if (!prev) {
        if (e.pointerType === 'mouse') {
          const hh = nearest(c.x, c.y, 6);
          ov.style.cursor = hh ? 'pointer' : 'grab';
          setTip(hh ? { x: c.x, y: c.y, text: hh.m.title } : null);
        }
        return;
      }
      pts.set(e.pointerId, c);
      if (pts.size === 1) {
        const dx = c.x - prev.x, dy = c.y - prev.y;
        moved += Math.abs(dx) + Math.abs(dy);
        const k = 180 / Math.PI / R();
        const dLon = (-dx * k) / Math.max(0.35, Math.cos((v.lat * Math.PI) / 180));
        const dLat = dy * k;
        v.lon += dLon;
        v.lat += dLat;
        vel = { lon: dLon, lat: dLat };
        lastMove = performance.now();
        kick();
      } else if (pts.size === 2) {
        const [a, b] = [...pts.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (pinch > 0 && d > 0) { v.z = clamp(v.z * (d / pinch), MIN_Z, MAX_Z); kick(); }
        pinch = d;
      }
    };
    const up = (e: PointerEvent) => {
      const had = pts.get(e.pointerId);
      pts.delete(e.pointerId);
      if (pts.size < 2) pinch = 0;
      if (!had) return;
      if (!multi && moved <= 6) {
        vel = { lon: 0, lat: 0 };
        const now = performance.now();
        const dbl = now - lastTap.t < 320 && Math.hypot(had.x - lastTap.x, had.y - lastTap.y) < 24;
        lastTap = { t: now, x: had.x, y: had.y };
        const hh = nearest(had.x, had.y, e.pointerType === 'mouse' ? 6 : 16);
        const r = R();
        const g = orthoInverse(v, (had.x - cx) / r, (cy - had.y) / r);
        if (dbl && g) return flyTo(g.lat, g.lon, clamp(v.z * 1.8, 1.9, MAX_Z));
        if (hh) cb.current.onSelect(hh.m.id);
        else if (g) cb.current.onPlace?.(g.lat, g.lon);
      } else if (!multi) {
        // Release with momentum only if the finger was still moving.
        if (still || performance.now() - lastMove > 60) vel = { lon: 0, lat: 0 };
        else kick();
      }
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      fly = null;
      v.z = clamp(v.z * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0016)), MIN_Z, MAX_Z);
      kick();
    };
    const key = (e: KeyboardEvent) => {
      const stepDeg = 18 / v.z;
      if (e.key === 'ArrowLeft') v.lon -= stepDeg;
      else if (e.key === 'ArrowRight') v.lon += stepDeg;
      else if (e.key === 'ArrowUp') v.lat += stepDeg;
      else if (e.key === 'ArrowDown') v.lat -= stepDeg;
      else if (e.key === '+' || e.key === '=') v.z *= 1.4;
      else if (e.key === '-') v.z /= 1.4;
      else return;
      e.preventDefault();
      kick();
    };
    const leave = () => setTip(null);
    const ctxLost = (e: Event) => { e.preventDefault(); lost = true; };
    const ctxBack = () => setEpoch((n) => n + 1);
    const io = new IntersectionObserver((en) => {
      onScreen = en[0].isIntersecting;
      if (onScreen) kick();
    });
    io.observe(ov);
    ov.addEventListener('pointerdown', down);
    ov.addEventListener('pointermove', move);
    ov.addEventListener('pointerup', up);
    ov.addEventListener('pointercancel', up);
    ov.addEventListener('pointerleave', leave);
    ov.addEventListener('wheel', wheel, { passive: false });
    ov.addEventListener('keydown', key);
    glc.addEventListener('webglcontextlost', ctxLost);
    glc.addEventListener('webglcontextrestored', ctxBack);
    document.addEventListener('visibilitychange', kick);
    // The terminator moves a quarter of a degree a minute.
    const tick = setInterval(() => !document.hidden && onScreen && kick(), 60_000);
    return () => {
      cancelAnimationFrame(raf);
      clearInterval(tick);
      io.disconnect();
      ov.removeEventListener('pointerdown', down);
      ov.removeEventListener('pointermove', move);
      ov.removeEventListener('pointerup', up);
      ov.removeEventListener('pointercancel', up);
      ov.removeEventListener('pointerleave', leave);
      ov.removeEventListener('wheel', wheel);
      ov.removeEventListener('keydown', key);
      glc.removeEventListener('webglcontextlost', ctxLost);
      glc.removeEventListener('webglcontextrestored', ctxBack);
      document.removeEventListener('visibilitychange', kick);
      gl.deleteTexture(landTex);
      gl.deleteTexture(aurTex);
      gl.deleteBuffer(buf);
      gl.deleteProgram(prog);
    };
  }, [size, s.theme, s.accent, s.motion, epoch]);

  useEffect(() => {
    auroraDirty.current = true;
    api.current.redraw();
  }, [aurora]);
  useEffect(() => api.current.redraw(), [markers, selected, me.lat, me.lon, me.gps, time, zones, tracks, place]);
  useEffect(() => {
    if (focus) api.current.flyTo(focus.lat, focus.lon, Math.max(view.current.z, 2.4));
  }, [focus?.n]);

  return (
    <div className="intel-map intel-globe" ref={wrapRef}>
      <canvas ref={glRef} aria-hidden="true" />
      <canvas ref={ovRef} style={{ cursor: 'grab', touchAction: 'none' }} tabIndex={0} role="application" aria-label={`Globe with ${markers.length} event markers. Arrow keys rotate, plus and minus zoom. The event list below is the accessible equivalent.`} />
      {tip && <div className="intel-tip" style={{ left: clamp(tip.x + 10, 4, Math.max(4, size.w - 200)), top: Math.max(4, tip.y - 26) }}>{tip.text}</div>}
      <div className="intel-readout num">{readout} · {markers.length} PLOTTED</div>
      {children}
      <div className="intel-ctl">
        <button className="ibtn" onClick={() => api.current.zoomBy(1.5)} aria-label="Zoom in" title="Zoom in"><Icon name="plus" /></button>
        <button className="ibtn" onClick={() => api.current.zoomBy(1 / 1.5)} aria-label="Zoom out" title="Zoom out"><Icon name="minus" /></button>
        <button className="ibtn" onClick={() => api.current.flyTo(0, view.current.lon, 1)} aria-label="Show whole Earth" title="Whole Earth"><Icon name="intel" /></button>
        <button className="ibtn" onClick={() => api.current.flyTo(me.lat, me.lon, 2.6)} aria-label="Fly to my position" title="Fly to my position"><Icon name="locate" /></button>
      </div>
    </div>
  );
}
