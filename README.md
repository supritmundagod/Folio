# Folio · Machine learning PDF search

Search the included 30 PDFs or add your own. Each result links to the physical PDF page. The app runs locally, saves the vector index between launches, and can use Ollama to answer questions from retrieved passages.

For a measured evaluation of research quality, repeat use and paid demand, see the [pilot guide](PILOT.md).

See the [internal security review and load tests](VERIFICATION.md) for reproducible results and open release checks.

## Start on Windows

Use Python 3.12–3.14 and Node.js 22.12 or newer. The setup script creates `backend/venv`, installs the pinned direct dependencies and builds the reader and comparison tools with npm. Run commands from the repository root.

```powershell
python backend/setup.py
backend\venv\Scripts\python.exe backend/app.py
```

On macOS or Linux use `python3 backend/setup.py` and `backend/venv/bin/python backend/app.py`. The first run needs internet access to download MiniLM. Folio serves its own styles, icons, illustrations, charts and PDF.js assets. Once MiniLM is cached, search and reading work offline.

For a frontend-only rebuild, run `npm ci --ignore-scripts` and then `npm run build`. Use `npm.cmd` in PowerShell if script execution is restricted. React and TypeScript power Study and Compare. Vite builds these entries in `frontend/static/build/`. The main app uses JavaScript modules. Without the build, search and the PNG page viewer still work.

