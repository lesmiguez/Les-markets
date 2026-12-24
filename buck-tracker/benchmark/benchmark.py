"""Measures small, local animal detectors against a REVEAL export. Reads photos only; never changes them.

Nothing is uploaded. Results go in the results folder next to this file. The saved results file holds frame
numbers, scores, timings and labels, but no photos, file names or camera ID.
"""
import argparse
import io
import json
import os
import platform
import random
import sys
import time
import zipfile
from pathlib import Path

import numpy as np
import onnxruntime as ort
from PIL import Image

HERE = Path(__file__).resolve().parent
MODELS = {"MDV6-yolov10-c": 640, "MD1000-spruce": 640, "MDV6-mit-yolov9-c": 640, "MD1000-sorrel": 960}
FLOOR = 0.01  # keep even very faint detections so any threshold can be examined later
SET_ASIDE = 0.1  # a photo is "set aside" for the spot check only when every model scores below this
ANIMAL = 0


def overlap(a, b):
    w, h = min(a[2], b[2]) - max(a[0], b[0]), min(a[3], b[3]) - max(a[1], b[1])
    if w <= 0 or h <= 0:
        return 0.0
    inter = w * h
    return inter / ((a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter)


def animals(raw):
    """Turns either model output layout into [(score, box)] for animals, strongest first, without duplicates."""
    if raw.shape[-1] == 6:  # x1 y1 x2 y2 score class
        found = [(float(r[4]), r[:4]) for r in raw if r[4] >= FLOOR and int(r[5]) == ANIMAL]
    else:  # centre x, centre y, width, height, objectness, then one score per class
        found = []
        for r in raw[raw[:, 4] >= FLOOR]:
            if int(r[5:].argmax()) == ANIMAL and r[4] * r[5] >= FLOOR:
                x, y, w, h = r[:4]
                found.append((float(r[4] * r[5]), np.array([x - w / 2, y - h / 2, x + w / 2, y + h / 2])))
    kept = []
    for score, box in sorted(found, key=lambda f: -f[0]):
        if all(overlap(box, k) < 0.5 for _, k in kept):
            kept.append((score, box))
    return kept[:20]


class Detector:
    def __init__(self, name, folder):
        self.size = MODELS[name]
        self.session = ort.InferenceSession(str(folder / f"{name}.onnx"), providers=["CPUExecutionProvider"])
        self.input = self.session.get_inputs()[0].name

    def __call__(self, im):
        """Returns ([(score, box as 0-1 fractions)], seconds)."""
        t = time.perf_counter()
        w, h = im.size
        scale = self.size / max(w, h)
        nw, nh = round(w * scale), round(h * scale)
        px, py = (self.size - nw) // 2, (self.size - nh) // 2
        canvas = Image.new("RGB", (self.size, self.size), (114, 114, 114))
        canvas.paste(im.resize((nw, nh), Image.Resampling.BILINEAR), (px, py))
        x = (np.asarray(canvas, np.float32) / 255).transpose(2, 0, 1)[None]
        raw = self.session.run(None, {self.input: x})[0][0]
        out = []
        for score, b in animals(raw):
            fr = [(b[0] - px) / nw, (b[1] - py) / nh, (b[2] - px) / nw, (b[3] - py) / nh]
            out.append((round(score, 4), [round(min(1.0, max(0.0, float(v))), 4) for v in fr]))
        return out, time.perf_counter() - t


def known_bucks(catalogue):
    """Frame number -> 'buck' (named working profile) or 'unsure' (left in review by the first screening)."""
    known = {}
    for e in catalogue["events"]:
        kind = "unsure" if e["profile"] == "REVIEW" else "buck"
        for n in e["refs"]:
            if known.get(int(n)) != "buck":
                known[int(n)] = kind
    return known


def summarise(photos, known, models):
    table = []
    good = [p for p in photos if not p.get("damaged")]
    for m in [*models, "all together"]:
        for cut in (0.05, 0.1, 0.2, 0.3):
            hit = {p["n"] for p in good if p["top"][m] >= cut}
            table.append({
                "model": m, "cut": cut, "kept": len(hit), "set_aside": len(good) - len(hit),
                **{f"{k}_{x}": v for k in ("buck", "unsure") for x, v in (
                    ("total", sum(known.get(p["n"]) == k for p in good)),
                    ("missed", sorted(p["n"] for p in good if known.get(p["n"]) == k and p["n"] not in hit)))},
            })
    return table


def spot_check(photos, known, per_group=80):
    """A fixed random sample from photos that would be set aside and from photos that would be kept."""
    pick = random.Random(1)
    sample = {}
    for group in ("set_aside", "kept"):
        pool = [p["n"] for p in photos if not p.get("damaged") and p["n"] not in known
                and (p["top"]["all together"] < SET_ASIDE) == (group == "set_aside")]
        sample[group] = {"pool": len(pool), "frames": sorted(pick.sample(pool, min(per_group, len(pool))))}
    return sample


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("export", nargs="?", help="tactacam-reveal-export.zip")
    ap.add_argument("--models", type=Path, default=HERE / "models")
    ap.add_argument("--seed", type=Path, default=HERE / "seed" / "batch01_catalogue.json")
    ap.add_argument("--out", type=Path, default=HERE / "results")
    ap.add_argument("--no-open", action="store_true")
    a = ap.parse_args(argv)

    choices = [Path(a.export)] if a.export else [HERE / "tactacam-reveal-export.zip",
                                                 HERE.parent / "source" / "tactacam-reveal-export.zip"]
    export = next((c for c in choices if c.is_file()), None)
    if not export:
        sys.exit("\nCould not find the photo export.\nCopy tactacam-reveal-export.zip into this folder:\n  "
                 f"{HERE}\nor drag it onto 'Run Photo Benchmark', then try again.")
    catalogue = json.loads(a.seed.read_text(encoding="utf-8"))
    known = known_bucks(catalogue)
    numbers = {e["name"].lower(): int(e["id"]) for e in catalogue["index"]}
    models = [m for m in MODELS if (a.models / f"{m}.onnx").is_file()]
    if not models:
        sys.exit(f"\nNo detector files found in {a.models}")

    print(f"Reading {export.name}. Your photos are only read, never changed or uploaded.\n")
    with zipfile.ZipFile(export) as z:
        members = {}
        for info in z.infolist():
            n = numbers.get(Path(info.filename.replace("\\", "/")).name.lower())
            if n and not info.is_dir() and info.file_size < 60_000_000:
                members[n] = info
        if not members:
            sys.exit("None of the photos in that file match your catalogue. Is it the original REVEAL export?")
        photos = {n: {"n": n, "top": {}, "boxes": {}} for n in sorted(members)}
        seconds, load = {}, {}
        for m in models:
            t = time.perf_counter()
            detect = Detector(m, a.models)
            load[m], times = round(time.perf_counter() - t, 2), []
            for i, (n, p) in enumerate(photos.items(), 1):
                if p.get("damaged"):
                    continue
                try:
                    with Image.open(io.BytesIO(z.read(members[n]))) as im:
                        im = im.convert("RGB")
                except (OSError, SyntaxError, ValueError, zipfile.BadZipFile):
                    p["damaged"] = True
                    continue
                p["boxes"][m], took = detect(im)
                p["top"][m] = p["boxes"][m][0][0] if p["boxes"][m] else 0.0
                times.append(took)
                if i % 25 == 0 or i == len(photos):
                    left = (len(photos) - i) * float(np.median(times))
                    print(f"\r{m}: {i} of {len(photos)}, about {left / 60:.1f} min left for this one   ", end="", flush=True)
            print()
            if not times:
                sys.exit("None of the photos could be opened.")
            seconds[m] = {"median": round(float(np.median(times)), 4), "p95": round(float(np.percentile(times, 95)), 4)}
        for p in photos.values():
            if not p.get("damaged"):
                p["top"]["all together"] = max(p["top"].values())

        everything = list(photos.values())
        result = {
            "format": 1,
            "computer": {"system": platform.system(), "machine": platform.machine(), "processor": platform.processor(),
                         "cores": os.cpu_count(), "python": platform.python_version(), "onnxruntime": ort.__version__},
            "photos": len(everything), "damaged": [p["n"] for p in everything if p.get("damaged")],
            "not_in_export": len(numbers) - len(members),
            "seconds_per_photo": seconds, "load_seconds": load,
            "table": summarise(everything, known, models), "sample": spot_check(everything, known),
            "known": known, "detections": {p["n"]: p["boxes"] for p in everything}, "labels": {},
        }
        a.out.mkdir(parents=True, exist_ok=True)
        (a.out / "photos").mkdir(exist_ok=True)
        cut = [r for r in result["table"] if r["cut"] == SET_ASIDE]
        show = {n for g in result["sample"].values() for n in g["frames"]} | {n for r in cut for n in r["buck_missed"] + r["unsure_missed"]}
        for n in show:
            (a.out / "photos" / f"{n:04}.jpg").write_bytes(z.read(members[n]))
    data = json.dumps(result, separators=(",", ":"))
    (a.out / "benchmark-results.json").write_text(data, encoding="utf-8")
    page = (HERE / "report.html").read_text(encoding="utf-8").replace("/*RESULTS*/null", data.replace("<", "\\u003c"))
    report = a.out / "report.html"
    report.write_text(page, encoding="utf-8")
    print(f"\nFinished. Report: {report}")
    if not a.no_open:
        import webbrowser
        webbrowser.open(report.as_uri())


if __name__ == "__main__":
    main()
