"""Seconds per picture for a 224 x 224 describer model, with the app's own thread settings."""
import os
import platform
import sys
import time

import numpy as np
import onnxruntime as ort

o = ort.SessionOptions()
o.intra_op_num_threads = max(1, min(6, (os.cpu_count() or 2) - 1))
s = ort.InferenceSession(sys.argv[1], o, providers=["CPUExecutionProvider"])
x = {s.get_inputs()[0].name: np.zeros((1, 3, 224, 224), np.float32)}
s.run(None, x)
t = time.perf_counter()
for _ in range(20):
    s.run(None, x)
print(platform.machine(), o.intra_op_num_threads, "threads", round((time.perf_counter() - t) / 20, 3), "seconds per picture")
