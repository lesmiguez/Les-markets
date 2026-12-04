import { useEffect, useMemo, useRef, useState } from 'react';
import { mesh } from 'topojson-client';
import type { Topology } from 'topojson-specification';
import usTopo from 'us-atlas/states-10m.json';
import { useSource } from '../../core/data';
import { palette, useSettings } from '../../core/settings';
import { clock, dist, qs, rel } from '../../core/format';
import { radarFrames } from '../../sources/weather';
import { useLink } from '../../sources/net';
import { landRings, borderLines, type Ring } from '../../viz/world';
import { Icon, Panel, Src, useNow, useSize } from '../../ui';

/**
 * Slippy web-mercator radar view. The base map is drawn from bundled vector
 * outlines (works offline); only the precipitation mosaic comes from the
 * network, as RainViewer raster tiles.
 */

const us = usTopo as unknown as Topology;
const stateLines = (mesh(us, us.objects.states as any, (a, b) => a !== b) as GeoJSON.MultiLineString).coordinates as Ring[];
const usCoast = (mesh(us, us.objects.states as any, (a, b) => a === b) as GeoJSON.MultiLineString).coordinates as Ring[];

const TILE = 256;
const MIN_Z = 3;
const MAX_Z = 7;
const mx = (lon: number, z: number) => ((lon + 180) / 360) * TILE * 2 ** z;
const my = (lat: number, z: number) => {
  const s = Math.sin((Math.max(-85, Math.min(85, lat)) * Math.PI) / 180);
  return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * TILE * 2 ** z;
};
const invLon = (x: number, z: number) => (x / (TILE * 2 ** z)) * 360 - 180;
const invLat = (y: number, z: number) => {
  const n = Math.PI - (2 * Math.PI * y) / (TILE * 2 ** z);
  return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
};

type TileImg = HTMLImageElement & { state?: 'ok' | 'fail' };
const tiles = new Map<string, TileImg>();

