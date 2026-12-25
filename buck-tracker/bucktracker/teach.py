"""Learning what tells this property's bucks apart, from facts rather than from the app's own guesses.

Photos of one deer taken within one visit are certainly the same deer, seen from different sides and in different light. Two deer
in one photo are certainly two deer. Add every match and every "not him" a person has given, and that is enough to learn which
parts of an antler picture matter and which only reflect the angle, the light or the feeder. Matches the app made by itself are
never used here, however sure it was.
"""
from .vision import np

GROUP, STEPS, RATE, HOLD = 24, 250, 2e-3, 0.1  # deer looked at together, rounds, step size, and how strongly to stay near the starting point
FEWEST = 12  # deer needed before there is anything to learn


def lesson(X, at, sets, same, apart, seed=0, steps=STEPS, stop=lambda: False):
    """One pass. X: pieces of every photo (photos, pieces, numbers). at: their places in the head. sets: photos of one deer, one list each.
    same[i]: a name for the deer in set i when a person confirmed it, so two sets of one buck are never held up as different deer."""
    rng = np.random.default_rng(seed)
    k, d = X.shape[1:]
    W, m, v = np.eye(d, dtype=np.float32), np.zeros((d, d), np.float32), np.zeros((d, d), np.float32)
    warm = np.float32(18.0)
    half = k // 4
    for step in range(steps):
        if stop():
            return None
        pick = [int(i) for i in rng.choice(len(sets), min(GROUP, len(sets)), replace=False)]
        for n, i in enumerate(pick[:len(pick) // 3]):  # known rivals make the best teachers
            if apart.get(i):
                rival = int(rng.choice(sorted(apart[i])))
                if rival not in pick:
                    pick[-1 - n] = rival
        two = [rng.choice(sets[i], 2, replace=False) for i in pick]
        A, B = np.array([t[0] for t in two]), np.array([t[1] for t in two])
        n = len(pick)
        a, b = X[A] @ W, X[B] @ W
        la, lb = np.linalg.norm(a, axis=-1, keepdims=True) + 1e-6, np.linalg.norm(b, axis=-1, keepdims=True) + 1e-6
        a, b = a / la, b / lb
        s = (a.reshape(-1, d) @ b.reshape(-1, d).T).reshape(n, k, n, k).transpose(0, 2, 1, 3) - 0.006 * ((at[A][:, None, :, None] - at[B][None, :, None]) ** 2).sum(-1)
        s = np.where(rng.random((n, 1, k, 1)) > 0.4, s, -9)  # hide pieces at random: a pole or a branch often does
        s = np.where(rng.random((1, n, 1, k)) > 0.4, s, -9)
        use = np.zeros_like(s)
        near, back = s.argmax(3), s.argmax(2)
        i, j = np.ogrid[:n, :n]
        top = np.argpartition(-s.max(3), half, axis=2)[:, :, :half]
        low = np.argpartition(-s.max(2), half, axis=2)[:, :, :half]
        i, j = i[..., None], j[..., None]
        np.add.at(use, (i, j, top, near[i, j, top]), 0.5 / half)
        np.add.at(use, (i, j, back[i, j, low], low), 0.5 / half)
        L = warm * (use * s).sum((2, 3))
        names = [same.get(p) for p in pick]
        L[np.array([[x != y and names[x] is not None and names[x] == names[y] for y in range(n)] for x in range(n)])] = -1e4
        goal = np.full((n, n), 0.1 / n) + 0.9 * np.eye(n)
        rows_, cols = soft(L, 1), soft(L, 0)
        g = warm * ((rows_ - goal) + (cols - goal)) / (2 * n)
        g = np.where(L < -1e3, 0, g)
        pull = g[:, :, None, None] * use
        ga = np.einsum("ijkl,jld->ikd", pull, b, optimize=True)
        gb = np.einsum("ijkl,ikd->jld", pull, a, optimize=True)
        ga, gb = (ga - (ga * a).sum(-1, keepdims=True) * a) / la, (gb - (gb * b).sum(-1, keepdims=True) * b) / lb
        G = X[A].reshape(-1, d).T @ ga.reshape(-1, d) + X[B].reshape(-1, d).T @ gb.reshape(-1, d) + 2 * HOLD * (W - np.eye(d, dtype=np.float32))
        m, v = 0.9 * m + 0.1 * G, 0.999 * v + 0.001 * G * G
        rate = RATE * 0.5 * (1 + np.cos(np.pi * step / steps))
        W = W - rate * (m / (1 - 0.9 ** (step + 1))) / (np.sqrt(v / (1 - 0.999 ** (step + 1))) + 1e-8)
    return W.astype(np.float32)


def soft(L, axis):
    e = np.exp(L - L.max(axis, keepdims=True))
    return e / e.sum(axis, keepdims=True)
