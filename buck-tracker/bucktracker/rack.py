"""The antler fingerprint: the lines of beams and tines that can actually be seen in a photo.

Bright, thin lines around the antlers are kept as short strokes, each with a place, a direction and a strength. Two racks are
compared by laying one set of strokes over the other, allowing for angle, distance and tilt, and asking how much of each lands on the
other. That covers beam curve, number, length, spacing and direction of tines, brow tines and odd points all at once, and only
where both photos show them. Nothing is ever filled in: what the camera missed simply isn't there.
"""
import functools
import itertools

from .vision import np

SIDE, BINS, STROKES, EDGE = 96, 8, 140, 24  # working size, directions, strokes kept, margin around a laid-out rack
FULL = SIDE + 2 * EDGE
FAINT = 0.12  # strokes weaker than this, against the strongest, are ignored
FEW = 60  # strokes used to find roughly how two racks line up


def waves(side):
    f = np.fft.fftfreq(side) * 2 * np.pi
    return f[:, None], np.fft.rfftfreq(side)[None] * 2 * np.pi


def lines(picture, antlers):
    """Strokes in a head picture. `antlers` says how antler-like each of 16 x 16 pieces of it is. Returns compact bytes."""
    from PIL import Image
    a = np.pad(np.asarray(picture.resize((SIDE, SIDE), Image.Resampling.BICUBIC), np.float32) / 255, 16, mode="reflect")
    fy, fx = waves(len(a))
    A, best, angle = np.fft.rfft2(a), np.zeros((SIDE, SIDE)), np.zeros((SIDE, SIDE))
    for s in (1.2, 1.8, 2.6):  # thin tines to thick beams
        g = -A * np.exp(-s * s * (fx ** 2 + fy ** 2) / 2) * s * s
        xx, yy, xy = (np.fft.irfft2(g * k, a.shape)[16:-16, 16:-16] for k in (fx * fx, fy * fy, fx * fy))
        bend = -((xx + yy) / 2 - np.sqrt(((xx - yy) / 2) ** 2 + xy ** 2))
        more = bend > best
        best[more], angle[more] = bend[more], (0.5 * np.arctan2(2 * xy, xx - yy) + np.pi / 2)[more]
    y, x = np.mgrid[:SIDE, :SIDE]
    across = np.cos(angle - np.pi / 2), np.sin(angle - np.pi / 2)
    keep = np.ones_like(best, bool)
    for d in (-1, 1):  # keep the ridge of each line, one stroke wide
        keep &= best >= between(best, y + d * across[1], x + d * across[0])
    h = np.asarray(Image.fromarray(np.asarray(antlers, np.float32)).resize((SIDE, SIDE), Image.Resampling.BICUBIC))
    strength = np.where(keep, best / (1 + np.exp(np.clip(np.quantile(h, 0.8) - h, -30, 30))), 0)
    order = np.argsort(-strength.ravel(), kind="stable")[:STROKES]
    yy, xx = np.unravel_index(order, strength.shape)
    turn = np.round((angle[yy, xx] % np.pi) / np.pi * 256).astype(int) % 256
    power = np.round(np.sqrt(strength[yy, xx] / max(1e-6, float(np.sort(strength[yy, xx])[-10:].mean()))).clip(0, 1) * 255)
    return np.stack([xx, yy, turn, power]).astype(np.uint8).tobytes()


def between(m, y, x):
    """Values between the dots of a picture."""
    y, x = np.clip(y, 0, len(m) - 1.001), np.clip(x, 0, m.shape[1] - 1.001)
    j, i = y.astype(int), x.astype(int)
    v, u = y - j, x - i
    return (m[j, i] * (1 - u) + m[j, i + 1] * u) * (1 - v) + (m[j + 1, i] * (1 - u) + m[j + 1, i + 1] * u) * v


def shapes(sizes, tilts, turns):
    out = []
    for s, q, r in itertools.product(sizes, tilts, turns):
        c, n = np.cos(r), np.sin(r)
        out.append(np.array([[c, -n], [n, c]]) @ np.diag([s * q, s / q]))
    return np.array(out, np.float32)


