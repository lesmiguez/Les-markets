import { useEffect, useMemo, useRef, useState } from 'react';
import { bitString, parseSubnet, splitSubnet, vlsm, type Subnet as SubnetInfo } from '../../core/subnet';
import { CODECS, CODEC_LABEL, HASHES, b64Of, crc32, decodeJwt, decodeText, digest, encodeText, generatePassphrase, generatePassword, hexOf, hmac, randomBytes, sameDigest, strength, toBytes, uuidV4, type CharClass, type Codec as CodecKind, type HashAlg } from '../../core/codec';
import { byteCapacity, encodeQr, qrPayload, qrSvg, type Ecc, type Qr } from '../../core/qr';
import { useLocation } from '../../core/location';
import { stamp, rel } from '../../core/format';
import { Field, Icon, NumInput, Panel, Seg, Toggle, copyText, downloadFile, toast } from '../../ui';
import { Formula, Result } from './shared';

/** Label / value rows where tapping a row copies its value. */
export function CopyRows({ rows }: { rows: { label: string; value: string; tone?: string }[] }) {
  return (
    <div className="fld-copyrows">
      {rows.map((r) => (
        <button className="fld-copyrow" key={r.label} onClick={() => copyText(r.value, `${r.label} copied`)} title={`Copy ${r.label}`}>
          <span className="lbl">{r.label}</span>
          <span className={`num ${r.tone ?? ''}`}>{r.value}</span>
          <Icon name="copy" size={13} />
        </button>
      ))}
    </div>
  );
}
const big = (v: bigint) => (v < 10n ** 15n ? v.toLocaleString('en-US') : `2^${v.toString(2).length - 1}${v === 1n << BigInt(v.toString(2).length - 1) ? '' : '+'} (≈ ${Number(v).toExponential(2)})`);

// ── Subnet calculator ────────────────────────────────────────

function BitMap({ sn }: { sn: SubnetInfo }) {
  const bits = bitString(sn);
  const group = sn.family === 4 ? 8 : 16;
  const groups = bits.match(new RegExp(`.{${group}}`, 'g')) ?? [];
  return (
    <div className={`wk-bits v${sn.family}`} role="img" aria-label={`${sn.prefix} network bits, ${sn.bits - sn.prefix} host bits`}>
      {groups.map((g, gi) => (
        <div className="wk-bitgroup" key={gi}>
          <div className="wk-bitrow">
            {Array.from(g).map((b, i) => {
              const idx = gi * group + i;
              return <i key={i} className={`${idx < sn.prefix ? 'net' : 'host'} ${b === '1' ? 'one' : ''}`}>{sn.family === 4 ? b : ''}</i>;
            })}
          </div>
          <span className="num">{sn.family === 4 ? parseInt(g, 2) : parseInt(g, 2).toString(16)}</span>
        </div>
      ))}
      <div className="wk-bitkey"><span><i className="net one" /> network · {sn.prefix} bits</span><span><i className="host one" /> host · {sn.bits - sn.prefix} bits</span></div>
    </div>
  );
}

