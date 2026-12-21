"""PDF ingestion and semantic search shared by the CLI and web service."""
from collections import Counter, OrderedDict
from functools import lru_cache
from hashlib import file_digest
import logging
import os
from pathlib import Path
import re
from threading import Lock, RLock
import unicodedata
from uuid import uuid4

import fitz
import numpy as np
import pdfplumber
from pdfminer.pdfparser import PDFSyntaxError
from lexical import KeywordIndex

ROOT = Path(__file__).resolve().parents[1]
DATASET = Path(os.getenv("RAG_DATASET", ROOT / "backend" / "dataset"))
INDEX = Path(os.getenv("RAG_INDEX", ROOT / "chroma_db"))
MODEL = "all-MiniLM-L6-v2"
COLLECTION = "minilm_pages_v1"
LOG = logging.getLogger(__name__)
STOP_WORDS = frozenset(
    "a an the what where why when how which who can could are is for from with "
    "and or in on to of do does it its explain tell me about work works please".split())


def terms(text):
    text = unicodedata.normalize("NFKC", text).casefold().replace("neighbour", "neighbor")
    return {w.removesuffix("s") if len(w) > 4 and not w.endswith("ss") else w
            for w in re.findall(r"[^\W_]+", text) if w not in STOP_WORDS}


def rank_score(row, keywords, title_words, tokenize=terms):
    """Keep cosine for filtering/display. Reward topic and title coverage separately."""
    score = row["similarity_score"]
    if keywords:
        title_match = len(keywords & title_words) / len(keywords)
        body_match = len(keywords & tokenize(row["chunk_text"])) / len(keywords)
        score += 0.16 * title_match + 0.05 * body_match
    if len(row["chunk_text"]) < 100 or re.search(
                 r"@|\.{5,}|https?://|\b(?:ISBN|ISSN|copyright|bibliography|impressum|"
                 r"list of illustrations|table of contents)\b",
                 row["chunk_text"], re.I):
        score -= 0.16
    return score


def rerank_passages(rows, question, keywords, score, tokenize=terms):
    """Break close matches using local context and direct answers to definitions."""
    phrases = {" ".join(text.casefold().split()) for text in re.findall(r'["“]([^"”]{2,100})["”]', question)
               if text.strip()}
    def initial(row):
        base = score(row)
        if phrases:
            text = " ".join(row["chunk_text"].casefold().split())
            base += .16 * sum(phrase in text for phrase in phrases) / len(phrases)
        return base
    ranked = [(initial(row), row) for row in rows]
    ranked.sort(key=lambda hit: -hit[0])
    topic = keywords
    if not topic or len(ranked) < 2:
        return [row for _, row in ranked]
    definition = re.match(r"^(?:what (?:is|are)|define)\s+", question.strip(), re.I)
    # Only rescore candidates close enough to compete. Do not change the raw
    # similarity supplied to the answer guard or to the reader.
    if not definition and len(topic) == 1:
        return [row for _, row in ranked]
    for i, (base, row) in enumerate(ranked[:12]):
        best = 0.0
        for sentence in re.split(r"(?<=[.!?])\s+|[•▪]", row["chunk_text"]):
            if not 28 <= len(sentence) <= 420:
                continue
            overlap = len(topic & tokenize(sentence))
            if overlap >= 2:
                best = max(best, .065 * (overlap / len(topic)) ** 2)
                if not definition and overlap == len(topic):
                    break
            if definition and overlap == len(topic):
                parts = re.split(r"\b(?:is|are|means|refers to|describes)\b", sentence,
                                 maxsplit=1, flags=re.I)
                if (len(parts) == 2 and len(parts[0]) <= 110 and len(parts[1].split()) >= 4
                        and topic <= terms(parts[0])):
                    best = .11
                    break
        ranked[i] = (base + best, row)
    ranked.sort(key=lambda hit: -hit[0])
    return [row for _, row in ranked]


class Cancelled(Exception):
    pass


def check_cancel(event):
    if event and event.is_set():
        raise Cancelled()


