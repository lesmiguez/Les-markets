import { describe, it, expect } from 'vitest';
import { evaluate } from './calc';

describe('console calculator', () => {
  it('respects precedence and associativity', () => {
    expect(evaluate('2+3*4')).toBe(14);
    expect(evaluate('(2+3)*4')).toBe(20);
    expect(evaluate('2^3^2')).toBe(512);
    expect(evaluate('-2^2')).toBe(-4);
    expect(evaluate('10%4')).toBe(2);
  });
  it('functions, constants and factorial', () => {
    expect(evaluate('sqrt(16)+abs(-2)')).toBe(6);
    expect(evaluate('sin(rad(90))')).toBeCloseTo(1, 12);
    expect(evaluate('2*pi')).toBeCloseTo(6.283185307, 8);
    expect(evaluate('5!')).toBe(120);
    expect(evaluate('max(1, 7, 3)')).toBe(7);
    expect(evaluate('0xff + 0b11')).toBe(258);
    expect(evaluate('1.5e3/3')).toBe(500);
  });
  it('variables', () => expect(evaluate('ans*2', { ans: 21 })).toBe(42));
  it('rejects anything that is not arithmetic', () => {
    expect(() => evaluate('alert(1)')).toThrow();
    expect(() => evaluate('2+')).toThrow();
    expect(() => evaluate('window')).toThrow();
    expect(() => evaluate('2 2')).toThrow();
  });
});
