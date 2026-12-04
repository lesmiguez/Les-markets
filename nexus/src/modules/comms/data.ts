/**
 * Static radio and procedure reference. Bundled with the app so it is
 * available offline. US allocations (FCC Part 95 / Part 97); verify against
 * current regulations before transmitting.
 */

export interface Freq {
  svc: string;
  ch: string;
  mhz: number;
  power: string;
  bw: string;
  note: string;
}

const g = (ch: number, mhz: number, power: string, bw: string, note: string): Freq => ({ svc: 'GMRS/FRS', ch: String(ch), mhz, power, bw, note });

export const GMRS: Freq[] = [
  ...[462.5625, 462.5875, 462.6125, 462.6375, 462.6625, 462.6875, 462.7125].map((f, i) => g(i + 1, f, 'GMRS 5 W · FRS 2 W', '20 kHz (FRS 12.5)', 'Shared FRS/GMRS interstitial')),
  ...[467.5625, 467.5875, 467.6125, 467.6375, 467.6625, 467.6875, 467.7125].map((f, i) => g(i + 8, f, '0.5 W', '12.5 kHz', 'Shared FRS/GMRS · handheld only')),
  ...[462.55, 462.575, 462.6, 462.625, 462.65, 462.675, 462.7, 462.725].map((f, i) => g(i + 15, f, 'GMRS 50 W · FRS 2 W', '20 kHz (FRS 12.5)', i === 5 ? 'Repeater output / simplex · ch 20 with 141.3 Hz is the traditional travel channel (informal)' : 'Repeater output / simplex')),
];
export const GMRS_RPT: Freq[] = [467.55, 467.575, 467.6, 467.625, 467.65, 467.675, 467.7, 467.725].map((f, i) => ({ svc: 'GMRS', ch: `${i + 15}R`, mhz: f, power: '50 W', bw: '20 kHz', note: `Repeater input for ch ${i + 15} (+5 MHz) · GMRS licence required` }));

export const MURS: Freq[] = [
  { svc: 'MURS', ch: '1', mhz: 151.82, power: '2 W', bw: '11.25 kHz', note: 'Licence-free (Part 95J)' },
  { svc: 'MURS', ch: '2', mhz: 151.88, power: '2 W', bw: '11.25 kHz', note: 'Licence-free' },
  { svc: 'MURS', ch: '3', mhz: 151.94, power: '2 W', bw: '11.25 kHz', note: 'Licence-free' },
  { svc: 'MURS', ch: '4', mhz: 154.57, power: '2 W', bw: '20 kHz', note: 'Licence-free · “blue dot”' },
  { svc: 'MURS', ch: '5', mhz: 154.6, power: '2 W', bw: '20 kHz', note: 'Licence-free · “green dot”' },
];

export const NOAA_WX: Freq[] = [
  ['WX1', 162.55], ['WX2', 162.4], ['WX3', 162.475], ['WX4', 162.425], ['WX5', 162.45], ['WX6', 162.5], ['WX7', 162.525],
].map(([ch, mhz]) => ({ svc: 'NOAA WX', ch: ch as string, mhz: mhz as number, power: 'RX only', bw: 'NFM', note: 'NOAA Weather Radio All Hazards · continuous broadcast, SAME alerts' }));

