/**
 * United States radio spectrum — a REFERENCE SUMMARY for orientation.
 * Edges are rounded and many shared/secondary allocations are left out. The authorities
 * are the FCC Table of Frequency Allocations (47 CFR §2.106), the NTIA chart and, for
 * amateur sub-bands, the ARRL band plan. Check them before transmitting.
 * All frequencies in MHz.
 */

export interface ItuBand {
  id: string;
  name: string;
  from: number;
  to: number;
  /** How signals in this range mostly travel. */
  propagation: string;
  typical: string;
}

export const ITU_BANDS: ItuBand[] = [
  { id: 'VLF', name: 'Very low frequency', from: 0.003, to: 0.03, propagation: 'Guided between the ground and the ionosphere around the whole planet; penetrates sea water a few metres.', typical: 'Submarine broadcasts, lightning research' },
  { id: 'LF', name: 'Low frequency', from: 0.03, to: 0.3, propagation: 'Ground wave that follows the curve of the earth for hundreds of miles; stable day and night.', typical: 'Time signals, long-range navigation' },
  { id: 'MF', name: 'Medium frequency', from: 0.3, to: 3, propagation: 'Ground wave by day (tens to ~100 miles). At night the absorbing D layer fades and sky wave carries signals hundreds of miles.', typical: 'AM broadcast, marine, 160 m amateur' },
  { id: 'HF', name: 'High frequency (shortwave)', from: 3, to: 30, propagation: 'Sky wave: the ionosphere bends signals back to earth, giving regional (NVIS) to worldwide range that changes with time of day, season and the solar cycle.', typical: 'Amateur, shortwave broadcast, aviation and marine long-haul, CB' },
  { id: 'VHF', name: 'Very high frequency', from: 30, to: 300, propagation: 'Line of sight, a little beyond the visible horizon. Occasional long hops by sporadic-E, tropospheric ducting and meteor scatter.', typical: 'FM radio, TV, air band, marine, 2 m amateur, weather radio' },
  { id: 'UHF', name: 'Ultra high frequency', from: 300, to: 3000, propagation: 'Line of sight. Gets into buildings well with small antennas; blocked by hills. Tropospheric ducting on rare occasions.', typical: 'TV, mobile phones, GMRS/FRS, GPS, Wi-Fi, public safety' },
  { id: 'SHF', name: 'Super high frequency', from: 3000, to: 30000, propagation: 'Strict line of sight with dish or patch antennas. Rain weakens signals noticeably above about 10 GHz.', typical: 'Satellite links, radar, Wi-Fi 5/6 GHz, microwave backhaul' },
  { id: 'EHF', name: 'Extremely high frequency', from: 30000, to: 300000, propagation: 'Line of sight over short distances; absorbed by oxygen (60 GHz), water vapour and rain.', typical: '5G millimetre wave, automotive radar, point-to-point links' },
];

export type Service = 'broadcast' | 'amateur' | 'aero' | 'marine' | 'mobile' | 'personal' | 'cellular' | 'sat' | 'unlic' | 'gov';

export const SERVICES: { id: Service; label: string; color: string; who: string }[] = [
  { id: 'broadcast', label: 'Broadcast', color: 'var(--ac)', who: 'Receive freely; transmitting needs a station licence.' },
  { id: 'amateur', label: 'Amateur', color: 'var(--ok)', who: 'Transmit with an FCC amateur licence (Technician, General or Extra).' },
  { id: 'aero', label: 'Aviation', color: 'var(--blue)', who: 'Aircraft and ground stations; listening is legal.' },
  { id: 'marine', label: 'Marine', color: '#4fd1c5', who: 'Vessels and coast stations; listening is legal.' },
  { id: 'mobile', label: 'Land mobile', color: 'var(--warn)', who: 'Licensed business, public-safety and government radio systems.' },
  { id: 'personal', label: 'Personal', color: '#f6ad55', who: 'Licence-free or family-licence radio services for the public.' },
  { id: 'cellular', label: 'Cellular', color: 'var(--vio)', who: 'Mobile carriers under auctioned licences.' },
  { id: 'sat', label: 'Satellite / nav', color: '#90cdf4', who: 'Space services; receive-only for most users.' },
  { id: 'unlic', label: 'Unlicensed', color: '#b794f4', who: 'Low-power devices under FCC Part 15/18 — no individual licence.' },
  { id: 'gov', label: 'Federal / radar', color: 'var(--crit)', who: 'Federal government, military and radar systems.' },
];

