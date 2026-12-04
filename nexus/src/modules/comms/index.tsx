import './comms.css';
import { go } from '../../core/router';
import { Tabs } from '../../ui';
import { HistoryTab, LinkTab } from './link';
import { EquipmentTab, TopologyTab } from './equip';
import { RadioTab, ReferenceTab } from './radio';
import { MonitorTab } from './Monitor';
import { SpectrumTab } from './Spectrum';
import { CalcTab } from './RfCalc';
import { PropagationTab } from './Propagation';

const TABS = [
  { id: 'link', label: 'Link' },
  { id: 'monitor', label: 'Monitor' },
  { id: 'topology', label: 'Topology' },
  { id: 'equipment', label: 'Equipment' },
  { id: 'radio', label: 'Radio' },
  { id: 'spectrum', label: 'Spectrum' },
  { id: 'calc', label: 'Calculators' },
  { id: 'propagation', label: 'Propagation' },
  { id: 'reference', label: 'Reference' },
  { id: 'history', label: 'History' },
] as const;
type TabId = (typeof TABS)[number]['id'];

export default function Comms({ sub }: { sub: string }) {
  const tab: TabId = TABS.some((t) => t.id === sub) ? (sub as TabId) : 'link';
  return (
    <div className="cm">
      <Tabs value={tab} tabs={TABS} onChange={(t) => go(`comms/${t}`)} />
      {tab === 'link' && <LinkTab />}
      {tab === 'topology' && <TopologyTab onAdd={() => go('comms/equipment')} />}
      {tab === 'equipment' && <EquipmentTab />}
      {tab === 'monitor' && <MonitorTab />}
      {tab === 'radio' && <RadioTab />}
      {tab === 'spectrum' && <SpectrumTab />}
      {tab === 'calc' && <CalcTab />}
      {tab === 'propagation' && <PropagationTab />}
      {tab === 'reference' && <ReferenceTab />}
      {tab === 'history' && <HistoryTab />}
    </div>
  );
}
