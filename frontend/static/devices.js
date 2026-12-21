// The baseline stores per-record fingerprints, never a second copy of the text.
const key='folio.devices.v1';
const path='workspace/devices';
async function hash(value) {
    const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value));
    return Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('');
}
export async function devicePlan(local,remote,base={},digest=hash) {
    const rows=[];
    for(const id of new Set([...local.keys(),...remote.keys()])) {
        const here=local.get(id), there=remote.get(id);
        if(here===there) continue;
        const old=base[id];
        let from='';
        if(here===undefined || there===undefined) {
            // First appearance is additive. A missing previously synced value may be a deletion.
            if(!old) from=here===undefined?'server':'browser';
        } else if(old) {
            if(await digest(here)===old) from='server';
            else if(await digest(there)===old) from='browser';
        }
        rows.push({id,here,there,from});
    }
    return rows;
}
function summary(id,value) {
    if(value===undefined) return 'Removed';
    if(id==='theme') return value;
    const data=JSON.parse(value);
    return [data.source_pdf,data.page?'p. '+data.page:'',data.prompt,data.note||data.title||data.question||data.chunk_text]
        .filter(Boolean).join(' · ').slice(0,180) || value.slice(0,180);
}

export function deviceSync({el,bar,button,dialog,api,notify,snapshot,parseBackup,allowed}) {
    const config=()=>folioStore.getItem(key);
    const parse=items=>parseBackup(JSON.stringify({format:'folio-1',items}));
    let busy=false, editing=false, timer, pending=false, warning='';
    const attention=button('Review device sync',open,'dash-link warn','drive');
    attention.hidden=true;
    document.getElementById('inventory').after(attention);
    function warn(message='') {
        if(message && warning!==message) notify(message);
        warning=message;
        attention.hidden=!message;
        attention.title=message;
    }
    function disconnect() {
        folioStore.removeItem(key);
        warn();
    }
    function schedule() {
        if(!config()) return;
        pending=true;
        clearTimeout(timer);
        timer=setTimeout(()=>auto(false),1200);
    }
    document.addEventListener('folio-write',event=>{
        if(allowed.test(event.detail)) schedule();
    });
    window.addEventListener('online',schedule);
    async function preview() {
        const previous=config();
        const saved=JSON.parse(previous||'{}');
        const remote=await api(path,undefined,'GET',AbortSignal.timeout(6000));
        const linked=saved.generation && saved.generation===remote.generation;
        const original=JSON.stringify(snapshot());
        const local=parse(JSON.parse(original));
        const rows=await devicePlan(local,parse(remote.items),linked?saved.base:{});
        const check=()=>config()===previous && JSON.stringify(snapshot())===original;
        return {remote,rows,check,local,linked};
    }
    async function apply({remote,rows,local,check},manual) {
        const next=new Map(local);
        for(const row of rows) {
            if(!row.from) throw Error('Choose a version for every conflict.');
            const value=row.from==='server'?row.there:row.here;
            if(value===undefined) next.delete(row.id);
            else next.set(row.id,value);
        }
        const base=Object.fromEntries(await Promise.all([...next].map(async([k,v])=>[k,await hash(v)])));
        const body={generation:remote.generation,revision:remote.revision,items:[...next]};
        if(new Blob([JSON.stringify(body)]).size>2*1024*1024) throw Error('This snapshot exceeds 2 MB. Use Folder sync.');
        const ensure=()=>{
            if(!check() || manual!==editing) throw Error('Records changed. Preview again.');
        };
        ensure();
        const result=await api(path,body,'POST',AbortSignal.timeout(8000));
        ensure();
        const imports=rows.filter(row=>row.from==='server');
        const set=(id,value)=>value===undefined?folioStore.removeItem(id):folioStore.setItem(id,value);
        const done=[];
        try {
            for(const row of imports) {
                set(row.id,row.there);
                done.push(row);
            }
            folioStore.setItem(key,JSON.stringify({generation:result.generation,revision:result.revision,base,time:Date.now()}));
        } catch {
            for(const row of done.reverse()) set(row.id,row.here);
            throw Error('Browser storage is full. Local changes rolled back. Preview again.');
        }
        warn();
        if(imports.length) location.reload();
        return !!imports.length;
    }
    async function auto(opening) {
        if(!config() || editing || busy) return false;
        busy=true;
        pending=false;
        try {
            const plan=await preview();
            if(!plan.linked || plan.rows.some(row=>!row.from || (!opening && row.from==='server'))) {
                warn('Review changes in Manage library → Device sync.');
                return false;
            }
            if(plan.rows.length) return await apply(plan,false);
            warn();
        } catch {
            warn('Device sync paused. Open Manage library → Device sync to retry.');
        } finally {
            busy=false;
            if(pending && !editing) schedule();
        }
        return false;
    }
    function open() {
        if(busy) return notify('A sync is finishing. Try again in a moment.');
        editing=true;
        const host=el('div','device-sync');
        const status=el('p','warn',warning);
        status.setAttribute('role','status');
        const state=JSON.parse(config()||'{}');
        const read=button('Preview changes',async()=>{
            result.replaceChildren();
            read.disabled=true;
            status.textContent='Checking both copies…';
            try {
                const plan=await preview();
                if(!host.isConnected || !editing) return;
                const {rows,remote,linked}=plan;
                const conflicts=rows.filter(row=>!row.from);
                const submit=button(linked?'Sync now':'Enable device sync',async()=>{
                    submit.disabled=true;
                    read.disabled=true;
                    try {
                        const reload=await apply(plan,true);
                        if(!reload && editing && host.isConnected) {
                            host.closest('dialog').close();
                            notify('Device sync complete.');
                        }
                    } catch(err) {status.textContent=err.message;read.disabled=false;}
                },'solid');
                submit.disabled=!!conflicts.length;
                status.textContent=conflicts.length?(conflicts.length===1?'1 conflict. ':conflicts.length+' conflicts. ')+'Choose which copy to keep.':'';
                const count=rows.length===1?'1 change':rows.length+' changes';
                result.replaceChildren(el('p','',rows.length?count+'. Incoming changes reload Folio.':'Both copies match.'));
                if(state.generation && !linked) result.prepend(el('p','warn','The server copy was reset. Approve to link this browser again.'));
                const choices=el('div','choices');
                const details=el('details');
                details.append(el('summary','','Preview transfers'));
                for(const row of rows) {
                    const box=el('div','sync-row');
                    const title=row.id.split('.v1')[0].replace('folio.','');
                    box.append(el('strong','',title.charAt(0).toUpperCase()+title.slice(1)));
                    if(row.from) {
                        const upload=row.from==='browser';
                        box.append(el('small','',(upload?'To server · ':'To browser · ')+summary(row.id,upload?row.here:row.there)));
                        details.append(box);
                        continue;
                    }
                    const decide=el('select');
                    decide.setAttribute('aria-label','Resolve '+title);
                    decide.add(new Option('Choose which to keep',''));
                    decide.add(new Option(row.here===undefined?'Delete on server':'Keep this browser','browser'));
                    decide.add(new Option(row.there===undefined?'Delete in this browser':'Keep server copy','server'));
                    decide.onchange=()=>{
                        row.from=decide.value;
                        submit.disabled=conflicts.some(item=>!item.from);
                        if(!submit.disabled) status.textContent='';
                    };
                    for(const [label,value] of [['Browser',row.here],['Server',row.there]]) {
                        const full=el('details');
                        full.append(el('summary','',label+' · '+summary(row.id,value)),el('small','',value??'Removed'));
                        box.append(full);
                    }
                    box.append(decide);
                    choices.append(box);
                }
                if(details.childElementCount>1) result.append(details);
                if(conflicts.length) result.append(choices);
                result.append(submit);
                if(remote.items.length) {
                    const remove=el('details');
                    const clear=button('Delete server copy',async()=>{
                        clear.disabled=true;
                        try {
                            await api(path,{generation:remote.generation,revision:remote.revision,clear:true});
                            disconnect();
                            if(host.isConnected && editing) host.closest('dialog').close();
                            notify('Sync copy removed.');
                        } catch(err) {status.textContent=err.message;}
                    },'danger');
                    remove.append(el('summary','','Remove synced data'),el('p','','Deletes the sync copy and disconnects devices. Local records, PDFs and reports stay in place.'),clear);
                    result.append(remove);
                }
            } catch(err) {status.textContent=err.message;}
            finally {read.disabled=false;}
        },'outline','drive');
        const result=el('div','device-preview');
        host.append(el('p','','Sync notes, highlights, study progress, projects, briefs, saved searches and preferences with your account on this Folio server. The host can read this data. Limit 2 MB.'),
            el('small','','After you enable sync on each device, local edits upload automatically. Reopen Folio to receive changes. Conflicting edits and deletions require review.'),
            el('strong','',state.time?'Last sync · '+new Date(state.time).toLocaleString():'Off in this browser'),status,read,result);
        if(state.time) host.append(button('Disconnect this browser',()=>{
            disconnect();
            host.closest('dialog').close();
            notify('Device sync off. Both copies kept.');
        },'quiet'));
        if(!window.crypto?.subtle) {
            status.textContent='Device sync requires localhost or HTTPS.';
            read.disabled=true;
        }
        dialog('Device sync',host);
        host.closest('dialog').addEventListener('close',()=>{
            editing=false;
            if(pending && config()) schedule();
        },{once:true});
    }
    return {open,start:()=>auto(true)};
}
