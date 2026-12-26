"""Enhanced recognition: optional, off until the owner switches it on and gives an API key.

The app still finds the deer, groups the visits and shortlists who each buck could be. For the shortlisted questions only, small
antler close-ups are sent to Claude, which compares them. Every answer is kept, so no question is ever paid for twice.

A buck's profile is checked as a whole, not one look-alike at a time: a group of visits is audited together, each visit is then
checked against many photographs of the buck, and a visit added later is audited again beside his anchor visits. Two profiles are
joined only when a many-photo comparison and an audit of the combined profile both agree. What people have said always wins:
confirmed visits are the reference photographs, and a buck somebody ruled out is never offered again.

Whatever is not settled stays unsettled. A season is decided here only once all of its questions are answered; until then, and
whenever there is no key, no connection or no budget left, the app's own matching is used exactly as before.
"""
import base64
import hashlib
import io
import json
import os
import threading
from collections import Counter, defaultdict
from datetime import datetime

from PIL import Image, ImageDraw

from . import imaging, likeness, vision
from .db import UserError, insert, now, one, rows, setting

np = vision.np
MODEL, PROMPT = "claude-fable-5-2", 1
PRICES = {"claude-fable-5-2": (8.0, 40.0), "claude-opus-5-6": (4.0, 20.0), "claude-opus-5-5": (4.0, 20.0), "claude-opus-4-8": (5.0, 25.0)}  # dollars per million tokens in, out
TYPICAL = 0.06  # dollars for one comparison, used for estimates until this computer has prices of its own
SHEET, SIDE, SMALLEST = 6, 204, 48  # photographs per visit, their size on the sheet, and the smallest antler picture worth sending
SHORTLIST = 4  # nearest visits of the same season each visit is compared with
JOIN, DOUBT = 60, 50  # "same" at this level may join two visits; no judged pair between two groups may fall below the second
FILE, REVIEW = 65, 45  # a visit is filed at this level against the buck's reference photographs; below the second it is left alone
ROWS = 8  # visits on one audit sheet
MERGE, MERGE_AUDIT = 75, 70  # joining two profiles needs both
KEY_FILE = "enhanced.key"  # beside the data, never inside the database or a backup

RULES = """Decide from antler evidence only: points per side, tine lengths and order, main-beam curve, spread relative to the ears, forked, bent, broken or extra points, asymmetry, mass.
Ignore background, feeder, brightness and time. A different viewing angle is not a difference. Say cannot_tell when the photographs do not show enough."""
TEXT = {
    "pair": f"""Each row is a set of small trail-camera close-ups. Row "Visit 1" is one whitetail buck during one visit to a feeder; "Visit 2" is a buck during another visit in the same season (antlers do not change within a season). Are they the same animal?
{RULES} Reason across the photographs in a row.""",
    "profile": f"""Rows labelled "Reference" are photographs already grouped as one whitetail buck this season. The row "Visit" is one more visit. Is the visit the reference buck?
{RULES} If the reference rows themselves look like more than one buck, say so in "conflicting" and lower p_same.""",
    "merge": f"""Rows "Buck 1" are photographs grouped as one whitetail buck this season; rows "Buck 2" are another profile from the same season (antlers do not change within a season). Are the two profiles the same animal?
{RULES} Merging two different bucks is worse than leaving one buck in two profiles.""",
    "audit": f"""Each row (A, B, C ...) is one visit by a whitetail buck to a feeder. The rows have been grouped as ONE buck in one season (antlers do not change within a season). Audit that grouping.
{RULES}
Give every row a number: rows showing the same buck share a number, starting at 1; a row that shows a clearly different buck gets a new number; a row that does not show enough antler to judge gets 0. Do not split rows apart on weak evidence, and do not keep a row in on weak evidence: use 0.""",
}
VERDICT = {"type": "object", "additionalProperties": False, "required": ["supporting", "conflicting", "verdict", "p_same"],
           "properties": {"supporting": {"type": "string", "description": "at most 25 words"}, "conflicting": {"type": "string", "description": "at most 25 words"},
                          "verdict": {"type": "string", "enum": ["same", "different", "cannot_tell"]}, "p_same": {"type": "integer", "description": "0 to 100"}}}