def pdf_files(directory):
    return sorted(p for p in directory.iterdir()
                  if p.suffix.lower() == ".pdf" and p.is_file() and not p.is_symlink())


def ocr_directory():
    directory = Path(os.getenv("FOLIO_TESSDATA", ROOT / "data"))
    return directory if (directory / "eng.traineddata").is_file() else None


def scan_text(page, directory):
    # Bound the raster size even for scans with unusually large physical dimensions.
    longest = max(page.rect.width, page.rect.height)
    if not 0 < longest <= 3600:
        return ""
    textpage = page.get_textpage_ocr(language="eng", full=True, tessdata=str(directory),
                                     dpi=min(160, int(2600 * 72 / longest)))
    return page.get_text(textpage=textpage, sort=True)


def pages(path, cancel, scans=None):
    """Keep physical page numbers for the PDF viewer, including after blank pages."""
    found = False
    directory = ocr_directory()
    try:
        with fitz.open(path, filetype="pdf") as pdf:
            if not pdf.is_pdf or pdf.needs_pass:
                raise ValueError("Expected an unencrypted PDF")
            for number, page in enumerate(pdf, 1):
                check_cancel(cancel)
                text = page.get_text(sort=True)
                if not text.strip() and directory and page.get_images():
                    try:
                        text = scan_text(page, directory)
                    except (RuntimeError, ValueError):
                        LOG.warning("OCR unavailable on page %s", number)
                    check_cancel(cancel)
                    if text.strip() and scans is not None:
                        scans[number] = " ".join(text.split())
                if text.strip():
                    found = True
                    yield number, text
    except (Cancelled, ValueError):
        raise
    except Exception:
        if found:
            raise
        LOG.warning("Trying alternate PDF reader for %s", path.name)
    if not found:
        try:
            with pdfplumber.open(path) as pdf:
                for number, page in enumerate(pdf.pages, 1):
                    check_cancel(cancel)
                    text = page.extract_text() or ""
                    if text.strip():
                        yield number, text
        except (PDFSyntaxError, pdfplumber.utils.exceptions.PdfminerException) as exc:
            raise ValueError("Invalid or corrupt PDF") from exc


