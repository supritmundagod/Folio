// A user-picked, provider-synced directory. No credentials or PDF bytes are read.

const limit=16*1024*1024;
const records=items=>JSON.stringify({format:'folio-1',items:[...items]});
const label=key=>key.startsWith('folio.note.')?'Note':key.startsWith('folio.search.')?'Search':
    key.startsWith('folio.position.')?'Position':key.startsWith('folio.brief.')?'Brief':key==='folio.collections.v1'?'Collections and stars':'Preferences';

// Missing records are copied, never deleted. A prior fingerprint distinguishes
// a one-sided edit from two independent updates to the same record.
export async function planSync(local,remote,baseline={},fingerprint=hash) {
    const rows=[];
    for(const key of new Set([...local.keys(),...remote.keys()])) {
        const here=local.get(key),there=remote.get(key);
        if(here===there) continue;
        let from=!here?'folder':!there?'browser':'';
        if(!from && baseline[key]) {
            if(await fingerprint(here)===baseline[key]) from='folder';
            else if(await fingerprint(there)===baseline[key]) from='browser';
        }
        rows.push({key,here,there,from});
    }
    return rows;
}
async function hash(value) {
    const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value));
    return Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('');
}
export async function syncFolder({dialog,el,button,bar,parseBackup,snapshot}) {
    const fileName=folioAccount==='owner'?'folio-sync.json':'folio-sync-'+folioAccount+'.json';
    const message=el('p');
    message.setAttribute('role','status');
    const begin=button('Choose sync folder',choose,'solid','drive');
    dialog('Folder sync',el('p','','Choose the same synced folder on both devices, for example a private OneDrive folder. Your desktop sync app transfers '+fileName+'. Run again on the other device after the file arrives.'),
        el('small','','Sync includes readable notes, highlights, bookmarks, reading positions, collections, saved searches, briefs and preferences. PDFs, account details and chats stay separate. Missing records are restored, including previously deleted items.'),
        message,begin);
    if(!window.showDirectoryPicker || !crypto.subtle) {
        begin.disabled=true;
        message.textContent='Folder access is unavailable here. Use Chrome or Edge on localhost, or use Backup & restore.';
    }
    async function choose() {
        begin.disabled=true;
        try {
            const folder=await window.showDirectoryPicker({id:'folio-sync',mode:'readwrite'});
            async function read() {
                try {
                    const file=await (await folder.getFileHandle(fileName)).getFile();
                    if(file.size>limit) throw Error('Sync file exceeds 16 MB.');
                    return await file.text();
                } catch(err) {
                    if(err.name==='NotFoundError') return null;
                    throw err;
                }
            }
            const before=await read();
            const data=before===null?{format:'folio-sync-1',id:crypto.randomUUID(),items:[]}:JSON.parse(before);
            if(data.format!=='folio-sync-1' || !/^[a-f0-9-]{36}$/i.test(data.id)) throw Error('This folder has an incompatible sync file.');
            const remote=parseBackup(JSON.stringify({format:'folio-1',items:data.items}));
            const local=parseBackup(records(snapshot()));
            const key='folio.sync.v1.'+data.id;
            const baseline=JSON.parse(folioStore.getItem(key)||'{}');
            const changes=await planSync(local,remote,baseline);
            if(!message.isConnected || !message.closest('dialog')?.open) return;
            const choices=el('div','choices');
            const conflicts=changes.filter(r=>!r.from);
            const describe=(k,v)=>{
                if(k==='theme') return v;
                const obj=JSON.parse(v);
                return [obj.source_pdf,obj.page?'p. '+obj.page:'',obj.note||obj.question||obj.title||obj.prompt||obj.chunk_text||'']
                    .filter(Boolean).join(' · ') || v;
            };
            const details=el('details');
            details.append(el('summary','','Review '+changes.length+' changes'));
            for(const row of changes) {
                const info=el('div','sync-row');
                info.append(el('strong','',label(row.key)));
                if(row.from) {
                    info.append(el('small','',(row.from==='browser'?'To folder · ':'To browser · ')+describe(row.key,row.from==='browser'?row.here:row.there).slice(0,160)));
                    details.append(info);
                } else {
                    const select=el('select');
                    select.setAttribute('aria-label','Resolve '+label(row.key));
                    select.add(new Option('Choose which to keep',''));
                    select.add(new Option('Keep this browser','browser'));
                    select.add(new Option('Keep folder version','folder'));
                    select.onchange=()=>{row.from=select.value;apply.disabled=conflicts.some(c=>!c.from);};
                    info.append(el('small','','Browser · '+row.here),el('small','','Folder · '+row.there),select);
                    choices.append(info);
                }
            }
            const apply=button('Sync now',async()=>{
                apply.disabled=true;
                let saved=false;
                try {
                    const next=new Map(local);
                    for(const row of changes) {
                        if(!row.from) throw Error('Resolve each difference first.');
                        next.set(row.key,row.from==='browser'?row.here:row.there);
                    }
                    const content=JSON.stringify({format:'folio-sync-1',id:data.id,items:[...next]});
                    if(new Blob([content]).size>limit) throw Error('Merged file exceeds 16 MB.');
                    const fingerprints=await Promise.all([...next].map(async([k,v])=>[k,await hash(v)]));
                    const unchanged=()=>records(snapshot())===records(local);
                    if(await read()!==before || !unchanged()) throw Error('Records changed. Close and preview again.');
                    if(changes.some(r=>r.from==='browser') || before===null) {
                        const handle=await folder.getFileHandle(fileName,{create:true});
                        const stream=await handle.createWritable();
                        try {
                            if((await (await handle.getFile()).text())!==(before??'')) throw Error('Folder changed. Preview again.');
                            await stream.write(content);
                            await stream.close();
                            saved=true;
                        } catch(err) {await stream.abort().catch(()=>{});throw err;}
                    }
                    if(!unchanged()) throw Error('Local data changed. Preview again.');
                    const done=[];
                    try {
                        for(const row of changes.filter(r=>r.from==='folder')) {
                            folioStore.setItem(row.key,row.there);
                            done.push(row);
                        }
                        folioStore.setItem(key,JSON.stringify(Object.fromEntries(fingerprints)));
                    } catch {
                        for(const row of done.reverse()) {
                            if(row.here===undefined) folioStore.removeItem(row.key);
                            else folioStore.setItem(row.key,row.here);
                        }
                        throw Error('Browser storage is full. Local changes were rolled back.');
                    }
                    dialog('Sync complete',el('p','','Synced '+changes.length+' records. Wait for your desktop app to finish transferring the file before syncing elsewhere.'),
                        button('Reload Folio',()=>location.reload(),'solid'));
                    if(done.length) location.reload();
                } catch(err) {message.textContent=(saved?'Folder updated. ':'')+err.message;}
            },'solid');
            apply.disabled=conflicts.length>0;
            choices.hidden=!conflicts.length;
            message.textContent=conflicts.length?conflicts.length+' conflicts. Choose a version for each.':'No conflicting edits.';
            dialog('Sync with '+folder.name,el('p','','Changes apply to both copies. Imported data reloads Folio. Sync one device at a time.'),details,choices,message,bar(begin,apply));
        } catch(err) {
            if(err.name!=='AbortError') message.textContent='Sync unavailable. '+err.message;
        } finally {begin.disabled=false;}
    }
}
