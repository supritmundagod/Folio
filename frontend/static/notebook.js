/* Notebook entries stay in this browser. Each entry has its own key so saving
   a passage in another tab cannot replace the rest of the notebook. */
const PREFIX = 'folio.note.v1.';
const POSITION = 'folio.position.v1.';

// Difficulty is bounded so that yesterday's mistakes fade after successful recalls.
export function schedule(item, retry, now=Date.now()) {
    const level = retry ? 0 : Math.min(5,(item.level || 0)+1);
    const previous = item.difficulty || 0;
    const difficulty = Math.max(0,Math.min(3,previous+(retry ? 1 : -1)));
    const minutes = retry ? 10 : [0,1440,4320,10080,20160,43200][level] / (1+previous);
    return {...item,level,difficulty,due:now+minutes*60000};
}

const isCard = item => item.prompt && (item.answer || item.chunk_text || item.note);
export function studyPlan(entries, now=Date.now()) {
    const cards = entries.filter(isCard);
    const due = cards.filter(n=>!n.due || n.due<=now)
        .sort((a,b)=>(b.difficulty||0)-(a.difficulty||0) ||
            (a.due||Infinity)-(b.due||Infinity) || a.time-b.time);
    const next = cards.reduce((t,n)=>n.due>now ? Math.min(t,n.due) : t,Infinity);
    return {cards,due,next};
}

export function signature(file) {
    return file ? JSON.stringify([file.filename, file.size, file.modified]) : '';
}

export function sameSource(a, b) {
    return a.version === b.version && a.source_pdf === b.source_pdf &&
        a.page === b.page && a.chunk_text === b.chunk_text;
}

// Only prefill a card with a verbatim excerpt attributed to this specific result.
export function cardAnswer(answer, index, text) {
    const marker = ' [' + index + ']';
    for (const part of (answer || '').split('\n\n')) {
        if (!part.endsWith(marker)) continue;
        const excerpt = part.slice(0, -marker.length).trim();
        if (excerpt && text.includes(excerpt)) return excerpt;
    }
    return '';
}