ROUGH, STEP = shapes((0.85, 1, 1.18), (0.85, 1, 1.18), (-0.26, 0, 0.26)), np.array(list(itertools.product(range(-12, 13, 4), repeat=2)), np.float32)
FINE, NUDGE = shapes((0.92, 1, 1.08), (0.93, 1, 1.07), (-0.12, 0, 0.12)), np.array(list(itertools.product((-2, 0, 2), repeat=2)), np.float32)


class Rack:
    """One photo's strokes, laid out ready to compare."""

    def __init__(self, blob):
        x, y, turn, power = np.frombuffer(blob, np.uint8).reshape(4, -1).astype(np.float32)
        keep = power / 255 > FAINT ** 0.5
        if keep.sum() < 8:
            keep = np.arange(len(x)) < 8
        p, self.turn, w = np.stack([x, y], 1)[keep], turn[keep] / 256 * np.pi, power[keep] / 255 + 1e-3
        self.w = w / w.sum()
        self.p = p - (p * self.w[:, None]).sum(0)  # measured from the middle of the rack
        at = np.clip(np.round(self.p) + FULL // 2, 0, FULL - 1).astype(int)
        m, b = np.zeros((BINS, FULL, FULL), np.float32), turn[keep] / 256 * BINS
        for d in (0, 1):
            np.maximum.at(m, ((np.floor(b).astype(int) + d) % BINS, at[:, 1], at[:, 0]), 1 - abs(b - np.floor(b) - d))
        fy, fx = waves(FULL)
        m = np.fft.irfft2(np.fft.rfft2(m) * np.exp(-1.6 ** 2 * (fx ** 2 + fy ** 2) / 2), (FULL, FULL)) * (2 * np.pi * 1.6 ** 2 / 2.5)
        self.map = np.minimum(1, m + 0.5 * (np.roll(m, 1, 0) + np.roll(m, -1, 0))).astype(np.float32).ravel()
        few = np.argsort(-self.w, kind="stable")[:FEW]
        self.few, self.top = self.w[few] / self.w[few].sum(), few

    @functools.cached_property
    def spots(self):
        return spots(self.p[self.top], self.turn[self.top], ROUGH, np.broadcast_to(STEP, (len(ROUGH), *STEP.shape)))


def spots(p, turn, shape, move):
    """Where strokes land on another rack's map, for each shape and move: (shapes, moves, strokes)."""
    xy = (p @ shape.transpose(0, 2, 1))[:, None] + move[:, :, None]
    d = shape @ np.stack([np.cos(turn), np.sin(turn)]).astype(np.float32)
    b = np.round((np.arctan2(d[:, 1], d[:, 0]) % np.pi) / np.pi * BINS).astype(np.int32) % BINS
    xy = np.clip(np.round(xy) + FULL // 2, 0, FULL - 1).astype(np.int32)
    return (b[:, None] * FULL + xy[..., 1]) * FULL + xy[..., 0]


def rough(a, b):
    """Roughly how well two racks lie over each other, and at which shape and move."""
    v = np.take(b.map, a.spots) @ a.few  # take lets other threads work meanwhile
    n = int(v.argmax())
    return float(v.flat[n]), n


def overlay(a, b):
    """0 to 1: how well two racks lie over each other, both ways, at the best angle found."""
    return best_of([a], [b], 1)


def best_of(one, two, tries=6):
    """The best fit between any photo of one deer and any photo of another. Only the pairs that fit best at a first rough look are worked out."""
    first = []
    for p in one:
        for q in two:
            a, b = (q, p) if len(p.p) < len(q.p) else (p, q)  # the fuller rack is laid over the sparser one, so the answer never depends on the order
            first.append((*rough(a, b), a, b))
    return max((fit(a, b, n) for _, n, a, b in sorted(first, key=lambda f: -f[0])[:tries]), default=0.0)


def fit(a, b, n):
    i, j = np.unravel_index(n, (len(ROUGH), len(STEP)))
    shape, move = FINE @ ROUGH[i], np.broadcast_to(STEP[j] + NUDGE, (len(FINE), *NUDGE.shape))
    back = np.linalg.inv(shape).astype(np.float32)
    there = np.take(b.map, spots(a.p, a.turn, shape, move)) @ a.w
    here = np.take(a.map, spots(b.p, b.turn, back, -(move @ back.transpose(0, 2, 1)))) @ b.w
    return float(np.sqrt(np.maximum(there * here, 0)).max())
