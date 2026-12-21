import {landscape} from './landscape.js';

export function createDashboard({$,el,icon,button,iconButton,bar,api,state,notebook,cover,
    describe,cite,openPDF,home,upload,askConfirm,collections,scopeDialog,setScope,reports,research,chapter}) {
    const root=$('home');
    const link=(title,hash)=>{
        const a=el('a','dash-link',title);
        a.href='#'+hash;
        a.append(icon('arrow'));
        return a;
    };
    const fileFor=name=>state.files.find(f=>f.filename===name);
    const stamp=time=>new Date(time).toLocaleDateString(undefined,{day:'numeric',month:'short'});
    let revision=0;
    let selected='Collections';
    let offset=0;
    const scene=landscape();

    const projectKey='folio.home.project';
    let projectId=folioStore.getItem(projectKey) || '';
    let timer;
    function selectProject(id) {
        projectId=id;
        offset=0;
        try {
            if (id) folioStore.setItem(projectKey,id);
            else folioStore.removeItem(projectKey);
        } catch { /* Keep the selection for this visit. */ }
    }
    function editProject(group=null) {
        scopeDialog(true,group,[],selectProject);
    }
    function searchGroup(group) {
        if(!group.files.length) return;
        home();
        setScope(group.files.map(f=>f.filename),group);
        $('question').value=group.goal||'';
        $('question').dispatchEvent(new Event('input'));
        requestAnimationFrame(()=>$('question').focus({preventScroll:true}));
    }
    function projectBar(groups,project) {
        const area=el('div','project-bar');
        const picker=el('select');
        picker.setAttribute('aria-label','Home project');
        picker.add(new Option('Whole library',''));
        for(const group of groups) picker.add(new Option(group.name,group.id));
        picker.value=projectId;
        picker.title=project?.name||'Whole library';
        picker.onchange=()=>{
            selectProject(picker.value);
            draw();
            root.querySelector('.project-bar select').focus({preventScroll:true});
        };
        const tools=bar(icon('shelf'),picker);
        if(project) tools.append(iconButton('Edit project','edit',()=>editProject(project)));
        tools.append(project ? iconButton('New project','plus',()=>editProject()) :
            button('New project',()=>editProject(),'dash-link','plus'));
        area.append(tools);
        if(project?.files.length) {
            area.append(bar(button('Search project',()=>searchGroup(project),'dash-link','search'),
                button('Project notes',()=>notebook.openProject(project),'dash-link','notebook')));
            if(project.goal) area.append(el('p','project-question',project.goal));
        }
        if(project && project.files.length<project.names.length) {
            const missing=project.names.length-project.files.length;
            area.append(el('small','warn',missing+(missing===1?' PDF is':' PDFs are')+' unavailable. Check the library or edit this project.'));
        }
        return area;
    }

    function feature(active,latest,project) {
        const lead=el('article','dash-lead');
        const caption=el('div','dash-caption');
        const art=el('div','dash-art');
        lead.append(caption,art);
        art.append(scene);
        if(project && !active) {
            caption.append(el('h1','','No indexed PDFs'),el('p','','Choose a PDF for this project to continue.'),
                button('Choose PDFs',()=>editProject(project),'solid','plus'));
            return lead;
        }
        if(!active) {
            caption.append(el('h1','','Your library'),el('p','','Add a PDF to read, highlight and search its pages.'),
                button('Add a PDF',upload,'solid','plus'));
            return lead;
        }
        const jacket=button('',()=>openPDF(active.filename),'jacket');
        jacket.setAttribute('aria-label','Open '+active.title);
        jacket.append(cover(active));
        art.append(jacket);
        const label=el('div','reading-label',latest?'Continue reading':'Featured book');
        label.prepend(icon('bookmark'));
        const title=el('h1',active.title.length>42?'long':'',active.title);
        title.title=active.title;
        caption.append(label,title);
        if(active.author) caption.append(el('p','',active.author));
        if(latest) {
            const meter=el('progress');
            meter.max=latest.total;
            meter.value=latest.page;
            meter.setAttribute('aria-label','Reading position');
            caption.append(bar(meter,el('small','','Page '+latest.page+' of '+latest.total)));
        }
        const read=button(latest?'Resume reading':'Start reading',()=>openPDF(active.filename),'solid','book');
        const actions=bar(read);
        actions.classList.add('read-actions');
        if(active.chunks && document.body.hasAttribute('data-workspace')) {
            actions.append(button('Ask this PDF',()=>openPDF(active.filename,undefined,true,'',undefined,'Ask'),'ask-book','search'));
        } else if(!project) actions.append(button('Search library',home,'ask-book','search'));
        caption.append(actions);
        return lead;
    }

    function shelf(active,positions,files) {
        const section=el('section','dash-shelf');
        const available=[...new Set([...positions.slice(1).map(n=>fileFor(n.source_pdf)),...files])]
            .filter(f=>f && f!==active);
        section.hidden=!available.length;
        const strip=el('div','dash-books');
        const prev=iconButton('Previous titles','left',()=>move(-1));
        const next=iconButton('Next titles','right',()=>move(1));
        const heading=el('div','line dash-heading');
        heading.append(el('h2','',positions.length>1?'Keep reading':'On your shelf'),bar(link('View library','library'),prev,next));
        section.append(heading,strip);
        for(const f of available.slice(0,12)) {
            const item=button('',()=>openPDF(f.filename),'dash-book');
            item.title=[f.title,f.author].filter(Boolean).join(' · ');
            item.append(cover(f),el('strong','',f.title),el('small','',f.author));
            strip.append(item);
        }
        function update() {
            offset=strip.scrollLeft;
            const max=strip.scrollWidth-strip.clientWidth;
            prev.hidden=next.hidden=max<2;
            prev.disabled=offset<2;
            next.disabled=offset>=max-2;
        }
        function move(direction) {
            const [first,second]=strip.children;
            if(second) strip.scrollBy({left:direction*(second.offsetLeft-first.offsetLeft)});
        }
        strip.onscroll=update;
        requestAnimationFrame(()=>{
            if(!strip.isConnected || root.hidden) return;
            strip.scrollLeft=offset;
            update();
        });
        resize.disconnect();
        resize.observe(strip);
        return section;
    }
    const resize=new ResizeObserver(([entry])=>{
        if(!root.hidden && entry.target.clientWidth) entry.target.onscroll();
    });

    function projectSources(project,notes,positions) {
        resize.disconnect();
        const section=el('section','dash-shelf project-sources');
        section.hidden=!project.files.length;
        const heading=el('div','line dash-heading');
        heading.append(el('h2','','Project sources'),button('Manage PDFs',()=>editProject(project),'dash-link','edit'));
        section.append(heading);
        const readings=new Map(positions.map(p=>[p.source_pdf,p]));
        const byFile=new Map();
        for(const note of notes) {
            if(!byFile.has(note.source_pdf)) byFile.set(note.source_pdf,[]);
            byFile.get(note.source_pdf).push(note);
        }
        for(const file of project.files) {
            const entries=byFile.get(file.filename)||[];
            const {cards}=notebook.studyPlan(entries);
            const position=readings.get(file.filename);
            const row=button('',()=>openPDF(file.filename),'dash-row');
            row.title=file.title;
            const text=el('span');
            const progress=position?'Page '+position.page+' of '+position.total:'Start reading';
            const counts=entries.length+(entries.length===1?' entry':' entries')+' · '+
                cards.length+(cards.length===1?' card':' cards');
            text.append(el('strong','',file.title),el('small','',progress));
            row.append(cover(file,true),text,el('small','source-counts',counts),icon('right'));
            section.append(row);
        }
        return section;
    }

    function study(notes,active) {
        const {cards,due,next}=notebook.studyPlan(notes);
        clearTimeout(timer);
        if(Number.isFinite(next)) timer=setTimeout(()=>{
            if(!root.hidden && review.isConnected) review.replaceWith(study(notes,active));
        },Math.max(100,Math.min(2147483647,next-Date.now()+50)));
        const review=el('section','dash-review');
        if(!cards.length && (!active || !document.body.hasAttribute('data-workspace'))) {
            review.hidden=true;
            return review;
        }
        const row=el('div','line');
        row.append(el('h2','',cards.length?'Study queue':'Study guide'),chapter('notebook'));
        review.append(row);
        if(due.length) {
            const first=due[0];
            const reason=first.difficulty?'Revisit a missed card':first.due?'Oldest review first':'New card';
            const session=due.slice(0,5);
            review.append(el('small','study-reason',reason+' · '+describe(first.source_pdf).title),
                el('p','',first.prompt),
                bar(button(due.length>5?'Review first 5':'Review now',()=>notebook.practice(session),'dash-link','cards'),
                    el('small','',due.length+(due.length===1?' card due':' cards due'))));
        } else if(cards.length) {
            const when=new Date(next).toLocaleString(undefined,{day:'numeric',month:'short',hour:'numeric',minute:'2-digit'});
            review.append(el('p','','All caught up. Next review · '+when),
                button('Practice all',()=>notebook.practice(cards),'dash-link','cards'));
        } else {
            review.append(el('p','','Pick out key passages and make practice cards from the book you’re reading.'),
                button('Open study guide',()=>openPDF(active.filename,undefined,true,'',undefined,'Guide'),'dash-link','cards'));
        }
        return review;
    }

    function side(notes,version,project,includes) {
        const area=el('div','desk-switch');
        const menu=el('div','desk-choices');
        menu.setAttribute('role','group');
        menu.setAttribute('aria-label','Library shortcuts');
        const groups=el('div','desk-list');
        if(project) {
            for(const item of research.searches()) {
                if(!item.sources.length || !item.sources.every(includes)) continue;
                const row=button('',()=>research.runSaved(item),'dash-row');
                row.title=item.question;
                const text=el('span');
                const count=item.sources.length;
                text.append(el('strong','',item.question),el('small','',count+(count===1?' PDF':' PDFs')));
                row.append(icon('search'),text,el('small','',stamp(item.time)));
                groups.append(row);
            }
            if(!groups.childElementCount) groups.append(el('p','','Save a search limited to these PDFs to run it again here.'));
        } else for(const group of collections.groups()) {
            const action=button('',()=>searchGroup(group),'dash-row');
            action.disabled=!group.files.length;
            const stack=el('span','stack');
            for(const f of group.files.slice(0,3)) stack.append(cover(f,true));
            const text=el('span');
            const count=group.files.length;
            text.append(el('strong','',group.name),el('small','',count+(count===1?' PDF':' PDFs')));
            action.append(stack,text,icon('right'));
            groups.append(action);
        }

        const recent=el('div','desk-list');
        if(!notes.length) recent.append(el('p','','Select text in a PDF to highlight a passage or write a note.'));
        for(const item of notes.slice(0,6)) {
            const row=button('',()=>notebook.edit(item),'dash-row');
            const text=el('span');
            text.append(el('strong','',item.note||item.prompt||item.chunk_text||'Bookmark'),el('small','',cite(item)));
            row.append(icon(item.mark?'edit':'bookmark'),text,el('small','',stamp(item.time)));
            recent.append(row);
        }
        if(!project) recent.append(link('Open notebook','notebook'));
        const threads=el('div','desk-list');

        const archive=el('div','desk-list');
        async function loadReports() {
            archive.replaceChildren(el('p','','Loading reports…'));
            try {
                const items=await reports.list();
                if(version!==revision) return;
                archive.replaceChildren();
                for(const item of items) {
                    if(project && (!item.sources.length || !item.sources.every(includes))) continue;
                    const row=button('',()=>reports.load(item.id),'dash-row');
                    const info=el('span');
                    const flags=item.partial+item.unsupported;
                    const status=item.reviewed+' of '+item.answers+' reviewed'+(flags?' · '+flags+' flagged':'');
                    info.append(el('strong','',item.question),el('small','',status));
                    row.title=item.question;
                    row.append(icon('notebook'),info,el('small','',stamp(item.created)));
                    archive.append(row);
                }
                if(!archive.childElementCount) archive.append(el('p','',project ?
                    'No reports yet using only these PDFs.' :
                    'Save a report to track your evidence reviews here.'));
                if(!project || project.files.length) {
                    archive.append(button('New report',()=>reports.choose(project?.goal||'',
                        project?.files.map(f=>f.filename)||[]),'dash-link','plus'));
                }
            } catch {
                if(version===revision) archive.replaceChildren(button('Retry loading reports',loadReports,'dash-link','history'));
            }
        }
        const panels=project ? {Notes:recent,Searches:groups,Reports:archive,Chats:threads} :
            {Collections:groups,Notes:recent,Reports:archive,Chats:threads};
        function choose(name) {
            selected=name;
            if(name==='Reports' && !archive.childElementCount) loadReports();
            if(name==='Chats' && !threads.childElementCount) loadChats();
            for(const [i,[label,panel]] of Object.entries(panels).entries()) {
                panel.hidden=name!==label;
                menu.children[i].setAttribute('aria-pressed',String(!panel.hidden));
            }
        }
        for(const name of Object.keys(panels)) menu.append(button(name,()=>choose(name)));
        area.append(menu,...Object.values(panels));
        choose(Object.hasOwn(panels,selected)?selected:Object.keys(panels)[0]);
        async function loadChats() {
            threads.replaceChildren(el('p','','Loading conversations…'));
            let data;
            try {
                data=await api('conversations');
            } catch {
                if(version===revision) threads.replaceChildren(button('Retry loading chats',loadChats,'dash-link','history'));
                return;
            }
            const conversations=data.conversations.filter(item=>includes(item.source));
            if(version!==revision) return;
            threads.replaceChildren();
            if(!conversations.length) threads.append(el('p','','Ask a question in the reader to start a saved conversation.'));
            for(const item of conversations) {
                const row=el('div','line dash-thread');
                const open=button('',()=>openPDF(item.source,undefined,true,'',item.id),'dash-row');
                const text=el('span');
                open.disabled=!item.available;
                const label=item.available?item.count+(item.count===1?' question':' questions'):'Restore original PDF';
                text.append(el('strong','',item.title),el('small','',label+' · '+describe(item.source).title));
                open.append(icon('history'),text);
                row.append(open,iconButton('Delete conversation','trash',()=>askConfirm('Delete conversation?',
                    'The saved answers and citations for “'+item.title+'” will be deleted. Notebook entries stay in place.','Delete',async()=>{
                        await api('conversations/'+item.id,undefined,'DELETE');
                        draw();
                    })));
                threads.append(row);
            }
        }
        return area;
    }

    function draw() {
        if(root.hidden || !state.stats) return;
        const groups=collections.groups().filter(g=>g.custom);
        const project=groups.find(g=>g.id===projectId);
        if(projectId && !project) selectProject('');
        const files=project ? project.files : state.files;
        const names=new Set(files.map(f=>f.filename));
        const includes=name=>!project || names.has(name);
        const positions=notebook.positions().filter(n=>includes(n.source_pdf));
        const latest=positions[0];
        const active=latest?fileFor(latest.source_pdf):files[0];
        const notes=notebook.entries().filter(n=>includes(n.source_pdf));
        const rail=el('aside','dash-rail');
        rail.append(side(notes,++revision,project,includes),study(notes,active));
        const lead=el('div','dash-main');
        if(groups.length || state.files.some(f=>f.chunks)) lead.append(projectBar(groups,project));
        lead.append(feature(active,latest,project));
        const sources=project ? projectSources(project,notes,positions) : shelf(active,positions,files);
        root.replaceChildren(lead,sources,rail);
    }
    $('reader').addEventListener('close',draw);
    $('panel').addEventListener('close',draw);
    folioStore.onChange(event=>{
        if(event.key!==projectKey) draw();
    });
    document.addEventListener('visibilitychange',()=>{if(!document.hidden) draw();});
    return {draw};
}
