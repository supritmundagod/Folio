"""Library administration, serialized with the background ingestion worker."""
from contextlib import contextmanager
from io import BytesIO
import os
import stat
from pathlib import Path
from shutil import copyfileobj
from tempfile import TemporaryDirectory
from threading import Lock, Thread
from uuid import uuid4
import re

from flask import Blueprint, abort, current_app, g, jsonify, request, send_file
from werkzeug.utils import secure_filename
import pypdfium2 as pdfium

from retrieval import Cancelled, check_cancel, pdf_files

# PDFium requires serialized calls, including opening and closing documents.
renderer = Lock()


def register_documents(app, library):
    api = Blueprint("documents", __name__, url_prefix="/api")
    @contextmanager
    def exclusive():
        if not library.writer.acquire(blocking=False):
            abort(409, "Library is busy. Try again after processing finishes.")
        try:
            yield
        finally:
            library.writer.release()

    def run(limit, space):
        library = space.library
        state, lock, cancel = space.progress, space.job_lock, space.cancel
        try:
            library.reconcile()
            paths = pdf_files(library.directory)[:limit]
            with lock:
                state["total"] = len(paths)
            for path in paths:
                check_cancel(cancel)
                with lock:
                    state["current_file"] = path.name
                try:
                    result = library.ingest(path, cancel)
                    with lock:
                        state["successful"] += 1
                        state["skipped"] += int(result == "skipped")
                except Cancelled:
                    raise
                except Exception:
                    app.logger.exception("Cannot index %s", path.name)
                    with lock:
                        state["failed"] += 1
                        state["failed_files"].append(path.name)
        except Cancelled:
            with lock:
                state["cancelled"] = True
        except Exception:
            app.logger.exception("Indexing stopped")
            with lock:
                state["error"] = "Indexing failed. See server logs."
        finally:
            with lock:
                library.writer.release()
                state.update(running=False, done=True, current_file=None)

    @api.post("/process_pdfs")
    def process():
        space = g.space
        state, lock, cancel = space.progress, space.job_lock, space.cancel
        limit = request.get_json().get("limit")
        if limit is not None and (type(limit) is not int or limit < 1):
            abort(400, "Limit must be a positive integer or null")
        with lock:
            if not library.writer.acquire(blocking=False):
                abort(409, "Library is already processing files")
            cancel.clear()
            state.update(running=True, done=False, cancelled=False, successful=0, skipped=0,
                         total=0, failed=0, failed_files=[], error=None, current_file=None)
            try:
                Thread(target=run, args=(limit, space), daemon=True).start()
            except Exception:
                library.writer.release()
                state["running"] = False
                raise
        return jsonify(success=True, started=True), 202

    @api.get("/process_pdfs/status")
    def status():
        with g.space.job_lock:
            return jsonify(success=True, **g.space.progress)

    @api.post("/process_pdfs/stop")
    def stop():
        state, cancel = g.space.progress, g.space.cancel
        with g.space.job_lock:
            if state["running"]:
                cancel.set()
            return jsonify(success=True, stopped=state["running"])

    @api.get("/documents")
    def documents():
        rows = [dict(name=k, chunk_count=v) for k, v in library.documents().items()]
        return jsonify(success=True, count=len(rows), documents=rows)

    @api.get("/pdf/list")
    def listing():
        files = []
        indexed, digests = library.inventory()
        # Use one metadata read per PDF. A file can be archived during the scan.
        with os.scandir(library.directory) as entries:
            for entry in entries:
                if not entry.name.lower().endswith(".pdf"):
                    continue
                try:
                    info = entry.stat(follow_symlinks=False)
                except FileNotFoundError:
                    continue
                if not stat.S_ISREG(info.st_mode):
                    continue
                files.append(dict(filename=entry.name, size=info.st_size, size_mb=round(info.st_size / 1024**2, 2),
                                  modified=info.st_mtime, chunks=indexed.get(entry.name, 0), digest=digests.get(entry.name)))
        files.sort(key=lambda f: os.path.normcase(f["filename"]))
        return jsonify(success=True, pdfs=files, count=len(files))

    def lookup(filename):
        # Only allow exact matches from disk, including for names supplied by API clients.
        for path in pdf_files(library.directory):
            if path.name == filename:
                return path
        abort(404, "PDF not found")

    @api.get("/pdf/<path:filename>")
    def pdf(filename):
        return send_file(lookup(filename).resolve(), mimetype="application/pdf")

    @api.get("/scans/<path:filename>")
    def scanned_text(filename):
        return jsonify(pages=library.scanned_pages(lookup(filename).name))

    @api.get("/preview/<int:number>/<path:filename>")
    def preview(number, filename):
        source = lookup(filename)
        stream = BytesIO()
        with renderer:
            try:
                with pdfium.PdfDocument(source) as document:
                    total = len(document)
                    if not 1 <= number <= total:
                        abort(404, "Page not found")
                    page = document[number - 1]
                    width, height = page.get_size()
                    bitmap = page.render(scale=min(1550 / width, 2100 / height, 4))
                    bitmap.to_pil().save(stream, format="PNG", compress_level=2)
                    bitmap.close()
                    page.close()
            except (pdfium.PdfiumError, ValueError, ZeroDivisionError):
                abort(422, "Preview unavailable. Open the original PDF.")
        stream.seek(0)
        result = send_file(stream, mimetype="image/png")
        result.headers["X-Page-Count"] = str(total)
        return result

    @api.post("/upload")
    def upload():
        if len(request.files.getlist("file")) != 1 or len(request.files) != 1:
            abort(400, "Upload one PDF at a time.")
        file = request.files["file"]
        name = secure_filename(file.filename or "") if file else ""
        if Path(name).suffix.lower() != ".pdf" or len(name) > 200:
            abort(400, "Choose a PDF with a valid filename")
        path = library.directory / name
        with exclusive(), TemporaryDirectory(dir=library.directory) as tmp:
            if path.exists() or path.is_symlink():
                abort(409, "This filename already exists. Rename the new PDF first.")
            staged = Path(tmp) / name
            file.save(staged)
            if staged.stat().st_size > 50 * 1024**2:
                abort(413, "File exceeds 50 MB")
            try:
                library.ingest(staged)
            except ValueError:
                abort(400, "Upload must be a readable PDF containing searchable text")
            try:
                # Publish the complete file without replacing an existing name.
                try:
                    path.hardlink_to(staged)
                except FileExistsError:
                    raise
                except OSError:
                    # Some removable drives and container mounts lack hard links.
                    with staged.open("rb") as source, path.open("xb") as target:
                        try:
                            copyfileobj(source, target)
                        except OSError:
                            target.close()
                            path.unlink(missing_ok=True)
                            raise
            except FileExistsError:
                library.forget(name)
                abort(409, "Filename already exists")
            except OSError:
                library.forget(name)
                raise
        duplicates = [f for f,d in library.digests.copy().items() if f != name and d == library.digests.get(name)]
        return jsonify(success=True, filename=name, indexed=True, duplicates=duplicates,
                       message=f"Indexed {name}"), 201

    def archive(path):
        trash = library.directory / ".trash"
        if trash.is_symlink():
            abort(409, "Trash must be a local folder")
        trash.mkdir(exist_ok=True)
        target = trash / f"{uuid4().hex[:8]}-{path.name}"
        path.rename(target)
        try:
            library.forget(path.name)
        except Exception:
            target.rename(path)
            raise

    def discarded():
        folder = library.directory / ".trash"
        if folder.is_symlink() or not folder.is_dir():
            return []
        return [p for p in pdf_files(folder) if re.fullmatch(r"[0-9a-f]{8}-.+", p.name)]

    @api.get("/pdf/trash")
    def list_trash():
        return jsonify(files=[dict(id=p.name, filename=p.name[9:]) for p in discarded()])

    @api.post("/pdf/restore")
    def restore():
        with exclusive():
            key = request.get_json().get("id")
            source = next((p for p in discarded() if p.name == key), None)
            if source is None:
                abort(404, "Archived PDF unavailable")
            target = library.directory / source.name[9:]
            if target.exists() or target.is_symlink():
                abort(409, "Another PDF already uses that name")
            try:
                target.hardlink_to(source)
            except FileExistsError:
                abort(409, "Another PDF already uses that name")
            except OSError:
                abort(409, "Restore needs a drive supporting hard links. Restore this PDF manually.")
            try:
                library.ingest(target)
            except Exception:
                target.unlink(missing_ok=True)
                raise
            source.unlink()
        return jsonify(success=True, filename=target.name)

    @api.post("/pdf/remove")
    def remove():
        with exclusive():
            path = lookup(request.get_json().get("filename"))
            archive(path)
        return jsonify(success=True, filename=path.name)

    @api.post("/pdf/remove_all")
    def remove_all():
        if request.get_json().get("confirm") != "REMOVE ALL":
            abort(400, "Explicit confirmation required")
        removed, failed = [], []
        with exclusive():
            for path in pdf_files(library.directory):
                try:
                    archive(path)
                    removed.append(path.name)
                except Exception:
                    current_app.logger.exception("Cannot archive %s", path.name)
                    failed.append(path.name)
        return jsonify(success=True, removed=removed, failed=failed,
                       removed_count=len(removed), failed_count=len(failed))

    app.register_blueprint(api)
