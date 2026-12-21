"""Build or reuse the same index as the Flask app and check retrieval quality."""
import argparse
import sys

from retrieval import Library, pdf_files

CASES = [
    ("How does k nearest neighbor classification work?", "31."),
    ("What is hierarchical clustering?", "34."),
    ("How does the k-means algorithm find centroids?", "29."),
    ("What is online gradient descent?", "21."),
    ("How do machine learning models predict travel mode choice?", "27."),
    ("What is unsupervised feature learning?", "50."),
]

# Paraphrases probe retrieval without repeating the reference titles.
PARAPHRASES = [
    ("How can nearby labeled examples vote on the class of a new point?", "31."),
    ("Which method builds a dendrogram by repeatedly merging groups?", "34."),
    ("How do we alternate assigning samples to centers and updating their means?", "29."),
    ("How do you update weights when training examples arrive one at a time?", "21."),
    ("How can we predict whether commuters use buses or cars?", "27."),
    ("Why learn representations from unlabeled data before fine tuning?", "50."),
]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--limit", type=int, help="Only process the first N files")
    parser.add_argument("--top-k", type=int, default=5)
    parser.add_argument("--similarity-threshold", type=float, default=0.30)
    parser.add_argument("--query")
    parser.add_argument("--evaluate", action="store_true", help="Check six reference documents")
    parser.add_argument("--paraphrases", action="store_true", help="Check six indirect questions")
    parser.add_argument("--search-only", action="store_true")
    parser.add_argument("--audit", action="store_true", help="Verify every stored passage fits the encoder")
    args = parser.parse_args()
    if not (1 <= args.top_k <= 20 and 0 <= args.similarity_threshold <= 1):
        parser.error("Use top-k 1–20 and similarity threshold 0–1")
    if args.limit is not None and args.limit < 1:
        parser.error("Limit must be positive")

    library = Library()
    failures = 0
    try:
        if not args.search_only:
            with library.writer:
                for path in pdf_files(library.directory)[:args.limit]:
                    try:
                        status = library.ingest(path)
                        print(f"{status}: {path.name} ({library.counts[path.name]} chunks)", flush=True)
                    except Exception as exc:
                        failures += 1
                        print(f"Error processing {path.name}: {exc}", file=sys.stderr)
        print(f"{len(library.counts)} documents, {sum(library.counts.values())} chunks")
        if args.audit:
            docs = library.collection.get(include=["documents"])["documents"]
            lengths = []
            for start in range(0, len(docs), 128):
                batch = library.model.tokenizer(docs[start:start + 128], truncation=False,
                                                verbose=False)["input_ids"]
                lengths.extend(map(len, batch))
            excess = sum(length > library.model.max_seq_length for length in lengths)
            print(f"Maximum tokens: {max(lengths, default=0)}, oversized: {excess}/{len(docs)}")
            failures += excess + int(not docs)
        if args.query:
            for row in library.search(args.query, args.top_k, args.similarity_threshold):
                print(f"{row['similarity_score']:.3f} {row['source_pdf']} p. {row['page']}")
                print(row["chunk_text"][:360])
        for enabled, label, cases in [(args.evaluate, "Topic questions", CASES),
                                      (args.paraphrases, "Paraphrases", PARAPHRASES)]:
            if not enabled:
                continue
            print(label)
            ranks = []
            for question, prefix in cases:
                results = library.search(question, args.top_k, args.similarity_threshold)
                rank = next((i for i, row in enumerate(results, 1)
                             if row["source_pdf"].startswith(prefix)), None)
                ranks.append(rank)
                print(f"{question}  reference rank: {rank or 'miss'}")
            print(f"Hit@{args.top_k}: {sum(bool(r) for r in ranks)}/{len(ranks)}")
            print(f"MRR@{args.top_k}: {sum(1/r for r in ranks if r)/len(ranks):.3f}")
            failures += ranks.count(None)
    finally:
        library.close()
    return int(bool(failures))


if __name__ == "__main__":
    sys.exit(main())
