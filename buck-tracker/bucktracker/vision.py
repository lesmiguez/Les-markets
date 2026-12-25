"""Finds animals, sorts bucks from other deer and describes each head, entirely on this computer.

Photos are only read. Three files in models/ do the work; without them the tracker runs as a manual catalogue:
  detector.onnx     finds animals (MegaDetector 1000 "spruce")
  describer.onnx    turns a picture into numbers that can be compared (DINOv2-small)
  recognition.npz   small private classifiers trained on this camera's own photos
"""
import math
import os
from pathlib import Path

try:
    import numpy as np
    import onnxruntime as ort
except ImportError:  # the catalogue still works by hand
    np = ort = None
from PIL import Image, ImageOps

FILES = ("detector.onnx", "describer.onnx", "recognition.npz")
FLOOR, ANIMAL, SIZE = 0.1, 0, 640
GRID = 16
ZOOM = 0.42  # side of the head picture, as a share of the deer picture


def problem(folder):
    """Why automatic sorting can't run, in plain words, or None when it can."""
    if np is None:
        return "The photo-sorting components aren't installed. Close Buck Tracker and start it again while connected to the internet."
    missing = [f for f in FILES if not (Path(folder) / f).exists()]
    return f"Automatic sorting needs the models folder that came with your Buck Tracker download (missing {', '.join(missing)})." if missing else None


def overlap(a, b):
    """Shared area of two (x, y, w, h) boxes, as a share of their combined area."""
    w = min(a[0] + a[2], b[0] + b[2]) - max(a[0], b[0])
    h = min(a[1] + a[3], b[1] + b[3]) - max(a[1], b[1])
    if w <= 0 or h <= 0:
        return 0.0
    return w * h / (a[2] * a[3] + b[2] * b[3] - w * h)


def pack(v):
    return v.astype(np.float16).tobytes()


def unpack(blob):
    return np.frombuffer(blob, np.float16).astype(np.float32)


def square(im, x, y, side):
    return ImageOps.autocontrast(im.crop((int(x), int(y), int(x + side), int(y + side))), cutoff=0.5)


class Weights:
    """The small classifiers and comparison maths. Loads instantly; Engine adds the two large models."""

    like = None  # antler-by-antler comparing, once the app has set it up

    def __init__(self, folder):
        with np.load(Path(folder) / "recognition.npz") as z:
            self.w = {k: z[k] for k in z.files}
        self.version = str(self.w["version"])
        self.levels = {k: float(self.w["th_" + k]) for k in ("likely", "balanced", "cautious")}

    def judge(self, name, v):
        return v @ self.w[name + "_w"].T + self.w[name + "_b"]

    def centre(self, look):
        """Unit vectors for body and head, measured from the average buck so ordinary deer-ness cancels out."""
        v = unpack(look)
        b, h = v[:384] - self.w["mean_body"], v[384:] - self.w["mean_head"]
        return b / (np.linalg.norm(b) + 1e-6), h / (np.linalg.norm(h) + 1e-6)


