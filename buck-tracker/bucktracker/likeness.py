"""How alike two deer look, antler by antler, and which visits probably show the same buck.

Each deer's head is kept as 32 small pieces around the antlers. Two deer are compared piece by piece, so a feeder or a
tree behind them can't make them look alike. A result is then judged against how alike that deer looks to everybody else.
Groups are only ever proposals. Nothing here files a photo, and visits from different seasons are never put together.
"""
import logging
import os
import threading
import zlib

from . import vision
from .core import deer_tags, month
from .db import rows, season_of

np = vision.np
PIECES, FACE, SHIFT = 32, 6, 0.006  # pieces kept, photos used for each visit, and how much a piece may move about the head
SIMILAR = 0.7  # how sure a visit must look, on average, to join a group. On labelled visits about nine joins in ten were right
NEAR, MAYBE = 5, -1.5  # how many further visits to offer beside a group, and how unlikely they may be
PEOPLE = 20  # visits needed before "alike compared with everybody else" means anything


class Likeness:
    """Photo-against-photo results. They depend only on the pictures, so no decision ever makes them out of date."""

    def __init__(self, file=None):
        self.file, self.lock, self.gate, self.busy = file, threading.Lock(), threading.RLock(), None  # lock: one refresh at a time. gate: held for moments only
        self.ids, self.sums, self.at, self.M, self.pad, self.seen = [], [], {}, None, None, {}
        self.known, self.loaded, self.turn = {}, False, 0

    def load(self):
        self.loaded = True
        if self.file and self.file.exists():
            try:
                with np.load(self.file) as z:
                    self.ids, self.sums, self.M = z["ids"].tolist(), z["sums"].tolist(), z["M"]
                self.at = {i: n for n, i in enumerate(self.ids)}
            except Exception:  # noqa: BLE001 - it is only a copy of work that can be done again
                self.ids, self.sums, self.at, self.M = [], [], {}, None

    def refresh(self, store, stop=lambda: False):
        """Compare whatever is new. Slow the first time with a large collection, so call it in the background."""
        with self.lock:
            if not self.loaded:
                self.load()
            with store.connect() as con:
                want, tracks = {}, {}
                for a in rows(con, """SELECT an.id, an.track_id, an.detail FROM animals an JOIN tracks t ON t.id=an.track_id
                                      WHERE t.tier='buck' AND t.status<>'not_buck' AND LENGTH(an.detail)>0 ORDER BY an.quality DESC, an.id"""):
                    if len(tracks.setdefault(a["track_id"], [])) < FACE + 2:
                        tracks[a["track_id"]].append(a["id"])
                        want[a["id"]] = a["detail"]
            sums = {i: zlib.crc32(d) for i, d in want.items()}
            keep = [n for n, (i, s) in enumerate(zip(self.ids, self.sums)) if sums.get(i) == s]
            new = sorted(set(want) - {self.ids[n] for n in keep})
            if new or len(keep) < len(self.ids):
                order = [self.ids[n] for n in keep] + new
                M = np.zeros((len(order), len(order)), np.float16)
                if keep:
                    M[:len(keep), :len(keep)] = self.M[np.ix_(keep, keep)]
                X = np.stack([unpack(want[i]) for i in order]) if order else np.zeros((0, PIECES, 67), np.float32)
                self.busy = [0, len(new)]
                for n in range(len(keep), len(order)):
                    if stop():
                        self.busy = None
                        return False
                    M[n, :n + 1] = compare(X[n], X[:n + 1])
                    M[:n + 1, n] = M[n, :n + 1]
                    self.busy[0] += 1
                self.busy = None
                with self.gate:
                    self.ids, self.sums, self.M, self.at = order, [sums[i] for i in order], M, {i: n for n, i in enumerate(order)}
                    self.pad, self.seen, self.known = None, {}, {}
                if self.file:
                    part = self.file.with_suffix(".part.npz")
                    np.savez(part, ids=np.array(order), sums=np.array(self.sums), M=M)
                    os.replace(part, self.file)
            pad = [[self.at[i] for i in t if i in self.at][:FACE] for t in tracks.values()]
            pad = [p + [-1] * (FACE - len(p)) for p in pad if p]
            pad = np.array(pad, int).reshape(-1, FACE)
            with self.gate:
                if self.pad is None or not np.array_equal(pad, self.pad):
                    self.pad, self.seen, self.known, self.turn = pad, {}, {}, self.turn + 1
            return True

    def spots(self, ids):
        return tuple(n for n in (self.at.get(i) for i in ids) if n is not None)[:FACE]

    def crowd(self, a):
        """How alike this deer looks to everybody, on average, and how much that varies."""
        if a not in self.seen:
            m = np.where(self.pad < 0, -9, self.M[list(a)][:, self.pad].astype(np.float32))  # photos, visits, their photos
            s = three(m.transpose(1, 0, 2).reshape(len(self.pad), -1))
            s = s[~np.isin(self.pad, a).any(1)]
            self.seen[a] = (float(s.mean()), max(0.05, float(s.std()))) if len(s) >= PEOPLE else None
        return self.seen[a]

    def between(self, one, two):
        """In steps above the crowd: 0 is no more alike than any two deer. None when there isn't enough to go by."""
        with self.gate:
            if self.M is None or self.pad is None:
                return None
            a, b = self.spots(one), self.spots(two)
            if (a, b) not in self.known:
                ca, cb = (self.crowd(a), self.crowd(b)) if a and b else (None, None)
                s = float(three(self.M[np.ix_(a, b)].astype(np.float32).reshape(1, -1))[0]) if ca and cb else 0
                self.known[a, b] = self.known[b, a] = ((s - ca[0]) / ca[1] + (s - cb[0]) / cb[1]) / 2 if ca and cb else None
            return self.known[a, b]

    def table(self, many):
        """The same for every pair at once. NaN where there isn't enough to go by."""
        with self.gate:
            spots = [self.spots(ids) for ids in many]
            crowd = [self.crowd(s) if s else None for s in spots]
            mean, sd = (np.array([c[k] if c else np.nan for c in crowd]) for k in (0, 1))
            pad = np.array([list(s) + [-1] * (FACE - len(s)) for s in spots], int).reshape(-1, FACE)
            Z = np.full((len(many), len(many)), np.nan)
            for n, s in enumerate(spots):
                if s:
                    m = np.where(pad < 0, -9, self.M[list(s)][:, pad].astype(np.float32))
                    Z[n] = three(m.transpose(1, 0, 2).reshape(len(many), -1))
        return ((Z - mean) / sd + (Z.T - mean).T / sd[:, None]) / 2


