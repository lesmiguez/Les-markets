"""How alike two deer look, antler by antler, and which visits probably show the same buck.

Two things are compared. The antlers and head as 32 small pieces, seen through what the app has taught itself about this
property (teach.py). And, for racks large enough to have a shape, the traced lines of beams and tines (rack.py). Each result is
judged against how alike that deer looks to everybody else. What comes out are measurements and proposals: organise.py decides
what is certain enough to file, and visits from different seasons are never put together.
"""
import logging
import os
import threading
import zlib
from concurrent.futures import ThreadPoolExecutor

from . import rack, teach, vision
from .core import deer_tags, month
from .db import rows, season_of

np = vision.np
PIECES, FACE, SHIFT = 32, 6, 0.006  # pieces kept, photos used for each visit, and how much a piece may move about the head
WIDER, UP = 1.2, 0.1  # the picture of the antlers reaches further out and up than the head picture, so tips aren't cut off
SHAPES, SHAPE = 5, 0.5  # photos of each visit whose lines are compared, and how much that counts beside the pieces
LARGE = 1.0  # beyond this either way, rack size is called large or small. Smaller racks have too little shape to compare
OTHERS, POOL, NEAREST, FAR = 24, 30, 14, 0.3  # visits a rack's shape is judged against, out of how many that are used for everybody, how many likely ones it is compared with, and what is too unlike to bother
SIMILAR = 0.8  # how sure a visit must look, on average, to be asked about at all. Below this most answers would be no
NEAR, MAYBE = 5, -1.5  # how many further visits to offer beside a group, and how unlikely they may be
PEOPLE = 20  # visits needed before "alike compared with everybody else" means anything
GROWN, ANSWERS = 1.3, 8  # learn again once there is this much more to learn from, or this many new answers


