const fs = require('node:fs');
const vm = require('node:vm');
const test = require('node:test');
const assert = require('node:assert/strict');
const html = fs.readFileSync('frontend/index.html', 'utf8');
const js = fs.readFileSync('frontend/static/app.js', 'utf8');
const art = fs.readFileSync('frontend/static/art.js', 'utf8');
const notebook = fs.readFileSync('frontend/static/notebook.js', 'utf8');
const collections = fs.readFileSync('frontend/static/collections.js', 'utf8');

function featureModule(name) {
    return import('data:text/javascript;base64,'+Buffer.from(fs.readFileSync('frontend/static/'+name+'.js')).toString('base64'));
}

function sampleReport(texts,question='What does the experiment show?') {
    return {question,sections:texts.map((text,i)=>{
        const file='Paper '+i+'.pdf';
        return {file,answer:'Example [1]',results:[{source_pdf:file,page:i+1,chunk_text:text}]};
    })};
}

test('comparison locates exact quotations for opposing claims and keeps their pages',async()=>{
    const {analyzeEvidence}=await featureModule('evidence');
    for(const [a,b,kind] of [
        ['The model is stable across runs.','The model is not stable across runs.','Possible contradiction'],
        ['The model requires a reference label.','The model does not require a reference label.','Possible contradiction'],
        ['The model improves prediction accuracy.','The model does not improve prediction accuracy.','Possible contradiction'],
        ['The model increases prediction error.','The model reduces prediction error.','Opposite directions'],
        ['The mean accuracy was 93.5%.','The mean accuracy was 89 percent.','Different values']
    ]) {
        const {differences}=analyzeEvidence(sampleReport([a,b,b]));
        assert.equal(differences.length,1);
        assert.equal(differences[0].kind,kind);
        assert.equal(differences[0].left.text,a);
        assert.equal(differences[0].right.text,b);
        assert.equal(differences[0].right.row.page,2);
    }
});

test('comparison skips changed conditions, units, matching values, hedges and self-comparisons',async()=>{
    const {analyzeEvidence}=await featureModule('evidence');
    for(const texts of [
        ['The mean accuracy was 92.0%.','The mean accuracy was 92 percent.'],
        ['The duration was 2 hours.','The duration was 20 seconds.'],
        ['The mean accuracy was 92% in 2020.','The mean accuracy was 89% in 2021.'],
        ['The model increases prediction error.','The model does not reduce prediction error.'],
        ['The model may increase prediction error.','The model may reduce prediction error.'],
        ['Latency is low for small inputs.','Latency is not low for large inputs.'],
        ['The model is stable across runs. The model is not stable across runs.']
    ]) assert.deepEqual(analyzeEvidence(sampleReport(texts)).differences,[]);
});

test('gap checks distinguish missing answers, failed searches and requested details',async()=>{
    const {analyzeEvidence}=await featureModule('evidence');
    const report=sampleReport(['The accuracy was 91%.','The model was fast.',''], 'Compare accuracy and cost for “remote work” in 2024');
    report.sections[1].answer=null;
    report.sections[2].error='Unavailable';
    report.sections[2].answer=null;
    const {gaps}=analyzeEvidence(report);
    assert.deepEqual(gaps[0].files,['Paper 1.pdf']);
    assert.deepEqual(gaps[1].files,['Paper 2.pdf']);
    assert.equal(gaps.length,5);
    assert.match(gaps[4].label,/cost/);
    assert.ok(gaps.some(x=>x.label.includes('2024')));
    assert.ok(gaps.some(x=>x.label.includes('remote work')));
    assert.ok(!gaps.some(x=>x.label.includes('accuracy')));
});

test('single-source overview points to the other answering documents',async()=>{
    const {analyzeEvidence}=await featureModule('evidence');
    const report=sampleReport(['First paper.','Second paper.']);
    report.overview={answer:'A result [1]',results:report.sections.flatMap(s=>s.results)};
    assert.deepEqual(analyzeEvidence(report).gaps[0].files,['Paper 1.pdf']);
    report.overview.answer+=' and another [2]';
    assert.deepEqual(analyzeEvidence(report).gaps,[]);
});

