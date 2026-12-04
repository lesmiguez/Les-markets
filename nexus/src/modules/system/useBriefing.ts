import { useMemo } from 'react';
import { useSource } from '../../core/data';
import { useLocation } from '../../core/location';
import { useStore } from '../../core/store';
import { useNow } from '../../ui';
import { weather, localAlerts } from '../../sources/weather';
import { spaceWx, launches } from '../../sources/space';
import { quakes } from '../../sources/intel';
import { snapshot, crypto } from '../../sources/finance';
import { useLink } from '../../sources/net';
import { buildBriefing, headline, lastSeen, ranked, snapshotSeen, type BriefInput } from '../../core/briefing';

/** Live briefing built from whatever feeds have loaded. */
export function useBriefing() {
  const now = useNow(60_000);
  const { loc } = useLocation();
  const link = useLink();
  const wx = useSource(weather);
  const al = useSource(localAlerts);
  const sw = useSource(spaceWx);
  const qk = useSource(quakes);
  const sn = useSource(snapshot);
  const cr = useSource(crypto);
  const la = useSource(launches);
  const prev = useStore(lastSeen);
  const feeds = [wx, al, sw, qk, sn, cr, la];
  const input: BriefInput = { now, loc, online: link.online, wx: wx.data, alerts: al.data, space: sw.data, quakes: qk.data, snap: sn.data, crypto: cr.data, launches: la.data, prev };
  const items = useMemo(() => ranked(buildBriefing(input)), [now, loc.lat, loc.lon, link.online, wx.data, al.data, sw.data, qk.data, sn.data, cr.data, la.data, prev]);
  return {
    items,
    head: headline(items),
    feeds,
    loaded: feeds.filter((f) => f.data !== undefined).length,
    pending: feeds.filter((f) => f.data === undefined && f.status !== 'error').length,
    markRead: () => lastSeen.set(snapshotSeen(input)),
    prev,
    now,
  };
}