export interface Alloc {
  from: number;
  to: number;
  name: string;
  service: Service;
  note: string;
}

export const ALLOCS: Alloc[] = [
  { from: 0.014, to: 0.03, name: 'Navy VLF', service: 'gov', note: 'Very high power shore stations sending slow data to submerged submarines.' },
  { from: 0.09, to: 0.11, name: 'LORAN band', service: 'marine', note: 'Long-range navigation. US Loran-C was switched off in 2010; the band is held for eLoran-type systems.' },
  { from: 0.1357, to: 0.1378, name: '2200 m amateur', service: 'amateur', note: 'Narrow-band experiments at 1 W EIRP. Needs prior notification to the Utilities Technology Council.' },
  { from: 0.19, to: 0.435, name: 'Aero beacons (NDB)', service: 'aero', note: 'Non-directional beacons sending a Morse identifier; being retired as GPS takes over.' },
  { from: 0.472, to: 0.479, name: '630 m amateur', service: 'amateur', note: '5 W EIRP. Notification required, as for 2200 m.' },
  { from: 0.535, to: 1.705, name: 'AM broadcast', service: 'broadcast', note: 'Channels every 10 kHz from 540 to 1700 kHz. Distant stations come in after dark.' },
  { from: 1.8, to: 2.0, name: '160 m amateur', service: 'amateur', note: 'The "top band" — a night-time and winter band.' },
  { from: 2.0, to: 2.85, name: 'Marine MF', service: 'marine', note: 'Ship and coast stations. 2182 kHz was the voice distress frequency; 2187.5 kHz carries digital selective calling.' },
  { from: 3.5, to: 4.0, name: '80 m amateur', service: 'amateur', note: 'Regional contacts at night; the main band for evening nets and NVIS.' },
  { from: 5.3305, to: 5.4065, name: '60 m amateur', service: 'amateur', note: 'Channelised and shared with federal users, with power limits. Check the current FCC rule before use.' },
  { from: 5.9, to: 6.2, name: '49 m shortwave', service: 'broadcast', note: 'International broadcasting, best after dark.' },
  { from: 7.0, to: 7.3, name: '40 m amateur', service: 'amateur', note: 'Reliable day and night — regional by day, long distance at night.' },
  { from: 9.4, to: 9.9, name: '31 m shortwave', service: 'broadcast', note: 'The busiest international broadcast band.' },
  { from: 10.1, to: 10.15, name: '30 m amateur', service: 'amateur', note: 'Morse and data only, 200 W maximum.' },
  { from: 11.6, to: 12.1, name: '25 m shortwave', service: 'broadcast', note: 'International broadcasting, mostly daytime paths.' },
  { from: 13.553, to: 13.567, name: '13.56 MHz ISM', service: 'unlic', note: 'Contactless cards and NFC tags work here over a few centimetres.' },
  { from: 14.0, to: 14.35, name: '20 m amateur', service: 'amateur', note: 'The main long-distance daytime band.' },
  { from: 15.1, to: 15.8, name: '19 m shortwave', service: 'broadcast', note: 'International broadcasting by day.' },
  { from: 18.068, to: 18.168, name: '17 m amateur', service: 'amateur', note: 'Daytime long distance; quieter than 20 m.' },
  { from: 21.0, to: 21.45, name: '15 m amateur', service: 'amateur', note: 'Daytime long distance when the sun is active.' },
  { from: 24.89, to: 24.99, name: '12 m amateur', service: 'amateur', note: 'Opens around solar maximum.' },
  { from: 26.965, to: 27.405, name: 'CB radio', service: 'personal', note: '40 channels, 4 W AM / 12 W SSB, FM allowed since 2021. No licence. Channel 9 emergency, 19 highway.' },
  { from: 28.0, to: 29.7, name: '10 m amateur', service: 'amateur', note: 'Worldwide with low power near solar maximum. Technicians have voice on 28.3–28.5 MHz.' },
  { from: 30, to: 50, name: 'VHF low band', service: 'mobile', note: 'Older public-safety, highway and military tactical radio.' },
  { from: 50, to: 54, name: '6 m amateur', service: 'amateur', note: 'The "magic band" — usually local, with sudden summer sporadic-E openings.' },
  { from: 54, to: 88, name: 'TV channels 2–6', service: 'broadcast', note: 'Low-VHF television (54–72 and 76–88 MHz). 72–76 MHz holds radio control and aviation marker beacons.' },
  { from: 88, to: 108, name: 'FM broadcast', service: 'broadcast', note: 'Channels every 200 kHz from 88.1 to 107.9 MHz.' },
  { from: 108, to: 118, name: 'Aviation navigation', service: 'aero', note: 'VOR beacons and ILS localisers.' },
  { from: 118, to: 137, name: 'Air band (voice)', service: 'aero', note: 'AM voice between aircraft and controllers. 121.5 MHz is the emergency frequency.' },
  { from: 137, to: 138, name: 'Weather satellites', service: 'sat', note: 'Downlinks from polar-orbiting weather and small data satellites.' },
  { from: 138, to: 144, name: 'Federal VHF', service: 'gov', note: 'Military and federal land mobile.' },
  { from: 144, to: 148, name: '2 m amateur', service: 'amateur', note: 'The most used amateur band: FM repeaters, simplex on 146.52 MHz, APRS on 144.39 MHz.' },
  { from: 150.8, to: 156, name: 'VHF high band', service: 'mobile', note: 'Business, fire, EMS and police. Includes the five licence-free MURS channels (151.82–154.60 MHz, 2 W).' },
  { from: 156, to: 162.025, name: 'Marine VHF', service: 'marine', note: 'Channel 16 (156.8 MHz) distress and calling; channel 70 digital selective calling; AIS on 161.975 and 162.025 MHz.' },
  { from: 162.4, to: 162.55, name: 'NOAA Weather Radio', service: 'broadcast', note: 'Seven channels of continuous forecasts and warnings from the National Weather Service.' },
  { from: 162.55, to: 174, name: 'Federal VHF', service: 'gov', note: 'Federal agencies — forestry, parks, law enforcement.' },
  { from: 174, to: 216, name: 'TV channels 7–13', service: 'broadcast', note: 'High-VHF television.' },
  { from: 222, to: 225, name: '1.25 m amateur', service: 'amateur', note: 'Quiet band with repeaters; an allocation only in the Americas.' },
  { from: 225, to: 400, name: 'Military air (UHF)', service: 'gov', note: 'Military aircraft voice; 243.0 MHz is the military emergency frequency. ILS glide slope sits at 329–335 MHz.' },
  { from: 400.15, to: 406, name: 'Weather balloons', service: 'sat', note: 'Radiosondes and meteorological satellite links.' },
  { from: 406, to: 406.1, name: 'Distress beacons', service: 'sat', note: 'EPIRB, PLB and ELT beacons heard by the Cospas-Sarsat satellites.' },
  { from: 406.1, to: 420, name: 'Federal UHF', service: 'gov', note: 'Federal land mobile systems.' },
  { from: 420, to: 450, name: '70 cm amateur', service: 'amateur', note: 'Repeaters, satellites and simplex on 446.0 MHz.' },
  { from: 450, to: 470, name: 'UHF land mobile', service: 'mobile', note: 'Business and public-safety radio. Contains FRS and GMRS (462.5625–467.7250 MHz).' },
  { from: 462.5625, to: 467.725, name: 'FRS / GMRS', service: 'personal', note: 'FRS is licence-free up to 2 W. GMRS needs a no-exam family licence and allows repeaters and up to 50 W.' },
  { from: 470, to: 608, name: 'TV channels 14–36', service: 'broadcast', note: 'UHF television. Channel 37 (608–614 MHz) is kept clear for radio astronomy and medical telemetry.' },
  { from: 617, to: 698, name: '600 MHz cellular', service: 'cellular', note: 'Former TV spectrum repurposed for LTE and 5G (band 71).' },
  { from: 698, to: 806, name: '700 MHz', service: 'cellular', note: 'LTE/5G, the FirstNet public-safety broadband network and public-safety narrowband voice.' },
  { from: 806, to: 896, name: '800 MHz', service: 'cellular', note: 'Public-safety trunked radio (806–824 / 851–869 MHz) and the original cellular band (824–849 / 869–894 MHz).' },
  { from: 902, to: 928, name: '900 MHz ISM · 33 cm', service: 'unlic', note: 'Licence-free devices — LoRa and Meshtastic in the US, meters, older cordless phones. Amateurs share it as the 33 cm band.' },
  { from: 960, to: 1215, name: 'Aviation DME / ADS-B', service: 'aero', note: 'Distance measuring, TACAN, transponder interrogation at 1030 MHz and replies / ADS-B at 1090 MHz.' },
  { from: 1164, to: 1240, name: 'GNSS L5 / L2', service: 'sat', note: 'GPS L5 at 1176.45 MHz and L2 at 1227.60 MHz, plus Galileo and others.' },
  { from: 1240, to: 1300, name: '23 cm amateur', service: 'amateur', note: 'Amateur television, repeaters and satellites; shared with radar and navigation satellites.' },
  { from: 1400, to: 1427, name: 'Radio astronomy', service: 'gov', note: 'Protected: no transmitting at all. The hydrogen line is at 1420.4 MHz.' },
  { from: 1525, to: 1559, name: 'Mobile satellite', service: 'sat', note: 'Satellite-phone and data downlinks (Inmarsat and others).' },
  { from: 1559, to: 1610, name: 'GNSS L1', service: 'sat', note: 'GPS L1 at 1575.42 MHz — the signal every phone uses — plus Galileo, GLONASS and BeiDou.' },
  { from: 1616, to: 1626.5, name: 'Iridium', service: 'sat', note: 'Iridium satellite phones and pagers.' },
  { from: 1695, to: 2200, name: 'AWS / PCS cellular', service: 'cellular', note: 'Mid-band LTE and 5G: PCS 1850–1990 MHz and AWS 1710–1780 / 2110–2200 MHz, among others.' },
  { from: 2400, to: 2483.5, name: '2.4 GHz ISM', service: 'unlic', note: 'Wi-Fi, Bluetooth, Zigbee and microwave ovens (2450 MHz). Amateurs hold 2390–2450 MHz.' },
  { from: 2496, to: 2690, name: '2.5 GHz', service: 'cellular', note: 'Mid-band 5G (band 41).' },
  { from: 2700, to: 3000, name: 'Weather / airport radar', service: 'gov', note: 'NEXRAD weather radars and airport surveillance radars.' },
  { from: 3450, to: 3980, name: '3.5 GHz · C-band 5G', service: 'cellular', note: '3.45 GHz service, CBRS shared access (3550–3700 MHz) and C-band 5G (3700–3980 MHz).' },
  { from: 4000, to: 4200, name: 'C-band satellite', service: 'sat', note: 'Satellite TV distribution downlinks.' },
  { from: 4200, to: 4400, name: 'Radio altimeters', service: 'aero', note: 'Aircraft height-above-ground radar.' },
  { from: 5150, to: 5895, name: '5 GHz Wi-Fi', service: 'unlic', note: 'U-NII bands. Parts must avoid weather radar (dynamic frequency selection). Amateurs share 5650–5925 MHz.' },
  { from: 5925, to: 7125, name: '6 GHz Wi-Fi', service: 'unlic', note: 'Wi-Fi 6E and 7, shared with fixed microwave links.' },
  { from: 8500, to: 10550, name: 'X-band radar', service: 'gov', note: 'Marine radar (9.3–9.5 GHz), police radar and military systems. Amateurs hold 10.0–10.5 GHz.' },
  { from: 10700, to: 12700, name: 'Ku-band downlink', service: 'sat', note: 'Satellite TV and broadband downlinks, including Starlink user terminals.' },
  { from: 14000, to: 14500, name: 'Ku-band uplink', service: 'sat', note: 'Uplinks from satellite terminals, including Starlink dishes.' },
  { from: 17700, to: 20200, name: 'Ka-band downlink', service: 'sat', note: 'High-capacity satellite broadband downlinks and gateways.' },
  { from: 24000, to: 24250, name: '24 GHz ISM · amateur', service: 'unlic', note: 'Motion sensors and radar at 24.125 GHz; amateur 1.2 cm band.' },
  { from: 24250, to: 29500, name: '5G millimetre wave', service: 'cellular', note: '24 and 28 GHz 5G in dense city areas; range of a few hundred metres.' },
  { from: 27500, to: 30000, name: 'Ka-band uplink', service: 'sat', note: 'Uplinks for satellite broadband; overlaps 28 GHz 5G in part.' },
  { from: 37000, to: 40000, name: '39 GHz 5G', service: 'cellular', note: 'Millimetre-wave 5G.' },
  { from: 57000, to: 71000, name: '60 GHz unlicensed', service: 'unlic', note: 'WiGig and short links. Oxygen absorbs these frequencies, which limits range and interference.' },
  { from: 76000, to: 81000, name: 'Automotive radar', service: 'gov', note: 'Vehicle collision-avoidance radar. Amateurs share 77–81 GHz.' },
];