AUDIT = {"type": "object", "additionalProperties": False, "required": ["rows", "conflict", "p_one"],
         "properties": {"rows": {"type": "array", "description": "one number per row, in order A, B, C ...", "items": {"type": "integer"}},
                        "conflict": {"type": "string", "description": "what differs between the numbers, at most 25 words, or empty"},
                        "p_one": {"type": "integer", "description": "0 to 100: how likely all rows not marked 0 are one buck"}}}


class Stop(Exception):
    """Why comparing stopped for now. The app's own matching carries on."""


# ---------- what has been answered ----------

def key(kind, left, right):
    """The same photographs and the same question always make the same key, whichever side they are on."""
    sides = [",".join(map(str, sorted(left))), ",".join(map(str, sorted(right)))]
    return hashlib.sha1(json.dumps([kind, sides if kind == "profile" else sorted(sides), MODEL, PROMPT]).encode()).hexdigest()[:24]


class Book:
    """Every answer so far, and the questions a decision turned out to need."""

    def __init__(self, con):
        self.known = {r["key"]: r for r in rows(con, "SELECT key, verdict, p_same, detail, supporting, conflicting FROM comparisons")}
        self.missing = {}

    def ask(self, kind, left, right, sheet):
        k = key(kind, left, right)
        if k in self.known:
            return self.known[k]
        self.missing[k] = {"key": k, "kind": kind, "left": list(left), "right": list(right), "rows": sheet}
        return None


# ---------- deciding ----------

def decide(nodes, like, no, apart, book, photos, scores, vouched):
    """({visit: buck}, groups nobody has named, seasons fully answered, what happened in each season)."""
    filed, fresh, complete, seasons = {}, [], set(), {}
    for season in sorted({n["season"] for n in nodes}):
        here = [n for n in nodes if n["season"] == season and photos.get(n["track"]) and (n["buck"] or n["free"] or n["guess"])]
        before = len(book.missing)
        if not any(not n["buck"] for n in here):  # nothing here it could look at (photo files missing, or too small): the app's own matching decides
            continue
        result = one_season(here, like, no, apart, book, photos, scores, vouched)
        if result is None:
            seasons[season] = {"waiting": len(book.missing) - before}
            continue
        complete.add(season)
        filed.update(result[0])
        fresh += result[1]
        seasons[season] = {"waiting": 0, **result[2]}
    return filed, fresh, complete, seasons