export function SubnetCalc() {
  const [text, setText] = useState('192.168.1.10/24');
  const [newPrefix, setNewPrefix] = useState<number | null>(26);
  const [needs, setNeeds] = useState([{ name: 'LAN', hosts: 50 }, { name: 'IoT', hosts: 20 }, { name: 'Mgmt', hosts: 5 }]);
  const r = useMemo(() => {
    try {
      return { sn: parseSubnet(text) };
    } catch (e: any) {
      return { err: e.message as string };
    }
  }, [text]);
  const sn = r.sn;
  const split = useMemo(() => {
    if (!sn || newPrefix === null) return null;
    try {
      return splitSubnet(sn, newPrefix, 64);
    } catch (e: any) {
      return { err: e.message as string };
    }
  }, [sn, newPrefix]);
  const plan = useMemo(() => (sn && sn.family === 4 ? vlsm(sn, needs.filter((n) => n.hosts > 0)) : null), [sn, needs]);

  return (
    <div className="stack">
      <Panel title="Subnet calculator" code="NET-IP">
        <div className="col fld-gap">
          <Field label="Address and prefix" hint="IPv4 or IPv6. Accepts 10.0.0.5/20, 10.0.0.5 255.255.240.0, or 2001:db8::1/64.">
            <input className="inp" value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} autoCapitalize="none" autoCorrect="off" aria-label="Address and prefix" />
          </Field>
          <div className="chips fld-chips flat">
            {['192.168.1.10/24', '10.20.30.40/20', '172.16.5.1/30', '100.64.0.1/10', '2001:db8:abcd::1/48', 'fe80::1/64'].map((x) => <button key={x} className="chip" onClick={() => setText(x)}>{x}</button>)}
          </div>
          {r.err && <div className="note warn">{r.err}</div>}
          {sn && (
            <>
              <div className="wk-longres"><Result rows={[
                { label: 'Network', value: `${sn.network}/${sn.prefix}`, tone: 'ac', sub: sn.scope },
                { label: sn.family === 4 ? 'Usable hosts' : 'Addresses', value: big(sn.hosts), sub: sn.family === 4 ? `${big(sn.size)} addresses in block` : `/${sn.prefix} prefix` },
              ]} /></div>
              <BitMap sn={sn} />
              <CopyRows rows={[
                { label: 'Network', value: `${sn.network}/${sn.prefix}` },
                ...(sn.family === 4 ? [{ label: 'Netmask', value: sn.mask }, { label: 'Wildcard', value: sn.wildcard! }, { label: 'Broadcast', value: sn.last }] : [{ label: 'Last address', value: sn.last }]),
                { label: 'First host', value: sn.firstHost },
                { label: 'Last host', value: sn.lastHost },
              ]} />
            </>
          )}
          <Formula>
            <p>Network = address AND mask. Broadcast = network OR NOT mask. Usable IPv4 hosts = 2^(32 − prefix) − 2, except /31 (point-to-point, RFC 3021) and /32, which use every address.</p>
            <p>IPv6 has no broadcast address; all addresses in a prefix are assignable. Addresses are shown in RFC 5952 form. Scope labels follow the IANA special-purpose registries.</p>
          </Formula>
        </div>
      </Panel>
      {sn && (
        <Panel title="Split into equal subnets" code="NET-SPL" flush>
          <div className="fld-toolbar">
            <span className="lbl">New prefix /</span>
            <div style={{ width: 90 }}><NumInput value={newPrefix} onChange={setNewPrefix} min={sn.prefix} max={sn.bits} step={1} /></div>
            {split && 'total' in split && <span className="dim fld-small">{big(split.total)} subnets{split.total > 64n ? ' · first 64 shown' : ''}</span>}
          </div>
          {split && 'err' in split && <div className="note warn" style={{ margin: 10 }}>{split.err}</div>}
          {split && 'subnets' in split && (
            <div className="scroll-x">
              <table className="tbl">
                <thead><tr><th>#</th><th>Network</th><th>{sn.family === 4 ? 'Host range' : 'Last address'}</th>{sn.family === 4 && <th>Broadcast</th>}</tr></thead>
                <tbody>
                  {split.subnets.map((x, i) => (
                    <tr key={x.network} className="click" onClick={() => setText(`${x.network}/${x.prefix}`)}>
                      <td className="faint">{i + 1}</td><td>{x.network}/{x.prefix}</td><td>{sn.family === 4 ? `${x.firstHost} – ${x.lastHost}` : x.last}</td>{sn.family === 4 && <td>{x.last}</td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      )}
      {sn && sn.family === 4 && plan && (
        <Panel title="Variable-length plan (VLSM)" code="NET-VLS">
          <div className="col fld-gap-s">
            {needs.map((nd, i) => {
              const row = plan.rows[needs.filter((x, j) => j < i && x.hosts > 0).length];
              const res = nd.hosts > 0 ? row : undefined;
              return (
                <div className="wk-vlsm" key={i}>
                  <input className="inp" value={nd.name} onChange={(e) => setNeeds((p) => p.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} aria-label="Segment name" placeholder="Name" />
                  <NumInput value={nd.hosts} onChange={(v) => setNeeds((p) => p.map((x, j) => (j === i ? { ...x, hosts: v ?? 0 } : x)))} min={1} step={1} placeholder="Hosts" />
                  <span className={`num fld-small ${res?.error ? 'warn' : ''}`}>{res?.subnet ? `${res.subnet.network}/${res.subnet.prefix} · ${res.subnet.firstHost}–${res.subnet.lastHost.split('.').pop()} · ${res.subnet.hosts} usable` : res?.error ?? 'enter host count'}</span>
                  <button className="ibtn" aria-label={`Remove ${nd.name}`} onClick={() => setNeeds((p) => p.filter((_, j) => j !== i))}><Icon name="close" size={13} /></button>
                </div>
              );
            })}
            <div className="row between">
              <button className="btn sm" onClick={() => setNeeds((p) => [...p, { name: `Net ${p.length + 1}`, hosts: 10 }])}><Icon name="plus" size={12} /> Add segment</button>
              <span className="dim fld-small">{big(plan.free)} addresses unallocated</span>
            </div>
            <div className="src">Largest requirement is placed first; each segment gets the smallest block that holds its hosts plus network and broadcast addresses.</div>
          </div>
        </Panel>
      )}
    </div>
  );
}

// ── Encode / decode ──────────────────────────────────────────

export function CodecTool() {
  const [kind, setKind] = useState<CodecKind | 'jwt'>('base64');
  const [dir, setDir] = useState<'enc' | 'dec'>('enc');
  const [text, setText] = useState('');
  const out = useMemo(() => {
    if (!text) return { v: '' };
    try {
      if (kind === 'jwt') {
        const j = decodeJwt(text);
        return { v: `HEADER\n${JSON.stringify(j.header, null, 2)}\n\nPAYLOAD\n${JSON.stringify(j.payload, null, 2)}\n\nSIGNATURE (not verified)\n${j.signature}`, jwt: j };
      }
      return { v: dir === 'enc' ? encodeText(kind, text) : decodeText(kind, text) };
    } catch (e: any) {
      return { v: '', err: e.message as string };
    }
  }, [kind, dir, text]);
  const now = Date.now();
  return (
    <Panel title="Encode / decode" code="DAT-ENC">
      <div className="col fld-gap">
        <div className="chips fld-chips flat" role="group" aria-label="Format">
          {CODECS.map((c) => <button key={c} className={`chip ${kind === c ? 'on' : ''}`} aria-pressed={kind === c} onClick={() => setKind(c)}>{CODEC_LABEL[c]}</button>)}
          <button className={`chip ${kind === 'jwt' ? 'on' : ''}`} aria-pressed={kind === 'jwt'} onClick={() => setKind('jwt')}>JWT inspect</button>
        </div>
        {kind !== 'jwt' && <Seg value={dir} onChange={setDir} label="Direction" options={[{ v: 'enc', l: 'Encode' }, { v: 'dec', l: 'Decode' }]} />}
        <Field label={kind === 'jwt' ? 'Token' : dir === 'enc' ? 'Plain text' : `${CODEC_LABEL[kind]} input`}>
          <textarea className="ta wk-mono" value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} autoCapitalize="none" rows={4} placeholder={kind === 'jwt' ? 'eyJhbGciOi…' : 'Type or paste here'} aria-label="Input" />
        </Field>
        {out.err ? <div className="note warn">{out.err}</div> : (
          <Field label={`Result${out.v ? ` · ${toBytes(out.v).length} bytes` : ''}`}>
            <textarea className="ta wk-mono" value={out.v} readOnly rows={kind === 'jwt' ? 12 : 4} aria-label="Result" />
          </Field>
        )}
        {kind === 'jwt' && (
          <>
            <div className="note warn">Decoded only. The signature is <b>not verified</b>, so this does not prove the token is genuine. Decoding happens on this device; the token is not sent anywhere.</div>
            {out.jwt && (
              <dl className="kv fld-kv">
                <dt>Algorithm</dt><dd>{out.jwt.alg ?? 'not stated'}</dd>
                {out.jwt.issued !== undefined && <><dt>Issued</dt><dd>{stamp(out.jwt.issued)} · {rel(out.jwt.issued, now)}</dd></>}
                {out.jwt.notBefore !== undefined && <><dt>Not before</dt><dd>{stamp(out.jwt.notBefore)}</dd></>}
                {out.jwt.expires !== undefined && <><dt>Expires</dt><dd className={out.jwt.expires < now ? 'crit' : 'ok'}>{stamp(out.jwt.expires)} · {out.jwt.expires < now ? 'expired' : 'valid by time'}</dd></>}
              </dl>
            )}
          </>
        )}
        <div className="row wrap">
          <button className="btn pri" disabled={!out.v} onClick={() => copyText(out.v, 'Result copied')}><Icon name="copy" size={13} /> Copy result</button>
          {kind !== 'jwt' && <button className="btn" disabled={!out.v} onClick={() => (setText(out.v), setDir(dir === 'enc' ? 'dec' : 'enc'))}><Icon name="swap" size={13} /> Use result as input</button>}
          <button className="btn" disabled={!text} onClick={() => setText('')}>Clear</button>
        </div>
        <Formula>
          <p>Text is treated as UTF-8. Base64URL uses “-” and “_” with padding removed (RFC 4648 §5). Decoding to bytes that are not valid UTF-8 is reported as binary data rather than shown as garbled text.</p>
          <p>ROT13 and Morse are encodings, not encryption — they hide nothing.</p>
        </Formula>
      </div>
    </Panel>
  );
}

// ── Hashing ──────────────────────────────────────────────────

export function HashTool() {
  const [text, setText] = useState('');
  const [key, setKey] = useState('');
  const [file, setFile] = useState<{ name: string; size: number; bytes: Uint8Array } | null>(null);
  const [expect, setExpect] = useState('');
  const [rows, setRows] = useState<{ label: string; value: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const pick = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let live = true;
    const data = file ? file.bytes : toBytes(text);
    if (!file && !text) return setRows([]);
    setBusy(true);
    void (async () => {
      const out: { label: string; value: string }[] = [];
      for (const alg of HASHES as readonly HashAlg[]) out.push({ label: key ? `HMAC ${alg}` : alg, value: hexOf(key ? await hmac(alg, key, data) : await digest(alg, data)) });
      if (!key) out.push({ label: 'CRC-32', value: crc32(data).toString(16).padStart(8, '0') });
      if (live) (setRows(out), setBusy(false));
    })();
    return () => {
      live = false;
    };
  }, [text, key, file]);

  const load = async (f: File) => {
    if (f.size > 512 * 1024 * 1024) return toast('File is larger than 512 MB — too large to hash in the browser', true);
    setBusy(true);
    try {
      setFile({ name: f.name, size: f.size, bytes: new Uint8Array(await f.arrayBuffer()) });
    } catch {
      toast('Could not read that file', true);
      setBusy(false);
    }
  };
  const match = expect.trim() ? rows.find((r) => sameDigest(r.value, expect)) : undefined;
  return (
    <Panel title="Hash & checksum" code="DAT-HSH">
      <div className="col fld-gap">
        {file ? (
          <div className="row between wk-file">
            <span className="trunc"><Icon name="box" size={13} /> {file.name} <span className="dim">· {file.size.toLocaleString('en-US')} bytes</span></span>
            <button className="btn sm" onClick={() => setFile(null)}>Remove</button>
          </div>
        ) : (
          <Field label="Text to hash">
            <textarea className="ta wk-mono" rows={3} value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} autoCapitalize="none" placeholder="Type or paste text" aria-label="Text to hash" />
          </Field>
        )}
        <div className="row wrap">
          <button className="btn" onClick={() => pick.current?.click()}><Icon name="upload" size={13} /> Hash a file</button>
          <input ref={pick} type="file" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void load(f); e.target.value = ''; }} />
          <span className="dim fld-small">The file is read on this device and never uploaded.</span>
        </div>
        <Field label="HMAC key (optional)" hint="With a key, results are HMAC signatures instead of plain digests.">
          <input className="inp" value={key} onChange={(e) => setKey(e.target.value)} spellCheck={false} autoCapitalize="none" autoComplete="off" placeholder="none" />
        </Field>
        {busy && !rows.length ? <div className="note">Hashing…</div> : rows.length ? <div className="wk-hash"><div className="fld-copyrows">{rows.map((r) => (
          <button className={`fld-copyrow ${match?.label === r.label ? 'wk-match' : ''}`} key={r.label} onClick={() => copyText(r.value, `${r.label} copied`)}>
            <span className="lbl">{r.label}</span><span className="num">{r.value}</span><Icon name="copy" size={13} />
          </button>
        ))}</div></div> : <div className="note">Enter text or choose a file.</div>}
        <Field label="Compare with an expected checksum" hint="Paste the value published by the download's source. Case, spaces and colons are ignored.">
          <input className="inp" value={expect} onChange={(e) => setExpect(e.target.value)} spellCheck={false} autoCapitalize="none" placeholder="expected digest" />
        </Field>
        {expect.trim() && rows.length > 0 && (match ? <div className="note ok"><b className="ok">MATCH</b> — identical to the {match.label} result.</div> : <div className="note warn"><b className="crit">NO MATCH</b> — the expected value equals none of the results above.</div>)}
        <Formula>
          <p>SHA digests and HMAC are computed by the browser’s Web Crypto implementation (crypto.subtle). CRC-32 uses the IEEE 802.3 polynomial and only detects accidental corruption.</p>
          <p>SHA-1 is shown for checking older published checksums; it is broken for security purposes — prefer SHA-256 or longer. MD5 is not offered because Web Crypto does not provide it.</p>
        </Formula>
      </div>
    </Panel>
  );
}

// ── Password generator ───────────────────────────────────────

const span = (s: number) => {
  if (s < 1) return 'under a second';
  const units: [number, string][] = [[31557600e9, 'billion years'], [31557600e6, 'million years'], [31557600e3, 'thousand years'], [31557600, 'years'], [86400, 'days'], [3600, 'hours'], [60, 'minutes'], [1, 'seconds']];
  if (s > 31557600e12) return 'more than a trillion years';
  for (const [u, l] of units) if (s >= u) return `${s / u >= 10 ? Math.round(s / u).toLocaleString('en-US') : (s / u).toFixed(1)} ${l}`;
  return '';
};

export function PasswordTool() {
  const [mode, setMode] = useState<'pw' | 'phrase' | 'raw'>('pw');
  const [len, setLen] = useState<number | null>(20);
  const [cls, setCls] = useState<Record<CharClass, boolean>>({ lower: true, upper: true, digits: true, symbols: true });
  const [noAmb, setNoAmb] = useState(false);
  const [each, setEach] = useState(true);
  const [count, setCount] = useState<number | null>(6);
  const [sep, setSep] = useState('-');
  const [cap, setCap] = useState(false);
  const [digit, setDigit] = useState(false);
  const [bytes, setBytes] = useState<number | null>(32);
  const [words, setWords] = useState<string[] | null>(null);
  const [res, setRes] = useState<{ value: string; bits?: number; err?: string; extra?: { label: string; value: string }[] } | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (mode === 'phrase' && !words) void import('./words').then((m) => setWords(m.EFF_WORDS));
  }, [mode, words]);
  useEffect(() => {
    try {
      if (mode === 'pw') setRes(generatePassword({ length: len ?? 0, classes: (Object.keys(cls) as CharClass[]).filter((c) => cls[c]), noAmbiguous: noAmb, requireEach: each }));
      else if (mode === 'phrase') setRes(words ? generatePassphrase(words, count ?? 0, sep, { capitalize: cap, digit }) : null);
      else {
        const n = bytes ?? 0;
        if (n < 1 || n > 1024) throw new Error('Use 1–1024 bytes');
        const b = randomBytes(n);
        setRes({ value: hexOf(b), bits: n * 8, extra: [{ label: 'Hex', value: hexOf(b) }, { label: 'Base64', value: b64Of(b) }, { label: 'UUID v4', value: uuidV4() }] });
      }
    } catch (e: any) {
      setRes({ value: '', err: e.message });
    }
  }, [mode, len, cls, noAmb, each, count, sep, cap, digit, bytes, words, tick]);

  const st = res?.bits !== undefined ? strength(res.bits) : null;
  return (
    <Panel title="Password generator" code="SEC-PWD">
      <div className="col fld-gap">
        <Seg value={mode} onChange={setMode} label="Kind" options={[{ v: 'pw', l: 'Password' }, { v: 'phrase', l: 'Passphrase' }, { v: 'raw', l: 'Random bytes' }]} />
        {res?.err ? <div className="note warn">{res.err}</div> : res && mode !== 'raw' ? (
          <button className="wk-secret" onClick={() => copyText(res.value, 'Copied')} title="Copy">
            <span className="num">{res.value}</span><Icon name="copy" size={15} />
          </button>
        ) : mode === 'phrase' ? <div className="note">Loading word list…</div> : null}
        {res?.extra && !res.err && <CopyRows rows={res.extra} />}
        {st && !res?.err && (
          <div className="wk-strength">
            <div className="row between"><span className="lbl">Entropy</span><span className="num"><b className={st.tone}>{res!.bits!.toFixed(1)} bits</b> · {st.label}</span></div>
            <div className="meter"><i style={{ width: `${Math.min(100, (res!.bits! / 128) * 100)}%`, background: `var(--${st.tone})` }} /></div>
            <div className="fld-small dim">Average time to guess at 10 billion tries per second: {span(st.seconds)}.</div>
          </div>
        )}
        <div className="row wrap">
          <button className="btn pri" onClick={() => setTick((t) => t + 1)}><Icon name="refresh" size={13} /> Generate another</button>
          {res?.value && mode !== 'raw' && <button className="btn" onClick={() => copyText(res.value, 'Copied')}><Icon name="copy" size={13} /> Copy</button>}
        </div>
        {mode === 'pw' && (
          <>
            <div className="fields">
              <Field label="Length"><NumInput value={len} onChange={setLen} min={4} max={256} step={1} /></Field>
            </div>
            <input type="range" min={8} max={64} value={len ?? 20} onChange={(e) => setLen(+e.target.value)} aria-label="Length" className="wk-range" />
            <div className="chips fld-chips flat">
              {(['lower', 'upper', 'digits', 'symbols'] as CharClass[]).map((c) => <button key={c} className={`chip ${cls[c] ? 'on' : ''}`} aria-pressed={cls[c]} onClick={() => setCls((p) => ({ ...p, [c]: !p[c] }))}>{{ lower: 'a–z', upper: 'A–Z', digits: '0–9', symbols: '!@#…' }[c]}</button>)}
            </div>
            <Toggle checked={each} onChange={setEach} label="Include at least one of each chosen set" />
            <Toggle checked={noAmb} onChange={setNoAmb} label="Leave out look-alike characters (l 1 I O 0 …)" />
          </>
        )}
        {mode === 'phrase' && (
          <>
            <div className="fields">
              <Field label="Words"><NumInput value={count} onChange={setCount} min={2} max={20} step={1} /></Field>
              <Field label="Separator"><input className="inp" value={sep} maxLength={3} onChange={(e) => setSep(e.target.value)} aria-label="Separator" /></Field>
            </div>
            <Toggle checked={cap} onChange={setCap} label="Capitalise each word" />
            <Toggle checked={digit} onChange={setDigit} label="Add a digit to one word" />
          </>
        )}
        {mode === 'raw' && <div className="fields"><Field label="Bytes" hint="32 bytes = 256 bits, suitable as a key or token."><NumInput value={bytes} onChange={setBytes} min={1} max={1024} step={1} /></Field></div>}
        <div className="note">Generated on this device with the browser’s cryptographic random source. Nothing here is saved, logged or sent — copy it to your password manager before leaving this screen.</div>
        <Formula>
          <p>Each character or word is chosen with crypto.getRandomValues using rejection sampling, so every option is equally likely (no modulo bias). Entropy = length × log₂(alphabet size), or words × log₂(7,776) = 12.92 bits per word.</p>
          <p>“At least one of each set” regenerates until satisfied; this removes a small fraction of candidates, so true entropy is marginally below the figure shown. Passphrase words: EFF Long Wordlist (CC BY 3.0 US).</p>
          <p>The guess rate of 10¹⁰ per second assumes an offline attack on a fast hash with dedicated hardware; real services that rate-limit are far slower.</p>
        </Formula>
      </div>
    </Panel>
  );
}