export function markdown(entries, cite, brief) {
    const escape = text => text.replace(/[\\\x60*_{}[\]()#<>!|~+-]/g, '\\$&');
    const heading = brief ? '# '+escape(brief.title)+(brief.intro?'\n\n'+escape(brief.intro):'') : '# Folio notebook';
    return [heading, ...entries.map(item => {
        const sections = ['## ' + escape(cite(item))];
        if (item.prompt) sections.push('**Question**  \n' + escape(item.prompt));
        if (item.answer) sections.push('**Answer**  \n' + escape(item.answer));
        if (item.chunk_text) sections.push('> ' + escape(item.chunk_text).replaceAll('\n','\n> '));
        if (item.note) sections.push('**Note**  \n' + escape(item.note));
        if (item.tags.length) sections.push('Tags — ' + item.tags.map(escape).join(', '));
        sections.push('Source file — ' + escape(item.source_pdf));
        return sections.join('\n\n');
    })].join('\n\n') + '\n';
}

export function createNotebook(ui) {
    const {$, el, icon, button, iconButton, bar, dialog, closePanel, askConfirm,
        notify, describe, cite, copy, openPDF, state, home, cover, research} = ui;

    const link = el('a');
    link.href = '#notebook';
    link.append(icon('notebook'), 'Notebook');
    document.querySelector('nav').append(link);
    const section = el('section');
    section.id = 'notebook';
    section.hidden = true;
    $('history').after(section);
    const heading = el('div','line page-head');
    const title = el('h1','','Notebook');
    const summary = el('p');
    const intro = el('div');
    intro.append(title, summary);
    const review = button('Review', () => practice(cards()), 'solid', 'cards');
    const download = button('Export', exportNotes, 'outline', 'download');
    const briefs = button('Briefs',()=>research.briefs(notes,visible,signature,markdown),'outline','notebook');
    briefs.title = 'Create or read a research brief';
    const deck = button('Anki',()=>research.exportDeck(cards()),'outline','cards');
    deck.title = 'Export filtered study cards for Anki';
    heading.append(intro, bar(briefs, download, deck, review));
    const filters = el('div','filters');
    const field = el('label','field');
    const query = el('input');
    query.type = 'search';
    query.placeholder = 'Search notebook';
    query.setAttribute('aria-label','Search notebook');
    field.append(icon('search'),query);
    const tags = el('select');
    tags.setAttribute('aria-label','Filter by tag');
    const sort = el('select');
    sort.setAttribute('aria-label','Sort notebook');
    sort.add(new Option('Recently saved','recent'));
    sort.add(new Option('Document & page','source'));
    sort.add(new Option('Due for review','due'));
    const bookFilter = el('select');
    bookFilter.setAttribute('aria-label','Filter notebook by PDF');
    const kind = el('select');
    kind.setAttribute('aria-label','Entry type');
    const projects = el('optgroup');
    projects.label = 'Projects';
    function updateProjects(groups) {
        const selected = bookFilter.value;
        projects.replaceChildren();
        for (const group of groups.filter(g=>g.custom)) {
            const option = new Option(group.name,'project:'+group.id);
            option.sources = new Set(group.files.map(file=>file.filename));
            projects.append(option);
        }
        if (projects.children.length) bookFilter.append(projects);
        else projects.remove();
        bookFilter.value = selected;
        if (bookFilter.selectedIndex<0) bookFilter.selectedIndex = 0;
        if (!section.hidden) draw();
    }
    function openProject(group) {
        query.value = tags.value = '';
        sort.value = 'recent';
        kind.selectedIndex = 0;
        bookFilter.value = 'project:'+group.id;
        toggle.setAttribute('aria-expanded','true');
        location.hash = 'notebook';
    }
    const types = new Map([
        ['All entries',()=>true],
        ['Bookmarks',item=>!item.chunk_text && !item.mark],
        ['Highlights',item=>!!item.mark],
        ['Passages',item=>item.chunk_text && !item.mark],
        ['With notes',item=>item.note.trim()],
        ['Study cards',isCard]
    ]);
    for (const name of types.keys()) kind.add(new Option(name,name));
    const refine = el('div','note-refine');
    refine.id = 'note-refine';
    const countLabel = el('span','','Filters');
    const toggle = button('',()=>{
        toggle.setAttribute('aria-expanded',String(refine.hidden));
        draw();
    },'outline','tune');
    toggle.append(countLabel);
    toggle.setAttribute('aria-controls',refine.id);
    toggle.setAttribute('aria-expanded','false');
    function resetFilters() {
        tags.value = query.value = bookFilter.value = '';
        kind.selectedIndex = 0;
        sort.value = 'recent';
        draw();
        query.focus();
    }
    refine.append(bookFilter,kind,button('Reset',resetFilters,'quiet'));
    filters.append(field,tags,sort,toggle);
    const list = el('div','notes');
    const privacy = el('small','local-note','Saved in this browser on this site. Export a copy before clearing browser data.');
    section.append(heading,filters,refine,list,privacy);
    const resume = el('div','resume');
    resume.hidden = true;
    $('shelf').prepend(resume);
    const pin = iconButton('Bookmark page','bookmark',()=>{});
    pin.id = 'bookmark-page';
    $('zoom').before(pin);
    const buttons = new WeakMap();
    const fileFor = name => state.files.find(file => file.filename === name);
    let notes = [], visible = [], storageWarning = false;

    function read(prefix) {
        const items = [];
        try {
            for (const key of folioStore.keys()) {
                if (!key.startsWith(prefix)) continue;
                try {
                    const item = JSON.parse(folioStore.getItem(key));
                    if (item && typeof item.source_pdf === 'string' && Number.isInteger(item.page)
                            && item.page > 0 && (prefix === POSITION || (PREFIX + item.id === key &&
                                Array.isArray(item.tags) && ['chunk_text','note','prompt'].every(k=>typeof item[k]==='string')))) {
                        items.push(item);
                    }
                } catch { /* Keep other saved items available if one record is unreadable. */ }
            }
        } catch { warn(); }
        return items.sort((a,b) => b.time - a.time);
    }
    function warn() {
        if (!storageWarning) notify('Browser storage is unavailable or full. Changes could not be saved.');
        storageWarning = true;
    }
    function write(key, item) {
        try {
            if (item) folioStore.setItem(key, JSON.stringify(item));
            else folioStore.removeItem(key);
            storageWarning = false;
            return true;
        } catch {
            warn();
            return false;
        }
    }

    function getPosition(name) {
        try {
            const item = JSON.parse(folioStore.getItem(POSITION+name));
            if (item?.version === signature(fileFor(name)) && Number.isInteger(item.page) &&
                item.page >= 1 && item.page <= item.total) return item.page;
        } catch { /* A missing or invalid position starts on the first page. */ }
        return 1;
    }
    function drawResume() {
        const last = read(POSITION).find(item => item.page > 1 &&
            item.version === signature(fileFor(item.source_pdf)));
        resume.hidden = !last;
        if (!last) return;
        const readBook = button('', () => openPDF(last.source_pdf),'resume-link');
        readBook.append(cover(fileFor(last.source_pdf),true),el('span','resume-caption','Continue reading'),el('strong','',describe(last.source_pdf).title),
            el('small','','Page '+last.page+' of '+last.total));
        const progress = el('progress','reading-progress');
        progress.max = last.total;
        progress.value = last.page;
        progress.setAttribute('aria-label','Reading progress');
        const forget = iconButton('Forget reading position','close',() => {
            if (write(POSITION+last.source_pdf,null)) drawResume();
        });
        resume.replaceChildren(readBook,progress,forget);
    }
    function remember(name, page, total) {
        const version = signature(fileFor(name));
        if (!version) return;
        const record = {source_pdf:name, page, total, version, time:Date.now()};
        if (write(POSITION+name, page > 1 ? record : null)) drawResume();
    }

    function saved(source) { return notes.find(n=>sameSource(n,source)); }
    function decorate(node) {
        const source = buttons.get(node);
        const exists = !!saved(source);
        const label = exists ? 'Edit saved '+(source.chunk_text?'passage':'page') :
            (source.chunk_text ? 'Save passage' : 'Bookmark page');
        node.title = label;
        node.setAttribute('aria-label',label);
        node.classList.toggle('is-saved',exists);
        node.replaceChildren(icon('bookmark'));
        if (source.chunk_text) node.append(exists?'Saved':'Save');
    }
    function wire(node, row, question='', answer='') {
        const entry = {source_pdf:row.source_pdf,page:row.page,chunk_text:row.chunk_text || '',
            prompt:question,answer,note:'',tags:[],version:signature(fileFor(row.source_pdf))};
        buttons.set(node,entry);
        node.onclick = () => {
            const previous = saved(entry);
            if (previous) return edit(previous);
            const item = {...entry, id:crypto.randomUUID(),time:Date.now()};
            if (write(PREFIX+item.id,item)) {
                sync();
                if (node !== pin) notify('Saved to Notebook. Choose Saved to add a note.');
                else node.setAttribute('aria-label','Edit saved page');
            }
        };
        decorate(node);
    }
    function saveButton(row, question, answer, index) {
        const node = el('button','save-passage');
        node.type = 'button';
        wire(node,row,question,cardAnswer(answer,index,row.chunk_text));
        return node;
    }
    function wireExcerpt(node,row,question,answer,index) {
        wire(node,row,question,cardAnswer(answer,index,row.chunk_text));
    }
    function saveQuote(row,prompt,answer='') {
        const item = {...row, prompt, answer, note:'', tags:[], version:signature(fileFor(row.source_pdf)),
            id:crypto.randomUUID(), time:Date.now()};
        if (notes.some(note=>sameSource(note,item) && (!answer || note.prompt===prompt))) return true;
        if (!write(PREFIX+item.id,item)) return false;
        sync();
        return true;
    }
    function marks(name) {
        const version=signature(fileFor(name));
        return notes.filter(n=>n.mark && n.source_pdf===name && n.version===version)
            .sort((a,b)=>a.page-b.page || a.mark.boxes[0][1]-b.mark.boxes[0][1]);
    }
    function annotate(row,mark,withNote) {
        const item={...row,mark,prompt:'',answer:'',note:'',tags:[],version:signature(fileFor(row.source_pdf)),
            id:crypto.randomUUID(),time:Date.now()};
        if(withNote) {
            edit(item,true);
            return true;
        }
        if(!write(PREFIX+item.id,item)) return false;
        sync();
        return true;
    }
    function readerButton(row) {
        pin.disabled = !row;
        if (row) wire(pin,row);
        else {
            buttons.delete(pin);
            pin.classList.remove('is-saved');
        }
    }
    function unchanged(item) {
        try {
            const current = JSON.parse(folioStore.getItem(PREFIX+item.id));
            return JSON.stringify(current)===JSON.stringify(item);
        } catch { return false; }
    }
    function removeEntry(item) {
        if (!unchanged(item)) {
            sync();
            notify('This entry changed elsewhere. Check the latest version before deleting.');
            return;
        }
        if (write(PREFIX+item.id,null)) sync();
    }
    function edit(item,creating=false) {
        const prompt = el('input');
        prompt.value = item.prompt;
        prompt.maxLength = 1000;
        prompt.placeholder = 'Add a question for flashcard review';
        const answer = el('textarea');
        answer.className = 'short-answer';
        answer.value = item.answer || '';
        answer.maxLength = 2000;
        answer.placeholder = 'Optional. Defaults to your note or saved passage.';
        const note = el('textarea');
        note.value = item.note;
        note.maxLength = 8000;
        note.placeholder = 'What do you want to remember?';
        const categories = el('input');
        categories.value = item.tags.join(', ');
        categories.maxLength = 240;
        categories.placeholder = 'e.g. regression, exam prep';
        const label = (name, control) => {
            const row = el('label','note-field',name);
            row.append(control);
            return row;
        };
        const error = el('p','warn');
        error.setAttribute('role','alert');
        const extra=[];
        let mark=item.mark;
        if(mark) {
            const colors=el('div','ink-tools');
            colors.append(el('strong','','Highlight'));
            for(const color of ['gold','mint','sky','rose']) {
                const swatch=button('',()=>{
                    mark={...mark,color};
                    for(const node of colors.querySelectorAll('button')) node.setAttribute('aria-pressed',String(node===swatch));
                },'ink-swatch ink-'+color);
                swatch.setAttribute('aria-label','Choose '+color);
                swatch.setAttribute('aria-pressed',String(color===mark.color));
                colors.append(swatch);
            }
            extra.push(colors);
            if(!creating) extra.push(button('Delete highlight',()=>askConfirm('Delete highlight?',
                'This also removes its notebook entry and note.','Delete',()=>removeEntry(item)),'danger-text','trash'));
        }
        function commit(asCopy=false) {
            const updated = {...item,mark, note:note.value.trim(), prompt:prompt.value.trim(), answer:answer.value.trim(),
                tags:[...new Set(categories.value.split(',').map(t=>t.trim().toLowerCase()).filter(Boolean))]};
            if (asCopy || updated.prompt!==item.prompt || updated.answer!==(item.answer||'') ||
                    (!updated.answer && updated.note!==item.note)) {
                delete updated.level;
                delete updated.due;
                delete updated.difficulty;
            }
            if (asCopy) {
                updated.id = crypto.randomUUID();
                updated.time = Date.now();
            } else if (!creating && !unchanged(item)) {
                error.replaceChildren('This entry changed or was removed elsewhere. Keep your draft as a separate entry? ',
                    button('Save a copy',()=>commit(true),'outline'));
                return;
            }
            if (!write(PREFIX+updated.id,updated)) {
                error.textContent = 'Could not save. Check your browser storage or shorten the note.';
                return;
            }
            closePanel();
            sync();
        }
        const save = button('Save changes',()=>commit(),'solid');
        dialog(mark?'Highlight & note':'Edit entry', el('small','',cite(item)),...extra,label('Question',prompt),
            label('Flashcard answer',answer),label('Your note',note),
            label('Tags, separated by commas',categories),error,bar(button('Cancel',closePanel),save));
        note.focus();
    }

    function cards() {
        return visible.filter(isCard);
    }
    function practice(deck) {
        let index = 0;
        const again = [];
        function turn() {
            if (index === deck.length) {
                const actions = bar(button('Finish',closePanel,'outline'));
                if (again.length) actions.append(button('Review missed cards',()=>practice(again),'solid'));
                dialog('Round complete',el('p','', (deck.length-again.length)+' of '+deck.length+' marked as known.'),actions);
                return;
            }
            const item = deck[index];
            const front = el('h3','prompt',item.prompt);
            const back = el('div','study-back');
            if (item.answer) back.append(el('p','card-answer',item.answer));
            if (item.note) back.append(el('p','note-text',item.note));
            if (item.chunk_text && item.chunk_text !== item.answer) {
                const quote = el('blockquote','',item.chunk_text);
                if (item.answer || item.note) {
                    const details = el('details');
                    details.append(el('summary','','Original passage'),quote);
                    back.append(details);
                } else back.append(quote);
            }
            back.append(el('small','',cite(item)));
            const answer = button('Reveal answer',()=>{
                const next = retry => {
                    if (!unchanged(item)) {
                        closePanel();
                        sync();
                        notify('This card changed elsewhere. Restart review to use the latest entries.');
                        return;
                    }
                    const updated = schedule(item,retry);
                    if (write(PREFIX+item.id,updated)) {
                        Object.assign(item,updated);
                        sync();
                    } else notify('Could not save the review schedule.');
                    if (retry) again.push(item);
                    index++;
                    turn();
                };
                answer.replaceWith(back,bar(button('Review again',()=>next(true),'outline'),
                    button('Got it',()=>next(false),'solid','check')));
                back.scrollTop=0;
                back.tabIndex=0;
                back.focus();
            },'solid');
            const progress = el('progress','review-progress');
            progress.max = deck.length;
            progress.value = index+1;
            progress.setAttribute('aria-label','Review progress');
            dialog('Card '+(index+1)+' of '+deck.length,progress,front,answer);
            $('panel').scrollTop=0;
            answer.focus();
        }
        turn();
    }
    function exportNotes() {
        const blob = new Blob([markdown(visible,cite)], {type:'text/markdown;charset=utf-8'});
        const a = el('a');
        a.download = 'folio-notebook.md';
        a.href = URL.createObjectURL(blob);
        a.click();
        setTimeout(()=>URL.revokeObjectURL(a.href),1000);
    }

    function renderEntry(item) {
        const entry = el('article','entry');
        const file = fileFor(item.source_pdf);
        const source = button('',()=>openPDF(item.source_pdf,item.page,false,item.chunk_text),'source');
        source.title = cite(item);
        source.disabled = !file || signature(file) !== item.version;
        const caption = el('span','entry-caption');
        caption.append(el('strong','',describe(item.source_pdf).title),
            el('small','',(item.mark?'Highlight':item.chunk_text?'Passage':'Bookmark')+' · Page '+item.page));
        source.append(source.disabled ? icon('bookmark') : cover(file,true),caption);
        if (!source.disabled) source.append(icon('upRight'));
        const header = el('div','line');
        header.append(source,el('small','',new Date(item.time).toLocaleDateString(undefined,
            {month:'short',day:'numeric',year:'numeric'})));
        entry.append(header);
        if (source.disabled && state.stats) entry.append(el('small','warn','The original PDF is missing or has changed.'));
        if (item.prompt) entry.append(el('h3','prompt',item.prompt));
        if (item.due && item.prompt) entry.append(el('small','review-date',item.due<=Date.now() ?
            'Due for review' : 'Next review · '+new Date(item.due).toLocaleDateString()));
        if (item.answer) entry.append(el('p','card-answer',item.answer));
        if (item.chunk_text) {
            const quote = el('blockquote','clip',item.chunk_text);
            if(item.mark) {
                quote.classList.add('ink-'+item.mark.color);
                quote.style.borderLeftColor='var(--pigment)';
            }
            entry.append(quote);
            if (item.chunk_text.length > 120) {
                const expand = button('Show passage',()=>{
                    const short = quote.classList.toggle('clip');
                    expand.textContent = short?'Show passage':'Show less';
                    expand.setAttribute('aria-expanded',!short);
                },'quiet');
                expand.setAttribute('aria-expanded','false');
                entry.append(expand);
                requestAnimationFrame(()=>{
                    if (quote.clientHeight) expand.hidden = quote.scrollHeight <= quote.clientHeight;
                });
            }
        }
        if (item.note) entry.append(el('p','note-text',item.note));
        const labels = el('div','tags');
        for (const tag of item.tags) labels.append(button('#'+tag,()=>{tags.value=tag; draw();}));
        const actions = bar(button(item.note?'Edit note':'Add note',()=>edit(item),'quiet','edit'),
            iconButton('Copy entry','copy',()=>copy([item.prompt,item.answer,item.note,item.chunk_text,cite(item)].filter(Boolean).join('\n\n'))),
            iconButton('Remove entry','trash',()=>askConfirm('Remove entry?',
                'This removes the saved entry and its notes from this browser. The PDF stays in your library.',
                'Remove',()=>removeEntry(item))));
        const bottom = el('div','line entry-actions');
        bottom.append(labels,actions);
        const body=el('div','entry-body');
        body.append(...Array.from(entry.children).slice(1),bottom);
        entry.append(body);
        return entry;
    }
    function draw() {
        const term = query.value.toLowerCase().trim();
        const matchesType = types.get(kind.value);
        const sources = bookFilter.selectedOptions[0]?.sources;
        const matchesBook = item=>sources ? sources.has(item.source_pdf) :
            !bookFilter.value || item.source_pdf===bookFilter.value;
        visible = notes.filter(item=>matchesType(item) && matchesBook(item) &&
            (!tags.value || item.tags.includes(tags.value)) &&
            [cite(item),item.prompt,item.answer || '',item.note,item.chunk_text,...item.tags].some(text=>text.toLowerCase().includes(term)));
        if (sort.value === 'source') visible.sort((a,b) => a.source_pdf.localeCompare(b.source_pdf) || a.page-b.page);
        if (sort.value === 'due') visible = studyPlan(visible).due;
        const count = cards().length;
        summary.textContent = (visible.length===notes.length?'':visible.length+' of ')+notes.length+
            (notes.length===1?' entry':' entries')+' · '+count+(count===1?' study card':' study cards');
        review.disabled = !count;
        deck.disabled = !count;
        briefs.disabled = !visible.length && !research.hasBriefs();
        review.title = count ? 'Review the matching questions' : 'Add a question and a note or passage to make a card';
        download.disabled = !visible.length;
        download.title = 'Export matching entries as Markdown';
        filters.hidden = privacy.hidden = !notes.length;
        const active = Number(!!bookFilter.value) + Number(kind.selectedIndex>0);
        countLabel.textContent = active ? 'Filters ('+active+')' : 'Filters';
        refine.hidden = !notes.length || toggle.getAttribute('aria-expanded')!=='true';
        heading.lastElementChild.hidden = !notes.length && !research.hasBriefs();
        list.replaceChildren();
        if (!notes.length) {
            const empty = el('div','empty');
            empty.append(icon('notebook'),el('h2','','Keep a passage for later'),
                el('p','','Choose Save under a search result or bookmark a page in the reader. Add a question and a note to make a study card.'),
                button('Search your library',home,'outline','search'));
            list.append(empty);
        } else if (!visible.length) {
            list.append(el('p','empty','No matching entries.'),button('Reset filters',resetFilters,'outline'));
        } else list.append(...visible.map(renderEntry));
    }
    function sync() {
        notes = read(PREFIX);
        document.dispatchEvent(new Event('folio-notes'));
        const selected = bookFilter.value;
        const sources = new Set(notes.map(item=>item.source_pdf));
        bookFilter.replaceChildren(new Option('All PDFs',''));
        for(const file of [...sources].sort((a,b)=>describe(a).title.localeCompare(describe(b).title))) {
            const option = new Option(describe(file).title,file);
            option.title = file;
            bookFilter.add(option);
        }
        if (projects.children.length) bookFilter.append(projects);
        if (sources.has(selected) || [...projects.children].some(opt=>opt.value===selected)) bookFilter.value=selected;
        const previous = tags.value;
        tags.replaceChildren(new Option('All tags',''));
        const values = new Set(notes.flatMap(item => item.tags));
        for (const value of [...values].sort()) tags.add(new Option(value,value));
        if (values.has(previous)) tags.value=previous;
        document.querySelectorAll('.save-passage, #bookmark-page').forEach(node=>{
            if (buttons.has(node)) decorate(node);
        });
        drawResume();
        if (!section.hidden) draw();
    }
    query.oninput = bookFilter.onchange = kind.onchange = tags.onchange = sort.onchange = draw;
    folioStore.onChange(event=>{
        if (!event.key || event.key.startsWith(PREFIX) || event.key.startsWith(POSITION)) sync();
    });
    sync();
    return {draw,sync,saveButton,saveQuote,wireExcerpt,readerButton,position:getPosition,remember,cardAnswer,
        entries:()=>notes,edit,practice,studyPlan,updateProjects,openProject,marks,annotate,
        positions:()=>read(POSITION).filter(item=>item.page>1 && item.version===signature(fileFor(item.source_pdf)))};
}
