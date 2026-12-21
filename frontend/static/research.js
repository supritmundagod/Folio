const SEARCH = 'folio.search.v1.';
const BRIEF = 'folio.brief.v1.';

export function searchKey(row) {
    return JSON.stringify([row.question, [...row.sources].sort(), row.top_k,
        row.similarity_threshold, row.generate_answer]);
}

export function ankiText(cards, cite) {
    // Anki uses the first field for duplicate checks. Preserve distinct prompts for different sources.
    const html = value => value.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
        .replaceAll('"','&quot;').replace(/\r\n?|\n/g,'<br>').replaceAll('\t',' ');
    const rows = ['#separator:tab', '#html:true', '#tags column:3', '#columns:Front\tBack\tTags'];
    for (const item of cards) {
        if (!item.prompt || !(item.answer || item.note || item.chunk_text)) continue;
        const key = item.id.replace(/[^a-zA-Z0-9]/g,'');
        const front = '<div>'+html(item.prompt)+'</div><!--folio'+key+'-->';
        const answer = [item.answer, item.note, item.chunk_text].filter(Boolean);
        const back = [...new Set(answer)].map(html).join('<br><br>') + '<br><br><small>'+html(cite(item))+'</small>';
        const tags = item.tags.map(t=>t.trim().replace(/[^\p{L}\p{N}_-]+/gu,'_')).filter(Boolean);
        rows.push([front, back, tags.join(' ')].join('\t'));
    }
    return rows.join('\n')+'\n';
}

function download(text, filename, type='text/plain') {
    const url = URL.createObjectURL(new Blob([text],{type:type+';charset=utf-8'}));
    const link = document.createElement('a');
    link.href=url;
    link.download=filename;
    link.click();
    setTimeout(()=>URL.revokeObjectURL(url),1500);
}

