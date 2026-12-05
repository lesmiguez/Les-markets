/**
 * Nuclear reference maths. Everything here is planning-grade:
 *  - emergency planning zones are the two standard US NRC distances;
 *  - weapon-effect radii use cube-root scaling from published reference values
 *    (Glasstone & Dolan, "The Effects of Nuclear Weapons", 1977) for an air burst at
 *    the height that maximises each blast ring, in clear weather over flat ground.
 */
import { norm180 } from './geo';

/** US NRC emergency planning zones, in km. */
export const EPZ_PLUME_KM = 16.09; // 10 miles: shelter / evacuation planning
export const EPZ_INGESTION_KM = 80.47; // 50 miles: food and water monitoring

export type Zone = 'plume' | 'ingestion' | 'outside';
export const zoneOf = (km: number): Zone => (km <= EPZ_PLUME_KM ? 'plume' : km <= EPZ_INGESTION_KM ? 'ingestion' : 'outside');

/**
 * Is the surface wind carrying air from a site toward you?
 * `bearingSiteToYou` is the compass bearing from the site to you; `windFrom` is the
 * meteorological direction the wind blows FROM. Returns the angle (0–180°) between the
 * wind's travel direction and the line to you: small means you are downwind.
 */
export const downwindOffset = (bearingSiteToYou: number, windFrom: number) => Math.abs(norm180(windFrom + 180 - bearingSiteToYou));
export const isDownwind = (offset: number, windKmh: number) => windKmh >= 3 && offset <= 30;

export interface Effect {
  id: string;
  label: string;
  /** What it means for a person, in plain words. */
  plain: string;
  km: number;
}

/** Effect radii for an air burst of `kt` kilotons. Approximate: ±20 % is normal between references. */
export function weaponEffects(kt: number): Effect[] {
  const c = Math.cbrt(kt);
  return [
    { id: 'fireball', label: 'Fireball', plain: 'Everything inside is destroyed.', km: 0.066 * kt ** 0.4 },
    { id: 'psi20', label: 'Heavy blast (20 psi)', plain: 'Concrete buildings are badly damaged or flattened.', km: 0.28 * c },
    { id: 'psi5', label: 'Moderate blast (5 psi)', plain: 'Most houses collapse. Injuries are widespread.', km: 0.68 * c },
    { id: 'burn3', label: 'Severe burns', plain: 'Third-degree burns to exposed skin in clear weather.', km: 0.63 * kt ** 0.41 },
    { id: 'psi1', label: 'Light blast (1 psi)', plain: 'Windows break. Flying glass causes injuries.', km: 1.83 * c },
  ].sort((a, b) => a.km - b.km);
}

/** NWS / EAS event names that concern nuclear or radiological emergencies. */
export const RAD_EVENTS = /nuclear power plant|radiological hazard|civil danger|civil emergency|shelter in place|evacuation immediate|hazardous materials/i;