// ── QR generator ─────────────────────────────────────────────

type QrKind = 'text' | 'url' | 'wifi' | 'geo' | 'contact';

function QrView({ qr }: { qr: Qr }) {
  const b = 4, n = qr.size + b * 2;
  const d = useMemo(() => {
    const p: string[] = [];
    qr.modules.forEach((row, y) => {
      let x0 = -1;
      for (let x = 0; x <= qr.size; x++) {
        if (x < qr.size && row[x]) {
          if (x0 < 0) x0 = x;
        } else if (x0 >= 0) {
          p.push(`M${x0 + b},${y + b}h${x - x0}v1h-${x - x0}z`);
          x0 = -1;
        }
      }
    });
    return p.join('');
  }, [qr]);
  return (
    <svg className="wk-qr" viewBox={`0 0 ${n} ${n}`} shapeRendering="crispEdges" role="img" aria-label="QR code">
      <rect width={n} height={n} fill="#fff" />
      <path d={d} fill="#000" />
    </svg>
  );
}

function downloadPng(qr: Qr, name: string) {
  const scale = Math.max(4, Math.ceil(1024 / (qr.size + 8)));
  const c = document.createElement('canvas');
  c.width = c.height = (qr.size + 8) * scale;
  const g = c.getContext('2d')!;
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = '#000';
  qr.modules.forEach((row, y) => row.forEach((on, x) => on && g.fillRect((x + 4) * scale, (y + 4) * scale, scale, scale)));
  c.toBlob((blob) => {
    if (!blob) return toast('Could not create the image', true);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }, 'image/png');
}