class Likeness:
    """Photo-against-photo results, kept in a file. Everything here can be worked out again from the photos."""

    def __init__(self, file=None):
        self.file, self.lock, self.gate, self.busy = file, threading.Lock(), threading.RLock(), None  # lock: one refresh at a time. gate: held for moments only
        self.ids, self.sums, self.at, self.M, self.pad, self.seen = [], [], {}, None, None, {}
        self.known, self.loaded, self.turn = {}, False, 0
        self.W, self.taught = None, (0, 0)  # what was learned, and from how many deer and answers
        self.shapes, self.usual = {}, {}  # lines of one visit against another, and what is usual for each visit

    def load(self):
        self.loaded = True
        if self.file and self.file.exists():
            try:
                with np.load(self.file) as z:
                    if "taught" not in z.files:
                        return  # made by an earlier version, from different pictures
                    self.ids, self.sums, self.M = z["ids"].tolist(), z["sums"].tolist(), z["M"]
                    self.W, self.taught = (z["W"] if z["W"].size else None), tuple(z["taught"].tolist())
                    self.shapes = {(a, b): float(v) for (a, b), v in zip(z["pairs"].tolist(), z["shape"].tolist())}
                    self.usual = {a: (m, s) for a, (m, s) in zip(z["who"].tolist(), z["usual"].tolist())}
                self.at = {i: n for n, i in enumerate(self.ids)}
            except Exception:  # noqa: BLE001 - it is only a copy of work that can be done again
                self.ids, self.sums, self.at, self.M, self.W, self.shapes, self.usual = [], [], {}, None, None, {}, {}

    def save(self):
        if self.file:
            part = self.file.with_suffix(".part.npz")
            np.savez(part, ids=np.array(self.ids), sums=np.array(self.sums), M=self.M, W=self.W if self.W is not None else np.zeros(0), taught=np.array(self.taught),
                     pairs=np.array(list(self.shapes), np.int64).reshape(-1, 2), shape=np.array(list(self.shapes.values())),
                     who=np.array(list(self.usual), np.int64), usual=np.array(list(self.usual.values())).reshape(-1, 2))
            os.replace(part, self.file)

    def refresh(self, store, stop=lambda: False):
        """Compare whatever is new. Safe to stop at any time: finished comparisons are kept."""
        with self.lock:
            if not self.loaded:
                self.load()
            with store.connect() as con:
                want, tracks, m = {}, {}, month(con)
                for a in rows(con, """SELECT an.id, an.track_id, an.wide, an.size, an.capture_id, c.ts FROM animals an JOIN tracks t ON t.id=an.track_id JOIN captures c ON c.id=an.capture_id
                                      WHERE t.tier='buck' AND t.status<>'not_buck' AND LENGTH(an.wide)>0 ORDER BY an.quality DESC, an.id"""):
                    t = tracks.setdefault(a["track_id"], {"ids": [], "size": [], "season": season_of(a["ts"], m) if a["ts"] else None, "caps": set()})
                    if len(t["ids"]) < FACE + 2:
                        t["ids"].append(a["id"])
                        t["size"].append(a["size"])
                        t["caps"].add(a["capture_id"])
                        want[a["id"]] = a["wide"]
                facts = teaching(con, tracks)
            pieces_ = {i: unpack(d) for i, d in want.items()}
            fresh = self.learn(pieces_, facts, stop)
            sums = {i: zlib.crc32(d) for i, d in want.items()}
            keep = [] if fresh else [n for n, (i, s) in enumerate(zip(self.ids, self.sums)) if sums.get(i) == s]
            new = sorted(set(want) - {self.ids[n] for n in keep})
            if new or len(keep) < len(self.ids):
                order = [self.ids[n] for n in keep] + new
                M = np.zeros((len(order), len(order)), np.float16)
                if keep:
                    M[:len(keep), :len(keep)] = self.M[np.ix_(keep, keep)]
                X = ready_made([pieces_[i] for i in order], self.W)
                self.busy = [0, len(new)]
                for n in range(len(keep), len(order)):
                    if stop():
                        self.busy = None
                        return False
                    M[n, :n + 1] = compare(X[n], X[:n + 1])
                    M[:n + 1, n] = M[n, :n + 1]
                    self.busy[0] += 1
                changed = {i for i in self.ids if sums.get(i) != self.sums[self.at[i]]}
                with self.gate:
                    self.ids, self.sums, self.M, self.at = order, [sums[i] for i in order], M, {i: n for n, i in enumerate(order)}
                    self.shapes = {k: v for k, v in self.shapes.items() if not changed & set(k)}
                    self.usual = {k: v for k, v in self.usual.items() if k not in changed}
                    self.pad, self.seen, self.known = None, {}, {}
                self.save()
            pad = [[self.at[i] for i in t["ids"] if i in self.at][:FACE] for t in tracks.values()]
            pad = [p + [-1] * (FACE - len(p)) for p in pad if p]
            pad = np.array(pad, int).reshape(-1, FACE)
            with self.gate:
                if self.pad is None or not np.array_equal(pad, self.pad):
                    self.pad, self.seen, self.known, self.turn = pad, {}, {}, self.turn + 1
            done = self.trace(store, tracks, stop)
            self.busy = None
            return done

    def learn(self, pieces_, facts, stop):
        """Learn again when there is enough more to learn from. True when what was known changed."""
        sets, same, apart, answers = facts
        if len(sets) < teach.FEWEST or (self.W is not None and len(sets) < self.taught[0] * GROWN and answers < self.taught[1] + ANSWERS):
            return False
        X, at = np.stack(list(pieces_.values()))[:, :, :-3], np.stack(list(pieces_.values()))[:, :, -3:-1] / (2 * SHIFT) ** 0.5
        where = {i: n for n, i in enumerate(pieces_)}
        self.busy = [0, 1]
        W = teach.lesson(X, at, [[where[i] for i in s] for s in sets], same, apart, stop=stop)
        if W is None:
            return False
        self.W, self.taught = W, (len(sets), answers)
        return True

    def trace(self, store, tracks, stop):
        """Lay the traced lines of large racks over each other: a sample to learn what is usual, and every likely match."""
        big = {k: t for k, t in tracks.items() if np.median(t["size"]) > LARGE and t["season"] is not None}
        everyone = sorted(k for k in tracks if tracks[k]["ids"])
        if len(everyone) <= PEOPLE:
            return True
        pool = [everyone[int(i)] for i in np.random.default_rng(len(everyone)).permutation(len(everyone))[:POOL]]  # the same deer for everybody, so only he makes the difference
        kept, pinned = {}, set(pool)

        def laid(k):
            if k not in kept:
                if len(kept) > POOL + 40:
                    for old in [o for o in kept if o not in pinned][:20]:
                        del kept[old]
                with store.connect() as con:
                    blobs = dict(con.execute(f"SELECT id, lines FROM animals WHERE id IN ({','.join(map(str, tracks[k]['ids'][:SHAPES]))})").fetchall())
                kept[k] = [rack.Rack(blobs[i]) for i in tracks[k]["ids"][:SHAPES] if blobs.get(i)]
            return kept[k]

        def over(a, many):
            """Fit one deer against several, on as many cores as there are to spare."""
            key = lambda b: (min(tracks[a]["ids"][0], tracks[b]["ids"][0]), max(tracks[a]["ids"][0], tracks[b]["ids"][0]))  # noqa: E731
            todo = [b for b in many if key(b) not in self.shapes]
            pairs = [(laid(a), laid(b)) for b in todo]
            for b, v in zip(todo, hands.map(lambda p: rack.best_of(*p), pairs)):
                self.shapes[key(b)] = v
            return [self.shapes[key(b)] for b in many]

        Z = self.table([t["ids"] for t in big.values()], shapes=False) if big else None
        size = np.array([np.median(t["size"]) for t in big.values()])
        keys, n0 = list(big), len(self.shapes)
        self.busy = [0, len(keys)]
        with ThreadPoolExecutor(max(1, min(6, (os.cpu_count() or 2) - 1))) as hands:
            for n, k in enumerate(keys):
                t = big[k]
                if stop():
                    self.save()
                    return False
                if t["ids"][0] not in self.usual:
                    v = np.array(over(k, [o for o in pool if o != k and not tracks[o]["caps"] & t["caps"]][:OTHERS]))
                    self.usual[t["ids"][0]] = (float(v.mean()), max(0.01, float(v.std())))
                row = Z[n] - 0.4 * np.minimum(4, abs(size - size[n]))
                likely = [m for m in np.argsort(-np.nan_to_num(row, nan=-9)) if m != n and row[m] > FAR and big[keys[m]]["season"] == t["season"] and not big[keys[m]]["caps"] & t["caps"]]
                over(k, [keys[m] for m in likely[:NEAREST]])
                self.busy[0] += 1
                if n % 50 == 49:
                    self.save()  # the longest part of a first run: closing the app costs a minute at most
        if len(self.shapes) != n0:
            with self.gate:
                self.known, self.turn = {}, self.turn + 1
            self.save()
        return True

    def shape(self, one, two):
        """How much better these two racks lie over each other than racks usually do. 0 when that was never compared."""
        a, b = (one[0], two[0]) if one and two else (0, 0)
        v = self.shapes.get((min(a, b), max(a, b)))
        if v is None or a not in self.usual or b not in self.usual:
            return 0.0
        (ma, sa), (mb, sb) = self.usual[a], self.usual[b]
        return ((v - ma) / sa + (v - mb) / sb) / 2

    def spots(self, ids):
        return tuple(n for n in (self.at.get(i) for i in ids) if n is not None)[:FACE]

    def crowd(self, a):
        """How alike this deer looks to everybody, on average, and how much that varies."""
        if a not in self.seen:
            m = np.where(self.pad < 0, -9, self.M[list(a)][:, self.pad].astype(np.float32))  # photos, visits, their photos
            s = three(m.transpose(1, 0, 2).reshape(len(self.pad), -1))
            s = s[~np.isin(self.pad, a).any(1)]
            self.seen[a] = (float(s.mean()), max(1e-3, float(s.std()))) if len(s) >= PEOPLE else None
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
                self.known[a, b] = self.known[b, a] = ((s - ca[0]) / ca[1] + (s - cb[0]) / cb[1]) / 2 + SHAPE * self.shape(one, two) if ca and cb else None
            return self.known[a, b]

    def table(self, many, shapes=True):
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
            Z = ((Z - mean) / sd + (Z.T - mean).T / sd[:, None]) / 2
            if shapes and self.shapes:
                first = {ids[0]: n for n, ids in enumerate(many) if ids}
                for a, b in self.shapes:
                    if a in first and b in first:
                        i, j, extra = first[a], first[b], SHAPE * self.shape((a,), (b,))
                        Z[i, j] += extra
                        Z[j, i] += extra
        return Z


