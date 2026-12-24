"""Writes a small synthetic export and catalogue into benchmark/, so CI can run the real launcher and models."""
import json
from pathlib import Path

import synthetic

root = Path(__file__).parents[1] / "benchmark"
names = [synthetic.reveal_name(f"2024-12-30T17:{n:02}:00", n) for n in range(1, 41)]
synthetic.write_zip(root / "tactacam-reveal-export.zip", [(f"reveal-images/{x}", synthetic.jpeg(n, "t")) for n, x in enumerate(names, 1)])
(root / "seed").mkdir(exist_ok=True)
(root / "seed" / "batch01_catalogue.json").write_text(json.dumps({
    "index": [{"id": n, "name": x} for n, x in enumerate(names, 1)], "events": [{"profile": "A", "refs": [1, 2]}]}))