Open [Folio](http://127.0.0.1:5000). On first use, create the library owner account on this computer. Choose a username and a password of at least 15 characters. Keep these somewhere safe. There is no email reset. If the server uses `RAG_PASSWORD`, sign in as `admin` with that configured password instead.

On an empty index, choose **Index now** or **Library → Manage library → Index all PDFs**. The server skips unchanged files. You can search existing documents while new ones are indexing. **Library details** in the account menu shows the model, counts, and whether your index is saved on disk.

- **Home** shows your latest reading position, study queue, notes, reports and saved PDF conversations. Choose **New project** to focus on a question across a set of indexed PDFs. Use the picker to switch between projects and **Whole library**.
- Select text in the reader to highlight it in gold, mint, sky or rose, or choose **Add note**. Open **Study → Marks** to revisit a passage, edit the note, recolor it or delete it. Highlights stay in Notebook and scale with the page. They require selectable PDF text and leave the PDF itself unchanged.
- **Study → Ask** saves your questions, answers and cited passages with the library. Use **New chat** for a separate topic or choose an earlier thread from the menu. After 100 questions, start a new conversation. Home lets you resume or delete conversations.
- Press **Ctrl+K** or **Cmd+K** to focus the question box. Enter submits and Shift+Enter adds a line.
- Press **/** or use **Quick find** in the header to jump to PDFs, edit notes or rerun saved searches. Use the arrow keys and Enter to choose a match.
- Use **All documents** to choose a subset of indexed PDFs. **Options** remembers the result count, similarity threshold and answer preference in this browser.
- Select a book or citation to read a page, zoom, jump to a page, or open the original PDF. The left and right arrow keys turn pages. Press Escape to return to your results. PDF.js highlights a passage when it finds a unique normalized match in the text layer. Scans may lack selectable text.
- Open **Study** to ask follow-up questions within one PDF, save a selection, find text or read consecutive pages. **Guide** picks English excerpts using frequent terms and offers fill-in-the-blank practice cards. It can miss important sections. Check the cited page before saving a card.
- In **Library**, switch between a list and a cover grid. On desktop, click a column heading to sort. On phones, use the filter icon by the search field to change the order or indexing status and the three dots on a book for more actions. Filter by title, author, indexing status or collection. **Compare PDFs** runs a question separately against two books. Each side has its own citation numbers.
- Upload several PDFs together. The queue runs in this tab. Choose **Continue browsing** and reopen **Upload PDF** to see progress. You can stop after the active file or retry failures. Identical content under a new filename is indexed and flagged.
- **Save search** on the results screen keeps the question, selected filenames, result limit, minimum similarity and answer preference. You can also save a search with no matches. Open **History → Saved searches** to run it again on the current index without changing your defaults. An all-document search includes new books. A scoped search waits for any missing PDFs to be restored or indexed.
- **History** also shows recent questions from this session. Ordinary history entries use your current search options when repeated. **Clear history** keeps saved searches and reports. Use the trash icon beside a saved item to remove it individually. Expand **Search activity** to see the past 24 hours.

Try **How does k-means clustering work?** Click a numbered citation or a passage title to open the source page. The percentage is cosine similarity, not a probability of correctness.

## Invite someone to a private library

1. Open the owner account menu and choose **Manage accounts**. Enter a new username and choose **Create invite**.
2. Give that person the exact username and one-time code privately. Folio shows the code once. After 24 hours, cancel the expired invite and create another.
3. On the same Folio installation, the invitee chooses **Use invitation** on the sign-in screen and sets a password. No email is sent. A new member starts with an empty library and can choose **Add your first PDF → Search this PDF**.
4. Choose **Pause access** to revoke that member's sessions without deleting their files. **Resume access** allows a fresh sign-in. The owner manages access but cannot browse another member's documents through this interface.

Each account has separate PDFs, trash, search index, indexing progress, saved reports, reviews and conversations. The original library paths stay with the owner. The browser keeps separate keys for member notebooks and preferences. Keep a separate browser profile and private sync folder per person. Anyone with control of the same browser profile or host filesystem can access its stored data. Signing out does not erase local notes or existing downloads.

This setup is intended for a small, trusted pilot on one installation. The default server accepts local connections only. An invitation does not make localhost reachable remotely. The server shares the embedding model and loads member indexes on demand. It keeps opened indexes in memory until shutdown, so test memory use with the planned number of people and document sizes. Use one server process per installation.

## Reader tools and study activities

Open a book and choose **Tools** beside the zoom control. On phones this is the sliders icon.

- **Focus mode** hides the reader header and study controls. Use the page arrows or the keyboard, then choose **Exit focus** or press Escape.
- **Split view** opens a second PDF with its own page controls and zoom. On small screens the second PDF appears beneath the first. The second pane uses page images. Open Study to return to the primary PDF.
- **Read aloud** reads the current page or selection at the speed you choose. Select a locally installed browser voice. Pages without selectable text need recognized OCR text. Turning the page stops playback.
- **Cite this PDF** produces editable, plain-text book citation drafts for APA, MLA and IEEE, plus BibTeX download. Check the title, author names, publisher, publication year and physical page against the original before use. Enter authors in given-name then family-name order and separate authors with semicolons. Complex names and non-book sources need manual editing.

Open **Study → Guide** and change the activity menu above the excerpts.

- **Summary** selects key sentences from the PDF outline section you choose. A PDF without bookmarks uses groups of 12 pages. Check the linked source before relying on an excerpt.
- **Tutor** uses fill-in-the-blank practice, progressive hints and a retry queue. After an attempt, choose **Explain with sources** or enter a question to search this PDF. Folio uses the same local answer settings and evidence checks as Search. Responses can be verbatim excerpts. The missing term is graded by exact spelling, ignoring case.
- **Mock exam** creates up to six timed questions with randomized choices. A single eligible term produces a typed question. Submit or let the timer expire to see the score, inspect evidence and save missed questions as Notebook cards. Leaving the activity ends the attempt. The study tools work best with English prose.

## Reports and knowledge graph

Run a search and choose **Research** next to Export. Select up to six indexed PDFs and choose **Build report**. Folio runs the question against each selected document and then searches the group for an overview. These queries appear in session history. A group answer can rely on a subset of the books. Open a reference to verify it or save a passage. The report uses the local library only.

- Open **Differences & gaps** in a multi-PDF report. Folio compares the retrieved passages and shows up to six pairs of closely worded English statements with different values, opposing trends or explicit negation. Open the page links to compare context and methods. These flags can miss paraphrases and can include studies of different populations. They do not prove that either paper is wrong.
- **Where to look next** identifies unanswered documents, failed searches, overviews based on a single source and missing details such as requested dates, quoted phrases, cost or accuracy. These checks cover only retrieved text. Choose **Refine search** to edit the suggested question and selected PDFs before running it. Findings are recomputed when you open a report and are included in copied text, Markdown and print exports.
- Choose **Save report** to keep the question, answers and quoted passages. Folio checks the referenced passage IDs and PDF versions against the index. This check does not verify the meaning of an answer.
- Go to **History → Reports** or press **/** to find a saved report by question or PDF name. **Run again** opens the question and available sources for a fresh search. Saving the new result keeps both versions.
- Choose **Check citations** in a saved report. Folio checks the file against the current index and looks for each cited passage in that PDF. Expand a result to see the original text and open the current page, even when a new edition moved it. Each reference number counts once per section. An exact match verifies the indexed text and location only. Different chunk boundaries, extraction changes or OCR can produce an unmatched result. Use **Check again** after updating the library. Saved reports remain unchanged.
- In a saved report, choose **Review evidence** below an answer to inspect just the cited passages. Mark it supported, partly supported or unsupported, add an optional note and choose **Save review**. Your verdict and note appear in copied, Markdown and print exports. Clear or edit a review from the same section. A conflict from another tab leaves your draft visible.
- In **History → Reports**, filter by review status. **Review summary** covers the full saved archive. Download counts exports only totals. Each saved rerun and overview counts separately. Unanswered sections are excluded. These are the reader's assessments of answers, not an automated accuracy score.
- When two saved reports have the exact same question, open **Changes since the previous report** in the newer one. Compare answers, sources and cited passages against the closest earlier saved run. Expand a change to see the evidence and previous review. Reindexing alone does not count as a different passage. Reviews start fresh on each run.
- **Print / PDF** prints the answers and numbered page references. Choose **Save as PDF** in the print dialog if available. **Markdown** includes the quoted passages as well.
- If a source disappears or is replaced, saved text remains readable. Folio disables the links to that source. Use the trash icon in **History → Reports** to delete the snapshot.

Choose **Knowledge graph** in the report. Select a term or a PDF to see the passages behind its connections. The graph shows prominent words in the matched passages. Words can have multiple meanings and co-occurrence does not demonstrate agreement.

## Live review rooms

1. Open a saved report, expand **Peer review**, select one answer and choose **Start live review**. Check the question and cited text before choosing **Create invitation**.
2. Give the one-time code privately to the intended reviewer. The first other signed-in account on this server to redeem the code in **Account → Live reviews** gets access. The invitation lasts 30 minutes. Both participants see each other's usernames and the selected answer, its cited excerpts, filenames and page numbers.
3. Add a comment and an optional opinion. The active room checks for new comments every two seconds. Use **All reviews** to reopen a room. **Save transcript** downloads the displayed discussion and excerpts as readable JSON.
4. Either participant can end the review. It also ends four hours after joining, on a server restart, on report deletion or when either member is disabled. Invitations and comments stay in process memory. There is no automatic transcript archive. Each account can host five simultaneous rooms. Each room accepts up to 200 comments.

For deployment, billing rehearsals, independent checks and remaining release decisions see [the launch guide](RELEASE.md).

## Citation coverage and peer review

- **Citation coverage** in a research report flags sentences without a usable reference and numbers absent from the passages they cite. Open a sentence to read the matching excerpts and jump to a page. The report Markdown includes flagged sentences. Literal matching can miss equivalent units and abbreviations can split sentences incorrectly. Check meaning against the original pages.
- To request a review, save a report and open **Peer review**. Pick an answer, preview the text and choose **Download request**. The JSON contains the question, selected answer, report identifiers, cited excerpts, filenames and pages. It excludes unrelated passages, private verdicts and PDF files. Only give it to an intended reviewer.
- A reviewer opens **History → Reports → Open review request** in Folio. They can use their own library. The request opens locally. Check the quoted passages, enter a name, verdict and note, then choose **Download feedback** and return the JSON file to the requester.
- In the original saved report, choose **Peer review → Read feedback**. Inspect the response and choose **Import feedback**. Author names are self-reported. Files have no verified signature. Folio matches the report, section, creation time and answer and rejects duplicate feedback. Each report can store 100 comments. Imported feedback stays separate from your own verdicts and is included in research database backups. You can remove individual comments.

## Device sync

1. Sign in to the same account on the same Folio server in both browsers. The default server remains local to this computer. A second physical device needs an existing private connection to that server. Independent Folio installations can use folder sync below.
2. Open **Library → Manage library → Device sync → Preview changes**. Review transfers and choose **Enable device sync** in each browser. Sync is off by default and requires a secure browser context such as localhost. Up to 2 MB of browser records are supported. The server host can read this copy.
3. While the page remains open, Folio uploads local edits after a short delay. Reopen Folio to receive changes, or preview and sync manually. If two copies changed the same record or one removed it, select which version to keep. A stale preview cannot replace a newer server version. A connection failure leaves edits in the browser for the next attempt.
4. **Disconnect this browser** stops automatic sync here. **Preview changes → Remove synced data → Delete server copy** clears the sync snapshot and makes other devices reconnect before uploading again. This keeps local records, PDFs, reports and conversations. The sync snapshot is excluded from the research database download.

Sync includes notes, highlights, study schedules, positions, projects, stars, saved searches, briefs and preferences. Projects, stars and layout share one record. Reports, chats and PDFs already live on the server. Device sync does not copy passwords or recent search history.

## Sync through a desktop cloud folder

Choose **Library → Manage library → Folder sync** in Chrome or Edge on localhost. Choose a private folder already synced by your desktop provider. Review the changes, resolve conflicting edits and select **Sync now**. Wait for your provider to finish transferring `folio-sync.json` for the owner or `folio-sync-<member-id>.json` for a member before repeating on a second device. Repeat on the first device to pull back changes made elsewhere. Sync runs on demand. No provider credentials are stored in Folio.

Each copy contains readable browser data, including highlights, notes, study schedules, reading positions, collections, saved searches, briefs and preferences. Account credentials, PDF files, recent history and PDF conversations are excluded. The destination needs matching original PDFs for links and annotations. Back up first. Missing records are restored, including items removed on just one side. Collections, stars and view settings share one record. Sync one browser at a time to avoid simultaneous writes. For browsers without folder access, use **Backup & restore**.

## Collections and sources

- Star an indexed PDF on the shelf or in Library to add it to **Starred**. Folio also groups indexed PDFs by topic using words in their titles.
- Choose **+** beside **Collections** to create a group. You can also choose **All documents → Save selection as collection**. On smaller screens, open **Collections** below the suggested questions.
- Select a collection on Search to limit the shelf and the next search to those PDFs. Select it again to return to all documents. Use the pencil to rename a custom collection or change its members. Deleting a collection leaves the PDFs intact.
- When results span multiple PDFs, use **All sources** to filter the visible passages. The answer, citation numbers and exported results still cover the full search. On desktop, click a page number below the answer to open that PDF page.
- Choose **Read in context** when an excerpt has surrounding text. Folio highlights the quoted words and links back to the page.

Collections, stars and layout preferences stay in this browser profile at this site address. Membership uses PDF filenames. A replacement file with the same name will inherit the original's membership once indexed.

## Research projects

- On **Home**, choose **New project**, name it, optionally enter a research question and select indexed PDFs. Existing custom collections appear in the same picker. The project and the collection share one record, so edits apply everywhere. Deleting one keeps the PDFs, notes, chats and reports.
- **Search project** opens Search with your question and indexed sources selected. **Project notes** opens a filtered Notebook. **Reset** shows all entries. Project sources show your last reading position, entry count and card count for each PDF.
- **Searches** and **Reports** include items with an explicit source list entirely inside the current project. Whole-library searches and reports spanning other PDFs stay outside that view. Choose **Reports → New report** to start with the project question and up to six PDFs. Adjust the selection before running it.
- Project membership follows filenames. An unavailable PDF stays listed in the editor until deselected. Its notes remain in the full Notebook. The last Home selection is remembered in this browser for this account. Project names, questions and membership travel with collection backups.

## Notebook and review

- Choose **Save** under a passage to keep its text, original question and page reference. The bookmark icon in the reader saves the page itself. Select **Saved** or the filled bookmark to edit the entry.
- In **Notebook**, choose **Filters** to narrow entries by PDF, project or type. Choose bookmarks, highlights, passages, entries with notes or study cards. Combine these with a tag or text search. Review, Markdown export and Anki export use the matching entries. **Reset** clears filters and restores recent-first sorting.
- If another tab changes or removes an entry while you are editing, **Save a copy** keeps your draft separately.
- Open **Notebook** to add notes and comma-separated tags, search entries or sort by document and page. Select a citation to reopen the exact page. If the original file is missing or its size or modification time changed, Folio keeps your notes but disables the old link.
- Choose **Review** to practice the questions in the current filter. Each card needs a question and an answer, note or saved passage. Folio can fill in a verbatim excerpt attributed to that passage. Edit the answer to put it in your own words. Choose **Review again** on difficult cards, then **Review missed cards** at the end of the round.
- **Export** downloads the matching entries as Markdown, including questions, answers, notes, tags, text and page references. Clear filters first for a complete export.
- **Due for review** prioritizes difficult cards, then overdue cards and then new cards. Home offers up to five due cards at once and shows why the first card was chosen. A miss schedules a retry in ten minutes. Success advances the base interval through one, three, seven, fourteen and thirty days. Each miss adds one difficulty point, up to three. The next successful interval is divided by one plus the current points, and a success removes one point. Editing the question or primary answer resets its schedule.
- **Library → Manage library → Backup & restore** saves a JSON copy of notebook entries, briefs, saved searches, schedules, reading positions, collection settings, stars and preferences. Import adds missing records only. Collections, stars and the library layout share a single record. Keep a separate copy of your PDFs. The backup includes highlights. Recent search history and saved PDF conversations are excluded.
- Opening a PDF from the shelf or Library remembers your page. The latest book appears under **Continue reading** once you move beyond page one. Opening citations or saved bookmarks keeps your reading position intact. Use the × beside the resume link to forget that position.

Notebook entries, briefs, saved searches and reading positions stay in local storage for this browser profile and site address. They persist across server restarts and history clearing, and are visible to anyone using the same browser profile at that address. Use manual folder sync or a browser backup to transfer these entries. Removing a PDF leaves saved passages and notes intact. Export before clearing site data.

### Research briefs

Filter **Notebook** by tag, search text or review status, then choose **Briefs**. If you already have a brief, choose **New brief**. Give it a title, write an optional introduction, select entries and use the arrows to reorder them. **Save & preview** keeps the order and links each entry to its original PDF page. Source labels use the filename and physical PDF page. Check the quotes before sharing, especially on scanned pages.

Choose **Markdown** for an editable copy or **Print / PDF** to open your browser's print dialog. Changes to notebook entries appear when you reopen a brief. If you delete a referenced note, restore it from a backup or edit the brief to remove the missing reference before exporting. Deleting a brief keeps the original notes.

### Anki export

Choose **Notebook → Anki** to download `folio-anki.txt` with the study cards matching the current filters. The front contains the question. The back includes the answer, note, passage and page citation when available. Spaces in tags become underscores. Review schedules stay in Folio.

In Anki, use **File → Import**, select a Basic note type and confirm the Front, Back and Tags mapping. The file includes tab separator, HTML and tag headers described in [Anki's text import manual](https://docs.ankiweb.net/importing/text-files.html). Check the preview before importing.

## Answer modes

- **Generated answer** uses the local Ollama endpoint at `127.0.0.1:11434`. Run `ollama pull qwen2.5:3b` once and start Ollama, or set `OLLAMA_MODEL` to the name of a locally installed model before starting Flask. The app sends up to five excerpts and the question to the local model. Check citations against the PDF. A reference number can be valid even when the claim is wrong.
- **From the text** selects ranked sentences if generation is unavailable, times out or lacks valid source IDs. Folio pauses connection retries for 30 seconds after a connection error or missing model. Set `OLLAMA_MODEL` to an empty string to force excerpt mode.
- **Evidence checks** keep the passages visible while withholding an answer for weak evidence, a missing requested year or an explicit insufficient-evidence response. The default passage threshold is 0.30. Answers require a best similarity of at least 0.37. Below 0.45, standalone questions also require keyword overlap. These heuristics can miss valid answers and accept incorrect ones.
- Uncheck **Include a cited answer** to retrieve only passages. No text model or Ollama download is required for retrieval beyond MiniLM.

## How it works

1. `backend/retrieval.py` reads PDF pages with PyMuPDF and falls back to pdfplumber if no text was extracted. Optional English OCR handles image pages without embedded text. The original PDF is unchanged.
2. It splits each page using MiniLM token offsets, prefers sentence boundaries, and checks each passage against the encoder's 256-token input budget including special tokens. Adjacent passages on the same page overlap by 40 tokens.
3. ChromaDB stores normalized MiniLM embeddings under `chroma_db/`. Hashes identify changed files. Startup drops incomplete revisions and entries whose files are missing or changed. An in-memory SQLite FTS5 index adds BM25 keyword matches to the vector candidates. Both paths honor the selected source files. Search filters by cosine similarity, then ranks by keyword position, title coverage, body coverage and quoted phrase matches. A second pass over up to 12 candidates favors keywords found together in one sentence and direct definitions. The final selection favors distinct sources and pages. Without FTS5, vector search works on its own. Displayed similarity scores can therefore appear out of order.
4. Title embeddings help find candidates from books missing in the initial shortlist. Related books are separate suggestions. Only retrieved passages supply citations. `backend/answers.py` compares up to 30 candidate sentences with MiniLM, returning one excerpt for definitions and up to three otherwise. Each library keeps up to 64 retrieval results, 128 question embeddings and 2,048 sentence embeddings in memory. An identical question can reuse an embedding across PDF scopes. Results are keyed by the exact question, selected PDF set, result count and threshold. Index changes invalidate the caches. Clearing session history does not empty these in-memory caches. Restarting the server clears them. The main search streams passages before the final answer.

## Optional local acceleration and OCR

- The default `FOLIO_RUNTIME=auto` tries ONNX Runtime with the [MiniLM ONNX graph](https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2/blob/main/onnx/model.onnx) in `data/folio-minilm.onnx`. It checks SHA-256 before loading and falls back to PyTorch if the graph, tokenizer or runtime is unavailable. Cache the tokenizer by running the PyTorch version once. Set `FOLIO_ONNX` to override the graph path. Explicit choices are `pytorch`, `onnx` and `openvino`. OpenVINO needs its own Python package.
- Put [English Tesseract data](https://github.com/tesseract-ocr/tessdata_fast/blob/main/eng.traineddata) in `data/eng.traineddata` or set `FOLIO_TESSDATA` to its containing directory. OCR runs during ingestion and may misread diagrams or columns. Existing indexed files remain unchanged. **Library details** reports runtime and OCR availability.
- These downloads are optional and excluded from Git and Docker. To compare warm CPU runtimes on a copy of the saved index, stop the server and run `python backend/benchmark.py pytorch onnx` in the project environment. You can pass just one runtime. The benchmark uses the 12 reference questions and checks that cached and fresh passages and excerpts agree. It reports medians for retrieval and retrieval with excerpt generation separately. These timings exclude browser rendering, network time and optional Ollama generation.

## Research backup and recovery

Under **Library → Manage library → Backup & restore** choose **Download research database**. This creates a consistent SQLite copy containing saved reports, reviews and saved PDF conversations. The download contains readable personal data, including quoted passages. Keep it private. It excludes account credentials, original PDFs, browser data, the index and temporary history. Download the browser JSON separately and keep your source PDFs.

The following recovery procedure is for the owner. For a member, stop Folio, keep the original member directory and use a trusted working copy as that member's `research.sqlite3`. The host must match the account ID from **GET /api/auth/members** to the correct folder. The research download excludes login data and notebooks.

To try a recovery, make a working copy of a trusted research backup in a private directory. Stop Folio. Start it with the path to the copy, leaving your original database in place. For example, in PowerShell from the project root, after placing the copy in `data`:

```powershell
$env:RAG_CONVERSATIONS_DB = (Resolve-Path -LiteralPath '.\data\recovered.sqlite3').Path
backend\venv\Scripts\python.exe backend/app.py
```

Sign in and check a report, a review and a saved conversation. Restore source PDFs under their original names to enable links. This opens the selected database without merging data. To return to the default database, stop the server, run `Remove-Item Env:RAG_CONVERSATIONS_DB` in that shell and restart. If you previously configured a custom path, restore that value instead.

## Data and access

- The default server binds to loopback. The first local user to finish setup claims the single owner account. Set it up before sharing the computer. The account database at `data/owner.sqlite3` stores account names, salted password hashes, invitation digests and access state. Member files are under `members/<account-id>/` beside that database. Keep the registry and member folders together in host backups. Use `RAG_ACCOUNT_DB` to configure a different location. Keep it outside the PDF and static directories.
- The avatar opens **Change password** and **Sign out**. Web sessions expire after 12 hours or a server restart. Password changes revoke existing sessions. Signing out clears the current session's recent history. Notes, preferences, briefs and saved searches remain in browser storage. This login controls web access. It does not encrypt local files or isolate people using the same browser profile.
- Setting `RAG_PASSWORD` overrides the local account with a managed `admin` login. Change that password in the environment and restart the server. Set `RAG_HTTPS=1` to require secure cookies when serving over HTTPS. Use a private machine and trusted PDFs. Do not expose this local application directly to the internet.
- Recent searches and temporary API chats live in memory and are separated by signed session cookies. Up to 250 entries per session and 128 sessions are retained. Restarting the server clears this history.
- Saved reports and their quoted passages are stored in the same SQLite database as conversations. Each signed-in account sees its own reports. They survive server restarts, clearing history and PDF removal until you delete the report. Browser backups and folder sync exclude reports.
- Saved PDF conversations are available across sessions for the same account. The owner's default database is `conversations.sqlite3` beside the owner database. Set `RAG_CONVERSATIONS_DB` to override it. Protect and back up this file separately. Signing out, clearing history and removing a PDF leave these threads and their quoted passages on disk. Restore the same file and filename to reopen them, or delete them from Home. A thread deletion leaves recent search history and Notebook entries intact.
- The default dataset is `backend/dataset/`. Uploads are capped at 50 MB. Existing filenames are rejected. Removal moves the original to `backend/dataset/.trash/` and drops its index. **Manage library → Recently removed** restores and reindexes archived files without overwriting another file. On drives without hard links, manually copy the file back under its original name without the eight-character prefix and dash, then reindex. **Removing bundled PDFs changes your Git working tree.**
- Set `RAG_DATASET` and `RAG_INDEX` to use separate library and index directories. Use one server process per index and stop it before running the CLI against the same index. Keep the generated database out of Git.

## Command line and verification

Activate the environment with `backend\venv\Scripts\Activate.ps1` or `source backend/venv/bin/activate`.

```sh
python backend/check_dataset.py
python backend/run_rag.py --limit 3
python backend/run_rag.py --audit --evaluate
python backend/run_rag.py --search-only --paraphrases
python backend/check_evidence.py
python backend/run_rag.py --search-only --query "What is supervised learning?"
python -m unittest discover -s tests -v
node --test tests/frontend.test.js
```

Run with `TEST_CHROMA=1` to include the persistent-index restart test. On PowerShell use `$env:TEST_CHROMA='1'`. The API tests use temporary files and a deterministic encoder. The evidence regression script uses the real library and checks four cited excerpts against their physical pages and four prompts that should receive no answer. These are development examples. CI is configured to run the browser suite in Chromium, Firefox and WebKit.

### Browser tests

```sh
python -m pip install playwright==1.60.0
python -m playwright install chromium
python tests/browser.py
python tests/features_browser.py
python tests/projects_browser.py
python tests/exchange_browser.py
python tests/live_browser.py
python tests/accounts_browser.py
python tests/browser.py --real
```

The first run uses disposable PDFs for upload and removal. The feature suite uses disposable PDFs, a simulated folder and a speech stub where voices are installed. The account suite tests account switching, access revocation and moved citations with temporary accounts. The last run uses your indexed library for read-only PDF checks, including page references and export. Stop your server first. To use an installed Chrome instead of a downloaded browser, set `BROWSER_CHANNEL=chrome`. Screenshots are saved under `data/test-screenshots/` and `data/screenshots/`. They may show library material and are excluded from Git.

The CLI uses the actual encoder. The audit counts passages exceeding its input limit. Evaluation checks six topic questions against one expected document each, using the bundled filenames. The optional paraphrase set asks six indirect questions about the same topics. Hit@k measures how often the reference occurs among the first k passages. MRR@k averages the reciprocal of its first rank, counting misses as zero. Other documents can also answer these questions. Neither measure establishes answer accuracy. The CLI exits nonzero on indexing errors, oversized passages or missed reference documents.

## API

Send JSON objects on POST requests except file uploads. Sign in with `POST /api/auth/login` and a JSON object containing `username` and `password`. Reuse the returned cookie for protected requests and send an empty JSON object to `POST /api/auth/logout` when finished. With `RAG_PASSWORD` configured, API clients can also use HTTP Basic credentials on each library request.

```sh
curl -u admin http://127.0.0.1:5000/api/query -H "Content-Type: application/json" -d '{"question":"What is online gradient descent?","top_k":5,"similarity_threshold":0.3}'
```

| Method and path | Request or result |
| --- | --- |
| GET or POST `/api/auth/members` | Owner lists accounts or creates a one-time invite with `username` |
| POST `/api/auth/join` | Accept an invite with `username`, `code` and `password` |
| POST `/api/auth/members/<id>` | Owner sets `action` to `cancel` for pending invitations or `disable` / `enable` for accounts |
| GET `/api/reports/<id>/audit` | Check cited text, file versions and current page locations in the signed-in library |
| GET `/api/health`, `/api/stats` | Storage mode, document and chunk counts, model and query count |
| POST `/api/process_pdfs` | `{}` for all or `{"limit":3}`. Returns 202 when started |
| GET `/api/process_pdfs/status` | Running state, totals, skipped and failed files |
| POST `/api/process_pdfs/stop` | `{}` requests cancellation at the next checkpoint |
| POST `/api/query` | `question` or `query`, optional `sources` (list of indexed filenames, empty for all), `top_k` (1–20), `similarity_threshold` (0–1), `generate_answer` (boolean). Returns `results`, `answer`, `answer_mode`, `count` and `query_time` |
| POST `/api/query/stream` | Same request. NDJSON events contain `passages` with retrieval time and results, then `complete` with the final answer or `error` |
| GET `/api/scans/<filename>` | Recognized English text by physical page number |
| GET `/api/pdf/trash`, POST `/api/pdf/restore` | List removed PDFs or restore one with its archive `id` |
| POST `/api/chat` | Same options, plus `session_id`. Accepts `message`. For saved chats set `persist` to true and pass exactly one PDF in `sources`. Use the returned `session_id` as `conversation_id` on follow-ups. Short follow-ups can use up to three recent questions |
| GET `/api/conversations` | List saved threads, optionally filtered by `?source=filename.pdf` |
| GET or DELETE `/api/conversations/<id>` | Load saved questions, answers and cited passages or delete a thread |
| GET `/api/chat/<session_id>` | Browser's thread messages |
| GET `/api/documents`, `/api/pdf/list`, `/api/pdf/<filename>` | Indexed documents, all PDFs, or a PDF stream |
| GET `/api/preview/<page>/<filename>` | PNG rendering of one physical page, numbered from 1. The `X-Page-Count` header gives the total |
| POST `/api/upload` | Multipart `file` with header `X-Requested-With: PDFSearch` |
| POST `/api/pdf/remove`, `/api/pdf/remove_all` | `{"filename":"sample.pdf"}` or `{"confirm":"REMOVE ALL"}` |
| GET or POST `/api/reports` | List saved report metadata or save a snapshot with `question`, one to six `sections` and an optional `overview`. Each section takes `file`, `digest`, ordered passage `ids` (up to five), `answer` and `answer_mode`. The overview omits file and digest. |
| GET or DELETE `/api/reports/<id>` | Read a saved report with its quoted text and page numbers, or delete that report |
| POST `/api/reports/<id>/review` | Send `section` (zero-based, or -1 for overview), `revision` (initially 0), `verdict` (supported, partial, unsupported or pending) and optional `note`. Pending clears a review. Stale revisions return 409. |
| GET, POST `/api/rooms` | List participating reviews or create an invitation from a saved answer |
| POST `/api/rooms/join` | Redeem a one-use review invitation |
| GET, POST, DELETE `/api/rooms/<id>` | Read comments, post a comment or close a review |
| GET `/api/billing` | Get current plan and hosting access |
| POST `/api/billing/checkout`, `/api/billing/portal` | Start a Stripe test session if configured |
| GET, POST `/api/workspace/devices` | Read or update the signed-in account's versioned device snapshot |
| POST `/api/reports/<id>/feedback` | Import an explicitly selected reply for one answer |
| DELETE `/api/reports/<id>/feedback/<item>` | Remove an imported reply |
| GET `/api/workspace/backup` | Download the signed-in account's SQLite snapshot of reports, reviews and saved conversations |
| GET or DELETE `/api/query_history` | Read or clear browser history. DELETE with `/<id>` removes one query |
| GET `/api/analytics`, `/api/suggestions` | Session analytics and suggested questions |
| POST `/api/export` | `query`, `results` and `format` (`json` or `csv`). Streams a download |

## Docker

Set a strong `RAG_PASSWORD` in the environment and run `docker compose up --build`. The local port is 5000. Compose mounts the dataset read-write, uses a separate named volume for vectors, accounts, member libraries and research databases and runs Gunicorn with one worker. The image excludes your PDFs and preloads the embedding model. The container uses excerpt mode. The container user (UID 10001) needs write access to the mounted dataset for uploads and removals.