const k = (svc: string, ch: string, mhz: number, note: string, power = '—', bw = '—'): Freq => ({ svc, ch, mhz, power, bw, note });
export const KEY_FREQS: Freq[] = [
  k('Ham 2 m', 'Calling', 146.52, 'National FM simplex calling frequency', 'per licence', 'FM'),
  k('Ham 70 cm', 'Calling', 446.0, 'National FM simplex calling frequency', 'per licence', 'FM'),
  k('Ham 6 m', 'Calling', 52.525, 'National FM simplex calling frequency', 'per licence', 'FM'),
  k('Ham 1.25 m', 'Calling', 223.5, 'National FM simplex calling frequency', 'per licence', 'FM'),
  k('Ham 10 m', 'FM calling', 29.6, 'FM simplex calling', 'per licence', 'FM'),
  k('Ham 2 m', 'SSB calling', 144.2, 'Weak-signal SSB calling (USB)', 'per licence', 'USB'),
  k('Ham 6 m', 'SSB calling', 50.125, 'SSB calling (USB)', 'per licence', 'USB'),
  k('Ham 70 cm', 'SSB calling', 432.1, 'Weak-signal SSB/CW calling', 'per licence', 'USB'),
  k('Ham 2 m', 'APRS', 144.39, 'APRS packet, North America (1200 baud AFSK)', 'per licence', 'FM'),
  k('Ham 2 m', 'ISS packet', 145.825, 'ISS APRS digipeater up/downlink', 'per licence', 'FM'),
  k('Ham 2 m', 'ISS voice', 145.8, 'ISS voice downlink (worldwide)', 'RX', 'FM'),
  k('Ham 20 m', 'Net', 14.3, 'Maritime Mobile Service / Intercon nets — long-standing emergency and maritime traffic frequency (USB)', 'per licence', 'USB'),
  k('Marine VHF', '16', 156.8, 'International distress, safety and calling', '25 W / 1 W', 'FM'),
  k('Marine VHF', '9', 156.45, 'US recreational boater calling', '25 W / 1 W', 'FM'),
  k('Marine VHF', '22A', 157.1, 'US Coast Guard liaison and safety broadcasts', '25 W / 1 W', 'FM'),
  k('Marine VHF', '70', 156.525, 'Digital Selective Calling (DSC) only — no voice', '—', 'DSC'),
  k('Marine MF', 'Distress', 2.182, 'International voice distress and calling (USB)', '—', 'USB'),
  k('Aviation', 'Guard', 121.5, 'International aeronautical emergency (AM)', '—', 'AM'),
  k('Aviation', 'Mil guard', 243.0, 'Military aeronautical emergency (AM)', '—', 'AM'),
  k('SAR', 'Beacons', 406.0, 'Cospas-Sarsat distress beacons, 406.0–406.1 MHz (EPIRB / PLB / ELT)', '—', 'digital'),
  k('CB', '9', 27.065, 'Emergency and traveller assistance', '4 W AM · 12 W PEP SSB', 'AM'),
  k('CB', '19', 27.185, 'Highway / trucker channel', '4 W AM · 12 W PEP SSB', 'AM'),
  k('Time', 'WWV', 10.0, 'NIST time and frequency standard — also 2.5, 5, 15 and 20 MHz', 'RX', 'AM'),
  k('Time', 'CHU', 7.85, 'Canadian time signal — also 3.330 and 14.670 MHz', 'RX', 'USB+carrier'),
];

export const ALL_FREQS: Freq[] = [...GMRS, ...GMRS_RPT, ...MURS, ...NOAA_WX, ...KEY_FREQS];

export interface Band {
  band: string;
  range: string;
  use: string;
  notes: string;
}
export const HAM_BANDS: Band[] = [
  { band: '160 m', range: '1.800–2.000 MHz', use: 'Night-time regional and DX; large antennas', notes: 'General and above' },
  { band: '80 / 75 m', range: '3.500–4.000 MHz', use: 'Night-time regional nets, NVIS', notes: 'Technician: CW segment only' },
  { band: '60 m', range: '5 channels near 5.3–5.4 MHz', use: 'Channelised, shared with government; NVIS', notes: 'General and above · power limited (100 W ERP)' },
  { band: '40 m', range: '7.000–7.300 MHz', use: 'Day regional, night DX; dependable NVIS band', notes: 'Technician: CW segment only' },
  { band: '30 m', range: '10.100–10.150 MHz', use: 'CW and data only', notes: 'General and above · 200 W PEP limit' },
  { band: '20 m', range: '14.000–14.350 MHz', use: 'Primary daytime long-distance band', notes: 'General and above' },
  { band: '17 m', range: '18.068–18.168 MHz', use: 'Daytime DX, no contests', notes: 'General and above' },
  { band: '15 m', range: '21.000–21.450 MHz', use: 'Daytime DX when solar flux is high', notes: 'Technician: CW segment only' },
  { band: '12 m', range: '24.890–24.990 MHz', use: 'Daytime DX near solar maximum', notes: 'General and above' },
  { band: '10 m', range: '28.000–29.700 MHz', use: 'DX near solar maximum; FM and repeaters above 29.5', notes: 'Technician: 28.0–28.5 (CW/data, SSB 28.3–28.5)' },
  { band: '6 m', range: '50–54 MHz', use: 'Sporadic-E openings, local FM', notes: 'All classes' },
  { band: '2 m', range: '144–148 MHz', use: 'Local FM simplex and repeaters, APRS, satellites', notes: 'All classes' },
  { band: '1.25 m', range: '222–225 MHz', use: 'Local FM and repeaters, less crowded', notes: 'All classes' },
  { band: '70 cm', range: '420–450 MHz', use: 'Local FM, repeaters, DMR/D-STAR/Fusion, satellites', notes: 'All classes · restrictions near the Canadian border (Line A)' },
  { band: '33 cm', range: '902–928 MHz', use: 'Shared with ISM devices; links, LoRa experimentation', notes: 'All classes' },
  { band: '23 cm', range: '1240–1300 MHz', use: 'ATV, repeaters, satellites', notes: 'All classes' },
];