test('citation drafts keep page and missing dates, handle author order and escape BibTeX fields',async()=>{
    const {formatCitation}=await featureModule('reader-tools');
    const row={title:'Research & Data',names:'Ana Smith; Lee Hill',publisher:'Press',year:'',page:9};
    assert.match(formatCitation(row,'APA'),/Smith, A\. & Hill, L\. \(n\.d\.\)/);
    assert.match(formatCitation(row,'IEEE'),/A\. Smith and L\. Hill/);
    assert.match(formatCitation(row,'MLA'),/Smith, Ana and Lee Hill/);
    const bib=formatCitation({...row,year:'2022'},'BibTeX');
    assert.ok(bib.includes('Research \\& Data'));
    assert.match(bib,/^@book/);
    assert.match(bib,/page 9/);
});

test('research graph joins exact terms to evidence and never counts one file twice',async()=>{
    const {concepts}=await featureModule('report');
    const data=['Clustering clustering examples','Examples of clustering','Clustering samples']
        .map((chunk_text,i)=>({chunk_text,source_pdf:i===2?'B.pdf':'A.pdf'}));
    const [topic]=concepts(data,'Clustering');
    assert.equal(topic.term,'clustering');
    assert.equal(topic.files.size,2);
    assert.deepEqual(topic.rows,data);
    assert.equal(concepts([],'').length,0);
});

test('report comparison distinguishes changed evidence from a fresh index',async()=>{
    const {changesSince}=await featureModule('review');
    const section={file:'A',answer:'Example [1]',answer_mode:'extractive',
        results:[{document_id:'old',source_pdf:'A',page:3,chunk_text:'Evidence'}]};
    const original={sections:[section],versions:{A:'a'},reviews:{0:{verdict:'partial'}}};
    const fresh=structuredClone(original);
    fresh.sections[0].results[0].document_id='new';
    assert.deepEqual(changesSince(original,fresh),[]);
    fresh.sections[0].results[0].page=4;
    fresh.sections[0].answer='Changed [1]';
    fresh.versions.A='b';
    fresh.sections.push({...section,file:'B'});
    const [a,b]=changesSince(original,fresh);
    assert.deepEqual(a.reasons,['PDF replaced','Answer changed','Citations changed']);
    assert.equal(a.review.verdict,'partial');
    assert.deepEqual(b.reasons,['PDF added']);
    assert.deepEqual(changesSince(fresh,original)[1].reasons,['PDF removed']);
});

test('reader reviews deduplicate cited passages and export counts without sensitive fields',async()=>{
    const {citedPassages,reviewCounts,reviewMatches}=await featureModule('review');
    const data={answer:'Second [2] then first [1] again [2]', results:['one','two','uncited']};
    assert.deepEqual(citedPassages(data),[{number:2,row:'two'},{number:1,row:'one'}]);
    const sample={question:'private',answers:2,reviewed:1,partial:0,unsupported:1,supported:0};
    assert.equal(reviewMatches(sample,'pending'),true);
    assert.equal(reviewMatches(sample,'complete'),false);
    assert.equal(reviewMatches(sample,'flagged'),true);
    assert.equal(reviewMatches({answers:0,reviewed:0},'complete'),false);
    assert.deepEqual(reviewCounts([sample]),{reports:1,answers:2,reviewed:1,partial:0,unsupported:1,supported:0,pending:1});
});

