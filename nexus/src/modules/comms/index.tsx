import './comms.css';
import { go } from '../../core/router';
import { Tabs } from '../../ui';
import { HistoryTab, LinkTab } from './link';
import { EquipmentTab, TopologyTab } from './equip';
import { RadioTab, ReferenceTab } from './radio';

const TABS = [
  { id: 'link', label: 'Link' },
  { id: 'topology', label: 'Topology' },
  { id: 'equipment', label: 'Equipment' },
  { id: 'radio', label: 'Radio' },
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
      {tab === 'radio' && <RadioTab />}
      {tab === 'reference' && <ReferenceTab />}
      {tab === 'history' && <HistoryTab />}
    </div>
  );
}
