// Backup only Folio's own browser data. Do not include session credentials, PDF files or arbitrary keys.
const allowed = /^(?:folio\.(?:(?:note|position|brief|search)\.v1\..+|collections\.v1|preferences)|theme)$/;
const strings = a => Array.isArray(a) && a.every(x=>typeof x==='string');
export function parseBackup(raw) {
    const data = JSON.parse(raw);
    if (data.format !== 'folio-1' || !Array.isArray(data.items)) throw Error('Choose a Folio backup.');
    const entries = new Map();
    for (const row of data.items) {
        const bad = () => { throw Error('Invalid backup entry. Nothing was imported.'); };
        if (!Array.isArray(row) || row.length!==2 || !strings(row)) bad();
        const [key,value] = row;
        if (!allowed.test(key) || entries.has(key)) bad();
        const v = key==='theme' ? value : JSON.parse(value);
        if (key==='theme') {
            if (!['dark','light'].includes(v)) bad();
        } else if (key==='folio.preferences') {
            if (![3,5,10,15,20].includes(v.count) || typeof v.answer!=='boolean' ||
                typeof v.threshold!=='number' || v.threshold<0 || v.threshold>1) bad();
        } else if (key.startsWith('folio.search.')) {
            if (typeof v.id!=='string' || key!=='folio.search.v1.'+v.id || !Number.isFinite(v.time) ||
                typeof v.question!=='string' || !v.question.trim() || v.question.length>1000 ||
                !strings(v.sources) || v.sources.length>250 || ![3,5,10,15,20].includes(v.top_k) ||
                !Number.isFinite(v.similarity_threshold) || v.similarity_threshold<0 ||
                v.similarity_threshold>1 || typeof v.generate_answer!=='boolean') bad();
        } else if (key.startsWith('folio.brief.')) {
            if (typeof v.id!=='string' || key!=='folio.brief.v1.'+v.id || !Number.isFinite(v.time) ||
                !strings([v.title,v.intro]) || !v.title.trim() || v.title.length>120 || v.intro.length>4000 ||
                !strings(v.entries) || !v.entries.length || new Set(v.entries).size!==v.entries.length) bad();
        } else if (key==='folio.collections.v1') {
            if (!Array.isArray(v.saved) || !strings(v.starred) || typeof v.grid!=='boolean' ||
                !v.saved.every(g=>typeof g.id==='string' && g.id.startsWith('custom-') &&
                    typeof g.name==='string' && strings(g.names) &&
                    (g.goal===undefined || (typeof g.goal==='string' && g.goal.length<=240)))) bad();
        } else {
            if (!Number.isInteger(v.page) || v.page<1 || typeof v.time!=='number' ||
                typeof v.source_pdf!=='string' || typeof v.version!=='string') bad();
            if (key.startsWith('folio.note.')) {
                if (v.difficulty!==undefined && (!Number.isInteger(v.difficulty) || v.difficulty<0 || v.difficulty>3)) bad();
                if (v.level!==undefined && (!Number.isInteger(v.level) || v.level<0 || v.level>5)) bad();
                if (v.due!==undefined && (!Number.isFinite(v.due) || v.due<0 || v.due>8640000000000000)) bad();
                if (v.mark && (!['gold','mint','sky','rose'].includes(v.mark.color) ||
                    !Array.isArray(v.mark.boxes) || !v.mark.boxes.length || v.mark.boxes.length>250 ||
                    v.mark.boxes.some(b=>!Array.isArray(b) || b.length!==4 ||
                        !b.every(x=>Number.isFinite(x) && x>=0 && x<=1) ||
                        b[0]+b[2]>1.00001 || b[1]+b[3]>1.00001))) bad();
                if (!strings([v.id,v.note,v.prompt,v.chunk_text,v.answer || '']) ||
                    key!=='folio.note.v1.'+v.id || !strings(v.tags)) bad();
            } else if (key!=='folio.position.v1.'+v.source_pdf || !Number.isInteger(v.total) || v.total<v.page) bad();
        }
        entries.set(key,value);
    }
    return entries;
}