test('saved reports use versioned passage IDs and reject missing or replaced PDF links',async()=>{
    const {reportPayload,reportSourceReady}=await featureModule('report');
    const file='Study.pdf', digest='current', versions={[file]:digest};
    const sample={file,answer:'Result [1]',answer_mode:'extractive',
        results:[{document_id:'id-1',page:99,chunk_text:'browser text'}]};
    const payload=reportPayload({question:'Q',versions,sections:[sample],overview:sample});
    const expected={ids:['id-1'],answer:'Result [1]',answer_mode:'extractive'};
    assert.deepEqual(payload,{question:'Q',sections:[{file,digest,...expected}],overview:expected});
    assert.equal(reportSourceReady([{filename:file,digest}],versions,file),true);
    assert.equal(reportSourceReady([{filename:file,digest:'new'}],versions,file),false);
    assert.equal(reportSourceReady([],versions,file),false);
    assert.equal(reportSourceReady([{filename:file}],{},file),false);
});

test('excerpt reports keep the original reference numbers and skip broken fragments',async()=>{
    const {researchText}=await featureModule('report');
    const a='Clustering is a way of organizing similar examples into groups.';
    const b='Clustering can summarize the structures in a larger data set.';
    const results=['Clustering Methods and Applications Jane S. DESCRIPTION OF METHODS AND CLUSTERING RESULTS IN OUR STUDY.',a,b].map((chunk_text,i)=>({source_pdf:i<2?'X':'Y',chunk_text}));
    const sample={answer_mode:'extractive',answer:', clustering is useful. [1]',results};
    const q='What is clustering?';
    assert.equal(researchText(sample,q),a+' [2]\n\n'+b+' [3]');
    assert.equal(researchText({...sample,answer:null},q),null);
    assert.equal(researchText({...sample,answer_mode:'ollama'},q),sample.answer);
});

test('folder sync preserves additions, detects both directions of change and requires conflict decisions',async()=>{
    const {planSync}=await featureModule('sync');
    const local=new Map([['added','x'],['same','y'],['ours','new'],['theirs','old'],['conflict','one'],['first','a']]);
    const folder=new Map([['other','y'],['same','y'],['ours','old'],['theirs','new'],['conflict','two'],['first','b']]);
    const baseline={ours:'old',theirs:'old',conflict:'old'};
    const rows=await planSync(local,folder,baseline,x=>x);
    assert.deepEqual(Object.fromEntries(rows.map(r=>[r.key,r.from])),{
        added:'browser',ours:'browser',theirs:'folder',conflict:'',first:'',other:'folder'
    });
});

const moduleURL = 'data:text/javascript;base64,' + Buffer.from(notebook).toString('base64');

const context = {window:{addEventListener(){}},folioStore:{getItem(){return null;}},
    document:{createElement: tag => ({tag})}};
vm.runInNewContext(art + '\n' + js.replace(/initialize\(\);\s*$/, ''),context);

