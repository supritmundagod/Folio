'use strict';

const $ = id => document.getElementById(id);
const {icon} = art;
const number = n => n.toLocaleString('en-US');
const state = {files: [], scope: [], queries: [], results: [], question: '', stats: null};
const defaults = {count: 5, threshold: 0.3, answer: true};
const prefs = {...defaults, ...JSON.parse(folioStore.getItem('folio.preferences') || '{}')};
let messageTimer, notebook, collections, shelfPosition, recovery, research, dashboard, ink;
function el(tag, cls = '', text = '') {
    const item = document.createElement(tag);
    item.className = cls;
    item.textContent = text;
    return item;
}
function button(label, action, cls = '', image = '') {
    const item = el('button', cls, label);
    item.type = 'button';
    if (image) item.prepend(icon(image));
    item.addEventListener('click', action);
    return item;
}
function iconButton(label, image, action) {
    const item = button('', action, 'icon', image);
    item.title = label;
    item.setAttribute('aria-label', label);
    return item;
}
function notify(text) {
    $('toast').textContent = text;
    clearTimeout(messageTimer);
    messageTimer = setTimeout(() => $('toast').textContent = '', 4800);
}
async function api(path, body, method = body === undefined ? 'GET' : 'POST', signal) {
    const upload = body instanceof FormData;
    const response = await folioFetch('/api/' + path, {
        signal, method, headers: upload ? {'X-Requested-With':'PDFSearch'} : {'Content-Type':'application/json'},
        body: upload ? body : JSON.stringify(body)
    });
    if (!response.ok) {
        if (response.status === 401 && path !== 'auth/password') location.reload();
        const error = await response.json().catch(() => ({}));
        throw Object.assign(new Error(error.error || 'Request failed (' + response.status + ')'),{status:response.status});
    }
    return path === 'export' ? response.blob() : response.json();
}
window.addEventListener('unhandledrejection', e => notify(e.reason.message || 'Could not complete request.'));
function dialog(title, ...children) {
    $('panel-title').textContent = title;
    $('panel-body').replaceChildren(...children);
    if (!$('panel').open) $('panel').showModal();
}
function closePanel() { $('panel').close(); }
function bar(...items) {
    const item = el('div', 'actions');
    item.append(...items);
    return item;
}
function askConfirm(title, message, label, action, typed = false) {
    const input = el('input');
    input.placeholder = 'Type REMOVE ALL to confirm';
    input.setAttribute('aria-label', input.placeholder);
    const yes = button(label, async () => {
        yes.disabled = true;
        try {
            await action();
            closePanel();
        } finally { yes.disabled = false; }
    }, 'danger');
    if (typed) {
        yes.disabled = true;
        input.oninput = () => yes.disabled = input.value !== 'REMOVE ALL';
    }
    dialog(title, el('p', '', message), ...(typed ? [input] : []), bar(button('Cancel', closePanel), yes));
}
function navigation() {
    const tab = ['search','library','history','notebook'].includes(location.hash.slice(1)) ? location.hash.slice(1) : 'home';
    for (const link of document.querySelectorAll('nav a')) {
        const name = link.hash.slice(1);
        $(name).hidden = name !== tab;
        if (name === tab) link.setAttribute('aria-current','page');
        else link.removeAttribute('aria-current');
    }
    document.title = 'Folio · ' + ({home:'Home',search:'Search', history:'History', library:'Library', notebook:'Notebook'})[tab];
    $('toast').textContent = '';
    if (tab === 'home') dashboard.draw();
    if (tab === 'notebook') notebook.draw();
    if (tab === 'history') loadHistory();
    if (tab === 'library') refresh();
    if (tab === 'search') requestAnimationFrame(shelfArrows);
    window.scrollTo(0,0);
}
function theme(value) {
    document.documentElement.dataset.theme = value;
    $('theme').replaceChildren(icon(value === 'dark' ? 'sun' : 'moon'));
    $('theme').title = value === 'dark' ? 'Use light theme' : 'Use dark theme';
    $('theme').setAttribute('aria-label', $('theme').title);
}

