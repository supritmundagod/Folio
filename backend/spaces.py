"""Bind the authenticated account to a workspace for the entire request."""
from contextlib import closing
from pathlib import Path
import re
import sqlite3
from threading import Event, Lock

from retrieval import Library, MemoryIndex
from workspace import initialize


class Space:
    def __init__(self, library, path):
        self.library = library
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with closing(sqlite3.connect(self.path)) as db, db:
            db.execute("BEGIN IMMEDIATE")
            initialize(db)
        self.job_lock = Lock()
        self.cancel = Event()
        self.progress = dict(running=False, done=False, cancelled=False, successful=0,
                             skipped=0, failed=0, total=0, current_file=None, failed_files=[], error=None)


class Spaces:
    def __init__(self, root, primary, research_path):
        self.root = Path(root)
        self.primary = primary
        self.opened = {"owner": Space(primary, research_path)}
        self.lock = Lock()
        self.starting = {}

    def get(self, account):
        # IDs originate in the server's member registry, never in request parameters.
        key = account.id
        with self.lock:
            if key in self.opened:
                return self.opened[key]
            gate = self.starting.setdefault(key, Lock())
        with gate:
            if key not in self.opened:
                if not re.fullmatch("[a-f0-9]{32}", key):
                    raise ValueError("Invalid account identifier")
                directory = self.root / key
                if self.root.is_symlink() or directory.is_symlink():
                    raise ValueError("Account storage must be a local directory")
                library = Library(directory/"pdfs", directory/"index", model=self.primary.model,
                                  collection=None if self.primary.client else MemoryIndex(),
                                  encoder_lock=self.primary._encoder)
                try:
                    space = Space(library, directory/"research.sqlite3")
                    with self.lock:
                        self.opened[key] = space
                        self.starting.pop(key, None)
                except Exception:
                    library.close()
                    raise
            return self.opened[key]

    def close_members(self):
        with self.lock:
            for key in list(self.opened):
                if key != "owner":
                    self.opened.pop(key).library.close()
