const ignored=new Set(('have has been into this that these those most chapter figure following such there their other they from which with what when where while between because could should first second using used under over about would also some than only each many more were given above below then will data example after different same well another page through without table results number found both main good into when like contains describe describes includes obtain directly instead various because useful call called become again different each well text according following being').split(' '));

// Edges require a literal term in a returned passage. They do not assert agreement.
export function concepts(rows,question) {
    const words=text=>text.toLowerCase().match(/\p{L}[\p{L}\p{M}-]{3,}/gu)||[];
    const query=new Set(words(question));
    const topics=new Map();
    for(const row of rows) {
        const candidates=new Set(words(row.chunk_text));
        const pairs=row.chunk_text.toLowerCase().matchAll(/(?<![\w-])(?=([a-z][a-z-]{3,} [a-z][a-z-]{3,})(?![\w-]))/g);
        for(const [,pair] of pairs) {
            if(pair.split(' ').every(t=>!ignored.has(t))) candidates.add(pair);
        }
        for(const term of candidates) {
            if(ignored.has(term) || term.endsWith('-') || term.length>26) continue;
            if(!topics.has(term)) topics.set(term,{term,files:new Set(),rows:[]});
            const topic=topics.get(term);
            topic.files.add(row.source_pdf);
            topic.rows.push(row);
        }
    }
    const score=t=>t.files.size*100+t.rows.length+(query.has(t.term)?30:0)+(t.term.includes(' ')?12:0);
    const seen=new Set();
    return [...topics.values()].filter(t=>!t.term.includes(' ') || t.rows.length>1)
        .sort((a,b)=>score(b)-score(a)).filter(({term})=>{
            const key=term.replace(/(?:ing|s)$/,'');
            if(seen.has(key)) return false;
            seen.add(key);
            return true;
        }).slice(0,8);
}

// Prefer complete sentences across different books for an excerpt-based overview.
export function researchText(data,question) {
    if(!data.answer || data.answer_mode!=='extractive') return data.answer;
    const terms=[...new Set(question.toLowerCase().match(/\p{L}[\p{L}-]{2,}/gu)||[])].filter(t=>!ignored.has(t));
    const stem=t=>t.length>6?t.replace(/(?:ing|s)$/,''):t;
    const candidates=[];
    data.results.forEach((row,i)=>{
        for(const raw of row.chunk_text.split(/(?<=[.?!])\s+/)) {
            const text=raw.trim();
            if(!/^[A-Z]/.test(text) || !/[.?!]$/.test(text) || text.length<38 || text.length>320 ||
                /(?:^|\s)(?:Figure|Table|Algorithm) \d|\b(?:ffi|ﬃ)\b|[=\\{}]|\.\.|\[\d+\]|https?:/i.test(text)) continue;
            // Discard running heads, author bylines and title fragments.
            if(/\b[A-Z]\.$|(?:[A-Z]{3,} ){2}|(?:[A-Z][a-z]+ ){4}|\b(?:ISBN|University|Copyright|DOI)\b|[a-z]-\s+[a-z]/.test(text)) continue;
            const tokens=new Set((text.toLowerCase().match(/[\p{L}-]+/gu)||[]).map(stem));
            const matched=terms.filter(t=>tokens.has(stem(t))).length;
            if(!matched) continue;
            const definition=/\b(?:defined as|is a|is the|refers to|consists of|(?<!-)means)\b/i.test(text);
            const dependent=/\b(?:these|those|above|following|chapter|appendix|section)\b/i.test(text);
            const score=matched*10-i+(definition?3:0)-(dependent?5:0);
            candidates.push({text,i,score,file:row.source_pdf});
        }
    });
    const sources=new Set(),quotes=new Set(),lines=[];
    for(const c of candidates.sort((a,b)=>b.score-a.score)) {
        if(sources.has(c.file) || quotes.has(c.text)) continue;
        sources.add(c.file);
        quotes.add(c.text);
        lines.push(c.text+' ['+(c.i+1)+']');
        if(lines.length===3) break;
    }
    return lines.join('\n\n') || data.answer.replace(/^\s*[,;:]\s*/,'… ');
}

export function reportPayload({question,sections,overview,versions}) {
    const encode=data=>({
        ids:data.results.map(row=>row.document_id),
        answer:data.answer||null,
        answer_mode:data.error?'failed':data.answer_mode
    });
    return {question,sections:sections.map(s=>({...encode(s),file:s.file,digest:versions[s.file]})),
        overview:overview?encode(overview):null};
}

export function reportSourceReady(files,versions,name) {
    return !!versions[name] && files.some(f=>f.filename===name && f.digest===versions[name]);
}