function setScope(files, group = null) {
    state.scope = files;
    $('scope-label').textContent = group?.name || (files.length === 1 ? describe(files[0]).title :
        files.length ? files.length + ' documents' : 'All documents');
    $('choose').classList.toggle('active', !!files.length);
    collections.select(group);
}
function scopeDialog(edit = false, group = null, files = state.scope, onSave) {
    const selection = new Set(group?.names || files);
    const indexed = state.files.filter(file=>file.chunks);
    const available = new Set(indexed.map(file=>file.filename));
    const missing = (group?.names || []).filter(file=>!available.has(file));
    const type = onSave ? 'project' : 'collection';
    const name = el('input');
    name.placeholder = onSave ? 'Project name' : 'Collection name';
    name.setAttribute('aria-label', name.placeholder);
    name.maxLength = 50;
    name.value = group?.name || '';
    const goal = el('input');
    goal.placeholder = 'Research question (optional)';
    goal.setAttribute('aria-label','Research question');
    goal.maxLength = 240;
    goal.value = group?.goal || '';
    const error = el('small','warn');
    error.setAttribute('role','alert');
    const filter = el('input');
    filter.type = 'search';
    filter.placeholder = 'Find a document';
    filter.setAttribute('aria-label', filter.placeholder);
    const list = el('div','choices');
    const apply = button('', () => {
        if (edit) {
            error.textContent = collections.save(group, name.value.trim(), [...selection],goal.value.trim(),onSave);
            if (!error.textContent) closePanel();
            return;
        }
        const names = [...selection];
        if (names.length !== state.scope.length || !state.scope.every(file => selection.has(file))) setScope(names);
        closePanel();
        $('question').focus();
    },'solid');
    function label() {
        apply.textContent = edit ? 'Save '+type+' (' + selection.size + ')' :
            selection.size ? 'Use selection (' + selection.size + ')' : 'Use all documents';
    }
    function draw() {
        list.replaceChildren();
        const files = indexed.filter(file => matches(file, filter.value));
        for(const filename of missing) {
            if(filename.toLowerCase().includes(filter.value.trim().toLowerCase()))
                files.push({filename,title:filename+' (unavailable)'});
        }
        for (const file of files) {
            const row = el('label');
            const box = el('input');
            box.type = 'checkbox';
            box.checked = selection.has(file.filename);
            box.onchange = () => {
                if (box.checked) selection.add(file.filename);
                else selection.delete(file.filename);
                label();
            };
            if(!file.chunks) row.classList.add('warn');
            row.append(box, file.title);
            list.append(row);
        }
        if (!files.length) list.textContent = 'No indexed documents match.';
        label();
    }
    filter.oninput = draw;
    draw();
    const controls = bar(button('Clear selection', () => {
        selection.clear();
        draw();
    }), apply);
    if (edit) {
        dialog((group ? 'Edit ' : 'New ')+type, name, goal,
            ...(onSave ? [el('small','','Choose indexed PDFs. This project also appears in Collections.')] : []),
            ...(missing.length ? [el('small','warn','Unavailable PDFs stay in the '+type+' unless you deselect them.')] : []),
            filter, list, error, controls,
            ...(group ? [button('Delete '+type, () => collections.remove(group,onSave), 'danger-text', 'trash')] : []));
        name.focus();
    } else {
        dialog('Search within', filter, list, controls,
            button('Save selection as collection', () => scopeDialog(true, null, [...selection]), 'quiet', 'plus'));
        filter.focus();
    }
}
function options() {
    const count = el('select');
    for (const n of [3,5,10,15,20]) count.add(new Option(n + ' passages', n));
    count.value = prefs.count;
    const threshold = el('input');
    Object.assign(threshold, {type:'range', min:0, max:1, step:0.05, value:prefs.threshold});
    const output = el('output');
    threshold.oninput = () => output.textContent = Math.round(threshold.value * 100) + '%';
    threshold.oninput();
    const check = el('input');
    check.type = 'checkbox';
    check.checked = prefs.answer;
    const limit = el('label','setting','Results');
    limit.append(count);
    const minimum = el('label','setting','Minimum similarity');
    minimum.append(output, threshold);
    const generate = el('label','setting');
    generate.append(check, 'Include a cited answer');
    dialog('Search options',limit, minimum, el('small','','Lower the threshold to include more passages.'),
        generate, bar(button('Reset defaults', () => {
            count.value = defaults.count;
            threshold.value = defaults.threshold;
            check.checked = defaults.answer;
            threshold.oninput();
        }), button('Save options', () => {
            Object.assign(prefs, {count:Number(count.value),threshold:Number(threshold.value),answer:check.checked});
            folioStore.setItem('folio.preferences', JSON.stringify(prefs));
            showPreferences();
            closePanel();
        },'solid')));
}
function showPreferences() {
    $('options').classList.toggle('active', Object.keys(defaults).some(k => prefs[k] !== defaults[k]));
}