def teaching(con, tracks):
    """What is known for certain: photos of one deer in one visit, and everything a person has confirmed or ruled out."""
    keys = [k for k, t in tracks.items() if len(t["ids"]) > 1 and len(t["caps"]) > 1]
    sets, same, apart = [tracks[k]["ids"] for k in keys], {}, {}
    at, by = {k: n for n, k in enumerate(keys)}, {}
    for r in rows(con, """SELECT DISTINCT an.track_id t, d.buck_id b FROM detections d JOIN animals an ON an.capture_id=d.capture_id AND ABS(an.x-d.x)<0.02 AND ABS(an.y-d.y)<0.02
                          WHERE d.state='confirmed' AND an.track_id IS NOT NULL"""):
        if r["t"] in tracks:
            by.setdefault((r["b"], tracks[r["t"]]["season"]), set()).add(r["t"])
    for who, mine in by.items():  # a buck confirmed in several visits of one season teaches more than any single visit can
        for t in mine & at.keys():
            same[at[t]] = who
        if len(mine) > 1:
            same[len(sets)] = who
            sets.append([i for t in sorted(mine) for i in tracks[t]["ids"][:4]])
    seen = {}
    for k in keys:
        for c in tracks[k]["caps"]:
            seen.setdefault(c, set()).add(k)
    pairs = {(a, b) for g in seen.values() for a in g for b in g if a != b}
    said = [(r["track_id"], r["other_id"]) for r in rows(con, "SELECT track_id, other_id FROM apart")]
    for r in rows(con, "SELECT v.track_id, v.buck_id FROM verdicts v WHERE v.same=0"):
        said += [(r["track_id"], t) for (b, _), mine in by.items() if b == r["buck_id"] for t in mine]
    for a, b in pairs | set(said) | {(b, a) for a, b in said}:
        if a in at and b in at:
            apart.setdefault(at[a], set()).add(at[b])
    return sets, same, apart, sum(map(len, by.values())) + len(said)


