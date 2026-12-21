export function setupHeader(ui) {
    const {$,el,bar,button,dialog,closePanel,api,state,notebook,research,reports,
        cover,openPDF,cite,matches,notify}=ui;
    const account=$('account');
    const trigger=account.querySelector('summary');
    const channel=typeof BroadcastChannel==='function'?new BroadcastChannel('folio-session'):null;
    function lock() {
        document.body.hidden=true;
        location.replace('/');
    }
    if(channel) channel.onmessage=lock;
    async function verifySession() {
        try {
            const response=await folioFetch('/api/auth/session',{cache:'no-store'});
            if(response.status===401) lock();
        } catch { /* The local server may be restarting. */ }
    }
    window.addEventListener('pageshow',event=>{ if(event.persisted) verifySession(); });
    document.addEventListener('visibilitychange',()=>{ if(!document.hidden) verifySession(); });
    window.setInterval(verifySession,60000);
    document.addEventListener('click',event=>{
        if(!account.contains(event.target)) account.open=false;
    });
    account.addEventListener('focusout',event=>{
        if(event.relatedTarget && !account.contains(event.relatedTarget)) account.open=false;
    });
    $('logout').onclick=async()=>{
        await api('auth/logout',{});
        channel?.postMessage('logout');
        lock();
    };
    $('live-reviews').onclick=()=>{account.open=false;ui.live.list();};
    $('billing').onclick=()=>{account.open=false;ui.live.billing();};
    if(new URLSearchParams(location.search).has('billing')) {
        history.replaceState(null,'',location.pathname+location.hash);
        ui.live.billing();
    }
    $('account-details').onclick=()=>{
        account.open=false;
        trigger.focus();
        $('about').click();
    };
    if($('manage-people')) $('manage-people').onclick=async()=>{
        account.open=false;
        const {managePeople}=await import('./members.js');
        managePeople(ui);
    };
    function changePassword() {
        account.open=false;
        trigger.focus();
        const form=el('form','password-form');
        function field(text,autocomplete) {
            const label=el('label','note-field',text);
            const input=el('input');
            Object.assign(input,{type:'password',required:true,autocomplete,maxLength:256});
            if(autocomplete==='new-password') input.minLength=15;
            label.append(input);
            form.append(label);
            return input;
        }
        const current=field('Current password','current-password');
        const next=field('New password','new-password');
        form.append(el('small','','Use at least 15 characters.'));
        const confirm=field('Confirm new password','new-password');
        const error=el('small','warn');
        error.setAttribute('role','alert');
        const save=el('button','solid','Update password');
        save.type='submit';
        form.append(el('small','','Changing your password signs out other sessions and clears recent history. Your saved searches and notes stay in this browser.'),
            error,bar(button('Cancel',closePanel),save));
        form.onsubmit=async e=>{
            e.preventDefault();
            if(save.disabled) return;
            if(next.value!==confirm.value) {
                error.textContent='Passwords do not match.';
                return confirm.focus();
            }
            save.disabled=true;
            try {
                await api('auth/password',{current:current.value,password:next.value});
                form.reset();
                closePanel();
                location.reload();
            } catch (err) {
                error.textContent=err.message;
                save.disabled=false;
                verifySession();
            }
        };
        dialog('Change password',form);
        $('panel').addEventListener('close',()=>form.reset(),{once:true});
        current.focus();
    }
    if($('change-password')) $('change-password').onclick=changePassword;

    function find() {
        account.open=false;
        const query=el('input');
        query.type='search';
        query.placeholder='Find PDFs, notes, searches or reports';
        query.setAttribute('aria-label',query.placeholder);
        const results=el('div','quick-results');
        const status=el('small');
        status.setAttribute('role','status');
        const notes=notebook.entries(), searches=research.searches();
        let archive=[];
        reports.list().then(items=>{
            archive=items;
            if(query.isConnected && $('panel').open && !results.contains(document.activeElement)) draw();
        }).catch(()=>{if(query.isConnected) status.textContent='Saved reports unavailable. Other matches are still searchable.';});
        function draw() {
            const term=query.value.trim().toLowerCase();
            results.replaceChildren();
            let count=0;
            function group(name,items,describe,activate) {
                if(!items.length) return;
                count+=items.length;
                results.append(el('h3','',name+' · '+items.length));
                for(const item of items.slice(0,term?15:4)) {
                    const [title,caption,art]=describe(item);
                    const row=button('',()=>activate(item),'quick-row');
                    const text=el('span');
                    text.append(el('strong','',title),el('small','',caption));
                    if(art) row.append(art);
                    row.append(text);
                    results.append(row);
                }
            }
            group('PDFs',state.files.filter(f=>matches(f,term)),f=>[f.title,f.author||f.filename,cover(f,true)],
                f=>{closePanel();openPDF(f.filename);});
            group('Notebook',notes.filter(n=>[n.prompt,n.note,n.answer,n.chunk_text,cite(n),...n.tags]
                .join(' ').toLowerCase().includes(term)),n=>[n.prompt||n.note||n.chunk_text||'Bookmark',cite(n)],notebook.edit);
            group('Saved searches',searches.filter(s=>s.question.toLowerCase().includes(term)),
                s=>[s.question,s.sources.length?s.sources.length+' selected PDFs':'All documents'],
                s=>{closePanel();research.runSaved(s);});
            group('Reports',archive.filter(r=>reports.matches(r,term)),
                r=>[r.question,new Date(r.created).toLocaleDateString()+' · '+r.sources.length+(r.sources.length===1?' PDF':' PDFs')],
                r=>reports.load(r.id));
            status.textContent=count ? 'Enter opens the first match. Use the arrow keys to move.' : 'No matches. Try a shorter phrase.';
            if(count>results.querySelectorAll('button').length) status.textContent='Showing the first matches. Type more to narrow your search.';
            results.scrollTop=0;
        }
        query.oninput=draw;
        query.onkeydown=e=>{
            if(e.isComposing) return;
            if(e.key==='Enter') results.querySelector('button')?.click();
            if(e.key==='ArrowDown') {
                e.preventDefault();
                results.querySelector('button')?.focus();
            }
        };
        results.onkeydown=e=>{
            if(!['ArrowUp','ArrowDown'].includes(e.key)) return;
            e.preventDefault();
            const items=[...results.querySelectorAll('button')];
            const index=items.indexOf(document.activeElement)+(e.key==='ArrowUp'?-1:1);
            (index<0?query:items[index])?.focus();
        };
        draw();
        dialog('Quick find',query,results,status);
        query.focus();
    }
    // The menu can open while the application's modules are still loading.
    for (const action of account.querySelectorAll('.account-card button')) action.disabled=false;
    $('quick-find').onclick=find;
    document.addEventListener('keydown',event=>{
        if(event.key==='Escape' && account.open) {
            account.open=false;
            trigger.focus();
        }
        if(event.key!=='/' || event.ctrlKey || event.metaKey || event.altKey ||
            event.target.closest('input,textarea,select,[contenteditable]') || document.querySelector('dialog[open]')) return;
        event.preventDefault();
        find();
    });
}
