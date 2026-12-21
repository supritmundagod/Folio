// Compare retrieved quotations, never model-written summaries. A flag is a
// reading prompt, not a judgment that two papers are logically incompatible.
const normalize = text=>text.normalize('NFKC').toLowerCase().replace(/\s+/g,' ').trim();
const direction = /\b(increase[sd]?|decrease[sd]?|raise[sd]?|lower(?:s|ed)?|reduce[sd]?|improve[sd]?|worsen(?:s|ed)?)\b/g;
const quantity = /(?<![\w.,])[-+]?\d+(?:\.\d+)?\s*(?:%|percent\b|ms\b|seconds?\b|minutes?\b|hours?\b|days?\b|participants?\b|patients?\b|samples?\b|kg\b|mg\b|km\b)/g;
const negation = /\b(?:not|never)\b/g;

function signature(text) {
    const line=normalize(text).replace(/[.!]$/,'').replace(/[’']/g,"'")
        .replace(/\b(is|was|are|were|do|does|did|ca|has|have|would|could)n't\b/g,(_,v)=>(v==='ca'?'can':v)+' not')
        .replace(/\bcannot\b/g,'can not');
    if(/\b(?:may|might|possibly|perhaps|unless|if|not only|approximately|about|either|or)\b/.test(line)) return;
    // Match "requires" and "does not require" without dropping other
    // modifiers, population names or time periods from the sentence.
    const polarity=line.replace(/\bdoes (not )?(require|support|allow|prevent|include|depend|contain|affect|cause)\b/g,
        (_,negative,verb)=>(negative||'')+verb+'s');
    if(/\b(?:requires|supports|allows|prevents|includes|depends|contains|affects|causes)\b/.test(polarity)
            && !/\b(?:never|no)\b/.test(polarity) && (polarity.match(negation)||[]).length<=1) {
        return {kind:'Possible contradiction',key:polarity.replace(/\bnot /,''),value:/\bnot /.test(polarity)};
    }
    const numbers=line.match(quantity)||[];
    const verbs=line.match(direction)||[];
    const negatives=line.match(negation)||[];
    // Only compare a single quantity in otherwise matching contexts. Years,
    // citations, ranges and incompatible units are deliberately not aligned.
    if(numbers.length===1 && !negatives.length && !/\b(?:between|from|under|over|at least|at most)\b|\d\s*[-–—]\s*\d/.test(line)) {
        const number=numbers[0].match(/^[-+]?\d+(?:\.\d+)?/)[0];
        const unit=numbers[0].slice(number.length).trim().replace(/^percent$/,'%');
        return {kind:'Different values',key:line.replace(numbers[0],'#'+unit),value:Number(number)};
    }
    if(numbers.length || verbs.length>1 || negatives.length>1) return;
    // Keep tense, subject, qualifiers and comparison groups in the match.
    if(verbs.length===1) {
        const verb=verbs[0];
        const negated=negatives.length===1;
        if(negated && !line.includes('does not '+verb+' ')) return;
        const context=negated?line.replace('does not '+verb,verb+'s'):line;
        const family=/^(improv|worsen)/.test(verb)?'quality':'direction';
        const tense=verb.endsWith('d')?'past':'present';
        return {kind:'Opposite directions',key:context.replace(direction,'#'+family+tense),
            value:/^(increas|rais|improv)/.test(verb),negated,verb:verb.replace(/s$/,'')};
    }
    if(!/\b(?:is|are|was|were|can|has|have|does|do|did)\b/.test(line)) return;
    if(negatives.length && !/\b(?:is|are|was|were|can|has|have|does|do|did) (?:not|never) /.test(line)) return;
    return {kind:'Possible contradiction',key:line.replace(/\b(?:not|never) /,''),value:!!negatives.length};
}

function differences(sections) {
    const claims=new Map(), flags=[], used=new Set();
    for(const section of sections) {
        if(section.error) continue;
        for(const row of section.results) {
            for(const text of row.chunk_text.split(/(?<=[.!?])\s+/)) {
                if(text.length<20 || text.length>340 || !/[.!]$/.test(text) ||
                   !/^[\p{Lu}\d]/u.test(text) || text.split(/\s+/).length<4) continue;
                const claim=signature(text);
                if(!claim) continue;
                const key=claim.kind+'|'+claim.key;
                if(used.has(key)) continue;
                const seen=claims.get(key)||[];
                const other=seen.find(x=>x.row.source_pdf!==row.source_pdf &&
                    (x.negated || claim.negated
                        ? x.negated!==claim.negated && x.verb===claim.verb
                        : x.value!==claim.value));
                if(other) {
                    const kind=other.negated || claim.negated?'Possible contradiction':claim.kind;
                    flags.push({kind,left:other,right:{text,row}});
                    used.add(key);
                    if(flags.length===6) return flags;
                }
                if(!seen.some(x=>x.row.source_pdf===row.source_pdf && x.text===text)) {
                    seen.push({text,row,...claim});
                    claims.set(key,seen);
                }
            }
        }
    }
    return flags;
}

export function analyzeEvidence({question,sections,overview}) {
    const gaps=[];
    const names=sections.map(s=>s.file);
    const rows=sections.flatMap(s=>s.results);
    const texts=[...rows,...(overview?.results||[])].map(r=>normalize(r.chunk_text));
    const differencesFound=differences(sections);
    const unanswered=sections.filter(s=>!s.answer && !s.error);
    if(unanswered.length) gaps.push({label:'No supported answer',files:unanswered.map(s=>s.file),question});
    const failed=sections.filter(s=>s.error);
    if(failed.length) gaps.push({label:'Search failed',files:failed.map(s=>s.file),question});
    if(overview?.error) gaps.push({label:'Combined search failed',files:names,question});
    if(overview?.answer) {
        const sources=new Set();
        for(const match of overview.answer.matchAll(/\[(\d+)\]/g)) {
            const source=overview.results[Number(match[1])-1]?.source_pdf;
            if(source) sources.add(source);
        }
        if(sources.size===1 && sections.length>1) {
            const alternatives=sections.filter(s=>s.answer && !sources.has(s.file)).map(s=>s.file);
            if(alternatives.length) gaps.push({label:'Overview cites only one PDF. Check the other answers',
                files:alternatives,question});
        }
    }
    const asked=new Set([...question.matchAll(/["“]([^"”]{2,100})["”]|\b(?:19|20)\d{2}\b/g)]
        .map(m=>normalize(m[1]||m[0])).filter(Boolean));
    for(const term of [...asked].slice(0,6)) {
        const escaped=term.replace(/[.*+?^\x24{}()|[\]\\]/g,'\\$&');
        const phrase=new RegExp('(?<![\\p{L}\\p{N}])'+escaped+'(?![\\p{L}\\p{N}])','u');
        if(!texts.some(t=>phrase.test(t))) gaps.push({label:'No passage mentions “'+term+'”',
            files:names,question:'What evidence is there for “'+term+'”?'});
    }
    const facets=[
        ['cost',/\b(?:costs?|prices?|expenses?|budget)\b/i],
        ['accuracy',/\b(?:accuracy|accurate|error rates?)\b/i],
        ['sample size',/\b(?:sample sizes?|participants?|respondents?|subjects?)\b/i],
        ['limitations',/\b(?:limitations?|drawbacks?|weaknesses|shortcomings?)\b/i],
        ['risks',/\b(?:risks?|harms?|adverse effects?|side effects?)\b/i],
        ['benefits',/\b(?:benefits?|advantages?|gains?)\b/i],
        ['latency',/\b(?:latency|response time|inference time)\b/i]
    ];
    for(const [label,pattern] of facets) {
        if(pattern.test(question) && !texts.some(t=>pattern.test(t)) && ![...asked].some(t=>pattern.test(t))) {
            gaps.push({label:'No clear mention of '+label,files:names,
                question:('What do these sources say about '+label+'? '+question).slice(0,1000)});
        }
    }
    return {differences:differencesFound,gaps};
}

// Keep the original quotation, marking only the words that differ.
function markChange(el,text,other) {
    const line=el('p');
    const words=text.split(/(\s+)/), comparison=other.split(/(\s+)/);
    let start=0, end=0;
    while(start<words.length && words[start]===comparison[start]) start++;
    while(end<Math.min(words.length,comparison.length)-start && words.at(-1-end)===comparison.at(-1-end)) end++;
    const changed=words.slice(start,words.length-end).join('');
    line.append(words.slice(0,start).join(''));
    if(changed) line.append(el('mark','',changed));
    line.append(words.slice(words.length-end).join(''));
    return line;
}

export function evidencePanel(snapshot,{el,button,source,describe,choose}) {
    const {differences,gaps}=analyzeEvidence(snapshot);
    const box=el('details','findings');
    const title=el('summary','','Differences & gaps');
    const count=differences.length+gaps.length;
    title.append(el('span','',count?count+' to check':'No flags'));
    box.append(title);
    const explanation='Based on the retrieved passages only. Check whether the studies use comparable methods, populations and dates.';
    box.append(el('small','findings-scope',explanation));
    const lines=['## Differences and gaps','',explanation,''];
    const printable=el('div','findings-print');
    printable.append(el('h3','','Differences and gaps'),el('small','',explanation));
    if(!differences.length) {
        box.append(el('p','','No closely matched English statements with conflicting wording or values were found. This does not establish agreement.'));
    }
    for(const item of differences) {
        const group=el('div','finding');
        group.append(el('strong','',item.kind));
        const quotes=el('div','finding-pair');
        lines.push('### '+item.kind,'');
        printable.append(el('h4','',item.kind));
        for(const {text,row} of [item.left,item.right]) {
            const quote=el('blockquote');
            const other=text===item.left.text?item.right.text:item.left.text;
            quote.append(markChange(el,text,other),source({...row,chunk_text:text},snapshot.versions));
            quotes.append(quote);
            const reference=row.source_pdf+', p. '+row.page;
            lines.push('> '+text,'',reference,'');
            printable.append(el('p','',text),el('small','',reference));
        }
        group.append(quotes);
        box.append(group);
    }
    if(gaps.length) {
        box.append(el('strong','findings-heading','Where to look next'));
        printable.append(el('h4','','Where to look next'));
        lines.push('### Where to look next','');
    }
    for(const gap of gaps) {
        const row=el('div','finding-gap');
        const label=el('div','',gap.label);
        const names=gap.files.map(n=>describe(n).title).join(', ');
        label.append(el('small','',names));
        const action=button('Refine search',()=>choose(gap.question,gap.files),'quiet','search');
        action.setAttribute('aria-label','Refine search · '+gap.label);
        row.append(label,action);
        box.append(row);
        lines.push('- '+gap.label+' — '+gap.files.join(', '));
        printable.append(el('p','',gap.label+' — '+names));
    }
    if(!count) box.append(el('p','','No coverage gaps flagged for the checked details.'));
    return {box,markdown:count?lines.join('\n')+'\n':'',printable:count?printable:null};
}