export function QrMake() {
  const { loc } = useLocation();
  const [kind, setKind] = useState<QrKind>('text');
  const [ecc, setEcc] = useState<Ecc>('M');
  const [text, setText] = useState('NEXUS');
  const [url, setUrl] = useState('https://');
  const [wifi, setWifi] = useState({ ssid: '', pass: '', auth: 'WPA' as 'WPA' | 'WEP' | 'nopass', hidden: false });
  const [geo, setGeo] = useState({ lat: loc.lat as number | null, lon: loc.lon as number | null });
  const [card, setCard] = useState({ name: '', phone: '', email: '', org: '' });
  const [show, setShow] = useState(false);

  const payload = kind === 'text' ? text : kind === 'url' ? url.trim() : kind === 'wifi' ? (wifi.ssid ? qrPayload.wifi(wifi.ssid, wifi.pass, wifi.auth, wifi.hidden) : '') : kind === 'geo' ? (geo.lat !== null && geo.lon !== null && Math.abs(geo.lat) <= 90 && Math.abs(geo.lon) <= 180 ? qrPayload.geo(geo.lat, geo.lon) : '') : card.name ? qrPayload.contact(card) : '';
  const r = useMemo(() => {
    if (!payload) return null;
    try {
      return { qr: encodeQr(payload, { ecc }) };
    } catch (e: any) {
      return { err: e.message as string };
    }
  }, [payload, ecc]);
  const qr = r && 'qr' in r ? r.qr : null;
  return (
    <Panel title="QR code generator" code="DAT-QR">
      <div className="wk-qrgrid">
        <div className="col fld-gap">
          <Seg value={kind} onChange={setKind} label="Content type" options={[{ v: 'text', l: 'Text' }, { v: 'url', l: 'Link' }, { v: 'wifi', l: 'Wi-Fi' }, { v: 'geo', l: 'Place' }, { v: 'contact', l: 'Contact' }]} />
          {kind === 'text' && <Field label="Text"><textarea className="ta" rows={3} value={text} onChange={(e) => setText(e.target.value)} aria-label="Text" /></Field>}
          {kind === 'url' && <Field label="Web address"><input className="inp" inputMode="url" autoCapitalize="none" spellCheck={false} value={url} onChange={(e) => setUrl(e.target.value)} /></Field>}
          {kind === 'wifi' && (
            <>
              <div className="fields">
                <Field label="Network name (SSID)"><input className="inp" autoCapitalize="none" spellCheck={false} value={wifi.ssid} onChange={(e) => setWifi({ ...wifi, ssid: e.target.value })} /></Field>
                {wifi.auth !== 'nopass' && <Field label="Password"><input className="inp" type={show ? 'text' : 'password'} autoComplete="off" autoCapitalize="none" value={wifi.pass} onChange={(e) => setWifi({ ...wifi, pass: e.target.value })} /></Field>}
              </div>
              <Seg value={wifi.auth} onChange={(v) => setWifi({ ...wifi, auth: v })} label="Security" options={[{ v: 'WPA', l: 'WPA / WPA2 / WPA3' }, { v: 'WEP', l: 'WEP' }, { v: 'nopass', l: 'Open' }]} />
              <Toggle checked={show} onChange={setShow} label="Show password" />
              <Toggle checked={wifi.hidden} onChange={(v) => setWifi({ ...wifi, hidden: v })} label="Hidden network" />
              <div className="note warn">Anyone who can see this code can read the Wi-Fi password.</div>
            </>
          )}
          {kind === 'geo' && (
            <>
              <div className="fields">
                <Field label="Latitude"><NumInput value={geo.lat} onChange={(v) => setGeo({ ...geo, lat: v })} min={-90} max={90} /></Field>
                <Field label="Longitude"><NumInput value={geo.lon} onChange={(v) => setGeo({ ...geo, lon: v })} min={-180} max={180} /></Field>
              </div>
              <button className="btn sm" onClick={() => setGeo({ lat: +loc.lat.toFixed(6), lon: +loc.lon.toFixed(6) })}><Icon name="locate" size={12} /> Use active position ({loc.source === 'gps' ? 'GPS' : loc.name})</button>
            </>
          )}
          {kind === 'contact' && (
            <div className="fields">
              <Field label="Name"><input className="inp" value={card.name} onChange={(e) => setCard({ ...card, name: e.target.value })} /></Field>
              <Field label="Phone"><input className="inp" inputMode="tel" value={card.phone} onChange={(e) => setCard({ ...card, phone: e.target.value })} /></Field>
              <Field label="Email"><input className="inp" inputMode="email" autoCapitalize="none" value={card.email} onChange={(e) => setCard({ ...card, email: e.target.value })} /></Field>
              <Field label="Organisation"><input className="inp" value={card.org} onChange={(e) => setCard({ ...card, org: e.target.value })} /></Field>
            </div>
          )}
          <Field label="Error correction" hint="Higher levels survive more damage or dirt but make a denser code.">
            <Seg value={ecc} onChange={setEcc} label="Error correction" options={[{ v: 'L', l: 'L · 7%' }, { v: 'M', l: 'M · 15%' }, { v: 'Q', l: 'Q · 25%' }, { v: 'H', l: 'H · 30%' }]} />
          </Field>
        </div>
        <div className="col fld-gap wk-qrside">
          {qr ? <QrView qr={qr} /> : <div className="wk-qr wk-qrempty">{r && 'err' in r ? r.err : 'Enter content to generate a code'}</div>}
          {qr && (
            <>
              <dl className="kv fld-kv">
                <dt>Version</dt><dd>{qr.version} · {qr.size}×{qr.size} modules</dd>
                <dt>Payload</dt><dd>{qr.bytes} of {byteCapacity(qr.version, qr.ecc)} bytes</dd>
                <dt>Mask</dt><dd>pattern {qr.mask}</dd>
              </dl>
              <div className="row wrap">
                <button className="btn pri" onClick={() => downloadPng(qr, 'nexus-qr.png')}><Icon name="download" size={13} /> PNG</button>
                <button className="btn" onClick={() => downloadFile('nexus-qr.svg', qrSvg(qr), 'image/svg+xml')}><Icon name="download" size={13} /> SVG</button>
                <button className="btn" onClick={() => copyText(payload, 'Encoded text copied')}>Copy text</button>
              </div>
            </>
          )}
        </div>
      </div>
      <div style={{ marginTop: 12 }}>
        <Formula>
          <p>Encoded on this device by NEXUS’s own QR implementation (ISO/IEC 18004: byte mode, UTF-8, versions 1–40, Reed–Solomon error correction, automatic mask selection). Its output was checked bit-for-bit against an independent encoder for all 40 versions.</p>
          <p>Wi-Fi codes use the widely supported “WIFI:” format; place codes use a geo: URI; contacts use vCard 3.0. Phone cameras decide how to act on each.</p>
        </Formula>
      </div>
    </Panel>
  );
}