export const OFFSETS: { band: string; offset: string; note: string }[] = [
  { band: '10 m', offset: '−100 kHz', note: 'Repeater outputs 29.62–29.68 MHz' },
  { band: '6 m', offset: '−1 MHz (commonly; −500 kHz or −1.7 MHz regionally)', note: 'Check the local coordination body' },
  { band: '2 m', offset: '±600 kHz', note: 'Typically − for outputs 145.1–145.5 and 146.6–146.99, + for 147.0–147.39' },
  { band: '1.25 m', offset: '−1.6 MHz', note: '' },
  { band: '70 cm', offset: '±5 MHz', note: 'Direction varies by region' },
  { band: '33 cm', offset: '−12 MHz (or −25 MHz)', note: 'Regional' },
  { band: '23 cm', offset: '−12 MHz (or −20 MHz)', note: 'Regional' },
  { band: 'GMRS', offset: '+5 MHz', note: 'Transmit on 467.xxx, listen on 462.xxx' },
];

/** The 50 common CTCSS tones; `std` marks the original EIA 38-tone set. */
const STD38 = new Set([67.0, 71.9, 74.4, 77.0, 79.7, 82.5, 85.4, 88.5, 91.5, 94.8, 97.4, 100.0, 103.5, 107.2, 110.9, 114.8, 118.8, 123.0, 127.3, 131.8, 136.5, 141.3, 146.2, 151.4, 156.7, 162.2, 167.9, 173.8, 179.9, 186.2, 192.8, 203.5, 210.7, 218.1, 225.7, 233.6, 241.8, 250.3]);
export const CTCSS: { hz: number; std: boolean }[] = [
  67.0, 69.3, 71.9, 74.4, 77.0, 79.7, 82.5, 85.4, 88.5, 91.5, 94.8, 97.4, 100.0, 103.5, 107.2, 110.9, 114.8, 118.8, 123.0, 127.3, 131.8, 136.5, 141.3, 146.2, 151.4,
  156.7, 159.8, 162.2, 165.5, 167.9, 171.3, 173.8, 177.3, 179.9, 183.5, 186.2, 189.9, 192.8, 196.6, 199.5, 203.5, 206.5, 210.7, 218.1, 225.7, 229.1, 233.6, 241.8, 250.3, 254.1,
].map((hz) => ({ hz, std: STD38.has(hz) }));

export const PHONETIC: [string, string, string][] = [
  ['A', 'Alfa', 'AL-fah'], ['B', 'Bravo', 'BRAH-voh'], ['C', 'Charlie', 'CHAR-lee'], ['D', 'Delta', 'DELL-tah'], ['E', 'Echo', 'ECK-oh'], ['F', 'Foxtrot', 'FOKS-trot'],
  ['G', 'Golf', 'GOLF'], ['H', 'Hotel', 'hoh-TELL'], ['I', 'India', 'IN-dee-ah'], ['J', 'Juliett', 'JEW-lee-ett'], ['K', 'Kilo', 'KEY-loh'], ['L', 'Lima', 'LEE-mah'],
  ['M', 'Mike', 'MIKE'], ['N', 'November', 'no-VEM-ber'], ['O', 'Oscar', 'OSS-cah'], ['P', 'Papa', 'pah-PAH'], ['Q', 'Quebec', 'keh-BECK'], ['R', 'Romeo', 'ROW-me-oh'],
  ['S', 'Sierra', 'see-AIR-rah'], ['T', 'Tango', 'TANG-go'], ['U', 'Uniform', 'YOU-nee-form'], ['V', 'Victor', 'VIK-tah'], ['W', 'Whiskey', 'WISS-key'], ['X', 'X-ray', 'ECKS-ray'],
  ['Y', 'Yankee', 'YANG-key'], ['Z', 'Zulu', 'ZOO-loo'],
  ['0', 'Zero', 'ZE-ro'], ['1', 'One', 'WUN'], ['2', 'Two', 'TOO'], ['3', 'Three', 'TREE'], ['4', 'Four', 'FOW-er'], ['5', 'Five', 'FIFE'], ['6', 'Six', 'SIX'], ['7', 'Seven', 'SEV-en'], ['8', 'Eight', 'AIT'], ['9', 'Nine', 'NIN-er'],
];

