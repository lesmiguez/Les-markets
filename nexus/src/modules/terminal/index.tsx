import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import './terminal.css';
import { COMMANDS, complete, execute, find, routeIntent, type Io, type LineCls } from '../../core/commands';
import '../../core/commands-extra';
import { termHistory } from '../../core/userdata';
import { useSettings } from '../../core/settings';
import { getActiveLocation } from '../../core/location';
import { go } from '../../core/router';
import { utcClock } from '../../core/format';
import { Icon, Seg, useBp } from '../../ui';

interface Line {
  id: number;
  text: string;
  cls: LineCls | 'in';
}

// The scrollback outlives the component so switching modules does not clear it.
let buffer: Line[] = [];
let seq = 0;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
const io: Io = {
  print(text, cls = '') {
    buffer = [...buffer, { id: ++seq, text, cls }].slice(-600);
    emit();
  },
  clear() {
    buffer = [];
    emit();
  },
};
let busy = false;
let greeted = false;

async function run(line: string) {
  const cmd = line.trim();
  if (!cmd) return;
  buffer = [...buffer, { id: ++seq, text: cmd, cls: 'in' as const }].slice(-600);
  termHistory.set((h) => [cmd, ...h.filter((x) => x !== cmd)].slice(0, 200));
  busy = true;
  emit();
  try {
    await execute(cmd, io);
  } catch (e) {
    io.print(`That command failed: ${(e as Error).message}`, 'crit');
  } finally {
    busy = false;
    buffer = [...buffer]; // new reference so the "working…" line is cleared
    emit();
  }
}

const QUICK = ['status', 'weather', 'alerts', 'markets', 'intel', 'satellites', 'solar', 'network', 'location', 'refresh', 'help'];