def one_season(here, like, no, apart, book, ph, scores, vouched):
    N = {n["track"]: n for n in here}
    order = sorted(N, key=lambda t: (N[t]["ts"], t))
    named = {t: N[t]["buck"] for t in order if N[t]["buck"]}
    Z = np.nan_to_num(scores(like, [N[t] for t in order]), nan=-9.0)
    at = {t: i for i, t in enumerate(order)}
    near = lambda a, b: float(Z[at[a], at[b]])
    split = {frozenset(p) for p in apart}

    def allowed(ga, gb):
        bucks = {named[x] for x in ga | gb if x in named}
        if len(bucks) > 1 or any(frozenset((x, y)) in split for x in ga for y in gb):
            return False
        return not bucks or not any((x, b) in no for b in bucks for x in ga | gb if x not in named)

    def best(visits, n):
        lists, out = [ph[t] for t in sorted(visits, key=lambda t: (t not in named, -len(ph[t]), t))], []
        for k in range(SHEET):
            for r in lists:
                if k < len(r) and len(out) < n:
                    out.append(r[k])
        return out

    two = lambda label, ids: [(label, ids[:SHEET])] + ([(label + " (more)", ids[SHEET:2 * SHEET])] if len(ids) > SHEET else [])
    waiting = lambda: None

    # 1. visit against visit, for the nearest few only
    pairs = set()
    for t in order:
        if t not in named:
            others = sorted((x for x in order if x != t and allowed({t}, {x})), key=lambda x: -near(t, x))[:SHORTLIST]
            pairs |= {tuple(sorted((t, x))) for x in others}
    V = {frozenset(p): book.ask("pair", ph[p[0]], ph[p[1]], [("Visit 1", ph[p[0]]), ("Visit 2", ph[p[1]])]) for p in sorted(pairs)}
    if any(v is None for v in V.values()):
        return waiting()

    # 2. first groups: what people said, then joins on "same"
    grp = {t: {t} for t in order}
    for b in set(named.values()):
        g = {t for t in named if named[t] == b}
        for t in g:
            grp[t] = g
    for p, r in sorted(V.items(), key=lambda x: (-x[1]["p_same"], sorted(x[0]))):
        if r["verdict"] != "same" or r["p_same"] < JOIN:
            continue
        a, b = tuple(p)
        ga, gb = grp[a], grp[b]
        if ga is gb or not allowed(ga, gb):
            continue
        cross = [V[frozenset((x, y))] for x in ga for y in gb if frozenset((x, y)) in V]
        if any(c["verdict"] == "different" or c["p_same"] < DOUBT for c in cross):
            continue
        g = ga | gb
        for t in g:
            grp[t] = g
    groups, seen = [], set()
    for t in order:
        if id(grp[t]) not in seen:
            seen.add(id(grp[t]))
            groups.append(set(grp[t]))

    # 3. audit every group of three or more as a whole; split off what conflicts
    def sheets(g):
        g = sorted(g, key=lambda t: at[t])
        if len(g) <= ROWS:
            return [g]
        middle = {t: sum(near(t, x) for x in g if x != t) for t in g}
        anchors = sorted(g, key=lambda t: (t not in named, -len(ph[t]), -middle[t], t))[:2]
        rest, k = [t for t in g if t not in anchors], ROWS - 2
        return [anchors + rest[i:i + k] for i in range(0, len(rest), k)]

    audit = lambda visits: book.ask("audit", [i for t in visits for i in ph[t]], visits, [(chr(65 + k), ph[t]) for k, t in enumerate(visits)])

    def numbers(visits, r):
        m = json.loads(r["detail"] or "[]")
        return {t: int(m[k]) if k < len(m) else 0 for k, t in enumerate(visits)}

    flag, done, todo, wait = {}, [], list(groups), False
    for depth in range(3):
        later = []
        for g in todo:
            if len(g) < 3:
                done.append(g)
                continue
            sh = sheets(g)
            res = [audit(v) for v in sh]
            if any(r is None for r in res):
                wait = True
                done.append(g)
                continue
            main, unclear, other, conflict = set(), set(), defaultdict(set), False
            for n, (visits, r) in enumerate(zip(sh, res)):
                m = numbers(visits, r)
                fixed = {m[t] for t in visits if t in named and m[t]}
                if len(sh) > 1:
                    conflict |= bool(m[visits[0]] and m[visits[1]] and m[visits[0]] != m[visits[1]])
                    ref = m[visits[0]] or m[visits[1]]
                else:
                    count = Counter(v for v in m.values() if v).most_common()
                    ref = count[0][0] if count else 0
                    conflict |= len(count) > 1 and count[0][1] == count[1][1] and not fixed
                if fixed:
                    ref = min(fixed)
                for t, v in m.items():
                    if t in named or (v and v == ref):
                        main.add(t)
                    elif not v or not ref:
                        unclear.add(t)
                    else:
                        other[n, v].add(t)
            unclear -= main
            if conflict:  # no clear majority: keep it together and file nothing
                flag.update({t: "conflict" for t in g})
                done.append(g)
                continue
            flag.update({t: "core" for t in main})
            flag.update({t: "unclear" for t in unclear})
            keep = main | unclear
            for part in other.values():
                part -= keep
                if part:
                    (later if len(part) >= 3 else done).append(part)
            (later if other and len(keep) >= 3 and depth < 2 else done).append(keep)
        todo = later
        if not todo:
            break
    if wait:
        return waiting()
    groups = [g for g in done + todo if g]

    # 4. two profiles become one only on many photographs each side and a clean audit of both together
    profile = lambda g: len(g) > 1 or any(t in named for t in g)
    multi, changed = [g for g in groups if profile(g)], True
    while changed:
        changed = False
        for i in range(len(multi)):
            for j in range(i + 1, len(multi)):
                ga, gb = multi[i], multi[j]
                if not ga or not gb or not allowed(ga, gb) or any(flag.get(t) == "conflict" for t in ga | gb):
                    continue
                linked = any(r["verdict"] == "same" and r["p_same"] >= JOIN for r in (V.get(frozenset((x, y))) for x in ga for y in gb) if r)
                if not linked and max(near(x, y) for x in ga for y in gb) < 1.5:
                    continue
                ca, cb = ([t for t in g if flag.get(t) != "unclear"] or sorted(g) for g in (ga, gb))
                ra, rb = best(ca, 2 * SHEET), best(cb, 2 * SHEET)
                r = book.ask("merge", ra, rb, two("Buck 1", ra) + two("Buck 2", rb))
                if r is None:
                    wait = True
                    continue
                if r["verdict"] != "same" or r["p_same"] < MERGE:
                    continue
                visits = sorted(ca, key=lambda t: (-len(ph[t]), t))[:ROWS // 2] + sorted(cb, key=lambda t: (-len(ph[t]), t))[:ROWS // 2]
                a = audit(visits)
                if a is None:
                    wait = True
                    continue
                m = numbers(visits, a)
                na, nb = {m[t] for t in visits if t in ga and m[t]}, {m[t] for t in visits if t in gb and m[t]}
                if len(na | nb) == 1 and na and nb and a["p_same"] >= MERGE_AUDIT:
                    ga |= gb
                    multi[j], changed = set(), True
    if wait:
        return waiting()
    multi = [g for g in multi if g]
    single = [next(iter(g)) for g in groups if not profile(g)]

    # 5. every visit against the audited core of its profile; lone visits against their two nearest profiles
    def check(g, t):
        others = [x for x in g if x != t]
        ref = best([x for x in others if flag.get(x) in ("core", None) or x in named] or others, 2 * SHEET)
        return book.ask("profile", ref, ph[t], two("Reference", ref) + [("Visit", ph[t])])

    answer = {}
    for n, g in enumerate(multi):
        for t in sorted(g):
            if t not in named:
                answer[t, n] = check(g, t)
    for t in single:
        cand = sorted(((max(near(t, x) for x in g), n) for n, g in enumerate(multi) if allowed({t}, g) and not any(flag.get(x) == "conflict" for x in g)
                       and not any(V.get(frozenset((t, x)), {"verdict": ""})["verdict"] == "different" for x in g)), reverse=True)[:2]
        for _, n in cand:
            answer[t, n] = check(multi[n], t)
    if any(v is None for v in answer.values()):
        return waiting()

    # 6. filing; then every lone visit about to be filed is audited beside the buck's anchor visits
    state = {}
    for n, g in enumerate(multi):
        for t in g:
            if t in named:
                state[t] = (n, "confirmed", 100.0)
                continue
            p, f = answer[t, n]["p_same"], flag.get(t)
            ok = p >= FILE and f != "conflict" and (f == "core" or len(g) == 2)
            state[t] = (n, "filed" if ok else "held" if p >= REVIEW else "apart", p)
    for t in single:
        mine = sorted(((r["p_same"], n) for (x, n), r in answer.items() if x == t), reverse=True)
        if mine and mine[0][0] >= REVIEW:
            state[t] = (mine[0][1], "filed" if mine[0][0] >= FILE + 5 else "held", mine[0][0])
    for n, g in enumerate(multi):
        new = [t for t in single if t in state and state[t][0] == n and state[t][1] == "filed"]
        base = sorted((t for t in g if state[t][1] in ("filed", "confirmed")), key=lambda t: (t not in named, -state[t][2], -len(ph[t]), t))[:2]
        if not new or not base:
            for t in new:
                state[t] = (n, "held", state[t][2])
            continue
        for i in range(0, len(new), ROWS - len(base)):
            visits = base + new[i:i + ROWS - len(base)]
            r = audit(visits)
            if r is None:
                wait = True
                continue
            m = numbers(visits, r)
            ref = m[base[0]] or m[base[-1]]
            for t in visits[len(base):]:
                if not ref or m[t] != ref:
                    state[t] = (n, "held", state[t][2])
    if wait:
        return waiting()

    filed, fresh = {}, []
    for n, g in enumerate(multi):
        buck = next((named[t] for t in sorted(g) if t in named), 0)
        solid = [N[t] for t in sorted(g) if t not in named and state[t][0] == n and state[t][1] == "filed"]
        solid += [N[t] for t in single if t in state and state[t][0] == n and state[t][1] == "filed"]
        if buck:
            filed.update({v["track"]: buck for v in solid if v["free"] and (v["track"], buck) not in no})
        elif any(v["guess"] for v in solid):  # names that came with the photos were never checked: used only where they agree
            b = vouched(solid)
            filed.update({v["track"]: b for v in solid if b and v["free"] and (v["track"], b) not in no})
            for v in solid:
                v["vouched"] = bool(b)
        elif len([v for v in solid if v["free"]]) > 1:
            fresh.append([v for v in solid if v["free"]])
    tally = Counter(s[1] for s in state.values())
    return filed, fresh, {"visits": len(order), "filed": tally["filed"], "held": tally["held"], "conflict": sum(1 for g in multi if any(flag.get(t) == "conflict" for t in g))}


# ---------- photographs ----------

BEST = """(SELECT a.rel_path || '|' || a.width FROM assets a JOIN captures v ON v.id=a.capture_id WHERE (v.id=an.capture_id OR v.version_of=an.capture_id)
          AND a.decode_status<>'unreadable' ORDER BY a.width DESC, a.id LIMIT 1)"""


def usable(con, nodes, root):
    """{visit: its clearest antler photographs}, leaving out any too small to show a shape or whose file isn't on this computer."""
    out = {}
    for n in nodes:
        ids = n["ids"][:SHEET + 2]
        found = {r["id"]: r for r in rows(con, f"SELECT an.id, an.hw, {BEST} best FROM animals an WHERE an.id IN ({','.join('?' * len(ids))})", *ids)}
        good = []
        for i in ids:
            a = found.get(i)
            if a and a["hw"] and a["best"]:
                rel, width = a["best"].rsplit("|", 1)
                if a["hw"] * likeness.WIDER * int(width) >= SMALLEST and (root / rel).exists():
                    good.append(i)
        out[n["track"]] = good[:SHEET]
    return out


def sheet(con, root, lines, seen=None):
    """One picture for one question: a labelled row of antler close-ups per entry. Only these close-ups are sent; no file names, places or times."""
    seen = {} if seen is None else seen
    cell = SIDE + 6
    page = Image.new("RGB", (SHEET * cell, len(lines) * (cell + 28)), "white")
    pen = ImageDraw.Draw(page)
    for r, (label, ids) in enumerate(lines):
        y = r * (cell + 28)
        pen.text((6, y + 4), label, fill=(0, 0, 0), font_size=20)
        for k, i in enumerate(ids[:SHEET]):
            if i not in seen:
                a = one(con, f"SELECT an.hx, an.hy, an.hw, {BEST} best FROM animals an WHERE an.id=?", i)
                im = imaging.load((root / a["best"].rsplit("|", 1)[0]).read_bytes(), tolerant=True)[0]
                seen[i] = vision.square(im.convert("L"), *likeness.wider(a, *im.size)).convert("RGB").resize((SIDE, SIDE), Image.Resampling.LANCZOS)
            page.paste(seen[i], (k * cell + 3, y + 26))
    out = io.BytesIO()
    page.save(out, "JPEG", quality=88)
    return out.getvalue()


# ---------- asking ----------

def api_key(store):
    f = store.root / KEY_FILE
    return os.environ.get("ANTHROPIC_API_KEY") or (f.read_text().strip() if f.exists() else "")


def save_key(store, text):
    f = store.root / KEY_FILE
    text = str(text or "").strip()
    if not text:
        f.unlink(missing_ok=True)
    elif not text.startswith("sk-") or len(text) < 20 or any(c.isspace() for c in text):
        raise UserError("That doesn't look like an Anthropic API key. It starts with sk- and has no spaces.")
    else:
        f.write_text(text)


def installed():
    import importlib.util
    return importlib.util.find_spec("anthropic") is not None


def connect(store):
    import anthropic
    return anthropic.Anthropic(api_key=api_key(store), max_retries=2, timeout=180)


FORM = {"audit": 'Answer with only a JSON object: {"rows": [one integer per row], "conflict": "at most 25 words, or empty", "p_one": 0 to 100}',
        "verdict": 'Answer with only a JSON object: {"supporting": "at most 25 words", "conflicting": "at most 25 words", "verdict": "same" or "different" or "cannot_tell", "p_same": 0 to 100}'}


def send(client, kind, picture):
    """The request, in the fullest form the account accepts. A form that is turned down outright costs nothing, and the next plainer one is tried."""
    import anthropic
    shape = "audit" if kind == "audit" else "verdict"
    content = lambda text: [{"role": "user", "content": [{"type": "image", "source": {"type": "base64", "media_type": "image/jpeg", "data": base64.standard_b64encode(picture).decode()}}, {"type": "text", "text": text}]}]
    form = {"effort": "medium", "format": {"type": "json_schema", "schema": AUDIT if kind == "audit" else VERDICT}}
    tries = [lambda: client.beta.messages.create(model=MODEL, max_tokens=8000, betas=["server-side-fallback-2026-07-01"], fallbacks="default", output_config=form, messages=content(TEXT[kind])),
             lambda: client.messages.create(model=MODEL, max_tokens=8000, output_config=form, messages=content(TEXT[kind])),
             lambda: client.messages.create(model=MODEL, max_tokens=8000, messages=content(TEXT[kind] + "\n" + FORM[shape]))]
    for n, go in enumerate(tries[getattr(client, "plain", 0):], getattr(client, "plain", 0)):
        try:
            r = go()
            client.plain = n  # remember what worked, so the rest of the run doesn't try the fuller forms again
            return r
        except anthropic.BadRequestError:
            if n == len(tries) - 1:
                raise


def read(text, kind):
    """The answer as a dictionary, or None when it isn't one in the agreed form."""
    try:
        d = json.loads(text[text.index("{"):text.rindex("}") + 1])
        if kind == "audit":
            return {"rows": [int(v) for v in d["rows"]], "conflict": str(d.get("conflict", "")), "p_one": int(d["p_one"])}
        if d["verdict"] not in ("same", "different", "cannot_tell"):
            return None
        return {"verdict": d["verdict"], "p_same": int(d["p_same"]), "supporting": str(d.get("supporting", "")), "conflicting": str(d.get("conflicting", ""))}
    except (ValueError, KeyError, TypeError):
        return None


def call(client, kind, picture):
    """One question. Returns (answer, model that answered, dollars, tokens used)."""
    r = send(client, kind, picture)
    price = PRICES.get(r.model, PRICES[MODEL])
    cost = (r.usage.input_tokens * price[0] + r.usage.output_tokens * price[1]) / 1e6
    text = next((b.text for b in reversed(r.content) if b.type == "text"), "")
    d = read(text, kind) if r.stop_reason == "end_turn" else None
    if d is None:  # declined, cut short or not in the agreed form: counted as "cannot tell", so it is neither filed nor asked again
        return {"verdict": "cannot_tell", "p_same": 50, "detail": "", "supporting": "", "conflicting": f"no answer ({r.stop_reason})"}, r.model, cost, r.usage
    if kind == "audit":
        return {"verdict": "same" if len({v for v in d["rows"] if v}) <= 1 else "different", "p_same": max(0, min(100, d["p_one"])), "detail": json.dumps(d["rows"]), "supporting": "", "conflicting": d["conflict"][:300]}, r.model, cost, r.usage
    return {"verdict": d["verdict"], "p_same": max(0, min(100, d["p_same"])), "detail": "", "supporting": d["supporting"][:300], "conflicting": d["conflicting"][:300]}, r.model, cost, r.usage


def spent(con):
    """Dollars this calendar month."""
    return con.execute("SELECT COALESCE(SUM(cost_usd), 0) FROM comparisons WHERE at>=?", (datetime.now().strftime("%Y-%m-01"),)).fetchone()[0]


def typical(con):
    r = con.execute("SELECT COUNT(*), AVG(cost_usd) FROM (SELECT cost_usd FROM comparisons WHERE cost_usd>0 ORDER BY id DESC LIMIT 200)").fetchone()
    return r[1] if r[0] >= 10 else TYPICAL


def on(con):
    return setting(con, "enhanced") == "1"


def plan(con, weights, root):
    """Read what is known and work out what is still needed."""
    from . import organise
    nodes = [n for n in organise.visits(con, weights) if n["compared"]]
    no, apart = organise.forbidden(con, nodes)
    book = Book(con)
    result = decide(nodes, weights.like, no, apart, book, usable(con, nodes, root), organise.scores, organise.vouched)
    return nodes, result, book


class Worker:
    """Asks the open questions in the background, a round at a time, until none are left or something stops it."""

    def __init__(self, store, client=None):
        self.store, self.client, self.lock = store, client, threading.Lock()
        self.state, self.message, self.left, self.done, self.asking, self.form = "idle", "", 0, 0, None, None

    def run(self, weights, stop=lambda: False):
        """True when anything new was learned."""
        if weights.like is None or weights.like.pad is None or not self.lock.acquire(blocking=False):
            return False
        learned = False
        try:
            self.message, self.done = "", 0
            for _ in range(12):
                with self.store.connect() as con:
                    if not on(con):
                        break
                    _, _, book = plan(con, weights, self.store.root)
                todo = list(book.missing.values())
                self.left = len(todo)
                if not todo:
                    break
                if not self.client and not installed():
                    raise Stop("The add-on for enhanced recognition isn't installed yet. Start Buck Tracker once with the internet connected.")
                if not self.client and not api_key(self.store):
                    raise Stop("Enhanced recognition is on but has no API key, so the app's own matching is used for what is new.")
                self.state = "comparing"
                client, seen = self.client or connect(self.store), {}
                for q in todo:
                    if stop():
                        return learned
                    with self.store.connect() as con:
                        if not on(con):
                            return learned
                        if spent(con) + typical(con) > float(setting(con, "enhanced_limit")):
                            raise Stop("This month's spending limit is reached. The app's own matching is used for the rest until you raise it or the month ends.")
                        picture = sheet(con, self.store.root, q["rows"], seen)
                    self.asking = q
                    answer, model, cost, usage = self.ask(client, q["kind"], picture)
                    self.form = getattr(client, "plain", None)
                    with self.store.write() as con:
                        con.execute("INSERT OR REPLACE INTO comparisons (key, kind, left, right, model, verdict, p_same, detail, supporting, conflicting, input_tokens, output_tokens, cost_usd, at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                                    (q["key"], q["kind"], json.dumps(q["left"]), json.dumps(q["right"]), model, answer["verdict"], answer["p_same"], answer["detail"], answer["supporting"], answer["conflicting"],
                                     usage.input_tokens, usage.output_tokens, cost, now()))
                    learned, self.done, self.left = True, self.done + 1, self.left - 1
                    self.store.step_aside()
        except Stop as e:
            self.message = str(e)
        finally:
            self.state, self.left = "idle", 0
            self.lock.release()
        return learned

    def ask(self, client, kind, picture):
        import anthropic
        try:
            return call(client, kind, picture)
        except anthropic.AuthenticationError:
            raise Stop("Anthropic didn't accept the API key. Check it in Settings.") from None
        except anthropic.PermissionDeniedError:
            raise Stop("This API key isn't allowed to use the model. Check the key's workspace in the Anthropic Console.") from None
        except anthropic.RateLimitError:
            raise Stop("Anthropic is limiting requests for this key right now. It will carry on next time photos are sorted.") from None
        except anthropic.APIConnectionError:
            raise Stop("No connection to Anthropic. The app's own matching is used until there is one.") from None
        except anthropic.APIStatusError as e:
            raise Stop(f"Anthropic answered with an error ({e.status_code}): {str(getattr(e, 'message', e))[:200]}") from None