export const MORSE: Record<string, string> = {
  A: '.-', B: '-...', C: '-.-.', D: '-..', E: '.', F: '..-.', G: '--.', H: '....', I: '..', J: '.---', K: '-.-', L: '.-..', M: '--', N: '-.', O: '---', P: '.--.', Q: '--.-', R: '.-.',
  S: '...', T: '-', U: '..-', V: '...-', W: '.--', X: '-..-', Y: '-.--', Z: '--..',
  '0': '-----', '1': '.----', '2': '..---', '3': '...--', '4': '....-', '5': '.....', '6': '-....', '7': '--...', '8': '---..', '9': '----.',
  '.': '.-.-.-', ',': '--..--', '?': '..--..', '/': '-..-.', '=': '-...-', '-': '-....-', '+': '.-.-.', '@': '.--.-.', "'": '.----.', ':': '---...', '(': '-.--.', ')': '-.--.-', '"': '.-..-.',
};
const UNMORSE = Object.fromEntries(Object.entries(MORSE).map(([c, m]) => [m, c]));
export const toMorse = (text: string) => text.toUpperCase().split(/\s+/).filter(Boolean).map((w) => [...w].map((c) => MORSE[c] ?? '').filter(Boolean).join(' ')).join(' / ');
export const fromMorse = (code: string) => code.trim().split(/\s*\/\s*/).map((w) => w.split(/\s+/).map((s) => UNMORSE[s.replace(/[·•]/g, '.').replace(/[–—_]/g, '-')] ?? (s ? '�' : '')).join('')).join(' ');

export const Q_CODES: [string, string][] = [
  ['QRG', 'Exact frequency'], ['QRL', 'Frequency is busy / are you busy?'], ['QRM', 'Man-made interference'], ['QRN', 'Static / natural noise'], ['QRO', 'Increase power'], ['QRP', 'Reduce power / low-power operation'],
  ['QRQ', 'Send faster'], ['QRS', 'Send more slowly'], ['QRT', 'Stop sending / closing station'], ['QRV', 'I am ready'], ['QRX', 'Stand by / will call again'], ['QRZ', 'Who is calling me?'],
  ['QSB', 'Signal is fading'], ['QSK', 'Full break-in'], ['QSL', 'I acknowledge receipt'], ['QSO', 'A contact'], ['QSY', 'Change frequency'], ['QTH', 'Location'], ['QTR', 'Correct time'],
];
export const PROSIGNS: [string, string][] = [
  ['CQ', 'Calling any station'], ['DE', 'From / this is'], ['K', 'Go ahead — any station may reply'], ['KN', 'Go ahead — named station only'], ['R', 'Received in full'], ['AR', 'End of message'],
  ['SK', 'End of contact'], ['BT', 'Break / pause between sections'], ['BK', 'Break — quick turn-over'], ['AS', 'Wait'], ['CL', 'Closing station'], ['SOS', 'Distress (sent as one character: ···−−−···)'],
];
export const PROWORDS: [string, string][] = [
  ['OVER', 'My transmission is finished and I expect a reply'], ['OUT', 'My transmission is finished, no reply expected (never “over and out”)'], ['ROGER', 'Received and understood'],
  ['WILCO', 'Received, understood, will comply'], ['SAY AGAIN', 'Repeat your last transmission'], ['I SAY AGAIN', 'I am repeating for clarity'], ['CORRECTION', 'An error was made; the correct version follows'],
  ['BREAK', 'Separation between parts of a message'], ['I SPELL', 'I will spell the next word phonetically'], ['FIGURES', 'Numerals follow'], ['WAIT', 'Pause for a few seconds'], ['WAIT OUT', 'Longer pause; I will call you back'],
  ['RADIO CHECK', 'What is my signal strength and readability?'], ['AFFIRMATIVE / NEGATIVE', 'Yes / no'], ['THIS IS', 'Identifies the calling station'], ['RELAY TO', 'Pass this message to the named station'],
];
export const RST = {
  R: ['Unreadable', 'Barely readable, occasional words', 'Readable with considerable difficulty', 'Readable with practically no difficulty', 'Perfectly readable'],
  S: ['Faint, barely perceptible', 'Very weak', 'Weak', 'Fair', 'Fairly good', 'Good', 'Moderately strong', 'Strong', 'Extremely strong'],
  T: ['Extremely rough', 'Very rough', 'Rough, rectified AC', 'Rough, some filtering', 'Filtered, strongly rippled', 'Filtered, definite ripple', 'Near pure, trace of ripple', 'Near perfect', 'Perfect tone'],
};

