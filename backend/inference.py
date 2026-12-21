"""Optional local CPU execution of the MiniLM graph, with the original tokenizer."""
from pathlib import Path

import numpy as np


class MiniLM:
    max_seq_length = 256

    def __init__(self, backend, model_path):
        from transformers import AutoTokenizer
        path = Path(model_path)
        if not path.is_file():
            raise ValueError("Set FOLIO_ONNX to the local all-MiniLM-L6-v2 ONNX file")
        self.tokenizer = AutoTokenizer.from_pretrained(
            "sentence-transformers/all-MiniLM-L6-v2", local_files_only=True)
        if backend == "onnx":
            import onnxruntime as ort
            options = ort.SessionOptions()
            options.intra_op_num_threads = 4
            self.session = ort.InferenceSession(str(path), options, providers=["CPUExecutionProvider"])
            self.names = [i.name for i in self.session.get_inputs()]
        elif backend == "openvino":
            import openvino as ov
            self.session = ov.Core().compile_model(str(path), "CPU",
                {"INFERENCE_NUM_THREADS":4, "INFERENCE_PRECISION_HINT":"f32"})
            self.names = [i.any_name for i in self.session.inputs]
        else:
            raise ValueError("Choose pytorch, onnx or openvino")
        self.backend = backend

    def encode(self, texts, **kwargs):
        batches = []
        for start in range(0,len(texts),32):
            tokens = self.tokenizer([text.strip() for text in texts[start:start+32]], padding=True,
                                    truncation=True, max_length=self.max_seq_length, return_tensors="np")
            inputs = {k:np.asarray(tokens[k],dtype=np.int64) for k in self.names}
            hidden = (self.session.run(None,inputs)[0] if self.backend=="onnx"
                      else self.session(inputs)[0])
            if hidden.ndim != 3 or hidden.shape[-1] != 384:
                raise ValueError("Unexpected MiniLM output shape")
            mask = tokens["attention_mask"][...,None].astype(np.float32)
            pooled = (hidden*mask).sum(1) / np.maximum(mask.sum(1),1)
            batches.append(pooled/np.maximum(np.linalg.norm(pooled,axis=1,keepdims=True),1e-12))
        return np.vstack(batches)
