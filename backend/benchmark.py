"""Compare warm single-user search on the same corpus across local CPU runtimes."""
from pathlib import Path
import argparse
import os
import shutil
import statistics
import tempfile
import time

from answers import excerpts
from retrieval import INDEX, Library
from run_rag import CASES, PARAPHRASES


def measure(library):
    cases = CASES + PARAPHRASES
    library.search("Warm up retrieval")
    timings, answers, references = [], [], []
    retrieval, repeats, cache_hits = [], [], []
    for q, prefix in cases:
        library._sentences.clear()
        library._questions.clear()
        library._searches.clear()
        start = time.perf_counter()
        results = library.search(q)
        retrieval.append((time.perf_counter() - start) * 1000)
        answers.append(excerpts(q, results, library.sentence_scores) if results else "")
        timings.append((time.perf_counter()-start)*1000)
        references.append(any(r["source_pdf"].startswith(prefix) for r in results))
        start = time.perf_counter()
        again = library.search(q)
        cache_hits.append((time.perf_counter()-start)*1000)
        repeated = excerpts(q, again, library.sentence_scores) if again else ""
        repeats.append((time.perf_counter() - start) * 1000)
        if repeated != answers[-1] or again != results:
            raise RuntimeError("Cached and uncached excerpts differ")
    return (statistics.median(timings), statistics.median(retrieval), statistics.median(repeats),
            answers, references, statistics.median(cache_hits))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("backends", nargs="+", choices=["pytorch","onnx","openvino"])
    args = parser.parse_args()
    baseline = None
    with tempfile.TemporaryDirectory() as tmp:
        index = shutil.copytree(INDEX, Path(tmp)/"index")
        for backend in args.backends:
            os.environ["FOLIO_RUNTIME"] = backend
            lib = Library(index=index)
            try:
                median, retrieval, repeated, answers, references, cached = measure(lib)
                if baseline is None:
                    baseline = answers
                same = sum(x==y for x,y in zip(answers,baseline))
                print(f"{backend} | search + uncached excerpts {median:.1f} ms median | "
                      f"retrieval {retrieval:.1f} ms | cached retrieval {cached:.3f} ms | repeated search + excerpts {repeated:.1f} ms | "
                      f"top 5 hits {sum(references)}/{len(answers)} | identical excerpts {same}/{len(answers)}")
            finally:
                lib.close()
