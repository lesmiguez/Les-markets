/** Small arithmetic evaluator for the console: no eval, no access to anything but numbers. */
const FN: Record<string, (...a: number[]) => number> = {
  sin: Math.sin, cos: Math.cos, tan: Math.tan, asin: Math.asin, acos: Math.acos, atan: Math.atan, atan2: Math.atan2,
  sqrt: Math.sqrt, cbrt: Math.cbrt, abs: Math.abs, ln: Math.log, log: Math.log10, log2: Math.log2, exp: Math.exp,
  floor: Math.floor, ceil: Math.ceil, round: Math.round, min: Math.min, max: Math.max, pow: Math.pow, hypot: Math.hypot,
  deg: (r) => (r * 180) / Math.PI, rad: (d) => (d * Math.PI) / 180,
  fact: (n) => { if (n < 0 || n > 170 || !Number.isInteger(n)) throw new Error('fact() needs an integer 0–170'); let r = 1; for (let i = 2; i <= n; i++) r *= i; return r; },
};
const CONST: Record<string, number> = { pi: Math.PI, e: Math.E, tau: 2 * Math.PI, c: 299792458, g: 9.80665, phi: (1 + Math.sqrt(5)) / 2 };

export function evaluate(src: string, vars: Record<string, number> = {}): number {
  if (/[\d.)]\s+[\d.(a-z]/i.test(src)) throw new Error('Missing operator between values');
  const s = src.replace(/\s+/g, '').replace(/×/g, '*').replace(/÷/g, '/').replace(/\*\*/g, '^');
  let i = 0;
  const peek = () => s[i];
  const eat = (ch: string) => { if (s[i] !== ch) throw new Error(`Expected "${ch}" at position ${i + 1}`); i++; };
  const expr = (): number => { let v = term(); while (peek() === '+' || peek() === '-') { const op = s[i++]; const r = term(); v = op === '+' ? v + r : v - r; } return v; };
  const term = (): number => { let v = unary(); while (peek() === '*' || peek() === '/' || peek() === '%') { const op = s[i++]; const r = unary(); v = op === '*' ? v * r : op === '/' ? v / r : v % r; } return v; };
  const unary = (): number => { if (peek() === '-') { i++; return -unary(); } if (peek() === '+') { i++; return unary(); } return power(); };
  const power = (): number => { const b = atom(); if (peek() === '^') { i++; return Math.pow(b, unary()); } return b; };
  const atom = (): number => {
    if (peek() === '(') { i++; const v = expr(); eat(')'); return post(v); }
    const num = /^(?:0x[0-9a-f]+|0b[01]+|\d+\.?\d*(?:e[+-]?\d+)?|\.\d+)/i.exec(s.slice(i));
    if (num) { i += num[0].length; return post(Number(num[0])); }
    const id = /^[a-z_][a-z0-9_]*/i.exec(s.slice(i));
    if (!id) throw new Error(i >= s.length ? 'Expression ended unexpectedly' : `Unexpected "${s[i]}" at position ${i + 1}`);
    i += id[0].length;
    const name = id[0].toLowerCase();
    if (peek() === '(') {
      const f = FN[name];
      if (!f) throw new Error(`Unknown function: ${name}`);
      i++;
      const args: number[] = [];
      if (peek() !== ')') { args.push(expr()); while (peek() === ',') { i++; args.push(expr()); } }
      eat(')');
      return post(f(...args));
    }
    if (name in vars) return post(vars[name]);
    if (name in CONST) return post(CONST[name]);
    throw new Error(`Unknown name: ${name}`);
  };
  const post = (v: number): number => { if (peek() === '!') { i++; return FN.fact(v); } return v; };
  const v = expr();
  if (i < s.length) throw new Error(`Unexpected "${s[i]}" at position ${i + 1}`);
  return v;
}

export const CALC_FUNCTIONS = Object.keys(FN);
export const CALC_CONSTANTS = Object.keys(CONST);
