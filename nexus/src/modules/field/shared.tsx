import { useState, type ReactNode } from 'react';
import { useStore, uid } from '../../core/store';
import { calcs, waypoints, type SavedCalc } from '../../core/userdata';
import { useSettings } from '../../core/settings';
import { useLocation } from '../../core/location';
import { formatUTM, parseCoordinate, toDD, toDDM, toDMS, toMGRS, toMaidenhead, toUTM } from '../../core/geo';
import { rel } from '../../core/format';
import { ConfirmBtn, Icon, copyText, toast } from '../../ui';

export const n = (v: number | null | undefined, dp = 1) => (v === null || v === undefined || !Number.isFinite(v) ? '—' : v.toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp }));
/** Up to `sig` significant digits without trailing zeros. */
export const sig = (v: number | null | undefined, s = 5) => (v === null || v === undefined || !Number.isFinite(v) ? '—' : Math.abs(v) >= 1e9 || (Math.abs(v) < 1e-4 && v !== 0) ? v.toExponential(s - 1) : (+v.toPrecision(s)).toLocaleString('en-US', { maximumFractionDigits: 10 }));
export const hm = (hours: number | null | undefined) => {
  if (hours === null || hours === undefined || !Number.isFinite(hours) || hours < 0) return '—';
  if (hours >= 48) return `${(hours / 24).toFixed(1)} d`;
  const h = Math.floor(hours), m = Math.round((hours - h) * 60);
  return m === 60 ? `${h + 1} h 00 m` : `${h} h ${String(m).padStart(2, '0')} m`;
};
export const useImperial = () => useSettings().units === 'imperial';

/** Assumptions and formulas shown under every calculator. */
export function Formula({ children }: { children: ReactNode }) {
  return (
    <details className="fld-formula">
      <summary>Method &amp; assumptions</summary>
      <div>{children}</div>
    </details>
  );
}

/** Headline result row(s) for a calculator. */
export function Result({ rows }: { rows: { label: string; value: ReactNode; unit?: string; tone?: string; sub?: ReactNode }[] }) {
  return (
    <div className="fld-result">
      {rows.map((r) => (
        <div key={r.label}>
          <div className="lbl">{r.label}</div>
          <div className={`v num ${r.tone ?? ''}`}>
            {r.value}
            {r.unit && <small>{r.unit}</small>}
          </div>
          {r.sub !== undefined && <div className="s">{r.sub}</div>}
        </div>
      ))}
    </div>
  );
}

export type Inputs = Record<string, number | string | null>;

