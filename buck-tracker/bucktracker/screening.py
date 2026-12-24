"""Optional local screening aid. No model, no network.

Compares each frame with the typical scene around it (same camera, same lighting). A low score means
"nothing much changed", which often means an empty frame. It is only ever a sort order and a hint: it
never labels, hides or rejects a photo, and it cannot see antlers.
"""
from statistics import median

from .db import rows

NEIGHBOURS = 12  # on each side
QUIET = 0.35


def normalise(sig):
    mean = sum(sig) / len(sig)
    dev = (sum((v - mean) ** 2 for v in sig) / len(sig)) ** 0.5 or 1
    return [(v - mean) / dev for v in sig]


def score_new(con):
    groups = {}
    for r in rows(con, """SELECT c.id, c.camera_id, c.scene_change, a.light, a.signature FROM captures c JOIN assets a ON a.capture_id=c.id
                          WHERE a.signature IS NOT NULL AND a.decode_status='ok' AND c.ts IS NOT NULL ORDER BY c.camera_id, c.ts"""):
        groups.setdefault((r["camera_id"], r["light"]), []).append(r)
    for frames in groups.values():
        if len(frames) < 2 * NEIGHBOURS or all(f["scene_change"] is not None for f in frames):
            continue
        norm = {}
        for i, f in enumerate(frames):
            if f["scene_change"] is not None:
                continue
            lo = max(0, min(i - NEIGHBOURS, len(frames) - 2 * NEIGHBOURS - 1))
            window = range(lo, min(len(frames), lo + 2 * NEIGHBOURS + 1))
            for j in window:
                if j not in norm:
                    norm[j] = normalise(frames[j]["signature"])
            typical = [median(v) for v in zip(*(norm[j] for j in window))]
            diffs = sorted((abs(a - b) for a, b in zip(norm[i], typical)), reverse=True)
            top = diffs[: len(diffs) // 20]
            con.execute("UPDATE captures SET scene_change=? WHERE id=?", (sum(top) / len(top), f["id"]))
            norm.pop(i - 3 * NEIGHBOURS, None)