function highlight(node, passage, question) {
    const terms = question.toLowerCase().split(/\s+/).filter(w => w.length > 2);
    const lower = passage.toLowerCase();
    let start = 0;
    if (lower.length === passage.length) {
        while (start < passage.length) {
            let next = passage.length, size = 0;
            for (const term of terms) {
                const at = lower.indexOf(term, start);
                if (at !== -1 && at < next) {
                    next = at;
                    size = term.length;
                }
            }
            if (!size) break;
            node.append(passage.slice(start, next), el('mark', '', passage.slice(next, next + size)));
            start = next + size;
        }
    }
    node.append(passage.slice(start));
}
async function copy(text) {
    await navigator.clipboard.writeText(text);
    notify('Copied to clipboard');
}
function cite(row) {
    const {title, author} = describe(row.source_pdf);
    return [title,author,'p. ' + row.page].filter(Boolean).join(', ');
}
function answerContext(answer, results) {
    const details = el('details','answer-context');
    details.append(el('summary','','Read in context'));
    for (const part of answer.split('\n\n')) {
        const match = /^([\s\S]+) \[(\d+)\]$/.exec(part);
        if (!match) continue;
        const [,quote,index] = match;
        const row = results[Number(index)-1];
        if (!row) continue;
        const source = row.chunk_text;
        const start = source.indexOf(quote);
        if (start < 0 || source.trim() === quote.trim()) continue;
        const before = source.slice(0,start);
        const after = source.slice(start+quote.length);
        const text = el('p');
        text.append(before.length > 300 ? '… '+before.slice(-300).replace(/^\S*\s*/,'') : before,
            el('mark','',quote),after.length > 180 ? after.slice(0,180).replace(/\s*\S*$/,'')+'…' : after);
        details.append(text,button('['+index+'] '+describe(row.source_pdf).title+' · p. '+row.page,
            () => openPDF(row.source_pdf,row.page),'quiet','upRight'));
        if (before.trim() && /^(?:this|these|those|such|they|it)\b/i.test(quote)) details.open = true;
    }
    if (details.childElementCount > 1) $('answer').append(details);
}
function displayResults(data, question) {
    const {results, answer, answer_mode} = data;
    state.results = results;
    state.question = question;
    $('results').hidden = false;
    $('searched').textContent = question;
    $('timing').textContent = results.length + (results.length === 1 ? ' passage' : ' passages') +
        ' · ' + Number(data.query_time).toFixed(2) + ' s';
    const box = $('answer');
    box.hidden = !answer;
    box.replaceChildren();
    if (data.waiting || answer_mode === 'insufficient' || data.interrupted) {
        box.hidden = false;
        box.setAttribute('role','status');
        if (data.waiting) box.append(el('span','spinner'),' Preparing a cited answer…');
        else box.append(el('p','',data.interrupted || 'The matches are too weak to support an answer. Check the passages or try a more specific question.'));
    }
    if (answer) {
        const heading = el('div', 'line');
        const label = answer_mode === 'ollama' ? 'Generated answer' : 'From the text';
        heading.append(el('h3','',label),button('Copy with sources', () => {
            const bibliography = results.flatMap((row, i) =>
                answer.includes('['+(i+1)+']') ? ['['+(i+1)+'] '+cite(row)] : []);
            copy(answer + '\n\n' + bibliography.join('\n'));
        },'quiet','copy'));
        const body = el('div','answer-text');
        for (const part of answer.split(/(\[\d+\])/)) {
            const ref = /^\[(\d+)\]$/.exec(part);
            const row = ref && results[Number(ref[1])-1];
            if (row) {
                const quote = answer_mode === 'extractive' ? notebook.cardAnswer(answer,Number(ref[1]),row.chunk_text) : '';
                const link = button(part, () => openPDF(row.source_pdf, row.page, false, quote || row.chunk_text), 'citation');
                link.title = cite(row);
                link.setAttribute('aria-label','Open source ' + ref[1] + ', page ' + row.page);
                body.append(link);
            } else body.append(part);
        }
        box.append(heading,body);
        if (answer_mode === 'extractive') answerContext(answer,results);
    }
    const list = $('passages');
    if (data.event === 'complete') {
        list.querySelectorAll('.save-passage').forEach((node,i) => {
            if (answer_mode === 'extractive') notebook.wireExcerpt(node, results[i],question,answer,i+1);
        });
        return;
    }
    list.replaceChildren();
    $('expand').textContent = 'Expand all';
    results.forEach((row,i) => {
        const card = el('article','passage');
        card.dataset.index = i;
        const title = button('[' + (i+1) + '] ' + describe(row.source_pdf).title,
            () => openPDF(row.source_pdf, row.page, false, row.chunk_text),'source');
        title.append(el('span','','p. ' + row.page), icon('upRight'));
        const text = el('p','clip');
        highlight(text, row.chunk_text, question);
        const toggle = button('Read more', () => {
            toggle.textContent = text.classList.toggle('clip') ? 'Read more' : 'Show less';
            toggle.setAttribute('aria-expanded', !text.classList.contains('clip'));
        }, 'read-more');
        toggle.setAttribute('aria-expanded','false');
        const details = el('div','line');
        details.append(el('span','',Math.round(row.similarity_score*100)+'% similarity'),
            bar(toggle, notebook.saveButton(row, question, answer_mode === 'extractive' ? answer : '', i+1),
                iconButton('Copy passage','copy', () => copy(row.chunk_text + '\n' + cite(row)))));
        card.append(title,text,details);
        list.append(card);
        requestAnimationFrame(() => {
            if (text.clientHeight) toggle.hidden = text.scrollHeight <= text.clientHeight;
        });
    });
    collections.showSources(results, data.related || []);
}
async function streamQuery(payload, signal, receive) {
    const response = await folioFetch('/api/query/stream', {method:'POST', signal,
        headers:{'Content-Type':'application/json'}, body:JSON.stringify(payload)});
    if (!response.ok) throw new Error((await response.json()).error || 'Search failed');
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = '';
    for (;;) {
        const {value,done} = await reader.read();
        if (done) throw new Error('Answer interrupted. Try again.');
        buffer += value;
        const lines = buffer.split('\n');
        buffer = lines.pop();
        for (const line of lines) {
            if (!line || signal.aborted) continue;
            const data = JSON.parse(line);
            if (data.event === 'error') throw new Error(data.error);
            receive(data);
            if (data.event === 'complete') return;
        }
    }
}
let pending;
function searchView(active) {
    $('search').classList.toggle('working', active);
    $('suggestions').hidden = $('shelf').hidden = active;
    $('results').hidden = $('search-state').hidden = true;
}
function home() {
    pending?.abort();
    searchView(false);
    $('question').value = '';
    setScope([]);
    location.hash = 'search';
    $('question').focus({preventScroll:true});
    window.scrollTo(0,0);
}
async function search(settings = prefs) {
    const question = $('question').value.trim();
    if (!question) return $('question').focus();
    pending?.abort();
    const controller = pending = new AbortController();
    searchView(true);
    const status = $('search-state');
    status.hidden = false;
    status.replaceChildren(el('span', 'spinner'), 'Searching your library…', button('Cancel', () => {
        controller.abort();
        searchView(false);
    }));
    $('submit').disabled = true;
    window.scrollTo(0,0);
    let first;
    try {
        const payload = {question, top_k:settings.count, similarity_threshold:settings.threshold,
            generate_answer:settings.answer, sources:[...state.scope]};
        research.bindSearch(payload);
        await streamQuery(payload,controller.signal,data=>{
            if (data.event === 'passages') {
                first = data;
                if (!data.results.length) {
                    status.replaceChildren(el('h2','','No matching passages'),
                        el('p','','Try another question, select more documents or lower the similarity threshold.'),
                        ...data.related.map(name=>button('Read '+describe(name).title,()=>openPDF(name),'quiet','book')),
                        bar(button('New search',home),research.pin,button('Adjust options',options,'outline')));
                    return;
                }
                status.hidden = true;
                displayResults({...data,query_time:data.retrieval_time,waiting:payload.generate_answer},question);
            } else if (first?.results.length) displayResults({...first,...data},question);
        });
    } catch (err) {
        if (controller.signal.aborted) return;
        if (first?.results.length) displayResults({...first,event:'complete',interrupted:err.message,query_time:first.retrieval_time},question);
        else status.replaceChildren(el('p','',err.message),
            bar(button('New search',home),button('Retry',()=>search(settings),'solid')));
    } finally {
        if (pending === controller) $('submit').disabled = false;
    }
}
async function download(format) {
    const blob = await api('export',{format,query:state.question,results:state.results});
    const link = el('a');
    link.href = URL.createObjectURL(blob);
    link.download = 'folio-results.'+format;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href),1000);
    closePanel();
}
function expandAll() {
    const expand = $('expand').textContent === 'Expand all';
    document.querySelectorAll('.read-more').forEach(node => {
        if ((node.getAttribute('aria-expanded') === 'true') !== expand) node.click();
    });
    $('expand').textContent = expand ? 'Collapse all' : 'Expand all';
}