/** Single frequencies worth knowing, MHz. */
export const MARKERS: { f: number; name: string; note: string }[] = [
  { f: 0.06, name: 'WWVB', note: 'NIST time signal that sets "atomic" clocks.' },
  { f: 0.518, name: 'NAVTEX', note: 'Marine safety text broadcasts.' },
  { f: 2.5, name: 'WWV 2.5', note: 'NIST time and frequency standard.' },
  { f: 5, name: 'WWV 5', note: 'NIST time and frequency standard.' },
  { f: 10, name: 'WWV 10', note: 'NIST time and frequency standard — a quick check of HF conditions.' },
  { f: 15, name: 'WWV 15', note: 'NIST time and frequency standard.' },
  { f: 20, name: 'WWV 20', note: 'NIST time and frequency standard.' },
  { f: 121.5, name: '121.5 guard', note: 'Aviation emergency frequency.' },
  { f: 146.52, name: '146.52', note: '2 m national FM simplex calling frequency.' },
  { f: 156.8, name: 'Ch 16', note: 'Marine VHF distress, safety and calling.' },
  { f: 162.55, name: 'WX', note: 'NOAA Weather Radio (162.400–162.550 MHz).' },
  { f: 446, name: '446.0', note: '70 cm national FM simplex calling frequency.' },
  { f: 1090, name: 'ADS-B', note: 'Aircraft position broadcasts.' },
  { f: 1575.42, name: 'GPS L1', note: 'Civil GPS signal.' },
  { f: 2450, name: '2450', note: 'Microwave ovens and the middle of 2.4 GHz Wi-Fi.' },
];