/** Save the current calculation and list earlier ones for this tool. */
export function SavedCalcs({ tool, inputs, result, onLoad, valid = true }: { tool: string; inputs: Inputs; result: string; onLoad: (i: Inputs) => void; valid?: boolean }) {
  const all = useStore(calcs);
  const mine = all.filter((c) => c.tool === tool);
  const [label, setLabel] = useState('');
  const save = () => {
    const c: SavedCalc = { id: uid(), tool, label: label.trim() || `${tool} ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`, inputs, result, created: Date.now() };
    calcs.set((p) => [c, ...p].slice(0, 300));
    setLabel('');
    toast('Calculation saved');
  };
  return (
    <div className="fld-saved">
      <div className="row">
        <input className="inp grow" placeholder="Label this calculation (optional)" value={label} onChange={(e) => setLabel(e.target.value)} aria-label="Calculation label" />
        <button className="btn pri" onClick={save} disabled={!valid}>
          <Icon name="download" size={13} /> Save
        </button>
      </div>
      {mine.length > 0 && (
        <div className="list fld-saved-list">
          {mine.map((c) => (
            <div className="li" key={c.id}>
              <button className="grow fld-plain" onClick={() => (onLoad(c.inputs), toast('Inputs loaded'))} title="Load these inputs">
                <div className="t trunc">{c.label}</div>
                <div className="m trunc">{c.result} · {rel(c.created)}</div>
              </button>
              <ConfirmBtn onConfirm={() => calcs.set((p) => p.filter((x) => x.id !== c.id))}>Del</ConfirmBtn>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export interface FormatRow {
  key: string;
  label: string;
  value: string;
}
export function coordFormats(lat: number, lon: number): FormatRow[] {
  const rows: FormatRow[] = [
    { key: 'dd', label: 'DD', value: toDD(lat, lon, 6) },
    { key: 'dms', label: 'DMS', value: toDMS(lat, lon) },
    { key: 'ddm', label: 'DDM', value: toDDM(lat, lon) },
  ];
  try {
    rows.push({ key: 'utm', label: 'UTM', value: formatUTM(toUTM(lat, lon)) }, { key: 'mgrs', label: 'MGRS', value: toMGRS(lat, lon) });
  } catch {
    rows.push({ key: 'utm', label: 'UTM', value: 'undefined beyond 80°S / 84°N' }, { key: 'mgrs', label: 'MGRS', value: 'polar (UPS) not supported' });
  }
  rows.push({ key: 'grid', label: 'GRID', value: toMaidenhead(lat, lon) });
  return rows;
}

export function CoordFormats({ lat, lon }: { lat: number; lon: number }) {
  return (
    <div className="fld-formats">
      {coordFormats(lat, lon).map((r) => (
        <button key={r.key} onClick={() => copyText(r.value, `${r.label} copied`)} title={`Copy ${r.label}`}>
          <span className="lbl">{r.label}</span>
          <span className="num">{r.value}</span>
          <Icon name="copy" size={13} />
        </button>
      ))}
    </div>
  );
}

/**
 * Coordinate parsing for the Field tools. Hemisphere-letter input (DMS / DDM,
 * letters before or after each part) is handled here by splitting the string
 * at its hemisphere letters, which is unambiguous; every other format is
 * delegated to core/geo.
 */
export function parseAny(input: string): { lat: number; lon: number; format: string } {
  const s = input.trim();
  const up = s.toUpperCase().replace(/[’`]/g, "'");
  const gridLike = /^\d{1,2}\s*[C-HJ-NP-X]\s*([A-Z]{2}\s*[\d\s]*|\s+\d{6}(\.\d+)?\s*M?E?\s+\d{1,8}(\.\d+)?\s*M?N?)$/.test(up) || /^[A-R]{2}(\d{2}([A-X]{2})?)?$/.test(up);
  const letters = up.match(/[NSEW]/g) ?? [];
  if (!gridLike && letters.length === 2 && /\d/.test(up)) {
    const lead = /^\s*[NSEW]/.test(up);
    const m = lead ? /^\s*([NSEW])([^NSEW]+)([NSEW])([^NSEW]+)$/.exec(up) : /^([^NSEW]+)([NSEW])[\s,;]*([^NSEW]+)([NSEW])\s*$/.exec(up);
    if (m) {
      const parts = lead ? [{ h: m[1], t: m[2] }, { h: m[3], t: m[4] }] : [{ h: m[2], t: m[1] }, { h: m[4], t: m[3] }];
      const val = (p: { h: string; t: string }) => {
        const nums = p.t.match(/\d+(?:\.\d+)?/g)?.map(Number) ?? [];
        if (!nums.length || nums.length > 3) throw new Error('Unrecognised coordinate format');
        if ((nums[1] ?? 0) >= 60 || (nums[2] ?? 0) >= 60) throw new Error('Minutes and seconds must be below 60');
        const v = nums[0] + (nums[1] ?? 0) / 60 + (nums[2] ?? 0) / 3600;
        return { v: p.h === 'S' || p.h === 'W' ? -v : v, ns: p.h === 'N' || p.h === 'S', n: nums.length };
      };
      const a = val(parts[0]), b = val(parts[1]);
      if (a.ns === b.ns) throw new Error('Need one N/S and one E/W value');
      const lat = a.ns ? a.v : b.v, lon = a.ns ? b.v : a.v;
      if (Math.abs(lat) > 90 || Math.abs(lon) > 180) throw new Error('Coordinate out of range');
      return { lat, lon, format: Math.max(a.n, b.n) === 3 ? 'DMS' : Math.max(a.n, b.n) === 2 ? 'DDM' : 'DD' };
    }
  }
  return parseCoordinate(s);
}

export type PointSource = 'here' | 'wp' | 'typed';
export interface PointState {
  src: PointSource;
  wp: string;
  text: string;
}
export interface Resolved {
  lat: number;
  lon: number;
  label: string;
}

export function resolvePoint(p: PointState, here: { lat: number; lon: number; name: string }, wps: { id: string; name: string; lat: number; lon: number }[]): { point?: Resolved; error?: string } {
  if (p.src === 'here') return { point: { lat: here.lat, lon: here.lon, label: here.name } };
  if (p.src === 'wp') {
    const w = wps.find((x) => x.id === p.wp);
    return w ? { point: { lat: w.lat, lon: w.lon, label: w.name } } : { error: wps.length ? 'Choose a waypoint' : 'No waypoints saved yet' };
  }
  if (!p.text.trim()) return { error: 'Enter a coordinate' };
  try {
    const c = parseAny(p.text);
    return { point: { lat: c.lat, lon: c.lon, label: c.format } };
  } catch (e: any) {
    return { error: e.message };
  }
}

/** Position picker: active position, a saved waypoint, or typed coordinates. */
export function PointPicker({ label, value, onChange }: { label: string; value: PointState; onChange: (v: PointState) => void }) {
  const wps = useStore(waypoints);
  const { loc } = useLocation();
  const r = resolvePoint(value, loc, wps);
  return (
    <div className="fld-point">
      <div className="row between">
        <span className="lbl">{label}</span>
        <div className="seg" role="group" aria-label={`${label} source`}>
          {(['here', 'wp', 'typed'] as const).map((s) => (
            <button key={s} className={value.src === s ? 'on' : ''} aria-pressed={value.src === s} onClick={() => onChange({ ...value, src: s })}>
              {s === 'here' ? 'Position' : s === 'wp' ? 'Waypoint' : 'Typed'}
            </button>
          ))}
        </div>
      </div>
      {value.src === 'wp' && (
        <select className="sel" value={value.wp} onChange={(e) => onChange({ ...value, wp: e.target.value })} aria-label={`${label} waypoint`}>
          <option value="">{wps.length ? 'Select waypoint…' : 'No waypoints saved'}</option>
          {wps.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
        </select>
      )}
      {value.src === 'typed' && <input className="inp" placeholder="DD, DMS, UTM, MGRS or grid locator" value={value.text} onChange={(e) => onChange({ ...value, text: e.target.value })} aria-label={`${label} coordinate`} autoCapitalize="characters" autoCorrect="off" spellCheck={false} />}
      <div className={`fld-point-r num ${r.error ? 'warn' : 'dim'}`}>{r.point ? `${toDD(r.point.lat, r.point.lon, 5)}${value.src === 'here' ? ` · ${loc.source === 'gps' ? 'GPS fix' : `saved: ${loc.name}`}` : value.src === 'typed' ? ` · read as ${r.point.label}` : ''}` : r.error}</div>
    </div>
  );
}

export function addWaypoint(name: string, lat: number, lon: number, alt?: number | null, note?: string) {
  waypoints.set((w) => [{ id: uid(), name: name.trim() || `WP ${w.length + 1}`, lat, lon, alt: alt ?? null, note, created: Date.now() }, ...w]);
  toast(`Waypoint “${name.trim() || 'WP'}” saved`);
}
