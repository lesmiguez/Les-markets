"""Builds clearly artificial trail-camera exports for tests. No real photos or camera IDs are used here.

`rehearse` takes a real seed folder and produces a copy whose archive is synthetic: same names, times, windows
and two cut-short files, but generated pixels and matching checksums. It proves the import path end to end
without pretending to be the original evidence.
"""
import hashlib
import io
import json
import random
import shutil
import sys
import zipfile
from datetime import datetime, timedelta
from pathlib import Path

from PIL import Image, ImageDraw

CAM = "100000000000042"


def jpeg(n, ts, size=(640, 480), colour=False):
    r = random.Random(n)
    im = Image.new("RGB", size, (70, 95, 45) if colour else (28, 28, 28))
    d = ImageDraw.Draw(im)
    w, h = size
    for i in range(9):
        shade = r.randint(60, 90)
        d.rectangle([w * i // 9, 0, w * i // 9 + w // 40, h], fill=(shade, shade + 30, shade // 2) if colour else (shade,) * 3)
    x, y = r.randint(w // 8, w * 3 // 4), h * 5 // 8
    d.ellipse([x, y, x + w // 6, y + h // 8], fill=(190, 150, 90) if colour else (200,) * 3)
    d.rectangle([0, h * 19 // 20, w, h], fill=(0, 0, 0))
    d.text((6, h - 18), f"SYNTHETIC TEST #{n}  {ts}", fill=(255, 255, 255))
    b = io.BytesIO()
    im.save(b, "JPEG", quality=80)
    return b.getvalue()


def reveal_name(ts, seq, cam=CAM):
    return f"{cam}-0-4-{datetime.fromisoformat(ts):%m%d%Y%H%M%S}-V-W{seq:07d}.JPG"


def write_zip(path, files):
    with zipfile.ZipFile(path, "w") as z:
        for name, data in files:
            z.writestr(name, data)


def small_seed(root, count=60):
    """A miniature catalogue: two profiles, four windows, one shared photo, one HD twin and one other-year photo."""
    root = Path(root)
    (root / "seed").mkdir(parents=True)
    (root / "source" / "historical_originals").mkdir(parents=True)
    t0 = datetime(2024, 12, 30, 17, 0)
    frames, files, index = [], [], []
    for n in range(1, count + 1):
        ts = (t0 + timedelta(minutes=2 * n + (600 if n > 40 else 0))).isoformat()
        data = jpeg(n, ts)
        if n == 7:
            data = data[: len(data) // 2]
        name = reveal_name(ts, n)
        frames.append(dict(batch_frame_id=n, archive_member=f"reveal-images/{name}", export_filename_timestamp=ts, timestamp_source="REVEAL filename",
                           camera_label="Test Stand", sha256=hashlib.sha256(data).hexdigest(), integrity="decode_error" if n == 7 else "decoded"))
        files.append((f"reveal-images/{name}", data))
        index.append(dict(id=n, datetime=ts, name=name))
    archive = root / "source" / "tactacam-reveal-export.zip"
    write_zip(archive, files)
    ev = [("LO-A", 1, 10, [2, 5], "Anchor"), ("LO-B", 12, 20, [15], "Probable"), ("REVIEW", 25, 30, [26, 27], "Review"), ("LO-B", 26, 27, [26], "Probable")]
    catalogue = dict(batch_id="test-batch", index=index, frames={}, dates={}, schema_note="synthetic",
                     profiles=[dict(id=i, name=n, color="#97aa62", hero=h, traits="t", match="m", cross="c") for i, n, h in (("LO-A", "Alpha", 5), ("LO-B", "Bravo", 15), ("REVIEW", "Unresolved", 26))],
                     events=[dict(profile=p, first=a, last=b, refs=r, confidence=c, note=f"window {p} {a}") for p, a, b, r, c in ev])
    hist = []
    for group, ts, size in (("H22", "2022-12-15T08:22:15", (1920, 1440)), ("H24-HD", index[4]["datetime"], (1920, 1440)), ("H26", "2026-12-21T20:32:09", (640, 480))):
        name = f"Test_{ts.replace(':', '-')}.webp"
        b = io.BytesIO()
        Image.open(io.BytesIO(jpeg(5 if group == "H24-HD" else ord(group[-1]), ts, size, colour=group == "H22"))).save(b, "WEBP")
        (root / "source" / "historical_originals" / name).write_bytes(b.getvalue())
        hist.append(dict(historical_group=group, file=f"source/historical_originals/{name}", original_uploaded_filename=name, camera_stamp_time=ts,
                         timestamp_source="visible camera footer", sha256=hashlib.sha256(b.getvalue()).hexdigest(), notes="synthetic"))
    manifest = dict(archive=dict(file="source/tactacam-reveal-export.zip", sha256=hashlib.sha256(archive.read_bytes()).hexdigest(), entries=count,
                                 original_camera_label="Test Stand"), archive_frames=frames, historical_originals=hist)
    hypotheses = dict(groups=[], comparisons=[dict(groups=["H22", "H26"], state="possible same deer, no merge", rationale="r1"),
                                              dict(group="H24-HD", candidate_profile="LO-A", state="likely same capture", rationale="r2")])
    for name, doc in (("batch01_catalogue", catalogue), ("source_manifest", manifest), ("historical_hypotheses", hypotheses)):
        (root / "seed" / f"{name}.json").write_text(json.dumps(doc), "utf-8")
    (root / "seed" / "setup.json").write_text(json.dumps(dict(location="Test Farm", extra_animals=[dict(window=1, frame=2, note="second deer")])), "utf-8")
    return root


def rehearse(real, target):
    real, target = Path(real), Path(target)
    shutil.copytree(real / "seed", target / "seed")
    shutil.copytree(real / "source" / "historical_originals", target / "source" / "historical_originals")
    path = target / "seed" / "source_manifest.json"
    m, files = json.loads(path.read_text("utf-8")), []
    for f in m["archive_frames"]:
        data = jpeg(f["batch_frame_id"], f["export_filename_timestamp"], colour=8 <= int(f["export_filename_timestamp"][11:13]) < 17)
        if f["integrity"] != "decoded":
            data = data[: len(data) * 2 // 3]
        f["sha256"] = hashlib.sha256(data).hexdigest()
        files.append((f["archive_member"], data))
    archive = target / "source" / "tactacam-reveal-export.zip"
    write_zip(archive, files)
    m["archive"]["sha256"] = hashlib.sha256(archive.read_bytes()).hexdigest()
    path.write_text(json.dumps(m), "utf-8")


if __name__ == "__main__":
    rehearse(sys.argv[1], sys.argv[2])