export function createResearch(ui) {
    const {$,el,button,iconButton,icon,bar,dialog,closePanel,askConfirm,notify,describe,cite,
        openPDF,state,repeatQuery}=ui;
    function records(prefix) {
        const rows=[];
        try {
            for(const key of folioStore.keys()) {
                if(!key.startsWith(prefix)) continue;
                try {
                    const row=JSON.parse(folioStore.getItem(key));
                    if(key===prefix+row.id && Array.isArray(prefix===SEARCH ? row.sources : row.entries)) rows.push(row);
                } catch { /* Ignore damaged individual records. */ }
            }
        } catch { return []; }
        return rows.sort((a,b)=>b.time-a.time);
    }
    function store(prefix, item, remove=false) {
        try {
            if(remove) folioStore.removeItem(prefix+item.id);
            else folioStore.setItem(prefix+item.id,JSON.stringify(item));
            return true;
        } catch {
            notify('Browser storage unavailable. Back up Folio and free some space.');
            return false;
        }
    }

    let current;
    const pin=el('button');
    pin.type='button';
    pin.id='pin-query';
    const actions=bar(pin);
    $('export').before(actions);
    actions.append($('export'));
    const pinned=el('section');
    pinned.id='pinned';
    pinned.hidden=true;
    pinned.setAttribute('aria-label','Saved searches');
    const feed=el('div','history-feed');
    const side=el('aside','history-side');
    feed.append($('find-history').closest('label'),$('queries'));
    side.append(pinned,$('insights'));
    $('history').append(feed,side);
    function matching() {
        if(current) return records(SEARCH).find(row=>searchKey(row)===searchKey(current));
    }
    function bindSearch(payload) {
        current=payload;
        if(!pin.isConnected) actions.prepend(pin);
        const saved=matching();
        pin.setAttribute('aria-pressed',String(!!saved));
        pin.title=saved?'Remove saved search':'Save this search in History';
        pin.setAttribute('aria-label',saved?'Remove saved search':'Save search');
        pin.replaceChildren(icon('bookmark'),el('span','',saved?'Saved':'Save search'));
    }
    function removeSearch(row) {
        if(!store(SEARCH,row,true)) return;
        drawSearches();
        notify('Saved search removed.');
    }
    pin.onclick=()=>{
        const saved=matching();
        if(saved) return removeSearch(saved);
        if(store(SEARCH,{...current,id:crypto.randomUUID(),time:Date.now()})) {
            drawSearches();
            notify('Search saved in History.');
        }
    };
    function drawSearches() {
        if(current) bindSearch(current);
        const list=pinned;
        const rows=records(SEARCH);
        list.hidden=!rows.length;
        list.replaceChildren();
        if(!rows.length) return;
        list.append(el('h2','','Saved searches'));
        const indexed=new Set(state.files.filter(f=>f.chunks).map(f=>f.filename));
        for(const item of rows) {
            const unavailable=item.sources.filter(name=>!indexed.has(name));
            const scope=item.sources.length ? item.sources.map(name=>describe(name).title).join(', ') : 'All documents';
            const detail=[scope,'Up to '+item.top_k+' results',Math.round(item.similarity_threshold*100)+'% minimum',
                item.generate_answer?'Cited answer':'Passages only'].join(' · ');
            const run=button('',()=>runSaved(item),'row-main');
            run.disabled=!state.stats || !!unavailable.length;
            const text=el('span');
            text.append(el('strong','',item.question),el('small','',detail));
            if(state.stats && unavailable.length) text.append(el('small','warn','Restore or index '+unavailable.join(', ')));
            run.append(icon('bookmark'),text);
            run.title=detail;
            const row=el('div','document');
            row.append(run,iconButton('Remove saved search','trash',()=>removeSearch(item)));
            list.append(row);
        }
    }
    folioStore.onChange(event=>{
        if(!event.key || event.key.startsWith(SEARCH)) drawSearches();
    });
    // Print a normal-flow copy, outside the modal's scroll box, so long briefs paginate.
    let printCopy;
    window.addEventListener('beforeprint',()=>{
        printCopy?.remove();
        const sheet=$('panel').querySelector('.brief-sheet');
        if(!sheet || !$('panel').open || $('reader').open || sheet.dataset.incomplete) return;
        printCopy=sheet.cloneNode(true);
        printCopy.id='print-brief';
        document.body.append(printCopy);
    });
    window.addEventListener('afterprint',()=>printCopy?.remove());

    function exportDeck(cards) {
        download(ankiText(cards,cite),'folio-anki.txt');
        notify(cards.length+' study '+(cards.length===1?'card':'cards')+' exported. Import the text file in Anki.');
    }

    // Drafts store ordered references to notes so edits stay in sync.
    const hasBriefs=()=>records(BRIEF).length>0;
    function briefs(notes, filtered, signature, markdown) {
        const byId=new Map(notes.map(n=>[n.id,n]));
        const missing=draft=>draft.entries.filter(id=>!byId.has(id)).length;
        function showList() {
            const items=records(BRIEF);
            if(!items.length && filtered.length) return edit();
            const list=el('div','brief-list');
            for(const item of items) {
                const read=button('',()=>preview(item),'brief-name');
                const count=missing(item);
                read.append(el('strong','',item.title),el('small',count?'warn':'',
                    item.entries.length+' entries · '+new Date(item.time).toLocaleDateString()+
                    (count?' · '+count+' missing':'')));
                list.append(bar(read,iconButton('Edit brief','edit',()=>edit(item)),
                    iconButton('Delete brief','trash',()=>askConfirm('Delete brief?',
                        'Your notebook entries will stay in place.','Delete',()=>store(BRIEF,item,true)))));
            }
            if(!items.length) list.append(el('p','','Save passages in Notebook to start a brief.'));
            const create=button('New brief',()=>edit(),'solid','plus');
            create.disabled=!filtered.length;
            dialog('Research briefs',list,bar(el('small','',filtered.length+' entries in current filter'),create));
        }
        function edit(draft) {
            const title=el('input');
            Object.assign(title,{value:draft?.title || '',maxLength:120,placeholder:'e.g. How clustering algorithms differ'});
            const intro=el('textarea','short-answer');
            Object.assign(intro,{value:draft?.intro || '',maxLength:4000,placeholder:'Write your conclusion or working hypothesis…'});
            const field=(text,input)=>{
                const label=el('label','note-field',text);
                label.append(input);
                return label;
            };
            const initial=draft ? draft.entries.filter(id=>byId.has(id)) : filtered.map(n=>n.id);
            const selected=new Set(initial);
            const order=[...new Set([...initial,...filtered.map(n=>n.id)])];
            const list=el('div','brief-picker');
            const count=el('strong');
            const error=el('small','warn');
            error.setAttribute('role','alert');
            if(draft && missing(draft)) error.textContent='Saving will drop '+missing(draft)+' deleted entries from the brief.';
            const submit=button('Save & preview',()=>{
                const item={id:draft?.id || crypto.randomUUID(),title:title.value.trim(),
                    intro:intro.value.trim(),entries:order.filter(id=>selected.has(id)),time:Date.now()};
                if(!item.title) {
                    title.focus();
                    error.textContent='Enter a title for your brief.';
                    return;
                }
                if(!store(BRIEF,item)) {
                    error.textContent='Could not save this brief. Check your browser storage.';
                    return;
                }
                preview(item);
            },'solid');
            function update() {
                count.textContent=selected.size+' selected';
                submit.disabled=!selected.size;
            }
            function draw() {
                list.replaceChildren();
                order.forEach((id,i)=>{
                    const entry=byId.get(id);
                    const check=el('input');
                    check.type='checkbox';
                    check.checked=selected.has(id);
                    check.onchange=()=>{
                        if(check.checked) selected.add(id);
                        else selected.delete(id);
                        update();
                    };
                    const label=el('label');
                    const info=el('span');
                    info.append(el('small','',cite(entry)),el('span','',entry.note || entry.answer ||
                        entry.chunk_text || entry.prompt || 'Page bookmark'));
                    label.append(check,info);
                    const row=el('div','brief-choice');
                    row.append(label);
                    for(const offset of [-1,1]) {
                        const target=i+offset;
                        const move=iconButton(offset<0?'Move entry up':'Move entry down','down',()=>{
                            [order[i],order[target]]=[order[target],order[i]];
                            draw();
                            const controls=list.children[target].querySelectorAll('button');
                            const same=controls[offset<0?0:1];
                            (same.disabled?controls[offset<0?1:0]:same).focus();
                        });
                        move.disabled=target<0 || target>=order.length;
                        row.append(move);
                    }
                    list.append(row);
                });
                update();
            }
            draw();
            const select=(all)=>{
                selected.clear();
                if(all) order.forEach(id=>selected.add(id));
                draw();
            };
            dialog(draft?'Edit brief':'New research brief',field('Brief title',title),field('Introduction (optional)',intro),
                bar(count,button('Select all',()=>select(true),'quiet'),button('Clear selection',()=>select(false),'quiet')),
                list,el('small','','Includes the selected quotes, answers and notes. Editing a notebook entry updates your saved brief.'),
                error,bar(button('Cancel',closePanel,'quiet'),submit));
            $('panel').scrollTop=0;
            title.focus();
        }
        function preview(item) {
            const entries=item.entries.map(id=>byId.get(id)).filter(Boolean);
            const sheet=el('article','brief-sheet');
            const sources=new Set(entries.map(n=>n.source_pdf));
            sheet.append(el('small','brief-kicker','Folio   /   Research brief   ·   '+sources.size+(sources.size===1?' source':' sources')),
                el('h2','',item.title));
            if(item.intro) sheet.append(el('p','brief-intro',item.intro));
            const missingCount=missing(item);
            if(missingCount) {
                sheet.dataset.incomplete='true';
                sheet.append(el('p','warn',missingCount+' deleted entries. Edit the brief or restore those notes before exporting.'));
            }
            entries.forEach((entry,i)=>{
                const part=el('section');
                const file=state.files.find(f=>f.filename===entry.source_pdf);
                const source=button('['+(i+1)+'] '+cite(entry),()=>openPDF(entry.source_pdf,entry.page,false,entry.chunk_text),'brief-cite');
                source.disabled=!file || signature(file)!==entry.version;
                part.append(source);
                if(source.disabled) part.append(el('small','warn','Original PDF missing or changed.'));
                if(entry.prompt) part.append(el('h3','',entry.prompt));
                if(entry.answer) part.append(el('p','',entry.answer));
                if(entry.chunk_text) part.append(el('blockquote','',entry.chunk_text));
                if(entry.note) part.append(el('p','brief-note',entry.note));
                sheet.append(part);
            });
            const save=button('Markdown',()=>download(markdown(entries,cite,item),'folio-brief.md','text/markdown'),'outline','download');
            const print=button('Print / PDF',()=>window.print(),'solid');
            print.disabled=save.disabled=!entries.length || !!missingCount;
            const controls=bar(button('All briefs',showList,'quiet','left'),button('Edit brief',()=>edit(item),'quiet','edit'),
                save,print);
            controls.classList.add('brief-controls');
            dialog('Brief preview',controls,sheet);
            $('panel').scrollTop=0;
        }
        showList();
    }
    function runSaved(item) {
        repeatQuery(item,{count:item.top_k,threshold:item.similarity_threshold,answer:item.generate_answer});
    }
    return {bindSearch,drawSearches,exportDeck,briefs,hasBriefs,pin,searches:()=>records(SEARCH),runSaved};
}