def three(m):
    """The three best agreements, averaged. Missing photos (-9) don't count."""
    top = -np.sort(-m, axis=1)[:, :3]
    good = top > -5
    return (top * good).sum(1) / np.maximum(1, good.sum(1))


def pieces(weights, patches):
    """The antler pieces of one head picture, ready to keep. None if this recognition file can't make them."""
    if "detail_V" not in weights.w:
        return None
    best = np.argsort(-weights.judge("loc", patches)[:, 0], kind="stable")[:PIECES]
    v = (patches[best] - weights.w["detail_mean"]) @ weights.w["detail_V"]
    return v.astype(np.float16).tobytes() + best.astype(np.uint8).tobytes()


def unpack(blob):
    """Unit pieces with their place in the head added, so one multiplication compares both. The last number is a correction."""
    v = np.frombuffer(blob[:-PIECES], np.float16).reshape(PIECES, -1).astype(np.float32)
    at = np.frombuffer(blob[-PIECES:], np.uint8).astype(np.float32)
    at = np.stack([at // vision.GRID, at % vision.GRID], 1)
    at -= at.mean(0)
    v = v / (np.linalg.norm(v, axis=1, keepdims=True) + 1e-6)
    return np.hstack([v, at * (2 * SHIFT) ** 0.5, SHIFT * (at ** 2).sum(1, keepdims=True)])


def compare(one, many):
    """One head against many. The better half of the pieces on each side decide, so a hidden antler doesn't count against him."""
    s = one[:, :-1] @ many[:, :, :-1].reshape(-1, many.shape[2] - 1).T - one[:, -1:] - many[:, :, -1].reshape(1, -1)
    s = s.reshape(PIECES, len(many), PIECES)
    half = PIECES // 2
    return (np.partition(s.max(2), half, axis=0)[half:].mean(0) + np.partition(s.max(0), half, axis=1)[:, half:].mean(1)) / 2


def waiting(con, weights):
    return "detail_V" in weights.w and con.execute(f"SELECT 1 {WAITING} AND an.detail IS NULL LIMIT 1").fetchone() is not None


def ready(weights, con):
    """(finished, share done) for the photos that still need their antler pieces, or comparing."""
    left, all_ = con.execute(f"SELECT SUM(an.detail IS NULL), COUNT(*) {WAITING}").fetchone()
    busy = weights.like.busy
    if left:
        return False, 1 - left / all_
    return bool(weights.like.pad is not None and not busy), busy[0] / max(1, busy[1]) if busy else 1


WAITING = "FROM animals an JOIN tracks t ON t.id=an.track_id WHERE t.tier='buck' AND t.status<>'not_buck'"


def propose(con, weights, judge, store, working=False):
    """Visits that probably show one buck: more of a buck you know, or several visits by one you haven't named."""
    from . import identity
    if not weights or "detail_V" not in weights.w:
        return {"ready": True, "share": 1, "groups": []}
    done, share = ready(weights, con)
    done = done or not working  # sorting is paused or stopped: go by what there is
    if not done or weights.like.pad is None or not len(weights.like.pad):
        return {"ready": done, "share": round(share, 3), "groups": []}
    refs, learned = judge.quick(con, weights, store)
    m, by = month(con), {}
    for a in rows(con, """SELECT an.*, c.ts FROM animals an JOIN captures c ON c.id=an.capture_id JOIN tracks t ON t.id=an.track_id
                          WHERE t.tier='buck' AND t.status='open' AND t.skipped_at IS NULL AND c.ts IS NOT NULL AND an.look IS NOT NULL"""):
        by.setdefault(a["track_id"], []).append({**a, "season": season_of(a["ts"], m)})
    named = set()
    caps = list({a["capture_id"] for v in by.values() for a in v})
    for i in range(0, len(caps), 500):
        named |= set(deer_tags(con, caps[i:i + 500]))
    nodes = [{"track": t, "buck": 0, **identity.gather(weights, v)} for t, v in by.items() if not any(a["id"] in named for a in v)]
    nodes += [{"track": 0, "buck": b, **v} for b, visits in refs.items() for v in visits.values()]
    his = {t["id"]: t["buck_id"] for t in rows(con, "SELECT id, buck_id FROM tracks WHERE buck_id IS NOT NULL")}
    apart = {(r["track_id"], r["other_id"]) for r in rows(con, "SELECT track_id, other_id FROM apart")}
    no = {(v["track_id"], v["buck_id"]) for v in rows(con, "SELECT track_id, buck_id FROM verdicts WHERE same=0")}
    no |= {(a, his[b]) for a, b in apart | {(b, a) for a, b in apart} if b in his}  # apart from a visit since named is apart from that buck
    out = []
    for season in {n["season"] for n in nodes}:
        for g in gather_up(weights.like, [n for n in nodes if n["season"] == season], learned["coef"], no, apart):
            new = [n for n in g["nodes"] if n["track"]]
            if len(new) >= (1 if g["buck"] else 2):
                out.append({"buck": g["buck"], "season": season, "tracks": [n["track"] for n in sorted(new, key=lambda n: n["ts"])], "sure": round(g["score"], 2), "near": g["near"]})
    out.sort(key=lambda g: (-len(g["tracks"]), -g["sure"]))
    return {"ready": True, "share": 1, "groups": out}


def gather_up(like, nodes, coef, no, apart=(), bar=SIMILAR):
    """Join the most alike first, for as long as whole groups agree on average. Deer in one photo, and ruled-out pairs, never join."""
    known = sorted({n["buck"] for n in nodes if n["buck"]})
    groups = [{"buck": b, "nodes": [k for k, n in enumerate(nodes) if n["buck"] == b]} for b in known] + [{"buck": 0, "nodes": [k]} for k, n in enumerate(nodes) if not n["buck"]]
    size = np.array([n["size"] for n in nodes])
    Z = coef[0] * like.table([n["ids"] for n in nodes]) + coef[1] * np.minimum(4, abs(size[:, None] - size)) + coef[3]
    Z[np.isnan(Z)] = -np.inf
    k = len(groups)
    S, W = np.full((k, k), -np.inf), np.ones(k)
    free = np.arange(len(known), k)
    alone = [groups[g]["nodes"][0] for g in free]
    S[np.ix_(free, free)] = Z[np.ix_(alone, alone)]
    for i, b in enumerate(known):  # a known buck has photos from every side, and a new visit only needs to agree with the better half of them
        part = -np.sort(-Z[np.ix_(alone, groups[i]["nodes"])], axis=1)
        S[free, i] = S[i, free] = part[:, :(part.shape[1] + 1) // 2].mean(1) if len(free) else 0
    np.fill_diagonal(S, -np.inf)
    at, where = {}, {}
    for g, group in enumerate(groups):
        for n in group["nodes"]:
            if nodes[n]["track"]:
                where[nodes[n]["track"]] = g
            for c in nodes[n]["caps"]:
                at.setdefault(c, set()).add(g)
    never = {(a, b) for g in at.values() if len(g) > 1 for a in g for b in g} | {(where[t], known.index(b)) for t, b in no if t in where and b in known} | {
        (where[a], where[b]) for a, b in apart if a in where and b in where}
    for a, b in never:
        S[a, b] = S[b, a] = -np.inf
    for g in groups:
        g["score"] = 0.0
    while k > 1:
        i, j = np.unravel_index(int(S.argmax()), S.shape)
        if not S[i, j] >= bar:
            break
        if i < j:
            i, j = j, i  # known bucks come first, so a known buck always takes the other one in
        groups[j]["score"] = float(S[i, j])
        groups[j]["nodes"] += groups[i]["nodes"]
        groups[i]["nodes"] = []
        row = (S[i] * W[i] + S[j] * W[j]) / (W[i] + W[j])
        W[j] += W[i]
        row[j] = -np.inf
        S[i], S[:, i], row[i] = -np.inf, -np.inf, -np.inf
        S[j], S[:, j] = row, row
    for j, g in enumerate(groups):  # the next most alike, for a person to add
        if len(g["nodes"]) > 1:
            g["near"] = [{"buck": groups[i]["buck"], "tracks": [nodes[n]["track"] for n in groups[i]["nodes"] if nodes[n]["track"]]} for i in np.argsort(-S[j])[:NEAR] if S[j, i] > MAYBE]
    return [{**g, "nodes": [nodes[n] for n in g["nodes"]]} for g in groups if len(g["nodes"]) > 1]


def backfill(con, engine, root, limit=1):
    """Make the antler pieces for photos that were sorted before the app kept them. Returns how many were done."""
    from . import imaging
    from .scan import BEST_FILE
    if "detail_V" not in engine.w:
        return 0
    job = rows(con, f"SELECT an.*, c.id cap, {BEST_FILE} asset FROM animals an JOIN captures c ON c.id=an.capture_id JOIN tracks t ON t.id=an.track_id "
                    "WHERE t.tier='buck' AND t.status<>'not_buck' AND an.detail IS NULL ORDER BY an.quality DESC LIMIT ?", limit)
    for a in job:
        data = b""
        try:
            file = con.execute("SELECT rel_path FROM assets WHERE id=?", (a["asset"],)).fetchone()[0]
            im = imaging.load((root / file).read_bytes(), tolerant=True)[0].convert("L")
            W, H = im.size
            data = pieces(engine, engine.describe(vision.square(im, a["hx"] * W, a["hy"] * H, a["hw"] * W))[1])
        except Exception:  # noqa: BLE001 - one bad file must never stop the rest
            logging.getLogger(__name__).exception("Could not look closer at photo %s", a["cap"])
        con.execute("UPDATE animals SET detail=? WHERE id=?", (data, a["id"]))
    return len(job)