export function Radar({ lat, lon, tz, className }: { lat: number; lon: number; tz?: string; className?: string }) {
  const fr = useSource(radarFrames);
  const link = useLink();
  const s = useSettings();
  const now = useNow(30_000);
  const [wrap, size] = useSize<HTMLDivElement>();
  const canvas = useRef<HTMLCanvasElement>(null);
  const [z, setZ] = useState(6);
  const [center, setCenter] = useState({ lat, lon });
  const [idx, setIdx] = useState(-1);
  const [playing, setPlaying] = useState(false);
  const [tick, setTick] = useState(0);
  const [tileStats, setTileStats] = useState({ ok: 0, fail: 0 });
  const drag = useRef<{ x: number; y: number; cx: number; cy: number } | null>(null);
  const raf = useRef(0);

  useEffect(() => setCenter({ lat, lon }), [lat, lon]);

  const frames = fr.data?.frames ?? [];
  const lastPast = useMemo(() => {
    let k = -1;
    frames.forEach((f, i) => f.kind === 'past' && (k = i));
    return k;
  }, [frames]);
  useEffect(() => {
    // Follow the newest observed frame unless the user has scrubbed elsewhere.
    setIdx((i) => (i < 0 || i >= frames.length || !playing ? lastPast : i));
  }, [lastPast, frames.length]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!playing || frames.length < 2) return;
    const t = setInterval(() => setIdx((i) => (i + 1) % frames.length), 550);
    return () => clearInterval(t);
  }, [playing, frames.length]);

  const frame = frames[idx];
  const bump = () => {
    cancelAnimationFrame(raf.current);
    raf.current = requestAnimationFrame(() => setTick((t) => t + 1));
  };

  useEffect(() => {
    const cv = canvas.current;
    if (!cv || !size.w || !size.h) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = size.w, h = size.h;
    if (cv.width !== w * dpr || cv.height !== h * dpr) {
      cv.width = w * dpr;
      cv.height = h * dpr;
    }
    const ctx = cv.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const p = palette();
    const cx = mx(center.lon, z), cy = my(center.lat, z);
    const X = (lo: number) => mx(lo, z) - cx + w / 2;
    const Y = (la: number) => my(la, z) - cy + h / 2;
    const world = TILE * 2 ** z;

    ctx.fillStyle = p.bg0;
    ctx.fillRect(0, 0, w, h);

    // Graticule
    ctx.strokeStyle = p.line;
    ctx.lineWidth = 1;
    const step = z >= 6 ? 1 : z >= 5 ? 2 : 5;
    ctx.beginPath();
    for (let lo = Math.floor(invLon(cx - w / 2, z) / step) * step; lo <= invLon(cx + w / 2, z); lo += step) {
      ctx.moveTo(Math.round(X(lo)) + 0.5, 0);
      ctx.lineTo(Math.round(X(lo)) + 0.5, h);
    }
    for (let la = Math.floor(invLat(cy + h / 2, z) / step) * step; la <= invLat(cy - h / 2, z); la += step) {
      ctx.moveTo(0, Math.round(Y(la)) + 0.5);
      ctx.lineTo(w, Math.round(Y(la)) + 0.5);
    }
    ctx.stroke();

    const path = (rings: Ring[], close: boolean) => {
      ctx.beginPath();
      for (const r of rings) {
        let any = false;
        for (let i = 0; i < r.length; i++) {
          const x = X(r[i][0]);
          if (x > -world / 2 && x < w + world / 2) any = true;
        }
        if (!any) continue;
        for (let i = 0; i < r.length; i++) {
          const x = X(r[i][0]), y = Y(r[i][1]);
          if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
        }
        if (close) ctx.closePath();
      }
    };
    path(landRings, true);
    ctx.fillStyle = p.bg2;
    ctx.fill();
    ctx.strokeStyle = p.line2;
    ctx.stroke();
    path(borderLines, false);
    ctx.strokeStyle = p.line3;
    ctx.stroke();
    path(stateLines, false);
    ctx.strokeStyle = p.line2;
    ctx.stroke();
    path(usCoast, false);
    ctx.strokeStyle = p.line3;
    ctx.stroke();

    // Radar mosaic
    let ok = 0, fail = 0;
    if (frame && fr.data && link.online) {
      const n = 2 ** z;
      ctx.globalAlpha = 0.82;
      ctx.imageSmoothingEnabled = true;
      for (let tx = Math.floor((cx - w / 2) / TILE); tx <= Math.floor((cx + w / 2) / TILE); tx++) {
        for (let ty = Math.max(0, Math.floor((cy - h / 2) / TILE)); ty <= Math.min(n - 1, Math.floor((cy + h / 2) / TILE)); ty++) {
          const wx = ((tx % n) + n) % n;
          const url = `${fr.data.host}${frame.path}/256/${z}/${wx}/${ty}/2/1_1.png`;
          let img = tiles.get(url);
          if (!img) {
            if (tiles.size > 500) tiles.clear();
            img = new Image() as TileImg;
            img.onload = () => { img!.state = 'ok'; bump(); };
            img.onerror = () => { img!.state = 'fail'; bump(); };
            img.src = url;
            tiles.set(url, img);
          }
          if (img.state === 'ok') {
            ctx.drawImage(img, tx * TILE - cx + w / 2, ty * TILE - cy + h / 2, TILE, TILE);
            ok++;
          } else if (img.state === 'fail') fail++;
        }
      }
      ctx.globalAlpha = 1;
    }
    setTileStats((t) => (t.ok === ok && t.fail === fail ? t : { ok, fail }));

    // Range ring and position marker
    const kmPerPx = (40075.017 * Math.cos((lat * Math.PI) / 180)) / world;
    const ringKm = z >= 7 ? 50 : z >= 6 ? 100 : z >= 5 ? 250 : z >= 4 ? 500 : 1000;
    const px = X(lon), py = Y(lat);
    ctx.strokeStyle = p.ac;
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 4]);
    ctx.beginPath();
    ctx.arc(px, py, ringKm / kmPerPx, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.moveTo(px - 9, py); ctx.lineTo(px - 3, py);
    ctx.moveTo(px + 3, py); ctx.lineTo(px + 9, py);
    ctx.moveTo(px, py - 9); ctx.lineTo(px, py - 3);
    ctx.moveTo(px, py + 3); ctx.lineTo(px, py + 9);
    ctx.stroke();
    ctx.fillStyle = p.ac;
    ctx.fillRect(px - 1, py - 1, 2, 2);
    ctx.font = `9px ${p.mono}`;
    ctx.fillText(qs(dist(ringKm, 0)), px + ringKm / kmPerPx * 0.72 + 3, py - ringKm / kmPerPx * 0.72);
  }, [size, z, center, frame, fr.data, tick, lat, lon, link.online, s.theme, s.accent, s.units]);

  const down = (e: React.PointerEvent) => {
    drag.current = { x: e.clientX, y: e.clientY, cx: mx(center.lon, z), cy: my(center.lat, z) };
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
  };
  const move = (e: React.PointerEvent) => {
    if (!drag.current) return;
    const d = drag.current;
    setCenter({ lon: Math.max(-180, Math.min(180, invLon(d.cx - (e.clientX - d.x), z))), lat: invLat(d.cy - (e.clientY - d.y), z) });
  };
  const up = () => (drag.current = null);
  const zoom = (d: number) => setZ((v) => Math.max(MIN_Z, Math.min(MAX_Z, v + d)));
  const moved = Math.abs(center.lat - lat) > 0.01 || Math.abs(center.lon - lon) > 0.01;

  let overlay: string | null = null;
  if (!link.online) overlay = 'Device offline — radar tiles are not cached. Base map shown from bundled data.';
  else if (fr.data === undefined && fr.status === 'error') overlay = `Radar frame index unavailable — ${fr.error}`;
  else if (fr.data && !frames.length) overlay = 'The provider returned no radar frames.';
  else if (tileStats.fail > 0 && tileStats.ok === 0) overlay = 'Radar tiles could not be loaded from the provider.';

  return (
    <Panel title="Radar" code="ENV-RDR" of={fr} expandable flush className={className}>
      <div className="rdr">
        <div className="rdr-map" ref={wrap}>
          <canvas ref={canvas} style={{ width: '100%', height: '100%', cursor: 'grab' }} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onWheel={(e) => zoom(e.deltaY < 0 ? 1 : -1)} role="img" aria-label="Radar map centred on the active location" />
          <div className="rdr-ctl">
            <button className="ibtn" onClick={() => zoom(1)} disabled={z >= MAX_Z} aria-label="Zoom in"><Icon name="plus" /></button>
            <button className="ibtn" onClick={() => zoom(-1)} disabled={z <= MIN_Z} aria-label="Zoom out"><Icon name="minus" /></button>
            <button className={`ibtn ${moved ? 'on' : ''}`} onClick={() => setCenter({ lat, lon })} aria-label="Recentre on location"><Icon name="locate" /></button>
          </div>
          <div className="rdr-tag mono">
            {frame ? (
              <>
                <span className={frame.kind === 'nowcast' ? 'vio' : 'ac'}>{frame.kind === 'nowcast' ? 'NOWCAST' : 'OBSERVED'}</span> {clock(frame.t, tz)} <span className="faint">{rel(frame.t, now)}</span>
              </>
            ) : (
              <span className="faint">NO FRAME</span>
            )}
            <span className="faint"> · Z{z}</span>
          </div>
          {overlay && <div className="rdr-over">{overlay}</div>}
        </div>
        <div className="rdr-bar">
          <button className={`btn sm ${playing ? 'on' : ''}`} onClick={() => setPlaying((v) => !v)} disabled={frames.length < 2} aria-label={playing ? 'Pause animation' : 'Play animation'}>
            <Icon name={playing ? 'pause' : 'play'} size={12} />
          </button>
          <input className="rdr-scrub" type="range" min={0} max={Math.max(0, frames.length - 1)} step={1} value={Math.max(0, idx)} disabled={!frames.length} aria-label="Radar frame" onChange={(e) => (setPlaying(false), setIdx(+e.target.value))} />
          <span className="mono faint" style={{ fontSize: 10, whiteSpace: 'nowrap' }}>{frames.length ? `${idx + 1}/${frames.length}` : '—'}</span>
        </div>
        <div style={{ padding: '0 10px 8px' }}>
          <Src of={fr} />
          <div className="src">BASE MAP Natural Earth / US Census outlines, bundled · radar mosaic requires a connection</div>
        </div>
      </div>
    </Panel>
  );
}