class Engine(Weights):
    def __init__(self, folder, threads=None):
        super().__init__(folder)
        folder = Path(folder)
        o = ort.SessionOptions()
        o.intra_op_num_threads = threads or max(1, min(6, (os.cpu_count() or 2) - 1))  # leave the computer usable
        o.add_session_config_entry("session.intra_op.allow_spinning", "0")
        def load(name):
            return ort.InferenceSession(str(folder / name), o, providers=["CPUExecutionProvider"])
        self.detector, self.describer = load("detector.onnx"), load("describer.onnx")

    def describe(self, im):
        """(384 numbers for the whole picture, 384 numbers for each of 16 x 16 patches)."""
        x = np.asarray(im.convert("RGB").resize((224, 224), Image.Resampling.BICUBIC), np.float32) / 255
        x = (x - np.array([0.485, 0.456, 0.406], np.float32)) / np.array([0.229, 0.224, 0.225], np.float32)
        whole, patches = self.describer.run(None, {self.describer.get_inputs()[0].name: x.transpose(2, 0, 1)[None]})
        return whole[0], patches[0][1:]

    def find(self, im):
        """[(score, (x, y, w, h) as shares of the photo)], strongest first."""
        w, h = im.size
        scale = SIZE / max(w, h)
        nw, nh = round(w * scale), round(h * scale)
        px, py = (SIZE - nw) // 2, (SIZE - nh) // 2
        canvas = Image.new("RGB", (SIZE, SIZE), (114, 114, 114))
        canvas.paste(im.convert("RGB").resize((nw, nh), Image.Resampling.BILINEAR), (px, py))
        x = (np.asarray(canvas, np.float32) / 255).transpose(2, 0, 1)[None]
        raw = self.detector.run(None, {self.detector.get_inputs()[0].name: x})[0][0]
        found = []
        for r in raw[raw[:, 4] >= FLOOR]:
            if int(r[5:].argmax()) == ANIMAL and r[4] * r[5] >= FLOOR:
                x0, x1 = (min(1.0, max(0.0, float(r[0] + d * r[2] / 2 - px) / nw)) for d in (-1, 1))
                y0, y1 = (min(1.0, max(0.0, float(r[1] + d * r[3] / 2 - py) / nh)) for d in (-1, 1))
                found.append((float(r[4] * r[5]), (x0, y0, x1 - x0, y1 - y0)))
        kept = []
        for score, box in sorted(found, key=lambda f: -f[0]):
            if box[2] > 0 and box[3] > 0 and all(overlap(box, k) < 0.5 for _, k in kept):
                kept.append((score, box))
        return kept[:20]

    def analyse(self, im):
        """One dict per animal in the photo."""
        from . import likeness
        out = []
        grey = im.convert("L")
        W, H = im.size
        for det, box in self.find(im):
            side = max(box[2] * W, box[3] * H) * 1.1
            left, top = (box[0] + box[2] / 2) * W - side / 2, (box[1] + box[3] / 2) * H - side / 2
            body = square(grey, left, top, side)
            v, patches = self.describe(body)
            kind = str(self.w["kinds"][int(self.judge("kind", v).argmax())])
            heat = np.pad(self.judge("loc", patches).reshape(GRID, GRID), 1, mode="edge")
            heat = sum(heat[1 + a:GRID + 1 + a, 1 + b:GRID + 1 + b] for a in (-1, 0, 1) for b in (-1, 0, 1))
            gy, gx = np.unravel_index(int(heat.argmax()), heat.shape)
            hs = ZOOM * side
            hx, hy = left + (gx + 0.5) / GRID * side - hs / 2, top + (gy + 0.5) / GRID * side - hs / 2
            head, near = self.describe(square(grey, hx, hy, hs))
            m1, s1, m2, s2 = self.w["scale"]
            buck = float((self.judge("body", v)[0] - m1) / s1 + (self.judge("zoom", head)[0] - m2) / s2)
            size = float(self.judge("size", np.concatenate([v, head]))[0])
            detail = np.asarray(body.resize((224, 224), Image.Resampling.BILINEAR), np.float32)
            sharp = float(np.abs(np.diff(detail, axis=0)).mean())
            # The clearest view shows antlers plainly, fills more of the frame and is not smeared.
            quality = buck + 0.8 * math.log(side / max(W, H) * 640 / 480) + 0.03 * sharp + 0.15 * math.log(max(W, H) / 640)
            out.append({"x": box[0], "y": box[1], "w": box[2], "h": box[3], "hx": hx / W, "hy": hy / H, "hw": hs / W, "hh": hs / H,
                        "det": det, "kind": kind, "buck": buck, "size": size, "quality": quality, "look": pack(np.concatenate([v, head])),
                        "detail": likeness.pieces(self, near) if kind == "deer" else None})
        return out