// ── QR scanner ───────────────────────────────────────────────

declare const BarcodeDetector: any;

export function QrScan() {
  const supported = typeof window !== 'undefined' && 'BarcodeDetector' in window;
  const camera = !!navigator.mediaDevices?.getUserMedia;
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const [on, setOn] = useState(false);
  const [err, setErr] = useState('');
  const [hits, setHits] = useState<{ t: number; text: string; format: string }[]>([]);
  const pick = useRef<HTMLInputElement>(null);

  const stop = () => {
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
    setOn(false);
  };
  useEffect(() => stop, []);
  const add = (codes: any[]) => {
    if (!codes.length) return false;
    setHits((p) => {
      const next = [...p];
      for (const c of codes) if (!next.some((h) => h.text === c.rawValue)) next.unshift({ t: Date.now(), text: String(c.rawValue), format: String(c.format) });
      return next.slice(0, 20);
    });
    return true;
  };
  const start = async () => {
    setErr('');
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
      stream.current = s;
      setOn(true);
      const v = video.current!;
      v.srcObject = s;
      await v.play();
      const det = new BarcodeDetector({ formats: ['qr_code'] });
      const loop = async () => {
        if (!stream.current) return;
        try {
          if (v.readyState >= 2 && add(await det.detect(v))) navigator.vibrate?.(40);
        } catch {
          /* frame not ready */
        }
        setTimeout(loop, 250);
      };
      void loop();
    } catch (e: any) {
      stop();
      setErr(e?.name === 'NotAllowedError' ? 'Camera permission was denied. Allow camera access for this site in the browser settings.' : e?.name === 'NotFoundError' ? 'No camera was found on this device.' : `Camera could not start: ${e?.message ?? e}`);
    }
  };
  const fromFile = async (f: File) => {
    try {
      const bmp = await createImageBitmap(f);
      const det = new BarcodeDetector({ formats: ['qr_code'] });
      if (!add(await det.detect(bmp))) toast('No QR code found in that image', true);
    } catch {
      toast('Could not read that image', true);
    }
  };
  const isUrl = (s: string) => /^https?:\/\/\S+$/i.test(s);
  return (
    <Panel title="QR scanner" code="DAT-SCN">
      <div className="col fld-gap">
        {!supported ? (
          <div className="note warn">
            <b>This browser cannot scan codes inside a web page.</b> It does not provide the barcode-detection feature NEXUS relies on (currently Chrome on Android, ChromeOS and macOS do; Safari and Firefox do not).
            Use your phone’s camera app to read a code. The QR generator works on every browser.
          </div>
        ) : (
          <>
            <div className={`wk-cam ${on ? 'on' : ''}`}>
              <video ref={video} playsInline muted />
              {!on && <span>{camera ? 'Camera is off' : 'No camera access in this browser'}</span>}
              {on && <i aria-hidden="true" />}
            </div>
            <div className="row wrap">
              {camera && (on ? <button className="btn" onClick={stop}><Icon name="pause" size={13} /> Stop camera</button> : <button className="btn pri" onClick={() => void start()}><Icon name="eye" size={13} /> Start camera</button>)}
              <button className="btn" onClick={() => pick.current?.click()}><Icon name="upload" size={13} /> Scan an image</button>
              <input ref={pick} type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void fromFile(f); e.target.value = ''; }} />
            </div>
            {err && <div className="note warn">{err}</div>}
            <div className="src">Video stays on this device; frames are examined by the browser’s built-in detector and are not stored or sent.</div>
          </>
        )}
        {hits.length > 0 && (
          <div className="list wk-hits">
            {hits.map((h) => (
              <div className="li" key={h.text}>
                <span className="grow" style={{ minWidth: 0 }}>
                  <div className="t wk-wrap">{h.text}</div>
                  <div className="m">{h.format} · {rel(h.t)}</div>
                </span>
                {isUrl(h.text) && <a className="btn sm" href={h.text} target="_blank" rel="noreferrer noopener">Open</a>}
                <button className="ibtn" aria-label="Copy" onClick={() => copyText(h.text, 'Copied')}><Icon name="copy" size={14} /></button>
              </div>
            ))}
          </div>
        )}
        {hits.some((h) => isUrl(h.text)) && <div className="note">A code can point anywhere. Read the address before opening it.</div>}
      </div>
    </Panel>
  );
}
