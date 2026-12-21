const topics = [
    ['deep','Deep learning', /\b(deep learning|neural networks?)\b/i],
    ['supervised','Supervised learning', /\bsupervised\b/i],
    ['cluster','Clustering', /\b(cluster(ing)?|k.means)\b/i],
    ['unsupervised','Unsupervised learning', /\bunsupervised\b/i]
];

export function groupsFor(files, saved, starred) {
    const indexed = files.filter(f => f.chunks);
    const groups = saved.map(group => ({...group, custom:true,
        files:indexed.filter(f => group.names.includes(f.filename))}));
    const favorites = indexed.filter(f => starred.has(f.filename));
    if (favorites.length) groups.unshift({id:'stars', name:'Starred', files:favorites});
    for (const [id, name, pattern] of topics) {
        const matches = indexed.filter(f => pattern.test(f.title));
        if (matches.length) groups.push({id, name, files:matches});
    }
    if (indexed.length && groups.length < 3) {
        groups.push({id:'recent', name:'Recently added', files:[...indexed].sort((a,b) => b.recent-a.recent).slice(0,5)});
    }
    return groups;
}

export function createCollections(ui) {
    const {$, el, icon, button, iconButton, bar, dialog, closePanel, askConfirm, notify, describe,
        state, setScope, scopeDialog, cover, openPDF, renderShelf, renderLibrary, notebook} = ui;
    const key = 'folio.collections.v1';
    function read() {
        try { return JSON.parse(folioStore.getItem(key)) || {}; }
        catch { return {}; }
    }
    function store(next) {
        try {
            folioStore.setItem(key, JSON.stringify(next));
            return true;
        } catch { return false; }
    }
    const data = read();
    let saved = data.saved || [], starred = new Set(data.starred), grid = !!data.grid;
    let groups = [], active = null;
    const lookup = id => groups.find(g => g.id === id);
    const filenames = group => group.files.map(f => f.filename);
    const desk = el('div','desk');
    const welcome = el('div','welcome');
    const aside = el('aside','collections');
    const intro = $('search').querySelector('.intro');
    intro.before(desk);
    welcome.append(intro,$('ask'),$('needs-index'),$('suggestions'));
    desk.append(welcome,aside);
    const head = el('div','line');
    const newGroup = () => scopeDialog(true);
    head.append(el('h2','','Collections'),iconButton('New collection','plus',newGroup));
    const rows = el('div','group-list');
    aside.append(head,rows);
    const mobile = button('Collections', () => {
        const list = el('div','group-list');
        drawRows(list);
        dialog('Collections',list,button('New collection',newGroup,'outline','plus'));
    }, 'open-groups','shelf');
    const preview = el('span','stack');
    mobile.replaceChildren(preview,el('strong','','Collections'),el('small'),icon('right'));
    mobile.setAttribute('aria-haspopup','dialog');
    mobile.disabled = true;
    desk.append(mobile);
    const shelfTitle = $('shelf').querySelector('h2');
    const clearGroup = iconButton('Show all documents','close',()=>setScope([]));
    const shelfLabel = bar(shelfTitle,clearGroup);
    shelfLabel.classList.add('shelf-label');
    $('shelf').querySelector('.shelf-head').prepend(shelfLabel);

    const filter = el('select','group-filter');
    filter.setAttribute('aria-label','Filter by collection');
    const create = iconButton('New collection','plus',newGroup);
    const edit = iconButton('Edit collection','edit',() => editGroup(lookup(filter.value)));
    const listView = iconButton('List view','list',() => setView(false));
    const gridView = iconButton('Grid view','grid',() => setView(true));
    const views = bar(listView,gridView);
    views.classList.add('views');
    $('library').querySelector('.filters').append(filter,create,edit,views);
    filter.onchange = () => {
        edit.hidden = !lookup(filter.value)?.custom;
        renderLibrary();
    };
    function setView(value) {
        grid = value;
        if (!store({saved, starred:[...starred], grid})) notify('Could not remember the layout on this device.');
        renderView();
        renderLibrary();
    }
    function renderView() {
        listView.setAttribute('aria-pressed',!grid);
        gridView.setAttribute('aria-pressed',grid);
        $('documents').classList.toggle('grid',grid);
    }
    function editGroup(group) {
        scopeDialog(true,group);
    }
    function drawRows(list) {
        list.replaceChildren();
        for (const group of groups) {
            const row = el('div','group-row');
            const chosen = active === group.id;
            const apply = button('',() => {
                if ($('panel').open) closePanel();
                if (chosen) setScope([]);
                else setScope(filenames(group),group);
                $('question').focus({preventScroll:true});
            },'group-link');
            apply.disabled = !group.files.length;
            apply.setAttribute('aria-pressed',chosen);
            apply.title = chosen ? 'Search all documents' : 'Search within ' + group.name;
            const stack = el('span','stack');
            for (const file of group.files.slice(0,3)) stack.append(cover(file,true));
            const label = el('span','group-label');
            const n = group.files.length;
            label.append(el('strong','',group.name),el('small','', n ? n + (n === 1 ? ' PDF' : ' PDFs') : 'No indexed PDFs'));
            apply.append(stack,label,icon(chosen ? 'check' : 'right'));
            row.append(apply);
            if (group.custom) row.append(iconButton('Edit '+group.name,'edit',()=>editGroup(group)));
            list.append(row);
        }
        if (!groups.length) list.append(el('p','','Index a PDF to start a collection.'));
    }
    function select(group) {
        const changed = active !== (group?.id || null);
        active = group?.id || null;
        drawRows(rows);
        preview.replaceChildren(...(group?.files || state.files).slice(0,3).map(file=>cover(file,true)));
        preview.hidden = !preview.childElementCount;
        mobile.querySelector('small').textContent = group?.name || groups.length+' available';
        mobile.classList.toggle('active',!!group);
        shelfTitle.textContent = group?.name || 'On your shelf';
        clearGroup.hidden = !group;
        if (changed) $('books').scrollLeft = 0;
        renderShelf();
    }
    function updateGroups(filterId = filter.value) {
        mobile.disabled = false;
        groups = groupsFor(state.files,saved,starred);
        notebook.updateProjects(groups);
        filter.replaceChildren(new Option('All collections',''));
        for (const group of groups) filter.add(new Option(group.name,group.id));
        filter.value = lookup(filterId) ? filterId : '';
    }
    function refresh(filterId = filter.value) {
        updateGroups(filterId);
        renderView();
        filter.onchange();
        const group = lookup(active);
        if (group?.files.length) setScope(filenames(group),group);
        else if (active) {
            setScope([]);
            notify('Collection empty. Now searching all documents.');
        } else select(null);
    }
    folioStore.onChange(event=>{
        if (event.key && event.key!==key) return;
        const current = read();
        saved = current.saved || [];
        starred = new Set(current.starred);
        grid = !!current.grid;
        refresh();
    });
    function changed(group) {
        const latest=read().saved?.find(item=>item.id===group.id);
        return !latest || latest.name!==group.name || latest.goal!==group.goal ||
            JSON.stringify(latest.names)!==JSON.stringify(group.names);
    }
    function save(group, name, names, goal='', onSave) {
        if (group && changed(group)) return 'This collection changed in another tab. Reopen it to see the latest version.';
        const usable=new Set(state.files.filter(file=>file.chunks).map(file=>file.filename));
        const sources=names.filter(n=>usable.has(n));
        if (!name || !sources.length) return 'Enter a name and select at least one indexed PDF.';
        if (['All collections','All documents','Whole library','Starred','Recently added',...topics.map(t=>t[1]),
            ...saved.filter(g=>g.id!==group?.id).map(g=>g.name)].some(n=>n.toLowerCase()===name.toLowerCase()))
            return 'Choose a different collection name.';
        const item = {id:group?.id || 'custom-'+Date.now(), name, names, goal};
        const next = [item,...saved.filter(g=>g.id!==item.id)];
        if (!store({saved:next,starred:[...starred],grid})) return 'Could not save to this browser.';
        saved = next;
        refresh(item.id);
        if (!$('search').hidden) setScope(sources,lookup(item.id));
        onSave?.(item.id);
        notify(onSave ? 'Project saved' : 'Collection saved');
        return '';
    }
    function remove(group,project) {
        askConfirm(project ? 'Delete project?' : 'Delete collection?', 'The PDFs in “' + group.name + '” will stay in your library.', 'Delete', () => {
            if (changed(group)) return notify('Collection changed in another tab. Check it before deleting.');
            const next = saved.filter(g=>g.id!==group.id);
            if (!store({saved:next,starred:[...starred],grid})) return notify('Could not save to this browser.');
            saved = next;
            if (active === group.id) setScope([]);
            refresh();
        });
    }
    function star(file) {
        const on = starred.has(file.filename);
        const control = iconButton((on ? 'Unstar ' : 'Star ')+file.title,'star',() => {
            const next = new Set(starred);
            if (on) next.delete(file.filename);
            else next.add(file.filename);
            if (!store({saved,starred:[...next],grid})) return notify('Could not save to this browser.');
            starred = next;
            const parent = control.closest('#books, #documents');
            const index = [...parent.querySelectorAll('.star')].indexOf(control);
            if (active === 'stars' || filter.value === 'stars') {
                refresh();
            } else {
                updateGroups();
                drawRows(rows);
                if (!active) mobile.querySelector('small').textContent = groups.length+' available';
                for (const node of document.querySelectorAll('.star[data-file]')) {
                    if (node.dataset.file === file.filename) node.replaceWith(star(file));
                }
            }
            const controls = parent.querySelectorAll('.star');
            controls[Math.min(index,controls.length-1)]?.focus({preventScroll:true});
        });
        control.classList.add('star');
        control.dataset.file = file.filename;
        control.disabled = !file.chunks;
        control.setAttribute('aria-pressed',on);
        return control;
    }

    const answer = el('div','answer-column');
    const pages = el('div','source-pages');
    const evidence = el('div','evidence');
    const sources = el('div','sources');
    answer.append($('searched'),$('answer'),pages);
    evidence.append($('expand').parentElement,sources,$('passages'));
    $('results').append(answer,evidence);
    function showSources(results, related) {
        answer.scrollTop = 0;
        const documents = new Map();
        for (const {source_pdf,page} of results) {
            if (!documents.has(source_pdf)) documents.set(source_pdf,[]);
            documents.get(source_pdf).push(page);
        }
        pages.replaceChildren(el('h3','','Open a source page'));
        sources.replaceChildren();
        sources.hidden = documents.size < 2;
        const select = el('select');
        select.setAttribute('aria-label','Filter passages by document');
        select.add(new Option('All sources ('+documents.size+')',''));
        for (const [name,numbers] of documents) {
            const {title,author} = describe(name);
            select.add(new Option([title,author].filter(Boolean).join(' · ')+' ('+numbers.length+')',name));
            const row = el('div','source-book');
            const file = state.files.find(f => f.filename === name);
            if (file) row.append(cover(file,true));
            const info = el('div');
            info.append(el('strong','',title));
            if (author) info.append(el('small','',author));
            const links = bar();
            for (const page of [...new Set(numbers)].sort((a,b)=>a-b)) {
                const link = button('p. '+page,()=>openPDF(name,page),'page-link');
                link.setAttribute('aria-label',title+', page '+page);
                links.append(link);
            }
            info.append(links);
            row.append(info);
            pages.append(row);
        }
        select.onchange = () => {
            for (const card of $('passages').children)
                card.hidden = !!select.value && results[card.dataset.index].source_pdf !== select.value;
        };
        if (related.length) {
            pages.append(el('h3','related-heading','Related books'));
            for (const name of related) {
                const link = button(describe(name).title,()=>openPDF(name),'related-book','book');
                pages.append(link);
            }
        }
        sources.append(icon('book'),select);
    }
    $('insights').open = window.matchMedia('(min-width: 980px)').matches;
    return {select, save, remove, refresh, star, showSources, isGrid:()=>grid, groups:()=>groups,
        shelfFiles:()=>lookup(active)?.files || state.files,
        libraryFiles:()=>lookup(filter.value)?.files || state.files};
}