def three(m):
    """The three best agreements, averaged. Missing photos (-9) don't count."""
    top = -np.sort(-m, axis=1)[:, :3]
    good = top > -5
    return (top * good).sum(1) / np.maximum(1, good.sum(1))


def wider(a, W, H):
    """Where the antler picture sits in the photo: left, top and side in dots."""
    n = a["hw"] * W
    return a["hx"] * W - n * (WIDER - 1) / 2, a["hy"] * H - n * (WIDER - 1) / 2 - UP * n, n * WIDER


def pieces(weights, patches):
    """The antler pieces of one picture, ready to keep."""
    best = np.argsort(-weights.judge("loc", patches)[:, 0], kind="stable")[:PIECES]
    v = (patches[best] - weights.w["detail_mean"]) @ weights.w["detail_V"]
    return v.astype(np.float16).tobytes() + best.astype(np.uint8).tobytes()


def look(engine, im, a):
    """One closer look at a pair of antlers: the pieces, and the traced lines."""
    view = vision.square(im.convert("L"), *wider(a, *im.size))
    patches = engine.describe(view)[1]
    return pieces(engine, patches), rack.lines(view, engine.judge("loc", patches).reshape(vision.GRID, vision.GRID))


def unpack(blob):
    """Unit pieces with their place in the head added, so one multiplication compares both. The last number is a correction."""
    v = np.frombuffer(blob[:-PIECES], np.float16).reshape(PIECES, -1).astype(np.float32)
    at = np.frombuffer(blob[-PIECES:], np.uint8).astype(np.float32)
    at = np.stack([at // vision.GRID, at % vision.GRID], 1)
    at -= at.mean(0)
    v = v / (np.linalg.norm(v, axis=1, keepdims=True) + 1e-6)
    return np.hstack([v, at * (2 * SHIFT) ** 0.5, SHIFT * (at ** 2).sum(1, keepdims=True)])


def ready_made(many, W=None):
    """Pieces of many photos, seen through what was learned."""
    X = np.stack(many) if many else np.zeros((0, PIECES, 67), np.float32)
    if W is None or not len(X):
        return X
    v = X[:, :, :-3] @ W
    return np.concatenate([v / (np.linalg.norm(v, axis=2, keepdims=True) + 1e-6), X[:, :, -3:]], 2).astype(np.float32)


def compare(one, many):
    """One head against many. The better half of the pieces on each side decide, so a hidden antler doesn't count against him."""
    s = one[:, :-1] @ many[:, :, :-1].reshape(-1, many.shape[2] - 1).T - one[:, -1:] - many[:, :, -1].reshape(1, -1)
    s = s.reshape(PIECES, len(many), PIECES)
    half = PIECES // 2
    return (np.partition(s.max(2), half, axis=0)[half:].mean(0) + np.partition(s.max(0), half, axis=1)[:, half:].mean(1)) / 2


def waiting(con, weights):
    return "detail_V" in weights.w and con.execute(f"SELECT 1 {WAITING} AND an.wide IS NULL LIMIT 1").fetchone() is not None


def ready(weights, con):
    """(finished, share done) for the photos that still need a closer look, or comparing."""
    left, all_ = con.execute(f"SELECT SUM(an.wide IS NULL), COUNT(*) {WAITING}").fetchone()
    busy = weights.like.busy
    if left:
        return False, 0.6 * (1 - left / all_)
    return bool(weights.like.pad is not None and not busy), 0.6 + 0.4 * busy[0] / max(1, busy[1]) if busy else 1


WAITING = "FROM animals an JOIN tracks t ON t.id=an.track_id WHERE t.tier='buck' AND t.status<>'not_buck'"


def rules(con):
    """What a person said no to: (visit, buck) and (visit, visit)."""
    apart = {(r["track_id"], r["other_id"]) for r in rows(con, "SELECT track_id, other_id FROM apart")}
    return {(v["track_id"], v["buck_id"]) for v in rows(con, "SELECT track_id, buck_id FROM verdicts WHERE same=0")}, apart


def propose(con, weights, judge, store, working=False):
    """What the app could not settle by itself: visits that may be more of a buck, or may be one buck not seen before."""
    from . import identity
    empty = {"groups": [], "years": [], "small": [], "single": []}
    if not weights or "detail_V" not in weights.w:
        return {"ready": True, "share": 1, **empty}
    done, share = ready(weights, con)
    done = done or not working  # sorting is paused or stopped: go by what there is
    if not done or weights.like.pad is None or not len(weights.like.pad):
        return {"ready": done, "share": round(share, 3), **empty}
    refs, learned = judge.quick(con, weights, store)
    m, by = month(con), {}
    for a in rows(con, """SELECT an.*, c.ts FROM animals an JOIN captures c ON c.id=an.capture_id JOIN tracks t ON t.id=an.track_id
                          WHERE t.tier='buck' AND t.status='open' AND t.skipped_at IS NULL AND c.ts IS NOT NULL AND an.look IS NOT NULL"""):
        by.setdefault(a["track_id"], []).append({**a, "season": season_of(a["ts"], m)})
    named = set()
    caps = list({a["capture_id"] for v in by.values() for a in v})
    for i in range(0, len(caps), 500):
        named |= {k for k, d in deer_tags(con, caps[i:i + 500]).items() if d["buck_id"]}
    nodes = [{"track": t, "buck": 0, **identity.gather(weights, v)} for t, v in by.items() if not any(a["id"] in named for a in v)]
    small = [n["track"] for n in nodes if n["size"] <= LARGE]  # too little antler to tell one from another
    nodes = [n for n in nodes if n["size"] > LARGE] + [{"track": 0, "buck": b, **v} for b, visits in refs.items() for v in visits.values()]
    his = {t["id"]: t["buck_id"] for t in rows(con, "SELECT id, buck_id FROM tracks WHERE buck_id IS NOT NULL")}
    no, apart = rules(con)
    no |= {(a, his[b]) for a, b in apart | {(b, a) for a, b in apart} if b in his}  # apart from a visit since named is apart from that buck
    out, used = [], set()
    for season in {n["season"] for n in nodes}:
        for g in gather_up(weights.like, [n for n in nodes if n["season"] == season], learned["coef"], no, apart):
            new = [n for n in g["nodes"] if n["track"]]
            if len(new) >= (1 if g["buck"] else 2):
                tracks = [n["track"] for n in sorted(new, key=lambda n: n["ts"])]
                used |= set(tracks)
                out.append({"buck": g["buck"], "season": season, "tracks": tracks, "sure": round(g["score"], 2), "near": g["near"], "photos": sum(len(n["caps"]) for n in new)})
    out += alike(con, weights.like, refs, learned["coef"], apart)
    out.sort(key=lambda g: (-g["photos"] * worth(g["sure"]), -g["sure"]))  # the answers that move the most photos, and that the app knows least about, first
    return {"ready": True, "share": 1, "groups": out, "years": years(con, weights.like, refs, learned["coef"], apart), "small": small, "single": [n["track"] for n in sorted(nodes, key=lambda n: n["ts"]) if n["track"] and n["track"] not in used]}


def alike(con, like, refs, coef, apart):
    """Two profiles that may be one buck, when at least one of them was made by the app."""
    made = {r["id"] for r in rows(con, "SELECT id FROM bucks b WHERE origin='ai' AND status='active' AND NOT EXISTS (SELECT 1 FROM detections d WHERE d.buck_id=b.id AND d.source NOT LIKE 'ai%')")}
    flat = [(b, v) for b, visits in refs.items() for v in visits.values()]
    if not made or len(refs) < 2:
        return []
    size = np.array([v["size"] for _, v in flat])
    Z = coef[0] * like.table([v["ids"] for _, v in flat]) + coef[1] * np.minimum(4, abs(size[:, None] - size)) + coef[3]
    his, out = {}, []
    for r in rows(con, """SELECT DISTINCT an.track_id t, d.buck_id b FROM detections d JOIN animals an ON an.capture_id=d.capture_id AND ABS(an.x-d.x)<0.02 AND ABS(an.y-d.y)<0.02 WHERE d.buck_id IS NOT NULL"""):
        his[r["t"]] = r["b"]
    split = {frozenset((his.get(a), his.get(b))) for a, b in apart}
    for a in sorted(refs):
        for b in sorted(refs):
            if a >= b or not {a, b} & made or frozenset((a, b)) in split:
                continue
            for s in {v["season"] for v in refs[a].values()} & {v["season"] for v in refs[b].values()}:
                one, two = ([n for n, (k, v) in enumerate(flat) if k == who and v["season"] == s] for who in (a, b))
                if {c for n in one for c in flat[n][1]["caps"]} & {c for n in two for c in flat[n][1]["caps"]}:
                    continue
                near = float(Z[np.ix_(one, two)].mean())
                if near >= SIMILAR:
                    keep, gone = (a, b) if a not in made or (b in made and len(refs[a]) >= len(refs[b])) else (b, a)
                    out.append({"buck": keep, "same": gone, "season": s, "tracks": [], "sure": round(near, 2), "near": [], "photos": min(sum(len(flat[n][1]["caps"]) for n in side) for side in (one, two))})
    return out


def years(con, like, refs, coef, apart):
    """Profiles from different seasons that might be one buck growing up. Antlers change every year, so these are only ever questions.

    Each buck is offered at most one earlier profile: the one that looks most like him, and only when that is more than any two deer do.
    """
    his = {r["t"]: r["b"] for r in rows(con, """SELECT DISTINCT an.track_id t, d.buck_id b FROM detections d JOIN animals an ON an.capture_id=d.capture_id AND ABS(an.x-d.x)<0.02 AND ABS(an.y-d.y)<0.02
                                                WHERE d.buck_id IS NOT NULL AND an.track_id IS NOT NULL""")}
    split = {frozenset((his.get(a), his.get(b))) for a, b in apart}
    flat = [(b, v) for b, visits in refs.items() for v in visits.values()]
    seasons = {b: {v["season"] for v in visits.values()} for b, visits in refs.items()}
    if len({s for v in seasons.values() for s in v}) < 2:
        return []
    Z, out = coef[0] * like.table([v["ids"] for _, v in flat]), []  # size is left out: it is what changes most
    for b in seasons:
        best = None
        for a in seasons:
            if a != b and max(seasons[a]) < min(seasons[b]) and frozenset((a, b)) not in split:
                near = float(Z[np.ix_([n for n, (k, _) in enumerate(flat) if k == a], [n for n, (k, _) in enumerate(flat) if k == b])].mean())
                if near > 0 and (not best or near > best[0]):
                    best = near, a
        if best:
            out.append({"buck": best[1], "same": b, "sure": round(best[0], 2)})
    return sorted(out, key=lambda g: -g["sure"])


def worth(sure):
    """How much there is to learn from an answer: most when it could go either way."""
    p = 1 / (1 + np.exp(-sure))
    return float(4 * p * (1 - p)) + 0.05


def gather_up(like, nodes, coef, no, apart=(), bar=SIMILAR, strict=False):
    """Join the most alike first, for as long as whole groups agree on average. Deer in one photo, and ruled-out pairs, never join.

    `strict` is for filing without asking: a new visit must agree with a known buck's visits on average, not only with the better half.
    """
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
    for i, b in enumerate(known):
        part = -np.sort(-Z[np.ix_(alone, groups[i]["nodes"])], axis=1)  # a known buck has photos from every side
        n = part.shape[1] if strict else (part.shape[1] + 1) // 2
        S[free, i] = S[i, free] = part[:, :n].mean(1) if len(free) else 0
        if strict:
            W[i] = part.shape[1]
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
    """Take a closer look at the antlers of one more buck photo. Returns how many were done, so it can stop and carry on at any time."""
    from . import imaging
    from .scan import BEST_FILE
    if "detail_V" not in engine.w:
        return 0
    job = rows(con, f"SELECT an.*, c.id cap, {BEST_FILE} asset FROM animals an JOIN captures c ON c.id=an.capture_id JOIN tracks t ON t.id=an.track_id "
                    "WHERE t.tier='buck' AND t.status<>'not_buck' AND an.wide IS NULL ORDER BY an.quality DESC LIMIT ?", limit)
    for a in job:
        data = lines = b""
        try:
            file = con.execute("SELECT rel_path FROM assets WHERE id=?", (a["asset"],)).fetchone()[0]
            im = imaging.load((root / file).read_bytes(), tolerant=True)[0]
            data, lines = look(engine, im, a)
        except Exception:  # noqa: BLE001 - one bad file must never stop the rest
            logging.getLogger(__name__).exception("Could not look closer at photo %s", a["cap"])
        con.execute("UPDATE animals SET wide=?, lines=? WHERE id=?", (data, lines, a["id"]))
    return len(job)