test('all literal DOM lookups exist and document text is rendered safely', () => {
    const ids = [...html.matchAll(/ id="([^"]+)"/g)].map(m => m[1]);
    assert.equal(ids.length,new Set(ids).size);
    for (const [,id] of js.matchAll(/\$\('([^']+)'\)/g)) assert.ok(ids.includes(id),id);
    assert.doesNotMatch(js + art + notebook + collections, /innerHTML|insertAdjacentHTML/);
    assert.doesNotMatch(html, /https?:\/\//);
});

test('collections only search indexed members and keep supervised topics separate', async () => {
    const {groupsFor} = await import('data:text/javascript;base64,' + Buffer.from(collections).toString('base64'));
    const files = ['Supervised Learning', 'Unsupervised Learning', 'Deep Learning']
        .map((title,i) => ({title, filename:title + '.pdf', chunks:i===2 ? 0 : 4}));
    const names = files.map(f=>f.filename);
    const groups = groupsFor(files,[{id:'mine',name:'My course',names}],new Set(names.slice(1)));
    const members = id => groups.find(g=>g.id===id)?.files;
    assert.deepEqual(members('stars'),[files[1]]);
    assert.deepEqual(members('mine'),files.slice(0,2));
    assert.deepEqual(members('supervised'),[files[0]]);
    assert.deepEqual(members('unsupervised'),[files[1]]);
    assert.equal(members('deep'),undefined);
});

test('punctuation and user text render literally', () => {
    for (const query of ['C++', 'What is P(A | B)?', 'example [test]', '<b>literal</b>']) {
        const text = [];
        const p = {append(...nodes) {text.push(...nodes.map(n=>n.textContent ?? n));}};
        context.highlight(p, query, query);
        assert.equal(text.join(''),query);
    }
});

test('readable metadata and page attribution retain apostrophes', () => {
    const name = "2.-Machine-Learning-Author-Jaydip-Sen.pdf";
    assert.equal(context.describe(name).title, 'Machine Learning');
    assert.equal(context.cite({source_pdf:name,page:7}), 'Machine Learning, Jaydip Sen, p. 7');
    assert.equal(context.describe("student's paper.pdf").title, "student's paper");
});

test('a flashcard only uses verbatim text with the right reference', async () => {
    const {cardAnswer} = await import(moduleURL);
    const result = 'First source. [1]\n\nSecond source. [2]';
    assert.equal(cardAnswer(result,2,'A paragraph. Second source.'),'Second source.');
    assert.equal(cardAnswer(result,2,'First source.'),'');
    assert.equal(cardAnswer(result,1,'An unrelated result.'),'');
});

test('a changed document or a separate page bookmark keeps its own identity', async () => {
    const {sameSource,signature} = await import(moduleURL);
    const file = {filename:'lesson.pdf', size:445, modified:17};
    const item = {source_pdf:file.filename, page:2, chunk_text:'A passage', version:signature(file)};
    assert.ok(sameSource(item,{...item, note:'A new thought'}));
    assert.ok(!sameSource(item,{...item, chunk_text:''}));
    assert.ok(!sameSource(item,{...item, version:signature({...file,modified:20})}));
});

test('Markdown export includes citations and escapes markup in notes', async () => {
    const {markdown} = await import(moduleURL);
    const output = markdown([{source_pdf:'lesson.pdf', page:4, prompt:'Which source?',
        answer:'Lecture four',chunk_text:'Line one\nLine two',note:'<b>test</b>',tags:['reading']}],context.cite);
    assert.ok(output.includes('lesson, p. 4'));
    assert.ok(output.includes('> Line one\n> Line two'));
    assert.ok(output.includes('Lecture four'));
    assert.ok(!output.includes('<b>'));
});

test('known cards advance and missed cards reset', async () => {
    const {schedule} = await import(moduleURL);
    const first = schedule({},false,100);
    assert.equal(first.due,100+86400000);
    const second = schedule(first,false,100);
    assert.equal(second.due,100+3*86400000);
    assert.equal(schedule(second,true,100).due,600100);
});

test('restore only accepts supported data and matching keys', async () => {
    const src=fs.readFileSync('frontend/static/recovery.js','utf8');
    const {parseBackup}=await import('data:text/javascript;base64,'+Buffer.from(src).toString('base64'));
    const payload=items=>JSON.stringify({format:'folio-1',items});
    assert.equal(parseBackup(payload([['theme','dark']])).get('theme'),'dark');
    for(const pair of [['other','123'],['theme','red'],['folio.collections.v1','{}'],['folio.note.v1.x','{}']])
        assert.throws(()=>parseBackup(payload([pair])));
});

const researchURL = 'data:text/javascript;base64,'+Buffer.from(fs.readFileSync('frontend/static/research.js')).toString('base64');

test('saved search identity includes scope and answer settings independently of document order',async()=>{
    const {searchKey}=await import(researchURL);
    const query={question:'Why?',sources:['b','a'],top_k:5,similarity_threshold:0.35,generate_answer:true};
    assert.equal(searchKey(query),searchKey({...query,sources:['a','b']}));
    for(const change of [{sources:[]},{top_k:3},{generate_answer:false},{similarity_threshold:0.5}])
        assert.notEqual(searchKey(query),searchKey({...query,...change}));
    assert.deepEqual(query.sources,['b','a']);
});

test('Anki export keeps separate cards, safe HTML, line breaks, tags and physical pages',async()=>{
    const {ankiText}=await import(researchURL);
    const item={id:'ab-12',prompt:'<b>why?</b>',note:'A\tline\nB',chunk_text:'<img src=x>',tags:['case study','课'],
        source_pdf:'Chapter.pdf',page:8};
    const lines=ankiText([item,{...item,id:'cd-34'},{...item,prompt:''}],context.cite).trim().split('\n');
    assert.equal(lines.length,6);
    assert.equal(lines[2],'#tags column:3');
    assert.notEqual(lines[4].split('\t')[0],lines[5].split('\t')[0]);
    assert.equal(lines[4].split('\t').length,3);
    assert.match(lines[4],/A line<br>B/);
    assert.ok(lines[4].endsWith('case_study 课'));
    assert.match(lines[4],/Chapter, p\. 8/);
    assert.doesNotMatch(lines[4],/<img|<b>/);
});

test('backup preserves page-relative highlights and rejects invalid colors and geometry',async()=>{
    const {parseBackup}=await import('data:text/javascript;base64,'+Buffer.from(fs.readFileSync('frontend/static/recovery.js')).toString('base64'));
    const key='folio.note.v1.h1';
    const read=(color,boxes)=>{
        const item={id:'h1',source_pdf:'A.pdf',version:'1',page:2,time:123,
            tags:[],note:'Important',prompt:'',chunk_text:'A passage',mark:{color,boxes}};
        return parseBackup(JSON.stringify({format:'folio-1',items:[[key,JSON.stringify(item)]]}));
    };
    const boxes=[[.1,.2,.8,.05],[.05,.25,.75,.05]];
    for(const color of ['gold','rose','sky','mint'])
        assert.deepEqual(JSON.parse(read(color,boxes).get(key)).mark,{color,boxes});
    assert.throws(()=>read('orange',boxes));
    for(const invalid of [[], [[-1,.2,.3,.1]], [[.8,.1,.3,.1]], [[.2,.5]], Array(251).fill(boxes[0])])
        assert.throws(()=>read('sky',invalid));
});

test('backup validates search parameters, brief references and record keys',async()=>{
    const {parseBackup}=await import('data:text/javascript;base64,'+Buffer.from(fs.readFileSync('frontend/static/recovery.js')).toString('base64'));
    const read=(name,row)=>parseBackup(JSON.stringify({format:'folio-1',items:[['folio.'+name+'.v1.a',JSON.stringify(row)]]}));
    const brief={id:'a',title:'Test',intro:'One',entries:['abc','xyz'],time:10};
    const query={id:'a',question:'Why?',sources:['a'],time:1,top_k:3,similarity_threshold:.35,generate_answer:true};
    assert.equal(read('brief',brief).size,1);
    assert.equal(read('search',query).size,1);
    assert.throws(()=>read('brief',{...brief,entries:['abc','abc']}));
    assert.throws(()=>read('brief',{...brief,id:'b'}));
    assert.throws(()=>read('search',{...query,top_k:40}));
    assert.throws(()=>read('search',{...query,sources:[{}]}));
});

test('study plan prioritizes missed and overdue cards, excluding future cards and plain notes',async()=>{
    const {studyPlan}=await import(moduleURL);
    const card={prompt:'Question',note:'Answer',time:1};
    const entries=[card,{...card,due:90},{...card,due:140,difficulty:3},{...card,due:100,difficulty:1},
        {...card,due:50},{...card,prompt:''},{...card,note:''}];
    const {cards,due,next}=studyPlan(entries,100);
    assert.equal(cards.length,5);
    assert.deepEqual(due,[entries[3],entries[4],entries[1],card]);
    assert.equal(next,140);
    assert.equal(entries[0],card);
});

test('repeated misses shorten the next interval and successful recalls gradually undo the penalty',async()=>{
    const {schedule}=await import(moduleURL);
    let card={};
    for(let i=0;i<6;i++) card=schedule(card,true,0);
    assert.equal(card.difficulty,3);
    assert.equal(card.due,600000);
    for(const hours of [6,24,84,336,720,720]) {
        const now=card.due;
        card=schedule(card,false,now);
        assert.equal(card.due-now,hours*3600000);
    }
    assert.equal(card.difficulty,0);
});

test('projects and adaptive card data survive backup and invalid fields are rejected',async()=>{
    const {parseBackup}=await import('data:text/javascript;base64,'+Buffer.from(fs.readFileSync('frontend/static/recovery.js')).toString('base64'));
    const backup=(goal,extra={})=>{
        const project={id:'custom-1',name:'Trees',names:['A.pdf'],goal};
        const card={id:'c',source_pdf:'A.pdf',version:'1',page:1,time:100,tags:[],note:'A',prompt:'Q',chunk_text:'',...extra};
        return parseBackup(JSON.stringify({format:'folio-1',items:[
            ['folio.collections.v1',JSON.stringify({saved:[project],starred:[],grid:false})],
            ['folio.note.v1.c',JSON.stringify(card)]
        ]}));
    };
    assert.equal(backup().size,2);
    const rows=backup('How?',{difficulty:1,level:0,due:600100});
    assert.equal(JSON.parse(rows.get('folio.collections.v1')).saved[0].goal,'How?');
    assert.equal(JSON.parse(rows.get('folio.note.v1.c')).difficulty,1);
    for(const goal of [123,{},'a'.repeat(241)]) assert.throws(()=>backup(goal));
    for(const invalid of [{difficulty:4},{difficulty:-1},{level:8},{due:'soon'},{due:1e28}])
        assert.throws(()=>backup('',invalid));
});

test('device sync separates independent edits, conflicts and deletions',async()=>{
    const {devicePlan}=await featureModule('devices');
    const local=new Map([['a','1'],['b','new'],['c','local'],['d','1'],['e','added']]);
    const remote=new Map([['a','new'],['b','1'],['c','remote'],['f','added'],['g','1']]);
    const plan=await devicePlan(local,remote,{a:'1',b:'1',c:'1',d:'1',g:'1'},v=>v);
    assert.deepEqual(Object.fromEntries(plan.map(r=>[r.id,r.from])),{
        a:'server',b:'browser',c:'',d:'',e:'browser',f:'server',g:''
    });
});

test('peer packets omit other passages and verdicts, replies match the exact report',async()=>{
    const {packetFor,readPacket,checkReply}=await featureModule('peer');
    const report={...sampleReport(['Quote','Private PDF']),id:'a'.repeat(32),created:15,reviews:{0:{note:'Secret'}}};
    report.sections[0].results.push({chunk_text:'Not cited'});
    const packet=packetFor(report,0);
    assert.equal(readPacket(packet).quotes[0].text,'Quote');
    assert.doesNotMatch(JSON.stringify(packet),/Secret|Private PDF|Not cited/);
    assert.throws(()=>readPacket({...packet,quotes:[]}));
    assert.throws(()=>readPacket({...packet,quotes:[{...packet.quotes[0],page:0}]}));
    const reply={...packet,format:'folio-reply-1',author:'Sam',note:'Please check',verdict:'partial'};
    assert.equal(checkReply(reply,report).quotes,undefined);
    for(const changes of [{answer:'Forged'},{report:'b'.repeat(32)},{note:' '},{verdict:'__proto__'}])
        assert.throws(()=>checkReply({...reply,...changes},report));
});

test('citation coverage checks only the referenced passages, including percentages and signed decimals',async()=>{
    const {inspectClaims}=await featureModule('claims');
    const answer='Rate was 83.5%. [1] It fell by -12 [2]. Missing reference. Rate was 90% [1].\nTwo groups reached 90% [1] [2]. Unknown [9].';
    const claims=inspectClaims({answer,results:[{chunk_text:'Rate 83.5 % and 90.'},{chunk_text:'Change −12 and 90%.'}]});
    assert.deepEqual(claims.map(c=>c.issue),['Citation present','Citation present','No citation','Check 90%','Citation present','Invalid citation']);
    assert.deepEqual(claims[4].refs,[1,2]);
});
