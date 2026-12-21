// Review decisions are the reader's assessment of a specific saved answer.
const labels={supported:'Supported',partial:'Partly supported',unsupported:'Unsupported',pending:'Unreviewed'};

export function citedPassages(data) {
    const ids=new Set(Array.from(data.answer.matchAll(/\[(\d+)\]/g),m=>Number(m[1])));
    return [...ids].filter(n=>data.results[n-1]).map(n=>({number:n,row:data.results[n-1]}));
}

// Compare the passages that were actually cited. A reindex can issue new IDs
// without changing a single quote, so IDs alone are insufficient.
export function changesSince(before,after) {
    function entries(report) {
        const items=new Map();
        if(report.overview) items.set(null,{part:report.overview,index:-1});
        report.sections.forEach((part,index)=>items.set(part.file,{part,index}));
        return items;
    }
    const old=entries(before), latest=entries(after);
    const citations=part=>part?.answer?citedPassages(part).map(({number,row})=>
        [number,row.source_pdf,row.page,row.chunk_text]):[];
    const rows=[];
    for(const file of new Set([...latest.keys(),...old.keys()])) {
        const previous=old.get(file), a=previous?.part, b=latest.get(file)?.part;
        const reasons=[];
        const prior=citations(a), now=citations(b);
        if(!a) reasons.push(file?'PDF added':'Overview added');
        else if(!b) reasons.push(file?'PDF removed':'Overview removed');
        else {
            if(file && before.versions[file]!==after.versions[file]) reasons.push('PDF replaced');
            if(a.answer!==b.answer) reasons.push(!b.answer?'Answer lost':!a.answer?'New answer':'Answer changed');
            if(a.answer_mode!==b.answer_mode && !!a.answer===!!b.answer) reasons.push('Answer mode changed');
            if(JSON.stringify(prior)!==JSON.stringify(now)) reasons.push('Citations changed');
        }
        if(reasons.length) rows.push({file,reasons,before:a?.answer,after:b?.answer,prior,now,
            review:previous && before.reviews?.[previous.index]});
    }
    return rows;
}

export function reviewCounts(items) {
    const totals={reports:items.length,answers:0,reviewed:0,supported:0,partial:0,unsupported:0};
    for(const item of items) {
        for(const key of ['answers','reviewed','supported','partial','unsupported']) totals[key]+=item[key]||0;
    }
    totals.pending=totals.answers-totals.reviewed;
    return totals;
}

export function reviewMatches(item,mode) {
    if(mode==='pending') return item.answers>item.reviewed;
    if(mode==='flagged') return item.partial+item.unsupported>0;
    if(mode==='complete') return item.answers>0 && item.answers===item.reviewed;
    return true;
}

