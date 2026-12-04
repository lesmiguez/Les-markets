import { useState } from 'react';
import { useSource } from '../../core/data';
import { useLocation } from '../../core/location';
import { go } from '../../core/router';
import { launches, spaceWx } from '../../sources/space';
import { Tabs } from '../../ui';
import { Orbit } from './Orbit';
import { Passes } from './Passes';
import { Launches } from './Launches';
import { SpaceWeather } from './SpaceWeather';
import { Airspace } from './Airspace';
import { Sky } from './Sky';
import { Planets } from './Planets';
import { Aurora } from './Aurora';
import { useSats, useTracked, usePasses, useOnDemand } from './shared';
import './aero.css';

const TABS = [
  { id: 'orbit', label: 'Orbit' },
  { id: 'sky', label: 'Sky' },
  { id: 'planets', label: 'Planets' },
  { id: 'aurora', label: 'Aurora' },
  { id: 'passes', label: 'Passes' },
  { id: 'launches', label: 'Launches' },
  { id: 'spacewx', label: 'Space Wx' },
  { id: 'airspace', label: 'Airspace' },
] as const;
type TabId = (typeof TABS)[number]['id'];

export default function Aero({ sub }: { sub: string }) {
  const tab: TabId = TABS.some((t) => t.id === sub) ? (sub as TabId) : 'orbit';
  const { loc } = useLocation();
  const { live, sats } = useSats();
  const [tracked, setTracked] = useTracked();
  const [selected, setSelected] = useState<number | null>(null);
  const [minEl, setMinEl] = useState(10);
  const passState = usePasses(sats, tracked, loc, minEl);
  // Launches feed the pad markers on the display as well as their own tab.
  const lch = useSource(launches);
  const swx = useOnDemand(spaceWx, tab === 'spacewx' || tab === 'aurora');

  return (
    <div className="aero">
      <Tabs value={tab} tabs={TABS} onChange={(t) => go(`aero/${t}`)} />
      {tab === 'orbit' && <Orbit live={live} sats={sats} selected={selected} onSelect={setSelected} tracked={tracked} onTrack={setTracked} passes={passState.passes} launches={lch.data} />}
      {tab === 'sky' && (
        <Sky
          loc={loc}
          sats={sats}
          satsLive={live}
          tracked={tracked}
          passes={passState}
          onShowSat={(id) => {
            setSelected(id);
            go('aero/orbit');
          }}
        />
      )}
      {tab === 'planets' && <Planets loc={loc} />}
      {tab === 'aurora' && <Aurora loc={loc} swx={swx} />}
      {tab === 'passes' && (
        <Passes
          live={live}
          sats={sats}
          tracked={tracked}
          onTrack={setTracked}
          state={passState}
          minEl={minEl}
          setMinEl={setMinEl}
          onShow={(id) => {
            setSelected(id);
            go('aero/orbit');
          }}
        />
      )}
      {tab === 'launches' && <Launches live={lch} />}
      {tab === 'spacewx' && <SpaceWeather live={swx} />}
      {tab === 'airspace' && <Airspace />}
    </div>
  );
}
