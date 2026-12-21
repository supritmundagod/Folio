// A local screening aid. Literal number matches cannot establish semantic support.
const values=text=>[...new Set(Array.from(text.replace(/\[\d+\]/g,'').matchAll(
    /(?<![\p{L}\d])[-+−]?\d+(?:[.,]\d+)*(?:\s*%)?(?![\p{L}\d])/gu),
    m=>m[0].replace(/\s/g,'').replace('−','-').replace(/^\+/,'')))];

export function inspectClaims(data) {
    const claims=[];
    const numbers=data.results.map(r=>new Set(values(r.chunk_text)));
    // Attach trailing citations to the preceding sentence, including a group like ". [1] [2]".
    for(const line of (data.answer||'').split(/\n+/)) {
        const chunks=line.trim().split(/(?<=[.!?])\s+(?!\[\d+\])|(?<=\])\s+(?=[A-Z\p{Lu}\d])/u);
        for(const raw of chunks) {
            const text=raw.replace(/\[\d+\]/g,'').trim();
            if(!/[\p{L}\d]/u.test(text)) continue;
            const citations=[...new Set(Array.from(raw.matchAll(/\[(\d+)\]/g),m=>Number(m[1])))];
            const refs=citations.filter(n=>numbers[n-1]);
            const absent=refs.length?values(text).filter(value=>!refs.some(n=>numbers[n-1].has(value))):[];
            const issue=!citations.length?'No citation':refs.length!==citations.length?'Invalid citation':
                absent.length?'Check '+absent.join(', '):'Citation present';
            claims.push({raw,refs,issue,flagged:issue!=='Citation present'});
        }
    }
    return claims;
}

export function claimPanel(snapshot,{el,source,describe}) {
    const rows=[];
    for(const data of [snapshot.overview,...snapshot.sections]) {
        if(!data?.answer) continue;
        const name=data.file?describe(data.file).title:'Across selected PDFs';
        for(const claim of inspectClaims(data)) rows.push({...claim,name,data});
    }
    const issues=rows.filter(row=>row.flagged);
    const panel=el('details','claim-panel');
    const toggle=el('input');
    toggle.type='checkbox';
    toggle.checked=!!issues.length;
    const filter=el('label');
    filter.append(toggle,' Only flagged sentences');
    const count=issues.length?issues.length+' of '+rows.length+' flagged':rows.length+' checked · No flags';
    const list=el('div','claim-list');
    panel.append(el('summary','','Citation coverage · '+count),
        el('small','','Checks sentence boundaries, reference numbers and literal figures in cited passages. Units, wording and meaning still need human review.'),filter,list);
    function draw() {
        list.replaceChildren();
        for(const row of toggle.checked?issues:rows) {
            const detail=el('details');
            const heading=el('summary',row.flagged?'warn':'',row.issue+' · '+row.name);
            detail.append(heading,el('p','',row.raw));
            for(const n of row.refs) {
                const passage=row.data.results[n-1];
                detail.append(source(passage,snapshot.versions),el('blockquote','','['+n+'] '+passage.chunk_text));
            }
            if(!row.refs.length) detail.append(el('small','','Compare this sentence with the passages under its answer.'));
            list.append(detail);
        }
    }
    toggle.onchange=draw;
    panel.ontoggle=()=>{if(panel.open && !list.childElementCount) draw();};
    if(!issues.length) filter.hidden=true;
    const markdown=['## Citation coverage',count+'. Literal checks only. Verify meaning against each passage.',
        ...issues.map(row=>'- '+row.name+' · '+row.issue+' — '+row.raw),''].join('\n');
    return {panel,markdown};
}