def chunks(text, model, overlap=40):
    """Slice original text at model token offsets, preferring sentence boundaries."""
    text = " ".join(text.replace("\x00", "").split())
    tokenizer = model.tokenizer
    limit = model.max_seq_length
    budget = limit - tokenizer.num_special_tokens_to_add(pair=False)
    if not 0 <= overlap < budget:
        raise ValueError("Overlap must be smaller than the model input budget")
    offsets = tokenizer(text, add_special_tokens=False, truncation=False,
                        return_offsets_mapping=True, verbose=False)["offset_mapping"]
    start = 0
    while start < len(offsets):
        end = min(start + budget, len(offsets))
        if end < len(offsets):
            for cut in range(end, start + max(overlap, budget * 2 // 3), -1):
                if text[offsets[cut - 1][1] - 1] in ".?!":
                    end = cut
                    break
        # A slice can begin in a subword and tokenize differently in isolation.
        while end > start:
            piece = text[offsets[start][0]:offsets[end - 1][1]].strip()
            size = len(tokenizer(piece, truncation=False, verbose=False)["input_ids"])
            if size <= limit:
                break
            end -= max(1, size - limit)
        if end <= start:
            raise ValueError("Unable to fit text in the model input")
        if piece:
            yield piece
        if end == len(offsets):
            break
        start = max(start + 1, end - overlap)


def load_model():
    backend = os.environ.get("FOLIO_RUNTIME", "auto")
    graph = Path(os.environ.get("FOLIO_ONNX", ROOT / "data" / "folio-minilm.onnx"))
    if backend != "pytorch" and (backend != "auto" or graph.is_file()):
        from inference import MiniLM
        try:
            with graph.open("rb") as f:
                if file_digest(f,"sha256").hexdigest() != "6fd5d72fe4589f189f8ebc006442dbb529bb7ce38f8082112682524616046452":
                    raise ValueError("Unexpected MiniLM graph checksum")
            return MiniLM("onnx" if backend=="auto" else backend, graph)
        except Exception:
            if backend != "auto":
                raise
            LOG.warning("Optional local ONNX runtime unavailable. Using PyTorch.",exc_info=True)
    import torch
    from sentence_transformers import SentenceTransformer

    torch.set_num_threads(min(torch.get_num_threads(), 4))
    try:
        return SentenceTransformer(MODEL, local_files_only=True)
    except OSError:
        return SentenceTransformer(MODEL)


class MemoryIndex:
    """Exact cosine search for normalized vectors when Chroma cannot be imported."""
    def __init__(self):
        self.rows = {}

    def upsert(self, ids, documents, embeddings, metadatas):
        self.rows.update(zip(ids, zip(documents, embeddings, metadatas)))

    def get(self, where=None, include=(), ids=None):
        # Like Chroma, omit IDs that are no longer in the index.
        candidates = self.rows if ids is None else ids
        ids = [key for key in candidates if key in self.rows and
               (not where or all(self.rows[key][2][k] == v for k, v in where.items()))]
        return {"ids": ids, "metadatas": [self.rows[key][2] for key in ids],
                "embeddings": [self.rows[key][1] for key in ids] if "embeddings" in include else None,
                "documents": [self.rows[key][0] for key in ids] if "documents" in include else None}

    def delete(self, ids):
        for key in ids:
            self.rows.pop(key, None)

    def query(self, query_embeddings, n_results, include, where=None):
        keys = [key for key, row in self.rows.items() if not where or
                row[2]["source_pdf"] in where["source_pdf"]["$in"]]
        scores = np.asarray([self.rows[key][1] for key in keys]) @ query_embeddings[0]
        ids = [keys[i] for i in np.argsort(-scores)[:n_results]]
        return {"ids": [ids], "documents": [[self.rows[k][0] for k in ids]],
                "metadatas": [[self.rows[k][2] for k in ids]],
                "distances": [[1 - score for score in sorted(scores, reverse=True)[:n_results]]]}


class Library:
    def __init__(self, directory=DATASET, index=INDEX, model=None, collection=None, encoder_lock=None):
        self.directory = Path(directory)
        self.directory.mkdir(exist_ok=True, parents=True)
        self.model = model if model is not None else load_model()
        self.writer = Lock()
        self._read = RLock()
        self._encoder = encoder_lock or Lock()
        self._questions = OrderedDict()
        self._searches = OrderedDict()
        self._sentences = OrderedDict()
        self._titles = {}
        # Only cache source text within this library. Replace the cache on every index revision.
        self._terms = lru_cache(maxsize=2048)(terms)
        self.revision = 0
        self.client = None
        if collection is None:
            try:
                import chromadb
                from chromadb.config import Settings
            except (ImportError, OSError):
                LOG.warning("Chroma unavailable. Using a temporary in-memory index.")
                collection = MemoryIndex()
            else:
                self.client = chromadb.PersistentClient(
                    path=str(index), settings=Settings(anonymized_telemetry=False))
                collection = self.client.get_or_create_collection(
                    COLLECTION, embedding_function=None,
                    configuration={"hnsw": {"space": "cosine"}})
        self.collection = collection
        self.lexical = KeywordIndex()
        self.counts = Counter()
        self.digests = {}
        self.reconcile()

    def reconcile(self):
        """Drop removed files and incomplete batches left by interrupted imports."""
        with self._read:
            self._invalidate()
            data = self.collection.get(include=["metadatas", "documents"])
            groups = Counter(m["revision"] for m in data["metadatas"])
            # A crash between writing a new revision and removing its predecessor
            # can leave two complete versions. Keep only the one matching disk.
            fingerprints = {}
            for path in pdf_files(self.directory):
                try:
                    with path.open("rb") as stream:
                        fingerprints[path.name] = file_digest(stream, "sha256").hexdigest()
                except OSError:
                    LOG.warning("Cannot read %s", path.name)
            stale = []
            self.counts.clear()
            self.digests.clear()
            for key, m in zip(data["ids"], data["metadatas"]):
                if (fingerprints.get(m["source_pdf"]) != m["digest"]
                        or groups[m["revision"]] != m["total"]):
                    stale.append(key)
                else:
                    self.counts[m["source_pdf"]] += 1
                    self.digests[m["source_pdf"]] = m["digest"]
            self._delete_ids(stale)
            if stale:
                data = self.collection.get(include=["metadatas", "documents"])
            self.lexical.update(data["ids"], data["documents"], data["metadatas"])

    def close(self):
        self.lexical.close()
        if self.client:
            self.client.close()

    def _delete_ids(self, ids):
        for i in range(0, len(ids), 1000):
            self.collection.delete(ids=ids[i:i + 1000])

    def _rows(self, filename):
        return self.collection.get(where={"source_pdf": filename}, include=["metadatas"])

    def scanned_pages(self, filename):
        with self._read:
            return {m["page"]: m["scan_text"] for m in self._rows(filename)["metadatas"]
                    if "scan_text" in m}

    def forget(self, filename):
        with self._read:
            self._invalidate()
            self._delete_ids(self._rows(filename)["ids"])
            self.lexical.update([], [], [], filename)
            self.counts.pop(filename, None)
            self.digests.pop(filename, None)

    def check_citations(self, versions, quotes):
        """Locate saved text in the current index, including after a page moves."""
        files = {p.name:p for p in pdf_files(self.directory)}
        results = []
        for name, rows in quotes.items():
            path = files.get(name)
            available = {}
            digest = self.digests.get(name)
            status = None
            if not path:
                status = "missing"
            elif not digest:
                status = "unindexed"
            else:
                try:
                    with path.open("rb") as stream:
                        if file_digest(stream,"sha256").hexdigest() != digest:
                            status = "outdated"
                except OSError:
                    status = "unreadable"
            if not status:
                wanted = {row["text"] for row in rows}
                with self._read:
                    data = self.collection.get(where={"source_pdf":name}, include=["documents","metadatas"])
                for text, meta in zip(data["documents"],data["metadatas"]):
                    if text in wanted and meta["digest"] == digest:
                        available.setdefault(text,set()).add(meta["page"])
            for row in rows:
                pages = sorted(available.get(row["text"],set()))
                flag = status
                if not flag:
                    if row["page"] in pages:
                        flag = "current" if digest == versions[name] else "replaced"
                    elif pages:
                        flag = "moved"
                    else:
                        flag = "unmatched"
                results.append(dict(file=name,page=row["page"],section=row["section"],number=row["number"],
                                    status=flag,pages=pages))
        return results

    def report_passages(self, versions, ids):
        """Read all citations from a single consistent revision of the index."""
        with self._read:
            if any(self.digests.get(file) != digest for file, digest in versions.items()):
                return None
            data = self.collection.get(ids=sorted(ids), include=["metadatas", "documents"])
            if set(data["ids"]) != ids:
                return None
            return {key: dict(document_id=key, source_pdf=meta["source_pdf"],
                              page=meta["page"], chunk_text=text)
                    for key, meta, text in zip(data["ids"], data["metadatas"], data["documents"])}

    def inventory(self):
        with self._read:
            return dict(self.counts), self.digests.copy()

    def documents(self):
        with self._read:
            return dict(self.counts)

    def _encode(self, texts):
        with self._encoder:
            return self.model.encode(texts, normalize_embeddings=True, show_progress_bar=False)

    def _invalidate(self):
        self.revision += 1
        self._questions.clear()
        self._searches.clear()
        self._sentences.clear()
        self._titles.clear()
        self._terms = lru_cache(maxsize=2048)(terms)

    def _question(self, question, epoch):
        # One embedding can serve all sections in a multi-PDF report.
        with self._read:
            if question in self._questions:
                self._questions.move_to_end(question)
                return self._questions[question]
        vector = self._encode([question])
        with self._read:
            if self.revision == epoch:
                self._questions[question] = vector
                if len(self._questions) > 128:
                    self._questions.popitem(last=False)
        return vector

    def sentence_scores(self, question, sentences, revision=None):
        # Per-library LRU. Keep model execution outside the index lock.
        with self._read:
            epoch = self.revision if revision is None else revision
            query = self._questions.get(question)
            vectors = {}
            for sentence in sentences:
                if sentence in self._sentences:
                    vectors[sentence] = self._sentences[sentence]
                    self._sentences.move_to_end(sentence)
        missing = list(dict.fromkeys(s for s in sentences if s not in vectors))
        if query is None:
            batch = self._encode([question, *missing])
            query, encoded = batch[:1], batch[1:]
        else:
            encoded = self._encode(missing) if missing else []
        with self._read:
            for sentence, vector in zip(missing, encoded):
                vectors[sentence] = vector.copy()
                if self.revision == epoch and len(sentence) <= 2000:
                    self._sentences[sentence] = vectors[sentence]
            while len(self._sentences) > 2048:
                self._sentences.popitem(last=False)
        return np.asarray([vectors[s] for s in sentences]) @ query[0]

    def ingest(self, path, cancel=None):
        """Caller holds writer. Encode outside the read lock, then swap revisions."""
        if not 0 < path.stat().st_size <= 100 * 1024**2:
            raise ValueError("PDF must be between 1 byte and 100 MB")
        with path.open("rb") as stream:
            if b"%PDF-" not in stream.read(1024):
                raise ValueError("Invalid PDF header")
            stream.seek(0)
            digest = file_digest(stream, "sha256").hexdigest()
        old = self._rows(path.name)
        if (old["ids"] and all(m["digest"] == digest and m["total"] == len(old["ids"])
                               for m in old["metadatas"])):
            return "skipped"

        parts = []
        scans = {}
        for page, text in pages(path, cancel, scans):
            for piece in chunks(text, self.model):
                check_cancel(cancel)
                parts.append((page, piece))
        if not parts:
            raise ValueError("No searchable text. Try a PDF with a text layer.")
        vectors = []
        for start in range(0, len(parts), 32):
            check_cancel(cancel)
            vectors.extend(self._encode([text for _, text in parts[start:start + 32]]))
        if len(vectors) != len(parts):
            raise RuntimeError("Incomplete embedding batch")
        revision = uuid4().hex
        ids = [f"{revision}-{i}" for i in range(len(parts))]
        metadata = []
        for page, _ in parts:
            row = dict(source_pdf=path.name, page=page, digest=digest, total=len(parts), revision=revision)
            if page in scans:
                row["scan_text"] = scans.pop(page)
            metadata.append(row)
        with self._read:
            try:
                for start in range(0, len(parts), 128):
                    check_cancel(cancel)
                    batch = slice(start, start + 128)
                    self.collection.upsert(
                        ids=ids[batch], documents=[text for _, text in parts[batch]],
                        embeddings=np.asarray(vectors[batch], dtype=np.float32),
                        metadatas=metadata[batch])
                check_cancel(cancel)
                self._delete_ids(old["ids"])
            except Exception:
                self._delete_ids(ids)
                raise
            self.counts[path.name] = len(parts)
            self.digests[path.name] = digest
            self._invalidate()
            self.lexical.update(ids, [text for _, text in parts],
                                [{"source_pdf": path.name}] * len(parts), path.name)
        return "indexed"

    def title_matches(self, vector, sources):
        with self._read:
            epoch = self.revision
            missing = [f for f in (sources or self.counts) if f not in self._titles]
        for i in range(0, len(missing), 32):
            names = missing[i:i+32]
            titles = [re.sub(r"[-_]+", " ", re.sub(r"^\d+\.-", "", Path(n).stem.split("-Author-")[0]))
                      for n in names]
            encoded = self._encode(titles)
            with self._read:
                if self.revision != epoch:
                    return {}
                self._titles.update(zip(names, encoded))
        with self._read:
            allowed = set(sources or self.counts)
            scores = [(float(v @ vector), name) for name, v in self._titles.items() if name in allowed]
        return {name: score for score, name in sorted(scores, reverse=True)[:3] if score >= .26}

    def search(self, question, top_k=5, threshold=0.3, sources=None, related=None):
        cache_key = (question, top_k, threshold, tuple(sorted(set(sources or ()))))
        with self._read:
            epoch = self.revision
            if cache_key in self._searches:
                rows, suggestions = self._searches[cache_key]
                self._searches.move_to_end(cache_key)
                if related is not None:
                    related.extend(suggestions)
                return [row.copy() for row in rows]
        vector = self._question(question, epoch)
        keywords = terms(question) - {"your", "you", "their", "our", "they", "we", "by", "at", "into"}
        titles = self.title_matches(vector[0], sources)
        with self._read:
            tokenize = self._terms
            count = (sum(self.counts[name] for name in set(sources)) if sources
                     else sum(self.counts.values()))
            if not count:
                return []
            data = self.collection.query(query_embeddings=vector,
                                         where={"source_pdf": {"$in": sources}} if sources else None,
                                         n_results=min(count, max(50, top_k * 5)),
                                         include=["documents", "metadatas", "distances"])
            ranks = self.lexical.find(keywords, sources)
            # Pull candidates from relevant books even if none reached the global shortlist.
            present = {m["source_pdf"] for m in data["metadatas"][0]}
            for name in titles.keys() - present:
                if not self.counts[name]:
                    continue
                scoped = self.collection.query(query_embeddings=vector, n_results=min(3,self.counts[name]),
                    where={"source_pdf":{"$in":[name]}}, include=["documents","metadatas","distances"])
                for field in ("ids","documents","metadatas","distances"):
                    data[field][0].extend(scoped[field][0])
            missing = list(ranks.keys() - set(data["ids"][0]))
            if missing:
                extra = self.collection.get(ids=missing, include=["documents", "metadatas", "embeddings"])
                similarities = np.asarray(extra["embeddings"]) @ vector[0]
                for field in ("ids", "documents", "metadatas"):
                    data[field][0].extend(extra[field])
                data["distances"][0].extend((1 - similarities).tolist())
        results = []
        seen = set()
        for key, text, meta, distance in zip(*(data[k][0] for k in
                                             ("ids", "documents", "metadatas", "distances"))):
            score = min(1.0, 1 - float(distance))
            if score < threshold or text in seen:
                continue
            seen.add(text)
            results.append(dict(document_id=key, document_type="pdf_chunk",
                                source_pdf=meta["source_pdf"], page=meta["page"],
                                chunk_text=text, similarity_score=score))
        # A clear title match is useful for topical questions. Keep the original
        # weight for ambiguous titles and never admit below-threshold passages.
        weights = {name: .18 * score for name, score in titles.items()}
        if len(titles) >= 2:
            first, second = list(titles)[:2]
            margin = titles[first] - titles[second]
            weights[first] += titles[first] * min(.24, .8 * margin)

        title_words = {name: tokenize(Path(name).stem.split("-Author-")[0])
                       for name in {r["source_pdf"] for r in results}}

        def combined(row):
            rank = ranks.get(row["document_id"])
            bonus = 0 if rank is None else 0.08 / (1 + rank / 10)
            name = row["source_pdf"]
            return rank_score(row, keywords, title_words[name], tokenize) + bonus + weights.get(name, 0)

        results = rerank_passages(results, question, keywords, combined, tokenize)
        # Prefer new pages over overlapping windows, retaining extras for small libraries.
        best, extras, pages_seen = [], [], set()
        per_source = Counter()
        for row in results:
            page = row["source_pdf"], row["page"]
            if page in pages_seen or per_source[row["source_pdf"]] >= max(2, top_k // 2):
                extras.append(row)
                continue
            best.append(row)
            per_source[row["source_pdf"]] += 1
            pages_seen.add(page)
        selected = (best + extras)[:top_k]
        matched = {r["source_pdf"] for r in selected}
        suggestions = tuple(name for name in titles if name not in matched)
        if related is not None:
            related.extend(suggestions)
        with self._read:
            if self.revision == epoch:
                self._searches[cache_key] = ([row.copy() for row in selected], suggestions)
                if len(self._searches) > 64:
                    self._searches.popitem(last=False)
        return selected