function Console({ initial }: { initial: string }) {
  const lines = useSyncExternalStore((fn) => (subs.add(fn), () => subs.delete(fn)), () => buffer);
  const [val, setVal] = useState('');
  const [hist, setHist] = useState(-1);
  const out = useRef<HTMLDivElement>(null);
  const inp = useRef<HTMLInputElement>(null);
  const ran = useRef('');
  const sugg = val.trim() ? complete(val).slice(0, 6) : [];
  const cur = val.trim() ? find(val.trim().split(/\s+/)[0]) : undefined;

  useEffect(() => {
    if (!greeted) {
      greeted = true;
      io.print('NEXUS CONSOLE', 'head');
      io.print(`session ${utcClock(Date.now())}Z · ${COMMANDS.length} commands · type "help"`, 'dim');
    }
  }, []);
  useEffect(() => {
    // Deep link: #/terminal/<command> runs it once (used by the command palette).
    if (initial && ran.current !== initial) {
      ran.current = initial;
      void run(decodeURIComponent(initial).replace(/\//g, ' '));
      go('terminal', true);
    }
  }, [initial]);
  useEffect(() => {
    out.current?.scrollTo({ top: out.current.scrollHeight });
  }, [lines]);

  const submit = (text = val) => {
    setVal('');
    setHist(-1);
    void run(text);
  };
  const onKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const h = termHistory.get();
    if (e.key === 'Enter') submit();
    else if (e.key === 'Tab') {
      e.preventDefault();
      if (sugg.length === 1) setVal(sugg[0] + ' ');
      else if (sugg.length > 1) {
        // Extend to the longest common prefix.
        let p = sugg[0];
        for (const s of sugg) while (!s.startsWith(p)) p = p.slice(0, -1);
        if (p.length > val.length) setVal(p);
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      const n = Math.min(h.length - 1, hist + 1);
      if (h[n] !== undefined) (setHist(n), setVal(h[n]));
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      const n = hist - 1;
      setHist(Math.max(-1, n));
      setVal(n >= 0 ? h[n] : '');
    } else if (e.key === 'l' && e.ctrlKey) {
      e.preventDefault();
      io.clear();
    }
  };

  return (
    <div className="term" onClick={(e) => (e.target as HTMLElement).closest('button, a, input') || window.getSelection()?.toString() || inp.current?.focus()}>
      <div className="term-out" ref={out} role="log" aria-live="polite" aria-label="Console output">
        {lines.map((l) => (
          <div key={l.id} className={`ln ${l.cls}`}>
            {l.cls === 'in' && <span className="pr">nexus&gt; </span>}
            {l.text}
          </div>
        ))}
        {busy && <div className="ln dim">working…</div>}
      </div>
      {cur && <div className="term-hint"><b>{cur.usage ?? cur.name}</b> — {cur.desc}</div>}
      <div className="term-sugg" aria-label="Suggestions">
        {(sugg.length ? sugg : QUICK).map((s) => (
          <button key={s} className="chip" onClick={() => (sugg.length ? (setVal(s + ' '), inp.current?.focus()) : submit(s))}>{s}</button>
        ))}
      </div>
      <div className="term-in">
        <span className="pr" aria-hidden="true">nexus&gt;</span>
        <input
          ref={inp}
          value={val}
          onChange={(e) => (setVal(e.target.value), setHist(-1))}
          onKeyDown={onKey}
          spellCheck={false}
          autoCapitalize="none"
          autoCorrect="off"
          autoComplete="off"
          enterKeyHint="send"
          aria-label="Command input"
          placeholder="command"
        />
        <button className="ibtn" onClick={() => submit()} aria-label="Run command"><Icon name="chevR" /></button>
      </div>
    </div>
  );
}

interface Msg {
  id: number;
  who: 'you' | 'nexus';
  text: string;
  meta?: string;
}
let chat: Msg[] = [];

function Assist() {
  const s = useSettings();
  const [, bump] = useState(0);
  const [val, setVal] = useState('');
  const [wait, setWait] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const connected = !!s.aiEndpoint.trim();
  const push = (m: Omit<Msg, 'id'>) => {
    chat = [...chat, { ...m, id: ++seq }].slice(-80);
    bump((n) => n + 1);
  };
  useEffect(() => void end.current?.scrollIntoView({ block: 'end' }), [chat.length, wait]);

  const send = async () => {
    const text = val.trim();
    if (!text || wait) return;
    setVal('');
    push({ who: 'you', text });
    if (!connected) {
      const cmd = routeIntent(text);
      if (!cmd) return push({ who: 'nexus', text: 'No matching console command. Without an AI backend this panel only maps keywords to commands — try "weather", "next ISS pass", "markets" or "latency".', meta: 'local router' });
      const captured: string[] = [];
      setWait(true);
      await execute(cmd, { print: (t) => captured.push(t), clear: () => undefined });
      setWait(false);
      return push({ who: 'nexus', text: captured.join('\n'), meta: `local router → ${cmd}` });
    }
    setWait(true);
    try {
      const loc = getActiveLocation();
      const res = await fetch(s.aiEndpoint.trim(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: chat.slice(-12).map((m) => ({ role: m.who === 'you' ? 'user' : 'assistant', content: m.text })), context: { time: new Date().toISOString(), lat: +loc.lat.toFixed(2), lon: +loc.lon.toFixed(2), commands: COMMANDS.map((c) => c.name) } }),
      });
      if (!res.ok) throw new Error(`Backend answered HTTP ${res.status}`);
      const j = await res.json();
      const reply = j.reply ?? j.content ?? j.message;
      if (typeof reply !== 'string') throw new Error('Backend reply has no "reply" string');
      push({ who: 'nexus', text: reply, meta: 'assistant backend' });
    } catch (e: any) {
      push({ who: 'nexus', text: `Assistant backend error: ${e?.message ?? e}`, meta: 'error' });
    } finally {
      setWait(false);
    }
  };

  return (
    <div className="assist">
      <div className="assist-h">
        <Icon name="bot" />
        <span className="grow">
          <b>Assistant</b>
          <span className={`tag ${connected ? 'ok' : ''}`} style={{ marginLeft: 8 }}>{connected ? 'backend configured' : 'no AI backend'}</span>
        </span>
        <button className="btn sm" onClick={() => go('settings/providers')}>Configure</button>
      </div>
      <div className="assist-out">
        {!chat.length && (
          <div className="note">
            {connected
              ? 'Messages are sent to the endpoint set in Configuration, with your approximate position and the list of console commands as context.'
              : 'No AI backend is connected, so nothing here is generated by a language model. Requests are matched by keyword to a console command and its real output is shown. Connect your own secure endpoint in Configuration → Data providers to enable an assistant.'}
          </div>
        )}
        {chat.map((m) => (
          <div key={m.id} className={`msg ${m.who}`}>
            <div className="lbl">{m.who === 'you' ? 'You' : 'NEXUS'}{m.meta ? ` · ${m.meta}` : ''}</div>
            <pre>{m.text}</pre>
          </div>
        ))}
        {wait && <div className="ln dim">working…</div>}
        <div ref={end} />
      </div>
      <div className="term-in">
        <input value={val} onChange={(e) => setVal(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void send()} placeholder={connected ? 'Ask the assistant' : 'Ask in plain words, e.g. "any weather alerts?"'} aria-label="Assistant input" enterKeyHint="send" />
        <button className="ibtn" onClick={() => void send()} aria-label="Send"><Icon name="chevR" /></button>
      </div>
    </div>
  );
}

export default function Terminal({ sub }: { sub: string }) {
  const bp = useBp();
  const [tab, setTab] = useState<'console' | 'assist'>('console');
  const both = bp !== 'n';
  return (
    <div className={`term-wrap ${both ? 'both' : ''}`}>
      {!both && (
        <div className="term-tabs">
          <Seg value={tab} onChange={setTab} label="Terminal view" options={[{ v: 'console', l: 'Console' }, { v: 'assist', l: 'Assistant' }]} />
        </div>
      )}
      {(both || tab === 'console') && <Console initial={sub} />}
      {(both || tab === 'assist') && <Assist />}
    </div>
  );
}
