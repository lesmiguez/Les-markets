import { describe, it, expect } from 'vitest';
import { encodeQr, byteCapacity, dataCodewords, rsDivisor, rsRemainder, qrPayload, qrSvg } from './qr';
import { parseSubnet, splitSubnet, vlsm, formatV6, parseV6, bitString } from './subnet';
import { encodeText, decodeText, decodeJwt, digest, hmac, hexOf, crc32, toBytes, sameDigest, generatePassword, generatePassphrase, randomInt, uuidV4, CODECS, passwordAlphabet } from './codec';
import * as E from './engineering';

const close = (a: number, b: number, tol: number) => expect(Math.abs(a - b)).toBeLessThanOrEqual(tol);

describe('qr', () => {
  it('capacities match the standard tables', () => {
    expect(byteCapacity(1, 'L')).toBe(17);
    expect(byteCapacity(1, 'H')).toBe(7);
    expect(byteCapacity(10, 'M')).toBe(213);
    expect(byteCapacity(40, 'L')).toBe(2953);
    expect(byteCapacity(40, 'H')).toBe(1273);
    expect(dataCodewords(5, 'Q')).toBe(62);
  });
  it('Reed–Solomon matches the worked example in the standard (1-M "01234567")', () => {
    const data = [0x10, 0x20, 0x0c, 0x56, 0x61, 0x80, 0xec, 0x11, 0xec, 0x11, 0xec, 0x11, 0xec, 0x11, 0xec, 0x11];
    expect(rsRemainder(data, rsDivisor(10))).toEqual([0xa5, 0x24, 0xd4, 0xc1, 0xed, 0x36, 0xc7, 0x87, 0x2c, 0x55]);
  });
  it('produces a known symbol bit-for-bit (verified against an independent encoder)', () => {
    const q = encodeQr('HELLO', { ecc: 'L', mask: 0 });
    expect(q.version).toBe(1);
    expect(q.modules.map((r) => r.map((c) => (c ? 1 : 0)).join(''))).toEqual([
      '111111100101101111111', '100000100111001000001', '101110101101101011101', '101110100101001011101', '101110100010101011101', '100000100000101000001', '111111101010101111111',
      '000000001101100000000', '111011111111011000100', '000100001000001000010', '101000100010100011111', '110010001010001000010', '101001100110101010100', '000000001101010100110',
      '111111101001011100111', '100000101111110110000', '101110101001011100111', '101110100010001100110', '101110101110100010101', '100000101100001010010', '111111101100101100111',
    ]);
  });
  it('structure: size, finders, timing, dark module, auto version', () => {
    for (const len of [1, 20, 100, 500, 2000]) {
      const q = encodeQr('a'.repeat(len), { ecc: 'M' });
      expect(q.size).toBe(q.version * 4 + 17);
      expect(len).toBeLessThanOrEqual(byteCapacity(q.version, 'M'));
      if (q.version > 1) expect(len).toBeGreaterThan(byteCapacity(q.version - 1, 'M'));
      const m = q.modules;
      for (const [x, y] of [[0, 0], [q.size - 7, 0], [0, q.size - 7]]) {
        expect(m[y][x] && m[y + 6][x + 6] && m[y + 3][x + 3] && !m[y + 1][x + 1]).toBe(true);
      }
      for (let i = 8; i < q.size - 8; i++) expect(m[6][i]).toBe(i % 2 === 0);
      expect(m[q.size - 8][8]).toBe(true);
      expect(q.mask).toBeGreaterThanOrEqual(0);
    }
  });
  it('rejects oversize data and builds payloads', () => {
    expect(() => encodeQr('x'.repeat(3000), { ecc: 'L' })).toThrow(/Too much/);
    expect(() => encodeQr('x'.repeat(20), { version: 1, ecc: 'L' })).toThrow(/Too much/);
    expect(qrPayload.wifi('My;Net', 'p:w', 'WPA')).toBe(String.raw`WIFI:T:WPA;S:My\;Net;P:p\:w;;`);
    expect(qrPayload.geo(30.6485, -91.1565)).toBe('geo:30.648500,-91.156500');
    expect(qrSvg(encodeQr('hi'))).toMatch(/^<svg .*viewBox="0 0 29 29"/);
    expect(encodeQr('hi', { ecc: 'L', boost: true }).ecc).toBe('H');
  });
});

