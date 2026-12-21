"""Regression checks for cited passages and abstention on the bundled library."""
import os
import re
import sys

from answers import generate
from retrieval import Library

# Physical pages checked against the PDFs. These examples are development checks.
SUPPORTED = (
    ("1.", "What is machine learning?", 10, "changes in systems"),
    ("34.", "What does single linkage measure?", 5, "minimum distance"),
    ("51.", "What is the purpose of dropout?", 75, "individual activation"),
    ("52.", "What is a perceptron?", 11, "weighing up evidence"),
)
UNSUPPORTED = (
    "What is the current weather in Pune?",
    "Which train takes me to Mumbai at 9am tomorrow?",
    "Who won the 2026 chess tournament?",
    "What is the WiFi password for the machine learning classroom?",
)


def check(library):
    failed = 0
    for prefix, question, page, phrase in SUPPORTED:
        scope = [name for name in library.documents() if name.startswith(prefix)]
        if len(scope) != 1:
            print("Expected one book with prefix", prefix)
            failed += 1
            continue
        rows = library.search(question, sources=scope)
        answer, mode = generate(question, rows, sentence_scores=library.sentence_scores)
        ok = False
        for text, cite in re.findall(r"([^\n]+) \[(\d+)\]", answer or ""):
            index = int(cite) - 1
            if 0 <= index < len(rows):
                row = rows[index]
                if (row["source_pdf"] == scope[0] and row["page"] == page
                        and text in row["chunk_text"] and phrase in text.lower()):
                    ok = True
        print("PASS" if ok else "FAIL", question, mode, "expected page", page)
        failed += int(not ok)
    for question in UNSUPPORTED:
        rows = library.search(question)
        answer, mode = generate(question, rows, sentence_scores=library.sentence_scores)
        ok = answer is None and mode in ("none", "insufficient")
        print("PASS" if ok else "FAIL", question, mode)
        failed += int(not ok)
    return failed


if __name__ == "__main__":
    os.environ["OLLAMA_MODEL"] = ""
    lib = Library()
    try:
        sys.exit(int(bool(check(lib))))
    finally:
        lib.close()