export function createRecovery({el,dialog,bar,button,closePanel,api,refresh,notify,deviceSync}) {
    const snapshot=()=>folioStore.keys().filter(k=>allowed.test(k)).sort().map(k=>[k,folioStore.getItem(k)]);
    async function sync() {
        const {syncFolder}=await import('./sync.js');
        syncFolder({el,dialog,bar,button,parseBackup,snapshot});
    }
    function download() {
        const items = snapshot();
        const blob = new Blob([JSON.stringify({format:'folio-1',items})],{type:'application/json'});
        const link = el('a');
        link.href = URL.createObjectURL(blob);
        link.download = 'folio-'+new Date().toISOString().slice(0,10)+'.json';
        link.click();
        setTimeout(()=>URL.revokeObjectURL(link.href),1000);
    }
    function backup() {
        const file = el('input');
        file.type='file';
        file.accept='.json';
        file.hidden=true;
        const error = el('p','warn');
        error.setAttribute('role','alert');
        file.onchange = async ()=>{
            try {
                const selected = file.files[0];
                if (!selected) return;
                if (selected.size>16*1024*1024) throw Error('Choose a backup under 16 MB.');
                const records = parseBackup(await selected.text());
                const additions = [...records].filter(([key])=>folioStore.getItem(key)===null);
                const importError = el('p','warn');
                const apply = button('Import missing items',()=>{
                    const added=[];
                    try {
                        for (const [k,v] of additions) {
                            if(folioStore.getItem(k)!==null) continue;
                            folioStore.setItem(k,v);
                            added.push(k);
                        }
                    } catch {
                        for (const key of added) folioStore.removeItem(key);
                        importError.textContent='Browser storage is full. Import rolled back.';
                        return;
                    }
                    location.reload();
                },'solid');
                apply.disabled=!additions.length;
                dialog('Restore backup',el('p','',additions.length+' new records. '+(records.size-additions.length)+
                    ' existing records will be kept. Collections and stars share one record. The page reloads after import.'),
                    importError,bar(button('Cancel',closePanel),apply));
            } catch { error.textContent='Choose a valid Folio backup under 16 MB.'; }
            file.value='';
        };
        const workspace=el('a','outline','Download research database');
        workspace.href=accountURL('/api/workspace/backup');
        workspace.download='folio-research.sqlite3';
        const restore=el('details','restore-research');
        restore.append(el('summary','','How to restore research'),
            el('p','',folioAccount!=='owner'?'To restore, ask the host to stop Folio, keep the original database and place a trusted working copy in your account folder as research.sqlite3. Only share this backup with someone you trust.':'Stop Folio. Keep the original database and make a working copy of your trusted backup. Set RAG_CONVERSATIONS_DB to the full path of that copy, then restart Folio. This opens a separate workspace without merging your data.'));
        dialog('Back up Folio',el('small','','Both downloads contain readable personal data. Keep your PDFs separately.'),
            el('h3','','This browser'),el('p','','Notebook, briefs, saved searches, reading positions, collections, stars and preferences.'),
            file,error,bar(button('Restore from file',()=>file.click(),'outline','upload'),button('Download JSON',download,'solid','download')),
            el('h3','','Research database'),el('p','','Saved reports, evidence reviews and PDF conversations, including quoted passages.'),
            workspace,restore);
    }
    async function trash() {
        const {files}=await api('pdf/trash');
        const list=el('div','choices');
        const error=el('small','warn');
        error.setAttribute('role','alert');
        for(const file of files){
            const restore=button('Restore',async()=>{
                restore.disabled=true;
                error.textContent='Reindexing…';
                try {
                    await api('pdf/restore',{id:file.id});
                    await refresh();
                    closePanel();
                    notify('PDF restored.');
                } catch(err) {
                    error.textContent=err.message;
                    restore.disabled=false;
                }
            },'outline');
            list.append(bar(el('span','trash-name',file.filename),restore));
        }
        if (!files.length) list.textContent='No removed PDFs.';
        dialog('Recently removed',list,error);
    }
    const devices=deviceSync({el,bar,button,dialog,api,notify,snapshot,parseBackup,allowed});
    return {backup,trash,sync,devices};
}