export interface Template {
  id: string;
  title: string;
  when: string;
  lines: string[];
}
export const TEMPLATES: Template[] = [
  { id: 'mayday', title: 'MAYDAY — distress call', when: 'Grave and imminent danger to life or vessel/aircraft. Marine VHF 16, aviation 121.5, or any frequency where you can be heard.', lines: [
    'MAYDAY, MAYDAY, MAYDAY',
    'THIS IS [name / callsign] ×3',
    'MAYDAY [name / callsign]',
    'MY POSITION IS [lat/long, grid, or bearing and distance from a landmark]',
    'I AM [nature of distress — sinking, fire, medical…]',
    'I REQUIRE [assistance needed]',
    '[number] PERSONS ON BOARD / IN PARTY',
    '[other useful information — description, injuries, intentions]',
    'OVER',
  ] },
  { id: 'panpan', title: 'PAN-PAN — urgency call', when: 'Urgent situation without immediate danger to life (breakdown, non-critical medical, lost).', lines: [
    'PAN-PAN, PAN-PAN, PAN-PAN',
    'ALL STATIONS ×3 (or a named station)',
    'THIS IS [name / callsign] ×3',
    'MY POSITION IS […]',
    '[nature of urgency and assistance required]',
    '[number of persons, intentions]',
    'OVER',
  ] },
  { id: 'securite', title: 'SÉCURITÉ — safety call', when: 'Navigational or weather safety information for all stations. Pronounced “say-cure-ee-tay”.', lines: ['SÉCURITÉ, SÉCURITÉ, SÉCURITÉ', 'ALL STATIONS ×3', 'THIS IS [name / callsign]', '[safety message, or the working channel where it will be read]', 'OUT'] },
  { id: 'sitrep', title: 'SITREP — situation report', when: 'Periodic status to your group or net control. A general-purpose format; adapt fields to your plan.', lines: [
    '1. Date-time group and reporting station',
    '2. Location (grid / coordinates)',
    '3. Situation: what is happening now',
    '4. Actions taken since last report',
    '5. Personnel and equipment status',
    '6. Needs / requests',
    '7. Next planned action and time of next report',
  ] },
  { id: 'salute', title: 'SALUTE — observation report', when: 'Describing observed activity concisely.', lines: ['S — Size: how many', 'A — Activity: what they are doing', 'L — Location: where (grid / reference)', 'U — Unit / identification: who, markings', 'T — Time: when observed', 'E — Equipment: what they have'] },
  { id: 'methane', title: 'METHANE — major incident report', when: 'First report from the scene of a major incident (UK JESIP standard, widely adopted).', lines: [
    'M — Major incident declared (or standby)', 'E — Exact location', 'T — Type of incident', 'H — Hazards present or suspected', 'A — Access routes that are safe to use', 'N — Number, type and severity of casualties', 'E — Emergency services present and required',
  ] },
  { id: 'nineline', title: '9-line MEDEVAC request', when: 'Military casualty-evacuation request format. Lines 1–5 are sent first to launch the aircraft.', lines: [
    '1. Location of pickup site (grid)',
    '2. Radio frequency and callsign at the site',
    '3. Number of patients by precedence (urgent, urgent-surgical, priority, routine, convenience)',
    '4. Special equipment required (none, hoist, extraction equipment, ventilator)',
    '5. Number of patients by type (litter, ambulatory)',
    '6. Security at pickup site (wartime) / number and type of wound, injury or illness (peacetime)',
    '7. Method of marking the pickup site (panels, pyrotechnic, smoke, none, other)',
    '8. Patient nationality and status',
    '9. NBC contamination (wartime) / terrain description at the site (peacetime)',
  ] },
];

export const GROUND_AIR: [string, string][] = [
  ['V', 'Require assistance'], ['X', 'Require medical assistance'], ['N', 'No / negative'], ['Y', 'Yes / affirmative'], ['↑', 'Proceeding in this direction'],
];