export function createReviews({el,button,bar,api}) {
    function archiveTools(redraw) {
        const mode=el('select');
        mode.setAttribute('aria-label','Review status');
        for (const [key,text] of [['all','All reports'],['pending','Needs review'],['flagged','Has concerns'],['complete','Reviewed']]) {
            mode.add(new Option(text,key));
        }
        mode.onchange=redraw;
        const stats=el('details','review-stats');
        const summary=el('summary','','Review summary');
        const totals=el('dl');
        let counts;
        const download=button('Download counts',()=>{
            const link=el('a');
            link.href=URL.createObjectURL(new Blob([JSON.stringify(counts,null,2)],{type:'application/json'}));
            link.download='folio-review-counts.json';
            link.click();
            setTimeout(()=>URL.revokeObjectURL(link.href),1000);
        },'quiet','download');
        stats.append(summary,el('p','','Your ratings across all saved reports, including overviews. Each rerun saved separately counts again.'),
            totals,download,el('small','','Only totals are exported. No questions, filenames or notes.'));
        const tools=el('div','archive-tools');
        tools.append(mode,stats);
        return {tools,match:item=>reviewMatches(item,mode.value),update(items) {
            tools.hidden=!items.length;
            counts=reviewCounts(items);
            totals.replaceChildren();
            for(const [key,label] of Object.entries({reports:'Reports',answers:'Answers',reviewed:'Reviewed',...labels})) {
                totals.append(el('dt','',label),el('dd','',String(counts[key])));
            }
        }};
    }

    function audit(snapshot,describe,openPDF,stamp) {
        const box=el('details','citation-audit');
        const summary=el('summary','','Check citations');
        const status=el('p');
        status.setAttribute('role','status');
        const entries=el('div');
        const options=bar();
        const issues=el('input');
        issues.type='checkbox';
        const filter=el('label','');
        filter.append(issues,' Needs attention only');
        const again=button('Check again',run,'quiet');
        options.append(filter,again);
        const help=el('small','','Checks exact indexed passages and PDF versions. Review the original page to judge whether a claim is supported.');
        box.append(summary,help,status,options,entries);
        const reasons={
            current:'Exact match',replaced:'Text unchanged in a revised PDF',moved:'Text found on another page',
            unmatched:'Exact passage no longer indexed',missing:'PDF missing',unindexed:'PDF needs indexing',
            outdated:'PDF changed on disk. Reindex first.',unreadable:'Unable to read PDF'
        };
        let checks=null;
        function draw() {
            entries.replaceChildren();
            const shown=checks.filter(row=>!issues.checked || row.status!=='current');
            if(!shown.length) entries.append(el('p','','No citations need attention.'));
            for(const row of shown) {
                const title=describe(row.file).title;
                const section=row.section===-1?'Overview':describe(snapshot.sections[row.section].file).title;
                const part=row.section===-1?snapshot.overview:snapshot.sections[row.section];
                const quote=part.results[row.number-1].chunk_text;
                const detail=el('details',row.status==='current'?'':'audit-issue');
                const label=el('summary','',section+' ['+row.number+'] · '+reasons[row.status]);
                detail.append(label,el('small','',title+' · Saved page '+row.page),el('p','',quote));
                const pages=row.pages.includes(row.page)?[row.page]:row.pages;
                for(const page of pages) detail.append(button('Open current page '+page,()=>openPDF(row.file,page,false,quote),'quiet','upRight'));
                entries.append(detail);
            }
        }
        async function run() {
            if(again.disabled) return;
            again.disabled=true;
            options.hidden=true;
            entries.replaceChildren();
            status.textContent='Checking the saved passages against your library…';
            try {
                const data=await api('reports/'+snapshot.id+'/audit');
                checks=data.citations;
                const count=checks.filter(r=>r.status!=='current').length;
                status.textContent=(checks.length-count)+' of '+checks.length+' citations match the original PDF and page · '+stamp(data.checked);
                summary.textContent='Citation check · '+(count?count+' need attention':'All matched');
                issues.checked=count>0;
                draw();
            } catch(err) {
                status.textContent=err.message;
                summary.textContent='Citation check unavailable';
                checks=null;
            } finally {
                filter.hidden=!checks;
                options.hidden=false;
                again.disabled=false;
            }
        }
        issues.onchange=draw;
        box.ontoggle=()=>{if(box.open && !checks) run();};
        return box;
    }

    function comparison(snapshot,describe,stamp) {
        const box=el('details','report-changes');
        const content=el('div');
        box.append(el('summary','','Changes since the previous report'),content);
        let loaded=false;
        box.ontoggle=async()=>{
            if(!box.open || loaded) return;
            loaded=true;
            content.textContent='Comparing saved answers…';
            try {
                const previous=await api('reports/'+snapshot.previous_id);
                const changes=changesSince(previous,snapshot);
                content.replaceChildren(el('small','','Compared with '+stamp(previous.created)+' · Same question'));
                if(!changes.length) content.append(el('p','','No changes to the PDFs, answers or cited passages.'));
                for(const change of changes) {
                    const detail=el('details');
                    const title=change.file?describe(change.file).title:'Across selected PDFs';
                    detail.append(el('summary','',title+' · '+change.reasons.join(', ')));
                    for(const [label,text,refs] of [['Previous',change.before,change.prior],['Current',change.after,change.now]]) {
                        if(text===undefined) continue;
                        detail.append(el('strong','',label),el('p','',text||'No answer'));
                        for(const [number,file,page,quote] of refs) {
                            const passage=el('details');
                            passage.append(el('summary','','['+number+'] '+describe(file).title+' · p. '+page),el('p','',quote));
                            detail.append(passage);
                        }
                        if(label==='Previous' && change.review && change.review.verdict!=='pending') {
                            detail.append(el('small','','Previous review · '+labels[change.review.verdict]+
                                (change.review.note?' — '+change.review.note:'')));
                        }
                    }
                    content.append(detail);
                }
            } catch(err) {
                loaded=false;
                content.textContent=err.message+' Reopen the report to refresh the comparison.';
            }
        };
        return box;
    }

    function attach(card,snapshot,part,index,source,update) {
        snapshot.reviews??={};
        let current=snapshot.reviews[index] || {revision:0,verdict:'pending',note:''};
        const review=el('details','answer-review');
        const summary=el('summary');
        const recorded=el('p','recorded-review');
        const quotes=el('div','review-quotes');
        for(const {number,row} of citedPassages(part)) {
            const quote=el('blockquote');
            const label=source(row,snapshot.versions);
            label.prepend('['+number+'] ');
            quote.append(label,el('p','',row.chunk_text));
            quotes.append(quote);
        }
        const decision=el('select');
        decision.setAttribute('aria-label','Evidence verdict');
        decision.add(new Option('Choose a verdict','pending'));
        for(const key of ['supported','partial','unsupported']) decision.add(new Option(labels[key],key));
        const note=el('textarea');
        note.rows=2;
        note.maxLength=2000;
        note.setAttribute('aria-label','Review note');
        note.placeholder='Optional note to include in exports';
        const message=el('small','warn');
        message.setAttribute('role','alert');
        let busy=false;
        const save=button('Save review',()=>submit(false),'solid','check');
        const reset=button('Clear review',()=>submit(true),'quiet');
        const controls=bar(decision,save,reset);
        function validate() {
            decision.disabled=note.disabled=reset.disabled=busy;
            save.disabled=busy || decision.value==='pending' ||
                (current.verdict===decision.value && current.note===note.value.trim());
        }
        function render() {
            const rated=current.verdict!=='pending';
            decision.value=current.verdict;
            note.value=current.note;
            summary.textContent=rated?'Edit review':'Review evidence';
            recorded.hidden=reset.hidden=!rated;
            recorded.textContent=rated?'Reader review · '+labels[current.verdict]+(current.note?' — '+current.note:''):'';
            recorded.classList.toggle('concern',rated && current.verdict!=='supported');
            validate();
        }
        async function submit(clear) {
            if(clear && !window.confirm('Clear this verdict and its note?')) return;
            busy=true;
            validate();
            message.textContent='';
            try {
                current=await api('reports/'+snapshot.id+'/review',{section:index,revision:current.revision,
                    verdict:clear?'pending':decision.value,note:clear?'':note.value.trim()});
                snapshot.reviews[index]=current;
                render();
                update();
                review.open=false;
                if(review.isConnected && review.closest('dialog[open]')) summary.focus();
            } catch(err) {message.textContent=err.message;}
            finally {busy=false;validate();}
        }
        decision.onchange=note.oninput=validate;
        review.append(summary,el('p','','Do the cited passages support the answer above? Your verdict and note appear in report exports.'),
            quotes,note,controls,message);
        card.append(recorded,review);
        render();
        return ()=>recorded.hidden?'':'> '+recorded.textContent.replaceAll(/\r?\n/g,'\n> ')+'\n';
    }
    return {attach,archiveTools,comparison,audit};
}