describe('subnet', () => {
  it('IPv4 /24 and /26', () => {
    const s = parseSubnet('192.168.1.130/26');
    expect([s.network, s.last, s.mask, s.wildcard, s.firstHost, s.lastHost]).toEqual(['192.168.1.128', '192.168.1.191', '255.255.255.192', '0.0.0.63', '192.168.1.129', '192.168.1.190']);
    expect(s.hosts).toBe(62n);
    expect(s.scope).toMatch(/Private/);
    expect(parseSubnet('10.1.2.3 255.255.240.0').prefix).toBe(20);
    expect(parseSubnet('8.8.8.8').prefix).toBe(32);
    expect(parseSubnet('8.8.8.8/31').hosts).toBe(2n);
    expect(parseSubnet('100.64.1.1/10').scope).toMatch(/Carrier/);
    expect(bitString(parseSubnet('192.0.0.1/8'))).toBe('11000000000000000000000000000001');
  });
  it('rejects bad input', () => {
    for (const bad of ['', '300.1.1.1/24', '1.2.3/24', '1.2.3.4/33', '1.2.3.4 255.0.255.0', 'fe80::1::2/64', '::g/64']) expect(() => parseSubnet(bad)).toThrow();
  });
  it('IPv6', () => {
    const s = parseSubnet('2001:0db8:85a3::8a2e:370:7334/64');
    expect(s.network).toBe('2001:db8:85a3::');
    expect(s.last).toBe('2001:db8:85a3:0:ffff:ffff:ffff:ffff');
    expect(s.size).toBe(2n ** 64n);
    expect(s.scope).toBe('Documentation');
    expect(formatV6(parseV6('::ffff:192.0.2.1'))).toBe('::ffff:c000:201');
    expect(formatV6(parseV6('2001:db8:0:1:0:0:0:1'))).toBe('2001:db8:0:1::1');
    expect(formatV6(0n)).toBe('::');
    expect(parseSubnet('fe80::1/64').scope).toBe('Link-local');
  });
  it('split and VLSM', () => {
    const s = parseSubnet('10.0.0.0/24');
    const sp = splitSubnet(s, 26);
    expect(sp.total).toBe(4n);
    expect(sp.subnets.map((x) => x.network)).toEqual(['10.0.0.0', '10.0.0.64', '10.0.0.128', '10.0.0.192']);
    const v = vlsm(s, [{ name: 'a', hosts: 20 }, { name: 'b', hosts: 100 }, { name: 'c', hosts: 2 }, { name: 'd', hosts: 60 }]);
    expect(v.rows.map((r) => `${r.subnet?.network}/${r.subnet?.prefix}`)).toEqual(['10.0.0.192/27', '10.0.0.0/25', '10.0.0.224/30', '10.0.0.128/26']);
    expect(v.free).toBe(28n);
    expect(vlsm(s, [{ name: 'x', hosts: 200 }, { name: 'y', hosts: 100 }]).rows[1].error).toMatch(/fit/);
  });
});