function describe(filename) {
    const [raw, author = ''] = filename.replace(/\.pdf$/i,'').replace(/^\d+\.-/, '').split('-Author-');
    const title = raw.replace(/[-_]+/g,' ').replace(/\b(Machine|Deep|Supervised|Unsupervised|Neural|Learning|Techniques|Introduction|Algorithms|Networks|Classifiers|Book|Little|Clustering|Artificial|Intelligence)\b/gi,
        word => word[0].toUpperCase()+word.slice(1).toLowerCase()).replace(/K Means/gi,'K-Means');
    return {title,author:author.replaceAll('-',' ').replace('Fran ois','François').replace('P draig','Pádraig')};
}
function matches(file, term) {
    return (file.title+' '+file.author+' '+file.filename).toLowerCase().includes(term.trim().toLowerCase());
}
const featured = ['1.','51.','34.','52.','44.','31.','29.','72.','40.','50.'];
function priority(file) {
    const n = featured.indexOf(file.filename.split('-')[0]);
    return n === -1 ? featured.length : n;
}
function cover(file, small=false) {
    const idx = file.design;
    const node = el('span','cover c'+(idx%8)+(small?' mini':''));
    if (!small) {
        const name = el('span','cover-title',file.title);
        if (file.title.length > 32) name.classList.add('long');
        node.append(name,el('span','cover-author',byline(file) || 'PDF'));
    }
    node.append(art.pattern(idx));
    node.setAttribute('aria-hidden','true');
    return node;
}
function byline(file) {
    if (file.author.length <= 23) return file.author;
    const first = file.author.split(/\s+and\s+/i)[0];
    return first !== file.author && first.length <= 20 ? first+' et al.' : file.author;
}
function renderShelf() {
    const books = $('books');
    books.replaceChildren();
    for (const file of collections.shelfFiles()) {
        const slot = el('div','book-slot');
        const item = button('', () => openPDF(file.filename),'book');
        item.title = [file.title,file.author].filter(Boolean).join(' · ');
        item.setAttribute('aria-label','Read '+file.title);
        item.append(cover(file),el('span','book-name',file.title),
            el('span','byline',byline(file) || 'PDF · '+file.size_mb+' MB'));
        slot.append(item,collections.star(file));
        books.append(slot);
    }
    if (!state.files.length) books.append(button('Add your first PDF',upload,'outline','plus'));
    requestAnimationFrame(shelfArrows);
}
function shelfArrows() {
    const list = $('books');
    if (!list.clientWidth) return;
    $('prev').disabled = list.scrollLeft < 2;
    $('next').disabled = list.scrollLeft + list.clientWidth >= list.scrollWidth - 2;
    const total = list.childElementCount;
    const step = list.children[1]?.offsetLeft - list.firstElementChild?.offsetLeft;
    shelfPosition.hidden = !step || list.scrollWidth <= list.clientWidth + 2;
    $('prev').hidden = $('next').hidden = shelfPosition.hidden;
    if (!shelfPosition.hidden) {
        const start = Math.round(list.scrollLeft/step);
        const end = Math.min(total,start+Math.round(list.clientWidth/step));
        shelfPosition.textContent = (start+1)+'–'+end+' of '+total;
    }
}
function moveShelf(step) {
    const list = $('books');
    const width = list.children[1]?.offsetLeft - list.firstElementChild?.offsetLeft;
    if (width) list.scrollBy({left:width*step*Math.round(list.clientWidth/width),
        behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
}
const documentRows = new Map();
let catalogue;
function fileSize(file) {
    return file.size < 1024 ? file.size+' B' : file.size < 1024**2 ? Math.round(file.size/1024)+' KB' : file.size_mb+' MB';
}
function documentActions(file) {
    const search = button('Search this PDF',()=>searchFile(file.filename),'quiet','search');
    search.disabled = !file.chunks;
    dialog(file.title,el('small','',[file.author,fileSize(file),
        file.chunks ? number(file.chunks)+' passages' : 'Needs indexing'].filter(Boolean).join(' · ')),
        search,button('Remove PDF',()=>remove(file),'danger-text','trash'));
}
function setupCatalogue() {
    const sort=$('sort');
    const toggle=iconButton('Sort and filter','tune',()=>{
        toggle.setAttribute('aria-expanded',String(toggle.getAttribute('aria-expanded')!=='true'));
    });
    toggle.id='filter-toggle';
    toggle.className='outline';
    toggle.setAttribute('aria-expanded','false');
    toggle.setAttribute('aria-controls','sort status');
    sort.before(toggle);
    const headings=el('div');
    headings.id='catalogue-head';
    $('documents').before(headings);
    sort.add(new Option('Most passages','chunks'));
    for(const [key,title,reverse] of [
        ['title','Title','Title Z–A'], ['author','Author','Author Z–A'],
        ['chunks','Passages','Fewest passages'], ['size','Size','Smallest first']
    ]) {
        sort.add(new Option(reverse,key+'-reverse'));
        const label=button(title,()=>{
            sort.value=sort.value===key ? key+'-reverse' : key;
            renderLibrary();
        });
        label.dataset.sort=key;
        headings.append(label);
    }
    return {toggle,headings};
}
function renderLibrary() {
    if ($('library').hidden) return;
    const [order,reverse] = $('sort').value.split('-');
    const filter = $('status').value;
    catalogue.toggle.classList.toggle('active',filter!=='all' || order!=='title' || !!reverse);
    for (const label of catalogue.headings.children) {
        const active=label.dataset.sort===order;
        label.setAttribute('aria-pressed',String(active));
        label.dataset.direction=['title','author'].includes(order)!==!!reverse ? 'ascending' : 'descending';
        label.title=active ? 'Sorted '+label.dataset.direction+'. Click to reverse.' : 'Sort by '+label.textContent.toLowerCase();
    }
    const files = collections.libraryFiles().filter(f => matches(f,$('find').value) &&
        (filter === 'all' || (filter === 'ready') === Boolean(f.chunks)));
    files.sort((a,b) => ['author','title'].includes(order) ? a[order].localeCompare(b[order]) : b[order]-a[order]);
    if (reverse) files.reverse();
    const list = $('documents');
    const nodes = [];
    list.replaceChildren();
    catalogue.headings.hidden = collections.isGrid() || !files.length;
    if (!state.files.length) {
        const start=el('div','first-book');
        const intro=el('div');
        intro.append(el('h2','','Start with a question'),
            el('p','','Add a PDF, then search its pages. Open a citation to check the passage or save it to your notebook.'),
            button('Add your first PDF',upload,'solid','plus'),
            el('small','',(state.stats?.ocr?'Text PDFs or English scans':'Searchable PDFs')+' · 50 MB per file'));
        start.append(art.engraving(),intro);
        list.append(start);
    } else if(!files.length) list.append(el('p','empty','No matches. Try another title or change your filters.'));
    for (const file of files) {
        const cached = documentRows.get(file);
        if (cached && cached.grid === collections.isGrid()) {
            cached.row.querySelector('.star').replaceWith(collections.star(file));
            nodes.push(cached.row);
            continue;
        }
        const row = el('div','document');
        const read = button('',() => openPDF(file.filename),'row-main');
        read.title = [file.title,file.author].filter(Boolean).join(' · ');
        const info = el('span','book-info');
        const author = el('small','book-author',file.author || '—');
        author.title = file.author;
        const size = el('small','file-size',fileSize(file));
        info.append(el('strong','',file.title),author);
        read.append(cover(file,!collections.isGrid()),info);
        const count = el('small',file.chunks?'passage-count':'passage-count warn',file.chunks ? number(file.chunks) : 'Needs indexing');
        if(file.chunks) count.append(el('span','',' passages'));
        const find = iconButton('Search '+file.title,'search',() => searchFile(file.filename));
        find.disabled = !file.chunks;
        const more = iconButton('More actions for '+file.title,'more',()=>documentActions(file));
        more.classList.add('file-actions');
        more.setAttribute('aria-haspopup','dialog');
        row.append(read,count,size,bar(collections.star(file),find,
            iconButton('Remove '+file.title,'trash',() => remove(file)),more));
        documentRows.set(file,{grid:collections.isGrid(),row});
        nodes.push(row);
    }
    list.append(...nodes);
}
async function refresh() {
    try {
        const [stats, data] = await Promise.all([api('stats'),api('pdf/list')]);
        state.stats = stats;
        documentRows.clear();
        $('compare').disabled = stats.total_documents < 2;
        state.files = data.pdfs.map(f => ({...f,...describe(f.filename),recent:f.modified}))
            .sort((a,b) => priority(a)-priority(b) || a.title.localeCompare(b.title));
        state.files.forEach((file,i) => file.design = i);
        research.drawSearches();
        $('connection').hidden = true;
        const count = stats.total_documents;
        $('overview').textContent = count ? number(count) +
            (count === 1?' indexed PDF':' indexed PDFs') + ' · ' + number(stats.total_chunks) +
            (stats.total_chunks === 1?' searchable passage':' searchable passages') : 'Start with a PDF to get answers with page references.';
        $('inventory').textContent = data.count + (data.count === 1?' PDF':' PDFs') + ' · ' + count + ' indexed · ' +
            number(stats.total_chunks)+' passages';
        $('storage').textContent = stats.storage === 'persistent' ? 'Stored on this device' : 'Temporary index';
        const empty = state.files.filter(f => !f.chunks).length;
        $('needs-index').hidden = !empty;
        if (empty) $('needs-index').replaceChildren(empty+' PDF'+(empty === 1?' needs':'s need')+' indexing.',
            button('Index now',() => indexFiles(null),'outline'));
        if (state.scope.some(name => !state.files.some(f => f.filename === name && f.chunks))) {
            setScope([]);
            notify('A selected file is no longer available. Scope reset to all documents.');
        }
        collections.refresh();
        notebook.sync();
        dashboard.draw();
    } catch (err) {
        $('connection').hidden = false;
        $('overview').textContent = 'Library unavailable';
        console.error(err);
    }
}
function searchFile(name) {
    if ($('panel').open) closePanel();
    if ($('reader').open) $('reader').close();
    home();
    setScope([name]);
}
let readingTools;
let previewRequest, pageURL, readingFile, tracking, pageSlider, workspace, workspaceImport;
function toggleStudy(show) {
    if(show) readingTools?.hideSplit();
    $('study').hidden = !show;
    $('study-toggle').setAttribute('aria-expanded',show);
    if (show) $('study').querySelector('textarea,input,button')?.focus();
    else $('study-toggle').focus();
}
function setupPageSlider() {
    pageSlider = el('input','page-slider');
    Object.assign(pageSlider,{type:'range',min:1,step:1});
    pageSlider.setAttribute('aria-label','Jump to page');
    pageSlider.oninput = () => {
        $('page').value = pageSlider.value;
        pageSlider.setAttribute('aria-valuetext','Page '+pageSlider.value+' of '+pageSlider.max);
    };
    pageSlider.onchange = () => openPDF(readingFile,Number(pageSlider.value),tracking);
    $('within').parentElement.before(pageSlider);
    $('study-toggle').onclick = () => toggleStudy($('study').hidden);
}
async function openPDF(name, page, remember = page === undefined, quote = '', initialThread, initialTab) {
    ink.reset();
    readingTools?.silence();
    tracking = remember;
    page ??= notebook.position(name);
    previewRequest?.abort();
    const request = previewRequest = new AbortController();
    readingFile = name;
    const reader = $('reader');
    $('reader-title').textContent = describe(name).title;
    $('reader-title').title = $('reader-title').textContent;
    $('original').href = accountURL('/api/pdf/' + encodeURIComponent(name)) + '#page=' + page;
    $('within').disabled = !state.files.some(f=> f.filename===name && f.chunks);
    $('reading').textContent = 'Loading page…';
    workspace?.resetLayer();
    $('study-toggle').disabled = true;
    $('page-image').hidden = true;
    $('page').value = page;
    $('pages').textContent = '…';
    $('back').disabled = $('forward').disabled = $('page').disabled = true;
    if (!reader.open) pageSlider.disabled = true;
    notebook.readerButton(null);
    if (!reader.open) reader.showModal();
    try {
        let total, blob;
        try {
            if (!document.body.hasAttribute('data-workspace')) throw Error('Study tools have not been built.');
            workspaceImport ??= import('./build/workspace.js');
            workspace = await workspaceImport;
            request.signal.throwIfAborted();
            ({total,blob} = await workspace.pagePreview(name,page,request.signal,quote));
            request.signal.throwIfAborted();
            workspace.mount($('study'),{name,page,total,save:notebook.saveQuote,initialThread,initialTab,
                edit:notebook.edit,marks:notebook.marks,
                jump:(n,excerpt)=>openPDF(name,n,remember,excerpt),close:()=>toggleStudy(false)});
            $('study-toggle').hidden = $('study-toggle').disabled = false;
            if(initialThread || initialTab) toggleStudy(true);
        } catch (error) {
            if (request.signal.aborted) return;
            console.warn('Using the image preview',error);
            workspace?.resetLayer();
            $('study-toggle').hidden = $('study').hidden = true;
            const response = await folioFetch('/api/preview/'+page+'/'+encodeURIComponent(name), {signal:request.signal});
            if (!response.ok) throw new Error('Preview unavailable');
            total = Number(response.headers.get('X-Page-Count'));
            blob = await response.blob();
        }
        if (request.signal.aborted) return;
        if (pageURL) URL.revokeObjectURL(pageURL);
        $('page-image').src = pageURL = URL.createObjectURL(blob);
        $('page-image').alt = describe(name).title+', page '+page+'. Open the original PDF for selectable text.';
        $('page-image').hidden = false;
        $('reading').textContent = '';
        $('pages').textContent = total;
        $('page').max = total;
        pageSlider.max = total;
        pageSlider.value = page;
        pageSlider.disabled = total < 2;
        pageSlider.oninput();
        $('page').disabled = false;
        $('back').disabled = page <= 1;
        $('forward').disabled = page >= total;
        notebook.readerButton({source_pdf:name, page});
        ink.show(name,page);
        if (remember) notebook.remember(name, page, total);
        $('paper').scrollTop = 0;
    } catch (err) {
        if (!request.signal.aborted) $('reading').textContent = 'Preview unavailable. Use the arrow above to open the original PDF.';
    }
}
function turnPage(delta) {
    if (!$('page').disabled) {
        const page = Math.max(1,Math.min(Number($('page').max),Number($('page').value)+delta));
        openPDF(readingFile,Math.floor(page),tracking);
    }
}

let activeUpload;
function upload() {
    if (activeUpload) return activeUpload();
    const input = el('input');
    Object.assign(input,{type:'file',accept:'.pdf,application/pdf',multiple:true,hidden:true});
    const zone = button('Choose PDFs or drop them here',() => input.click(),'drop','upload');
    zone.append(el('small','',(state.stats?.ocr?'Text PDFs or English scans':'Searchable PDFs')+' · Up to 50 MB per file'));
    const feedback = el('div','feedback');
    feedback.setAttribute('role','status');
    const show = () => dialog('Upload PDFs',input,zone,feedback);
    async function add(files) {
        if (activeUpload || !files.length) return;
        activeUpload = show;
        zone.disabled = true;
        feedback.replaceChildren();
        let added = 0, stopped = false;
        const indexed = [];
        const failed = [];
        const progress = el('strong');
        const stop = button('Stop after this file',()=>{
            stopped = true;
            stop.disabled = true;
            stop.textContent = 'Stopping after this file…';
        },'outline');
        const controls = bar(button('Continue browsing',closePanel,'quiet'),stop);
        feedback.append(progress,controls);
        try {
            for (const [i,file] of files.entries()) {
                if (stopped) break;
                progress.textContent = 'Processing '+(i+1)+' of '+files.length;
                stop.hidden = i===files.length-1;
                const item = el('p','',file.name+' · Indexing…');
                feedback.append(item);
                try {
                    if (!/\.pdf$/i.test(file.name) || file.size > 50*1024**2)
                        throw new Error('Choose a PDF up to 50 MB.');
                    const form = new FormData();
                    form.append('file',file);
                    const result = await api('upload',form);
                    indexed.push(result.filename);
                    added++;
                    item.textContent = file.name+' · Indexed'+(result.duplicates?.length ?
                        ' · Same content as '+result.duplicates.join(', ') : '');
                } catch (err) {
                    failed.push(file);
                    item.textContent = file.name+' · '+err.message;
                    item.className = 'warn';
                }
            }
            controls.remove();
            progress.textContent = added+' of '+files.length+' files indexed';
            if (failed.length) feedback.append(button('Retry failed files',()=>add(failed),'outline'));
            await refresh();
            if (!$('panel').open || !feedback.isConnected) notify(added+' of '+files.length+' files indexed');
            else {
                const actions=bar(button('Done',closePanel,'solid'));
                if(indexed.length) actions.prepend(button(indexed.length===1?'Search this PDF':'Search these PDFs',()=>{
                    closePanel();
                    home();
                    setScope(indexed);
                    requestAnimationFrame(()=>$('question').focus());
                },'quiet','search'));
                feedback.append(actions);
            }
        } finally { activeUpload = undefined; zone.disabled = false; input.value = ''; }
    }
    input.onchange = () => add(Array.from(input.files));
    for (const event of ['dragover','dragleave','drop']) zone.addEventListener(event,e => {
        e.preventDefault();
        zone.classList.toggle('over', event === 'dragover');
        if (event === 'drop') add(Array.from(e.dataTransfer.files));
    });
    show();
}
function remove(file) {
    const bulk = !file;
    askConfirm(bulk?'Remove all documents?':'Remove document?',
        (bulk ? 'All PDFs' : '“'+file.title+'”')+' will move to the .trash folder and leave the search index.',
        bulk?'Remove all':'Remove', async () => {
            const result = bulk ? await api('pdf/remove_all',{confirm:'REMOVE ALL'}) :
                await api('pdf/remove',{filename:file.filename});
            home();
            location.hash = 'library';
            await refresh();
            notify(result.failed_count ? result.failed_count+' documents could not be removed.' : 'Moved to .trash');
        },bulk);
}
let pollTimer;
async function pollStatus(started=false) {
    clearTimeout(pollTimer);
    const data = await api('process_pdfs/status');
    $('progress').hidden = !data.running;
    if (data.running) {
        const done = data.successful+data.failed;
        $('index-status').textContent = 'Indexing '+done+' of '+data.total+' · '+(data.current_file || 'Starting…');
        $('index-meter').max = data.total || 1;
        $('index-meter').value = done;
        pollTimer = setTimeout(() => pollStatus(true),1100);
    } else if (started) {
        await refresh();
        const report = (data.cancelled?'Stopped. ':'')+(data.successful-data.skipped)+' indexed · '+
            data.skipped+' unchanged · '+data.failed+' failed';
        if (data.failed || data.error) dialog('Index report', el('p','',data.error || report),
            ...data.failed_files.map(name => el('p','warn',name)));
        else notify(report);
    }
}
async function indexFiles(limit) {
    await api('process_pdfs',{limit});
    closePanel();
    pollStatus(true);
}
async function comparePDFs() {
    const {showComparison} = await import('./build/compare.js');
    const files = state.files.filter(f=>f.chunks);
    if (files.length<2) return notify('Index at least two PDFs to compare them.');
    const node = el('div','compare-host');
    dialog('Compare PDFs',node);
    const dispose = showComparison(node,{files,question:$('question').value,open:openPDF,save:notebook.saveQuote});
    $('panel').addEventListener('close',dispose,{once:true});
}
function manage() {
    dialog('Manage library',el('p','','Scan the dataset folder for new or changed PDFs. Unchanged documents will be skipped.'),
        bar(button('Index first 3',() => indexFiles(3),'outline'),button('Index all PDFs',() => indexFiles(null),'solid')),
        bar(button('Device sync',recovery.devices.open,'quiet','drive'),button('Folder sync',recovery.sync,'quiet','drive')),
        bar(button('Recently removed',recovery.trash,'quiet','history'),button('Backup & restore',recovery.backup,'quiet','download')),
        button('Remove all documents',()=>remove(null),'danger-text','trash'));
}

function repeatQuery(row, settings) {
    if (row.sources?.some(name => !state.files.some(f=> f.filename===name && f.chunks))) {
        return notify('An original source is unavailable. Restore or index it before repeating this search.');
    }
    home();
    setScope(row.sources || []);
    $('question').value = row.question;
    search(settings);
}
function drawHistory() {
    const list = $('queries');
    list.replaceChildren();
    const filter = $('find-history').value.trim().toLowerCase();
    for (const row of state.queries.filter(q => q.question.toLowerCase().includes(filter))) {
        const item = el('div','document');
        const repeat = button('',() => repeatQuery(row),'row-main');
        const file = row.sources?.length === 1 && state.files.find(f=>f.filename === row.sources[0]);
        repeat.append(file ? cover(file,true) : icon('history'));
        repeat.title = 'Search again';
        const info = el('span');
        const date = new Date(row.timestamp).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'});
        const scope = file ? file.title : row.sources?.length ? row.sources.length+' selected' : '';
        info.append(el('strong','',row.question), el('small','',date+' · '+row.result_count+
            (row.result_count === 1?' result':' results')+(scope?' · '+scope:'')));
        repeat.append(info);
        item.append(repeat,iconButton('Remove search','trash',async () => {
            await api('query_history/'+row.id,undefined,'DELETE');
            loadHistory();
        }));
        list.append(item);
    }
    if (!list.children.length) {
        const empty = el('div','empty');
        empty.append(el('h2','',filter?'No matching searches':'No searches yet'),
            el('p','',filter?'Try a different word or clear the filter.':'Your questions from this session will appear here.'),
            filter ? button('Clear filter',()=>{ $('find-history').value=''; drawHistory(); },'outline') :
                button('Search the library',home,'outline','search'));
        list.append(empty);
    }
}
async function loadHistory() {
    research.drawSearches();
    const [data, activity] = await Promise.all([api('query_history?limit=250'),api('analytics')]);
    state.queries = data.queries.reverse();
    $('history').querySelector('.page-head p').textContent=data.total+(data.total===1?' search':' searches')+' this session';
    $('insights').hidden = $('clear').disabled = !data.total;
    $('find-history').closest('label').hidden = $('clear').hidden = !data.total;
    $('activity').textContent = data.total+(data.total === 1 ? ' search' : ' searches')+' · '+
        activity.average_results+(activity.average_results === 1 ? ' result' : ' results')+' on average';
    const max = Math.max(1,...activity.query_timeline.map(t=>t.count));
    $('timeline').replaceChildren(...activity.query_timeline.map(t=>{
        const col = el('span');
        if (!t.count) col.className = 'idle';
        col.style.height = Math.max(3,t.count/max*100)+'%';
        col.title = t.hour+' · '+t.count+' searches';
        col.setAttribute('aria-label',col.title);
        return col;
    }));
    $('insights').querySelector('.session-timing')?.remove();
    const timing = activity.performance;
    if (timing && timing.retrieval_ms !== null) {
        const block = el('div','session-timing');
        block.append(el('h3','','Search performance'));
        const metric = (label,value) => {
            const row = el('div','line');
            row.append(el('span','',label),el('strong','',value));
            block.append(row);
        };
        metric('Median retrieval',number(timing.retrieval_ms)+' ms');
        if (timing.answer_ms !== null) metric('Median time to answer',number(timing.answer_ms)+' ms');
        metric('Insufficient evidence',number(timing.insufficient));
        $('insights').append(block);
    }
    const unique = new Map();
    for (const row of activity.top_queries) {
        if (!unique.has(row.query)) unique.set(row.query,row);
    }
    $('top-queries').replaceChildren(...[...unique.values()].slice(0,4).map(q=>{
        const row = el('div','line');
        row.append(el('span','',q.query), String(q.result_count));
        return row;
    }));
    drawHistory();
}
async function initialize() {
    const [{createNotebook}, {createCollections}, {createRecovery}, {createResearch}, {deviceSync}] = await Promise.all([
        import('./notebook.js'), import('./collections.js'), import('./recovery.js'), import('./research.js'), import('./devices.js')
    ]);
    $('search').querySelector('.intro h1').textContent='Search your library';
    for(const section of ['library','history']) $(section).querySelector('h1 span')?.remove();
    research = createResearch({$,el,button,iconButton,icon,bar,dialog,closePanel,askConfirm,notify,
        describe,cite,openPDF,state,repeatQuery});
    recovery = createRecovery({el,dialog,bar,button,closePanel,api,refresh,notify,deviceSync});
    if(await recovery.devices.start()) return;
    notebook = createNotebook({$, el, icon, button, iconButton, bar, dialog, closePanel, askConfirm,
        notify, describe, cite, copy, openPDF, state, home, cover, research});
    collections = createCollections({$, el, icon, button, iconButton, bar, dialog, closePanel, askConfirm,
        notify, describe, state, setScope, scopeDialog, cover, openPDF, renderShelf, renderLibrary, notebook});
    const {installInk}=await import('./ink.js');
    ink=installInk({$,el,button,notebook,notify});
    const {createDashboard}=await import('./dashboard.js');
    const {addResearchTools}=await import('./report.js');
    const {createReviews}=await import('./review.js');
    const {evidencePanel}=await import('./evidence.js');
    const [{peerTools},{claimPanel}]=await Promise.all([import('./peer.js'),import('./claims.js')]);
    const {collaboration}=await import('./live.js');
    const live=collaboration({el,button,bar,dialog,api,copy});
    const peers=peerTools({el,button,bar,dialog,api,live});
    const reviews=createReviews({el,button,bar,api});
    const reports=addResearchTools({$,el,button,iconButton,bar,dialog,api,state,describe,openPDF,notebook,copy,refresh,reviews,evidencePanel,peers,claimPanel});
    dashboard=createDashboard({$,el,icon,button,iconButton,bar,api,state,notebook,cover,describe,cite,openPDF,
        home,upload,askConfirm,collections,scopeDialog,setScope,reports,research,chapter:art.chapter});
    if ($('account')) {
        const {setupHeader}=await import('./header.js');
        setupHeader({$,el,bar,button,dialog,closePanel,api,state,notebook,research,reports,copy,live,
            cover,openPDF,cite,matches,notify});
    }
    document.querySelectorAll('[data-icon]').forEach(node => node.replaceWith(icon(node.dataset.icon)));
    $('engraving').append(art.engraving());
    shelfPosition = el('small','shelf-position');
    $('prev').before(shelfPosition);
    for (const control of [$('manage'),$('clear')]) {
        control.title = control.textContent.trim();
        control.setAttribute('aria-label',control.title);
    }
    setupPageSlider();
    const {readerTools}=await import('./reader-tools.js');
    readingTools=readerTools({$,el,button,iconButton,bar,state,describe,toggleStudy,copy,
        current:()=>({name:readingFile,page:Number($('page').value)})});
    theme(document.documentElement.dataset.theme);
    $('theme').onclick = () => {
        const value = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
        theme(value);
        folioStore.setItem('theme',value);
    };
    $('about').onclick = async () => {
        const data = await api('stats');
        dialog('Library details',el('p','','Folio searches PDFs on this device. Each numbered reference opens its source page.'),
            ...[['Indexed PDFs',data.total_documents],['Passages',number(data.total_chunks)],['Embedding model',data.model_name],
                ['Runtime',data.runtime],['Scan recognition',data.ocr?'English':'Off'],['Storage',data.storage === 'persistent' ? 'Saved on disk' : 'Temporary'],['Searches this session',data.query_count]]
                .map(([label,value]) => bar(el('span','',label),el('strong','',value))),
            el('small','','“From the text” shows excerpts. “Generated answer” uses local Ollama. Check AI answers against the cited passages.'));
    };
    document.querySelectorAll('[data-upload]').forEach(node=>node.onclick=upload);
    document.querySelectorAll('[data-close]').forEach(node=>node.onclick=()=>node.closest('dialog').close());
    document.querySelectorAll('dialog').forEach(box=>box.addEventListener('click',event=>{
        if (event.target === box) {
            const r=box.getBoundingClientRect();
            if (event.clientX<r.left || event.clientX>r.right || event.clientY<r.top || event.clientY>r.bottom) box.close();
        }
    }));
    $('reader').onclose = () => {
        if ($('paper').classList.contains('zoomed')) $('zoom').click();
        previewRequest?.abort();
        $('study').hidden = $('study-toggle').hidden = true;
        $('study-toggle').setAttribute('aria-expanded','false');
        workspace?.dispose();
        if (pageURL) URL.revokeObjectURL(pageURL);
        $('page-image').removeAttribute('src');
    };
    $('zoom').onclick = () => {
        const paper = $('paper');
        const ratio = (paper.scrollTop + paper.clientHeight / 2) / paper.scrollHeight;
        const zoomed = paper.classList.toggle('zoomed');
        paper.scrollLeft = (paper.scrollWidth - paper.clientWidth) / 2;
        paper.scrollTop = paper.scrollHeight * ratio - paper.clientHeight / 2;
        $('zoom').replaceChildren(icon(zoomed ? 'zoomOut' : 'zoomIn'));
        $('zoom').title = zoomed ? 'Fit page width' : 'Zoom in';
        $('zoom').setAttribute('aria-label', $('zoom').title);
    };
    $('back').onclick = () => turnPage(-1);
    $('forward').onclick = () => turnPage(1);
    $('page').onchange = () => turnPage(0);
    $('within').onclick = () => searchFile(readingFile);
    $('reader').onkeydown = e => {
        if (e.target.closest('input,textarea,select,#study,.second-reader')) return;
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') turnPage(e.key === 'ArrowLeft' ? -1 : 1);
    };
    $('choose').onclick = () => scopeDialog();
    $('options').onclick = options;
    showPreferences();
    $('ask').onsubmit = e => { e.preventDefault(); search(); };
    $('question').onkeydown = e => {
        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
            e.preventDefault();
            if (!$('submit').disabled) search();
        }
    };
    $('reset').onclick = home;
    document.querySelector('.brand').onclick = () => { location.hash='home'; };
    $('expand').onclick = expandAll;
    $('export').onclick = () => dialog('Export passages',
        el('p','','Download the current search results with source titles, page numbers and similarity scores.'),
        bar(button('JSON',() => download('json'),'outline','download'),button('CSV',() => download('csv'),'solid','download')));
    $('suggestions').append(el('span','','Try asking'),
        ...['What is supervised learning?', 'How does clustering work?', 'Explain neural networks'].map(q=>
            button(q,()=>{$('question').value=q; search();},'', 'upRight')));
    $('prev').onclick = () => moveShelf(-1);
    $('next').onclick = () => moveShelf(1);
    $('books').onscroll = shelfArrows;
    window.addEventListener('resize',shelfArrows);
    catalogue=setupCatalogue();
    $('manage').onclick = manage;
    $('compare').onclick = comparePDFs;
    $('stop').onclick = async () => { await api('process_pdfs/stop',{}); $('index-status').textContent = 'Stopping…'; };
    $('retry').onclick = refresh;
    $('find').oninput = $('status').onchange = $('sort').onchange = renderLibrary;
    $('find-history').oninput = drawHistory;
    $('clear').onclick = () => askConfirm('Clear history?', 'This clears recent searches and chat messages in this session. Saved searches and reports are kept.', 'Clear history',
        async () => { await api('query_history',undefined,'DELETE'); await loadHistory(); });
    document.addEventListener('keydown',e=>{
        if (e.key.toLowerCase()==='k' && (e.ctrlKey || e.metaKey) && !document.querySelector('dialog[open]')) {
            e.preventDefault();
            location.hash='search';
            $('question').focus();
            $('question').select();
        }
    });
    window.addEventListener('hashchange',navigation);
    navigation();
    if (location.hash !== '#library') refresh();
    pollStatus();
}
initialize();
