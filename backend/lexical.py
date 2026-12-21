"""A derived keyword index. Chroma remains the only persistent source of passages."""
import logging
import sqlite3
import unicodedata


class KeywordIndex:
    """SQLite FTS5 with BM25. Use only while holding the library read/write lock."""

    def __init__(self):
        self.db = sqlite3.connect(":memory:", check_same_thread=False)
        try:
            self.db.execute("""CREATE VIRTUAL TABLE passages USING fts5(
                key UNINDEXED, source UNINDEXED, body, tokenize='porter unicode61'
            )""")
        except sqlite3.OperationalError:
            logging.warning("FTS5 unavailable, using vector search only")
            self.db.close()
            self.db = None

    def update(self, keys, documents, metadata, source=None):
        if self.db is None:
            return
        with self.db:
            if source is None:
                self.db.execute("DELETE FROM passages")
            else:
                self.db.execute("DELETE FROM passages WHERE source=?", (source,))
            self.db.executemany("INSERT INTO passages VALUES (?,?,?)", (
                (key, meta["source_pdf"], unicodedata.normalize("NFKC", text))
                for key, text, meta in zip(keys, documents, metadata)
            ))

    def find(self, words, sources):
        if self.db is None or not words:
            return {}
        # Terms are pre-tokenized. Double-quote each term to keep operators literal.
        expression = " OR ".join('"' + word.replace('"', '""') + '"'
                                 for word in sorted(words)[:32])
        sql = "SELECT key FROM passages WHERE passages MATCH ?"
        params = [expression]
        if sources:
            sql += " AND source IN (" + ",".join("?" for _ in sources) + ")"
            params.extend(sources)
        matches = self.db.execute(sql + " ORDER BY rank LIMIT 40", params)
        return {key: position for position, (key,) in enumerate(matches)}

    def close(self):
        if self.db is not None:
            self.db.close()