export const ituOf = (mhz: number) => ITU_BANDS.find((b) => mhz >= b.from && mhz < b.to) ?? (mhz >= 300000 ? ITU_BANDS[ITU_BANDS.length - 1] : ITU_BANDS[0]);

/** "146.52", "7.2 mhz", "2.4GHz", "60 khz", "40m" → MHz. Bare numbers are MHz. */
export function parseFreq(input: string): number | null {
  const m = /^\s*([\d.,]+)\s*(hz|khz|mhz|ghz|k|m|g|meters|metres|meter|cm|mm)?\s*$/i.exec(input);
  if (!m) return null;
  const v = Number(m[1].replace(/,/g, ''));
  if (!Number.isFinite(v) || v <= 0) return null;
  const u = (m[2] ?? 'mhz').toLowerCase();
  const C = 299.792458;
  if (u === 'hz') return v / 1e6;
  if (u === 'khz' || u === 'k') return v / 1000;
  if (u === 'ghz' || u === 'g') return v * 1000;
  if (u === 'm' || u.startsWith('met')) return C / v;
  if (u === 'cm') return C / (v / 100);
  if (u === 'mm') return C / (v / 1000);
  return v;
}

export function fmtFreq(mhz: number, dp?: number): string {
  const t = (v: number, d: number) => String(+v.toFixed(dp ?? d));
  if (mhz < 0.001) return `${t(mhz * 1e6, 0)} Hz`;
  if (mhz < 1) return `${t(mhz * 1000, 2)} kHz`;
  if (mhz < 1000) return `${t(mhz, 4)} MHz`;
  return `${t(mhz / 1000, 3)} GHz`;
}

/** Radio lengths: metric always, with feet/inches alongside when the deck is set to imperial. */
export function fmtLen(m: number, imperial: boolean, sig = 3): string {
  const metric = m >= 1000 ? `${+(m / 1000).toPrecision(sig)} km` : m >= 1 ? `${+m.toPrecision(sig)} m` : m >= 0.01 ? `${+(m * 100).toPrecision(sig)} cm` : `${+(m * 1000).toPrecision(sig)} mm`;
  if (!imperial) return metric;
  const ft = m * 3.28084;
  const imp = ft >= 5280 ? `${+(ft / 5280).toPrecision(sig)} mi` : ft >= 3 ? `${+ft.toPrecision(sig)} ft` : `${+(ft * 12).toPrecision(sig)} in`;
  return `${metric} · ${imp}`;
}
