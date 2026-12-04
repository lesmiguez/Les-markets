import { useDossier, closeDossier } from '../core/dossier';
import { Sheet } from '../ui';

/** Placeholder; replaced by the full dossier. */
export default function Dossier() {
  const e = useDossier();
  if (!e) return null;
  return (
    <Sheet title={e.title} onClose={closeDossier}>
      <p>{e.subtitle}</p>
    </Sheet>
  );
}