export function addResearchTools({$,el,button,iconButton,bar,dialog,api,state,describe,openPDF,notebook,copy,refresh,reviews,evidencePanel,peers,claimPanel}) {
    const panel=$('panel');
    let report;
    const stamp=ms=>new Date(ms).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'});
    const list=async()=> (await api('reports')).reports;
    function matchesReport(item,term) {
        return [item.question,...item.sources,...item.sources.map(n=>describe(n).title)]
            .some(text=>text.toLowerCase().includes(term));
    }
    function errorMessage() {
        const node=el('p','warn');
        node.setAttribute('role','alert');
        return node;
    }
    async function load(id) {
        const message=el('p','','Opening report…');
        dialog('Saved report',message);
        try {
            // Other sessions can replace a PDF while this tab is open.
            const [saved]=await Promise.all([api('reports/'+id),refresh()]);
            if(panel.open && message.isConnected) display(saved);
        } catch(err) {
            if(message.isConnected) message.replaceChildren(err.message,' ',button('Back to reports',archive,'quiet'));
        }
    }
    async function archive() {
        const host=el('div','report-archive');
        const filter=el('input');
        filter.type='search';
        filter.placeholder='Find a question or PDF';
        filter.setAttribute('aria-label','Filter saved reports');
        const rows=el('div','report-list');
        const status=el('small','','Loading…');
        status.setAttribute('role','status');
        const error=errorMessage();
        const create=button('New report',()=>choose('',[]),'solid','plus');
        create.disabled=!state.files.some(f=>f.chunks);
        const review=reviews.archiveTools(draw);
        review.tools.hidden=true;
        host.append(bar(filter,create),...peers.readRequest(error,archive),review.tools,status,rows,error);
        dialog('Saved reports',host);
        filter.focus();
        let saved;
        try {saved=await list();}
        catch(err) {
            status.textContent='';
            error.replaceChildren(err.message,' ',button('Try again',archive,'quiet'));
            return;
        }
        function draw() {
            const term=filter.value.trim().toLowerCase();
            review.update(saved);
            const matches=saved.filter(item=>matchesReport(item,term) && review.match(item));
            status.textContent=!saved.length?'Build a report, then choose Save report to keep its answers and citations here.':
                !matches.length?'No matching reports. Try changing the search or review status.':
                matches.length+(matches.length===1?' report':' reports')+' · Saved with this library';
            rows.replaceChildren();
            for(const item of matches) {
                const read=button('',()=>load(item.id),'report-name');
                read.append(el('strong','',item.question),
                    el('small','',stamp(item.created)+' · '+item.sources.length+(item.sources.length===1?' PDF':' PDFs')),
                    el('small','report-books',item.sources.map(n=>describe(n).title).join(' · ')));
                const concerns=item.partial+item.unsupported;
                if(item.answers) read.append(el('small',concerns?'review-flags':'',
                    item.reviewed+' of '+item.answers+' reviewed'+(concerns?' · '+concerns+' with concerns':'')));
                const row=el('div','line');
                const remove=iconButton('Delete report','trash',()=>{
                    const yes=button('Delete',async()=>{
                        yes.disabled=true;
                        error.textContent='';
                        try {
                            await api('reports/'+item.id,undefined,'DELETE');
                            if(report?.snapshot.id===item.id) report=null;
                            saved=saved.filter(s=>s.id!==item.id);
                            draw();
                            filter.focus();
                        } catch(err) {error.textContent=err.message;yes.disabled=false;}
                    },'danger');
                    const cancel=button('Cancel',()=>{row.replaceChildren(read,remove);remove.focus();},'quiet');
                    row.replaceChildren(el('strong','','Delete “'+item.question+'” and its reviews?'),bar(cancel,yes));
                    cancel.focus();
                });
                row.append(read,remove);
                rows.append(row);
            }
        }
        filter.oninput=draw;
        draw();
    }
    const entry=button('Reports',archive,'outline','file');
    entry.setAttribute('aria-label','Saved reports');
    entry.title='Saved reports';
    const clear=$('clear');
    const actions=bar(entry);
    actions.classList.add('history-actions');
    clear.before(actions);
    actions.append(clear);

    function openSource(row,versions) {
        if(reportSourceReady(state.files,versions,row.source_pdf)) {
            openPDF(row.source_pdf,row.page,false,row.chunk_text);
        }
    }
    function graph(host,rows,question,versions) {
        const topics=concepts(rows,question);
        if(!topics.length) return host.append(el('p','','Too little text to map. Try a broader search.'));
        const files=[...new Set(rows.map(r=>r.source_pdf))];
        const map=el('div','topic-map');
        const ns='http://www.w3.org/2000/svg';
        const lines=document.createElementNS(ns,'svg');
        lines.setAttribute('aria-hidden','true');
        map.append(lines);
        const evidence=el('section','map-evidence');
        const count=Math.max(files.length,topics.length);
        map.style.height=count*49+'px';
        const position=(i,length)=>(i+.5)*100/length+'%';
        const edges=[];
        const nodes=[];
        function select(item) {
            for(const [line,topic,file] of edges) {
                line.classList.toggle('on',item===topic || file===item);
            }
            for(const [node,value] of nodes) node.setAttribute('aria-pressed',String(value===item));
            const matches=typeof item==='string'?rows.filter(r=>r.source_pdf===item):item.rows;
            evidence.replaceChildren(el('h3','',typeof item==='string'?describe(item).title:item.term));
            for(const row of matches) {
                const pos=typeof item==='string'?0:row.chunk_text.toLowerCase().indexOf(item.term);
                const start=Math.max(0,pos-64),end=pos+120;
                const quote=(start?'…':'')+row.chunk_text.slice(start,end)+(row.chunk_text.length>end?'…':'');
                const node=el('article');
                node.append(el('p','',quote),source(row,versions));
                evidence.append(node);
            }
        }
        const node=(label,item,y,cls)=>{
            const btn=button(label,()=>select(item),cls);
            btn.style.top=y;
            btn.title=label;
            nodes.push([btn,item]);
            map.append(btn);
        };
        files.forEach((file,i)=>node(describe(file).title,file,position(i,files.length),'map-file'));
        topics.forEach((topic,i)=>{
            const y=position(i,topics.length);
            node(topic.term,topic,y,'map-term');
            for(const file of topic.files) {
                const line=document.createElementNS(ns,'line');
                for(const [attr,val] of Object.entries({x1:'38%',y1:position(files.indexOf(file),files.length),x2:'62%',y2:y}))
                    line.setAttribute(attr,val);
                lines.append(line);
                edges.push([line,topic,file]);
            }
        });
        host.append(el('small','','Select a PDF or term to inspect the passages. Lines show exact word matches, which can include unrelated uses.'),map,evidence);
        select(topics[0]);
    }
    function source(row,versions) {
        const link=button(describe(row.source_pdf).title+' · p. '+row.page,
            ()=>openSource(row,versions),'page-link','upRight');
        link.disabled=!reportSourceReady(state.files,versions,row.source_pdf);
        if(link.disabled) link.title='Original PDF unavailable';
        return link;
    }
    function display(snapshot) {
        const {question,sections,overview,versions}=snapshot;
        const container=el('div','research-report');
        const evidence=sections.flatMap(s=>s.results);
        const tabs=bar();
        tabs.classList.add('report-tabs');
        const content=el('section');
        const lines=['# '+question,''];
        const article=el('div');
        const warning=errorMessage();
        const missing=sections.filter(s=>!reportSourceReady(state.files,versions,s.file));
        if(missing.length) {
            warning.textContent='Original PDF missing or changed. Page links and saving passages are disabled for '+
                missing.map(s=>describe(s.file).title).join(', ')+'.';
        }
        const supported=sections.filter(s=>s.answer).length;
        const scope=supported+' of '+sections.length+' PDFs returned an answer.';
        lines.push(scope,'');
        article.append(el('small','',scope));
        const shared=concepts(evidence,question).filter(t=>t.files.size>1);
        if(shared.length) {
            const terms='Shared terms · '+shared.map(t=>t.term).join(', ');
            article.append(el('p','',terms));
            lines.push(terms,'');
        }
        const insights=evidencePanel(snapshot,{el,button,source,describe,choose});
        if(sections.length>1 || insights.markdown) {
            article.append(insights.box);
            if(insights.markdown) lines.push(insights.markdown);
            if(insights.printable) {
                const template=el('template','findings-template');
                template.content.append(insights.printable);
                article.append(template);
            }
        }
        const reviewProgress=el('small','review-progress');
        reviewProgress.setAttribute('role','status');
        const answers=supported+Number(!!overview?.answer);
        function progress() {
            const ratings=Object.values(snapshot.reviews||{}).filter(r=>r.verdict!=='pending');
            const concerns=ratings.filter(r=>r.verdict!=='supported').length;
            reviewProgress.textContent=ratings.length+' of '+answers+' answers reviewed'+(concerns?' · '+concerns+' with concerns':'');
        }
        if(answers) {
            const checks=claimPanel(snapshot,{el,source,describe});
            article.append(checks.panel);
            lines.push(checks.markdown);
        }
        if(snapshot.id && answers) {
            progress();
            article.append(reviewProgress,reviews.audit(snapshot,describe,openPDF,stamp),peers.panel(snapshot,()=>display(snapshot)));
        }
        if(snapshot.previous_id) article.append(reviews.comparison(snapshot,describe,stamp));
        function section(title,data,index) {
            const card=el('article');
            card.append(el('h3','',title));
            const mode=data.error?'Search failed':data.answer_mode==='ollama'?'Generated answer':data.answer?'Source excerpts':'Insufficient evidence';
            const text=data.answer||data.error||'No strong answer. Check the passages or refine your question.';
            card.append(el('small','',mode));
            const body=el('p','report-text');
            for(const part of text.split(/(\[\d+\])/)) {
                const ref=part.match(/^\[(\d+)\]$/);
                const row=ref && data.results[Number(ref[1])-1];
                if(!row) {body.append(part);continue;}
                const refLink=button(part,()=>openSource(row,versions),'citation');
                refLink.title=describe(row.source_pdf).title+' · p. '+row.page;
                refLink.setAttribute('aria-label','Open '+refLink.title);
                refLink.disabled=!reportSourceReady(state.files,versions,row.source_pdf);
                body.append(refLink);
            }
            card.append(body);
            lines.push('## '+title,'',mode,'',text,'');
            if(snapshot.id && data.answer) lines.push(reviews.attach(card,snapshot,data,index,source,progress));
            const refs=el('details','report-sources');
            refs.append(el('summary','',data.results.length+(data.results.length===1?' passage':' passages')));
            data.results.forEach((row,i)=>{
                const entry=el('details');
                const ref='['+(i+1)+'] '+row.source_pdf+', p. '+row.page;
                lines.push(ref,'',...row.chunk_text.split('\n').map(t=>'> '+t),'');
                const save=button('Save passage',()=>{
                    if(notebook.saveQuote(row,question)) save.textContent='Saved';
                },'quiet','bookmark');
                save.disabled=!reportSourceReady(state.files,versions,row.source_pdf);
                entry.append(el('summary','','['+(i+1)+'] '+describe(row.source_pdf).title+' · p. '+row.page),el('p','',row.chunk_text),bar(source(row,versions),save));
                refs.append(entry);
            });
            if(data.results.length) card.append(refs);
            article.append(card);
        }
        if(overview) section('Across selected PDFs',overview,-1);
        sections.forEach((data,index)=>section(describe(data.file).title,data,index));
        const markdown=()=>lines.map(line=>typeof line==='function'?line():line).join('\n');
        const download=button('Markdown',()=>{
            const a=el('a');
            a.download='folio-research.md';
            a.href=URL.createObjectURL(new Blob([markdown()],{type:'text/markdown'}));
            a.click();
            setTimeout(()=>URL.revokeObjectURL(a.href),1000);
        },'quiet','download');
        const saveError=errorMessage();
        const saveReport=button('Save report',async()=>{
            saveReport.disabled=true;
            saveError.textContent='';
            try {
                const saved=await api('reports',reportPayload(snapshot));
                Object.assign(snapshot,saved);
                if(container.isConnected && panel.open) display(snapshot);
            } catch(err) {saveError.textContent=err.message;saveReport.disabled=false;}
        },'solid','bookmark');
        saveReport.disabled=!!missing.length || !evidence.length;
        const tools=bar(snapshot.id?button('Saved reports',archive,'quiet','bookmark'):saveReport,
            button('Copy report',()=>copy(markdown()),'quiet','copy'),download,
            button('Print / PDF',()=>window.print(),'quiet','file'));
        tools.classList.add('report-actions');
        article.prepend(tools,saveError);
        if(!snapshot.id) tools.after(el('small','report-hint','Saved reports keep quoted passages even if you remove the PDF. Find them in History.'));
        function show(map) {
            content.replaceChildren();
            if(map) graph(content,evidence,question,versions);
            else content.append(article);
            for(const b of [read,view]) b.setAttribute('aria-pressed',String(b===(map?view:read)));
        }
        const read=button('Report',()=>show(false));
        const view=button('Knowledge graph',()=>show(true));
        tabs.append(read,view,button(snapshot.id?'Run again':'Edit sources',()=>choose(question,sections.map(s=>s.file)),'quiet','tune'));
        const heading=el('h2','',question);
        container.append(heading);
        if(snapshot.id) container.append(el('small','report-date','Saved '+stamp(snapshot.created)));
        container.append(warning,tabs,content);
        show(false);
        dialog(snapshot.id?'Saved report':'Deep research',container);
        panel.scrollTop=0;
    }
    function choose(question,files) {
        const host=el('section','research-report');
        const field=el('input');
        field.value=question;
        field.maxLength=1000;
        field.setAttribute('aria-label','Research question');
        const list=el('div','choices');
        const status=el('small');
        status.setAttribute('role','status');
        const available=state.files.filter(f=>f.chunks);
        const selected=new Set(files.filter(n=>available.some(f=>f.filename===n)).slice(0,6));
        if(selected.size<files.length) host.append(el('small','warn','Only available indexed PDFs can be selected, up to six at a time.'));
        const run=button('Build report',async()=>{
            const q=field.value.trim();
            if(!q || !selected.size || selected.size>6) return;
            const ctrl=new AbortController();
            panel.addEventListener('close',()=>ctrl.abort(),{once:true});
            const cancel=button('Cancel',()=>{ctrl.abort();choose(q,[...selected]);},'outline');
            host.replaceChildren(el('h2','',q),status,cancel);
            const search=async sources=>{
                try {
                    const data=await api('query',{sources,question:q,top_k:5,generate_answer:true},'POST',ctrl.signal);
                    return {...data,answer:researchText(data,q)};
                } catch(err) {return {results:[],error:err.message};}
            };
            const sections=[];
            for(const file of selected) {
                status.textContent='Reading '+(sections.length+1)+' of '+selected.size+' · '+describe(file).title;
                sections.push({...await search([file]),file});
                if(ctrl.signal.aborted) return;
            }
            status.textContent='Checking across selected PDFs…';
            const overview=selected.size>1?await search([...selected]):null;
            if(ctrl.signal.aborted || !panel.open || !host.isConnected) return;
            const versions=Object.fromEntries(available.filter(f=>selected.has(f.filename)).map(f=>[f.filename,f.digest]));
            const snapshot={question:q,sections,overview,versions};
            if(!$('results').hidden && $('search').hidden===false) report={results:state.results,snapshot};
            display(snapshot);
        },'solid','book');
        function update() {
            status.textContent=selected.size+' selected · Choose up to 6 PDFs';
            run.disabled=!field.value.trim() || !selected.size || selected.size>6;
        }
        for(const file of available.sort((a,b)=>Number(selected.has(b.filename))-Number(selected.has(a.filename)))) {
            const check=el('input');
            check.type='checkbox';
            check.checked=selected.has(file.filename);
            check.onchange=()=>{
                if(check.checked) selected.add(file.filename); else selected.delete(file.filename);
                update();
            };
            const label=el('label','setting');
            label.append(check,el('span','',file.title));
            list.append(label);
        }
        field.oninput=update;
        update();
        host.append(field,el('small','','Each PDF is searched separately, then together. These queries appear in History. Compare passages, check for gaps and explore the knowledge graph.'),list,bar(status,run));
        dialog('Deep research',host);
    }
    const tools=button('Research',()=>{
        if(report?.results===state.results) return display(report.snapshot);
        choose(state.question,[...new Set(state.results.map(r=>r.source_pdf))]);
    },'','book');
    tools.title='Deep research and knowledge graph';
    $('export').before(tools);

    // Print outside the dialog to allow normal pagination and readable references.
    let sheet;
    window.addEventListener('beforeprint',()=>{
        sheet?.remove();
        const current=panel.querySelector('.research-report');
        if(!panel.open || $('reader').open || !current?.querySelector('.report-actions')) return;
        sheet=el('div','report-print');
        sheet.append(el('h1','',current.querySelector('h2').textContent));
        const date=current.querySelector('.report-date');
        if(date) sheet.append(date.cloneNode(true));
        const findings=current.querySelector('.findings-template');
        if(findings) sheet.append(findings.content.cloneNode(true));
        for(const card of current.querySelectorAll('article')) {
            const section=el('section');
            const text=card.querySelector('.report-text').cloneNode(true);
            for(const ref of text.querySelectorAll('button')) ref.replaceWith(ref.textContent);
            section.append(card.querySelector('h3').cloneNode(true),card.querySelector('small').cloneNode(true),text);
            const verdict=card.querySelector('.recorded-review:not([hidden])');
            if(verdict) section.append(verdict.cloneNode(true));
            for(const ref of card.querySelectorAll('.report-sources details summary')) {
                section.append(el('p','printed-source',ref.textContent));
            }
            sheet.append(section);
        }
        document.body.append(sheet);
    });
    window.addEventListener('afterprint',()=>sheet?.remove());
    return {list,load,choose,matches:matchesReport};
}
