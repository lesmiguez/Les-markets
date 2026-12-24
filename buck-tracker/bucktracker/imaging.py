"""Read-only image inspection and disposable thumbnails. Original bytes are never rewritten."""
import io
import os
import threading
import warnings

from PIL import Image, ImageFile

Image.MAX_IMAGE_PIXELS = 80_000_000
warnings.simplefilter("error", Image.DecompressionBombWarning)
FORMATS = ("JPEG", "WEBP", "PNG", "TIFF")
MEDIA = {"JPEG": ("image/jpeg", ".jpg"), "MPO": ("image/jpeg", ".jpg"), "WEBP": ("image/webp", ".webp"),
         "PNG": ("image/png", ".png"), "TIFF": ("image/tiff", ".tif")}
SIG = (32, 24)
_tolerant = threading.Lock()  # LOAD_TRUNCATED_IMAGES is process-wide


def load(data, tolerant=False):
    with _tolerant:
        ImageFile.LOAD_TRUNCATED_IMAGES = tolerant
        try:
            im = Image.open(io.BytesIO(data), formats=FORMATS)
            fmt = im.format
            exif = im.getexif()
            taken = exif.get_ifd(0x8769).get(0x9003) or exif.get(0x0132)
            im.load()
            return im, fmt, taken
        finally:
            ImageFile.LOAD_TRUNCATED_IMAGES = False


def inspect(data):
    """Decode fully. Damaged files are described, never discarded."""
    info = dict(status="ok", width=None, height=None, media_type="application/octet-stream", ext=".bin", light="unknown", signature=None, taken=None, error="", image=None)
    im = None
    try:
        im, fmt, info["taken"] = load(data)
    except Exception as strict:
        info["error"] = str(strict)[:200]
        try:
            im, fmt, info["taken"] = load(data, tolerant=True)
            info["status"] = "truncated"
        except Exception:
            info["status"] = "unreadable"
            return info
    info["image"] = im
    info["width"], info["height"] = im.size
    info["media_type"], info["ext"] = MEDIA[fmt]
    # Trail-camera footers are coloured even at night, so judge only the scene above them.
    scene = im.convert("RGB").crop((0, 0, im.width, max(1, int(im.height * 0.92))))
    sat = scene.resize((64, 48)).convert("HSV").getchannel("S").tobytes()
    info["light"] = "colour" if sum(sat) / len(sat) > 18 else "infrared"
    info["signature"] = scene.convert("L").resize(SIG, Image.Resampling.BOX).tobytes()
    return info


def thumbnail(store, asset, size, im=None):
    """Return the path of a cached preview, creating it on first use."""
    path = store.root / "cache" / "thumbs" / str(size) / asset["sha256"][:2] / f"{asset['sha256']}.jpg"
    if path.exists():
        return path
    if im is None:
        im = load((store.root / asset["rel_path"]).read_bytes(), tolerant=True)[0]
    im = im.convert("RGB")
    im.thumbnail((size, size), Image.Resampling.LANCZOS)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(f".{threading.get_ident()}.tmp")
    im.save(tmp, "JPEG", quality=84)
    try:
        os.replace(tmp, path)
    except PermissionError:  # Windows: another request is already serving the same preview
        tmp.unlink(missing_ok=True)
    return path


def similarity(a, b):
    """Correlation of two coarse scene signatures (-1..1). Compares scenes, not animals."""
    if not a or not b or len(a) != len(b):
        return None
    ma, mb = sum(a) / len(a), sum(b) / len(b)
    num = sum((x - ma) * (y - mb) for x, y in zip(a, b))
    den = (sum((x - ma) ** 2 for x in a) * sum((y - mb) ** 2 for y in b)) ** 0.5
    return num / den if den else None
