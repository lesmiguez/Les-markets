import { go } from '../../core/router';
import type { BriefItem } from '../../core/briefing';

const LEVEL = ['', 'blue', 'warn', 'crit'];
const LEVEL_NAME = ['Info', 'Notable', 'Important', 'Urgent'];

export function BriefLine({ it, showBasis }: { it: BriefItem; showBasis?: boolean }) {
  return (
    <button className={`brief-li l${it.level}`} onClick={() => go(it.route)}>
      <i className={`bar ${LEVEL[it.level]}`} aria-hidden="true" />
      <span className="grow">
        <span className="tx">{it.text}</span>
        {showBasis && <span className="basis">Basis: {it.basis}</span>}
      </span>
      {it.level > 0 && <span className={`tag ${LEVEL[it.level]}`}>{LEVEL_NAME[it.level]}</span>}
    </button>
  );
}

