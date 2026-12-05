import { defineSource, getJSON } from '../core/data';

export interface Reactor {
  /** Unit name, e.g. "River Bend-1". */
  n: string;
  cc: string;
  la: number;
  lo: number;
  /** op = operating, build = under construction, paused = operation suspended, shut = permanently shut down. */
  s: 'op' | 'build' | 'paused' | 'shut';
  /** Reactor type (PWR, BWR…). */
  t: string | null;
  /** Design net capacity, MW electric. */
  mw: number | null;
}
export interface NuclearSites {
  generated: number;
  /** Date the upstream dataset was last edited. Status can be out of date after this. */
  datasetUpdated: string;
  plants: Reactor[];
}

export const nuclearSites = defineSource<NuclearSites>({
  id: 'nuclear-sites',
  label: 'Nuclear power reactors',
  provider: 'GeoNuclearData (WNA / IAEA PRIS)',
  home: 'https://github.com/cristianst85/GeoNuclearData',
  group: 'intel',
  kind: 'snapshot',
  ttl: 12 * 3600_000,
  note: 'A reference list of power reactors and their coordinates, © GeoNuclearData contributors, Open Database License. It is not a live feed: it does not show what a reactor is doing today, and it does not include military or research sites.',
  async load({ signal }) {
    const j = await getJSON<NuclearSites>(`${import.meta.env.BASE_URL}data/nuclear.json`, { signal });
    if (!Array.isArray(j?.plants)) throw new Error('Reactor list is malformed');
    return j;
  },
});