describe('codec', () => {
  it('round-trips every codec', () => {
    const text = 'Hello, NEXUS! 73 de K5 ✓';
    for (const c of CODECS) {
      if (c === 'morse') continue;
      expect(decodeText(c, encodeText(c, text))).toBe(text);
    }
    expect(decodeText('morse', encodeText('morse', 'sos de k5abc'))).toBe('SOS DE K5ABC');
  });
  it('known vectors', () => {
    expect(encodeText('base64', 'foobar')).toBe('Zm9vYmFy');
    expect(encodeText('base64url', '>>>???')).toBe('Pj4-Pz8_');
    expect(encodeText('hex', 'AZ')).toBe('41 5a');
    expect(encodeText('binary', 'A')).toBe('01000001');
    expect(encodeText('rot13', 'Hello')).toBe('Uryyb');
    expect(encodeText('morse', 'SOS')).toBe('... --- ...');
    expect(encodeText('url', 'a b&c')).toBe('a%20b%26c');
    expect(encodeText('html', '<a href="x">&</a>')).toBe('&lt;a href=&quot;x&quot;&gt;&amp;&lt;/a&gt;');
    expect(decodeText('html', '&lt;&#65;&#x42;&copy;&bogus;')).toBe('<AB©&bogus;');
    expect(() => decodeText('base64', '!!!')).toThrow();
    expect(() => decodeText('hex', 'abc')).toThrow();
    expect(() => decodeText('hex', 'ff fe')).toThrow(/UTF-8/);
  });
  it('JWT decode', () => {
    const j = decodeJwt('eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkpvaG4gRG9lIiwiaWF0IjoxNTE2MjM5MDIyfQ.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c');
    expect(j.alg).toBe('HS256');
    expect(j.payload.name).toBe('John Doe');
    expect(j.issued).toBe(1516239022000);
    expect(() => decodeJwt('a.b')).toThrow();
  });
  it('hashes match published test vectors', async () => {
    expect(hexOf(await digest('SHA-256', 'abc'))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(hexOf(await digest('SHA-1', 'abc'))).toBe('a9993e364706816aba3e25717850c26c9cd0d89d');
    expect(hexOf(await digest('SHA-512', ''))).toMatch(/^cf83e1357eefb8bdf1542850d66d8007d620e4050b5715dc83f4a921d36ce9ce/);
    // RFC 4231 test case 2
    expect(hexOf(await hmac('SHA-256', 'Jefe', 'what do ya want for nothing?'))).toBe('5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843');
    expect(crc32(toBytes('123456789'))).toBe(0xcbf43926);
    expect(sameDigest('SHA256: BA:78 16', 'ba7816')).toBe(true);
    expect(sameDigest('', '')).toBe(false);
  });
  it('secure random helpers', () => {
    const seen = new Set<number>();
    for (let i = 0; i < 400; i++) {
      const v = randomInt(6);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(6);
      seen.add(v);
    }
    expect(seen.size).toBe(6);
    expect(uuidV4()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    const p = generatePassword({ length: 20, classes: ['lower', 'upper', 'digits', 'symbols'], requireEach: true, noAmbiguous: true });
    expect(p.value).toHaveLength(20);
    expect(p.value).not.toMatch(/[Il1O0o|]/);
    expect(p.value).toMatch(/[a-z]/);
    expect(p.value).toMatch(/[A-Z]/);
    expect(p.value).toMatch(/[0-9]/);
    close(p.bits, 20 * Math.log2(passwordAlphabet({ classes: ['lower', 'upper', 'digits', 'symbols'], noAmbiguous: true }).length), 1e-9);
    const words = Array.from({ length: 7776 }, (_, i) => `w${i}`);
    const pp = generatePassphrase(words, 6);
    expect(pp.value.split('-')).toHaveLength(6);
    close(pp.bits, 77.55, 0.01);
    expect(() => generatePassword({ length: 10, classes: [] })).toThrow();
  });
});

describe('engineering', () => {
  it('resistor colour code', () => {
    expect(E.resistorFromBands(['yellow', 'violet', 'red', 'gold'])).toEqual({ ohms: 4700, tolerance: 5, tempco: undefined });
    expect(E.resistorFromBands(['brown', 'black', 'black', 'brown', 'brown']).ohms).toBe(1000);
    expect(E.resistorFromBands(['red', 'red', 'gold', 'gold']).ohms).toBe(2.2);
    expect(E.resistorFromBands(['orange', 'orange', 'black', 'red', 'brown', 'red'])).toEqual({ ohms: 33000, tolerance: 1, tempco: 50 });
    expect(E.nearestE(4600)).toBe(4700);
    expect(E.nearestE(950)).toBe(910);
    expect(E.nearestE(98, 12)).toBe(100);
    expect(E.nextEUp(140)).toBe(150);
    expect(E.eng(4700)).toBe('4.7 k');
    expect(E.eng(0.0000022)).toBe('2.2 µ');
  });
  it('divider, LED, RC, reactance', () => {
    close(E.dividerOut(12, 10000, 5000).vout, 4, 1e-9);
    close(E.dividerOut(12, 10000, 10000, 10000).vout, 4, 1e-9);
    const led = E.ledResistor(5, 2, 20);
    close(led.r, 150, 1e-9);
    expect(led.standard).toBe(150);
    close(led.powerR, 0.06, 1e-9);
    expect(E.ledResistor(12, 3.2, 20, 2).standard).toBe(300); // 280 Ω → next E24 up
    expect(() => E.ledResistor(3, 3.2, 20)).toThrow();
    close(E.rcCutoff(1000, 1e-6), 159.155, 0.001);
    close(E.xC(60, 100e-6), 26.526, 0.001);
    close(E.xL(1000, 0.01), 62.832, 0.001);
    close(E.resonance(1e-3, 1e-9), 159154.9, 0.1);
    close(E.parallelSum([100, 100]), 50, 1e-9);
    close(E.parallelSum([10, 20, 30]), 5.4545, 1e-4);
    close(E.chargeFraction(1, 1), 0.63212, 1e-5);
  });
  it('decibels and wire', () => {
    close(E.dbmToW(30), 1, 1e-12);
    close(E.wToDbm(5), 36.9897, 1e-4);
    close(E.dbPower(2), 3.0103, 1e-4);
    close(E.wToVrms(100), 70.711, 0.001);
    close(E.awgDiameterMm(12), 2.0525, 0.001);
    close(E.awgDiameterMm(-3), 11.684, 0.001);
    close(E.awgOhmPerM(12) * 1000, 5.211, 0.01); // Ω/km, copper at 20 °C
    const d = E.voltageDrop(12, 15, 15.24, 120); // 50 ft one way
    close(d.drop, 2.382, 0.01);
    close(d.percent, 1.985, 0.01);
    expect(E.gaugeForDrop(15, 15.24, 120, 3)).toBe(12); // 14 AWG would drop 3.16 %
    expect(E.gaugeForDrop(15, 15.24, 120, 5)).toBe(14);
    expect(E.gaugeForDrop(15, 60, 12, 3)).toBeLessThanOrEqual(-1);
    expect(E.awgLabel(-3)).toBe('4/0');
  });
  it('generator', () => {
    const loads = [
      { name: 'fridge', watts: 700, surge: 2200, qty: 1, on: true },
      { name: 'lights', watts: 100, surge: 100, qty: 3, on: true },
      { name: 'pump', watts: 1000, surge: 2100, qty: 1, on: true },
      { name: 'off', watts: 5000, surge: 5000, qty: 1, on: false },
    ];
    const g = E.generatorSizing(loads);
    expect(g.running).toBe(2000);
    expect(g.starting).toBe(3500);
    expect(g.recommended).toBe(3500);
    const b = E.generatorBurn(5000, 2500, 'gasoline');
    close(b.fullLph, 5 / (8.9 * 0.18), 1e-9);
    close(b.lph, b.fullLph * 0.65, 1e-9);
  });
  it('battery bank simulation conserves energy', () => {
    const base = { capacityWh: 1200, startSoc: 100, minSocPct: 10, hoursTotal: 24, startHour: 0, loadByHour: new Array(24).fill(100), panelW: 0, peakSunHours: 5, derate: 0.75, sunrise: 6, sunset: 18, chargeEff: 1, dischargeEff: 1 };
    const s = E.simulateBank(base);
    close(s.firstEmpty!, 10.75, 0.26); // 1080 Wh usable at 100 W
    close(s.loadWh, 2400, 1e-6);
    close(s.unservedWh, 2400 - 1080, 30);
    const sun = E.simulateBank({ ...base, panelW: 400, loadByHour: new Array(24).fill(0), startSoc: 0, minSocPct: 0, capacityWh: 1e6 });
    close(sun.solarWh, 400 * 5 * 0.75, 2);
    close((sun.endSoc / 100) * 1e6, 1500, 2);
    const inv = E.inverterDraw(900, 90, 20, 12);
    close(inv.dcW, 1020, 1e-9);
    close(inv.amps, 85, 1e-9);
  });
  it('aviation', () => {
    close(E.pressureAltitudeFt(5000, 1013.25), 5000, 1e-6);
    close(E.pressureAltitudeFt(1000, E.inHgToHpa(29.42)), 1466, 6); // ≈ +500 ft per 0.5 inHg low
    close(E.isaTempC(10000), -4.81, 0.01);
    close(E.densityAltitudeFt(0, 15).da, 0, 1);
    const hot = E.densityAltitudeFt(5000, 30);
    close(hot.da, 7900, 150); // rule of thumb gives 5000 + 118.8·24.9 = 7958
    close(hot.rule, 7958, 2);
    expect(E.densityAltitudeFt(5000, 30, 20).da).toBeGreaterThan(hot.da);
    close(E.trueAirspeedKt(120, 0, 15).tas, 120, 0.01);
    close(E.trueAirspeedKt(120, 8000, -1).tas, 135.4, 0.6); // ≈ +2 %/1000 ft rule gives 139; exact ISA 135.4
    const w = E.windComponents(90, 120, 20);
    close(w.headwind, 17.32, 0.01);
    close(w.crosswind, 10, 0.01);
    expect(E.windComponents(360, 270, 10).crosswind).toBeCloseTo(-10, 6);
    const t = E.windTriangle(90, 100, 0, 20)!; // wind from the north, flying east
    close(t.wca, -11.54, 0.01);
    close(t.heading, 78.46, 0.01);
    close(t.groundspeed, 97.98, 0.01);
    expect(E.windTriangle(90, 20, 0, 40)).toBeNull();
    const tod = E.topOfDescent(6000, 120, { angleDeg: 3 });
    close(tod.nm, 18.84, 0.02);
    close(tod.fpm, 637, 1);
    close(E.topOfDescent(6000, 120, { fpm: 500 }).nm, 24, 1e-9);
    const en = E.endurance(40, 8, 45, 110);
    close(en.availH, 4.25, 1e-9);
    close(en.rangeNm, 467.5, 1e-9);
  });
});
