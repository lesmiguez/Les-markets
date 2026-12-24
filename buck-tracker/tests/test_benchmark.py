import json
import sys
import zipfile
from pathlib import Path

import pytest

np = pytest.importorskip("numpy")
pytest.importorskip("onnxruntime")
sys.path.insert(0, str(Path(__file__).parent))
sys.path.insert(0, str(Path(__file__).parents[1] / "benchmark"))
import benchmark  # noqa: E402
import synthetic  # noqa: E402


def test_both_model_layouts_give_the_same_animals():
    a = np.array([[10, 20, 50, 80, .9, 0], [11, 21, 50, 80, .6, 0], [200, 200, 240, 260, .3, 0], [0, 0, 9, 9, .8, 2]], np.float32)
    b = np.array([[30, 50, 40, 60, .9, 1, 0, 0], [30, 50, 40, 60, .6, 1, 0, 0], [220, 230, 40, 60, .3, 1, 0, 0], [5, 5, 9, 9, .8, 0, 0, 1]], np.float32)
    for raw in (a, b):
        got = benchmark.animals(raw)
        assert [round(s, 2) for s, _ in got] == [.9, .3]
        assert got[0][1].tolist() == [10, 20, 50, 80]


def test_run_keeps_photos_private_and_counts_misses(tmp_path, monkeypatch):
    names = [synthetic.reveal_name(f"2024-12-30T17:{n:02}:00", n) for n in range(1, 31)]
    files = [(f"reveal-images/{x}", synthetic.jpeg(n, "t")) for n, x in enumerate(names, 1)]
    files[29] = (files[29][0], files[29][1][:500])
    export = tmp_path / "export.zip"
    synthetic.write_zip(export, files)
    before = export.read_bytes()
    seed = tmp_path / "c.json"
    seed.write_text(json.dumps({"index": [{"id": n, "name": x} for n, x in enumerate(names, 1)], "events": [
        {"profile": "A", "refs": [1, 2]}, {"profile": "REVIEW", "refs": [2, 3]}]}))
    models = tmp_path / "models"
    models.mkdir()
    (models / "MD1000-spruce.onnx").touch()

    class Fake:
        n = 0

        def __init__(self, *_):
            pass

        def __call__(self, im):
            Fake.n += 1
            return ([] if Fake.n in (2, 3) or Fake.n > 20 else [(.9, [0, 0, 1, 1])]), .01

    monkeypatch.setattr(benchmark, "Detector", Fake)
    benchmark.main([str(export), "--models", str(models), "--seed", str(seed), "--out", str(tmp_path / "out"), "--no-open"])
    text = (tmp_path / "out" / "benchmark-results.json").read_text()
    r = json.loads(text)
    row = next(t for t in r["table"] if t["model"] == "MD1000-spruce" and t["cut"] == .1)
    assert (row["buck_total"], row["buck_missed"], row["unsure_missed"], row["set_aside"]) == (2, [2], [3], 11)
    assert r["damaged"] == [30] and r["sample"]["set_aside"]["pool"] == 9
    assert synthetic.CAM not in text and "JPG" not in text
    with zipfile.ZipFile(export) as z:
        assert (tmp_path / "out" / "photos" / "0002.jpg").read_bytes() == z.read(f"reveal-images/{names[1]}")
    assert export.read_bytes() == before