def status(con, store, weights, worker):
    """Everything the settings page shows. The key itself is never sent back."""
    out = {"on": on(con), "key": bool(api_key(store)), "installed": installed(), "limit": float(setting(con, "enhanced_limit")), "spent": round(spent(con), 2), "model": MODEL,
           "answers": con.execute("SELECT COUNT(*) FROM comparisons").fetchone()[0], "total": round(con.execute("SELECT COALESCE(SUM(cost_usd), 0) FROM comparisons").fetchone()[0], 2),
           "each": round(typical(con), 3), "state": worker.state, "done": worker.done, "left": worker.left, "message": worker.message, "waiting": None, "estimate": None, "seasons": []}
    if weights is not None and weights.like is not None and weights.like.pad is not None and len(weights.like.pad):
        _, (_, _, complete, seasons), book = plan(con, weights, store.root)
        out["waiting"] = len(book.missing)
        # The first questions are visit against visit. Their answers lead to the profile checks, which in testing added about six for every ten.
        out["estimate"] = round(len(book.missing) * out["each"] * (1.6 if book.missing and all(q["kind"] == "pair" for q in book.missing.values()) else 1.0), 2)
        out["seasons"] = [{"season": s, "done": s in complete, **v} for s, v in sorted(seasons.items())]
    return out
