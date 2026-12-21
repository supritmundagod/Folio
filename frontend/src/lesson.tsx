import {useEffect,useMemo,useState} from 'react';
import {guide} from './guide';
import {CitedText} from './citations';

type Point=ReturnType<typeof guide>['points'][number];
type Passage={page:number,source_pdf:string,chunk_text:string};
type Props={pages:string[],outline:{page:number,title:string}[],name:string,points:Point[],
    visit:(page:number,text:string)=>void, keep:(p:Passage,prompt:string,answer?:string)=>void};

function shuffle<T>(items:T[]) {
    const list=[...items];
    for(let n=list.length-1;n>0;n--) {
        const i=Math.floor(Math.random()*(n+1));
        [list[i],list[n]]=[list[n],list[i]];
    }
    return list;
}

function sections(pages:string[],outline:Props['outline']) {
    const entries=new Map(outline.filter(c=>c.page>0 && c.page<=pages.length).map(c=>[c.page,c.title]));
    if(!entries.size) {
        for(let n=1;n<=pages.length;n+=12) entries.set(n,'');
    } else if(!entries.has(1)) entries.set(1,'Opening pages');
    const starts=[...entries.keys()].sort((a,b)=>a-b);
    return starts.map((start,i)=>{
        const end=(starts[i+1]||pages.length+1)-1;
        return {start,end,title:entries.get(start),range:start===end?'Page '+start:'Pages '+start+'–'+end};
    });
}
function Summary({pages,name,outline,keep,visit}:Props) {
    const groups=useMemo(()=>sections(pages,outline),[pages,outline]);
    const [index,select]=useState(0);
    const group=groups[index]||groups[0];
    const summary=useMemo(()=>{
        const {start,end}=group;
        const slice=pages.slice(start-1,end);
        const result=guide(slice);
        const rows=result.points.map(p=>({text:p.text,page:p.page+start-1}));
        if(!rows.length) {
            slice.forEach((p,i)=>{
                const sentence=p.split(/(?<=[.!?])\s+/).find(s=>s.length>36 && s.length<320);
                if(sentence && rows.length<3) rows.push({page:start+i,text:sentence});
            });
        }
        return {rows:rows.slice(0,4),themes:result.themes};
    },[pages,group]);
    return <>
        <select aria-label="Summary section" value={index} onChange={e=>select(Number(e.target.value))}>
            {groups.map((g,i)=><option value={i} key={g.start}>{[g.title,g.range].filter(Boolean).join(' · ')}</option>)}
        </select>
        <p className="study-hint">Extractive summary · {summary.themes.join(', ')}</p>
        {!summary.rows.length && <p>No readable sentences in this section.</p>}
        {summary.rows.map(({page,text},i)=><article key={i}><p>{text}</p>
            <div className="line"><button onClick={()=>visit(page,text)}>Page {page}</button>
            <button onClick={()=>keep({source_pdf:name,page,chunk_text:text},'')}>Save excerpt</button></div>
        </article>)}
    </>;
}
type Response={answer:string|null,answer_mode:string,results:Passage[]};
function Tutor({points,name,visit,keep}:Props) {
    const [queue,setQueue]=useState(points);
    const [answer,write]=useState('');
    const [hint,hints]=useState(0);
    const [checked,check]=useState(false);
    const [reply,show]=useState<Response>();
    const [pending,busy]=useState(false);
    const [error,fail]=useState('');
    const [question,ask]=useState('');
    const ctrl=useMemo(()=>new AbortController(),[]);
    useEffect(()=>()=>ctrl.abort(),[ctrl]);
    const p=queue[0];
    if(!p) return <><h3>Practice complete</h3><p>You recalled all {points.length} terms.</p>
        <button className="outline" onClick={()=>setQueue(shuffle(points))}>Practice again</button></>;
    const right=answer.trim().toLowerCase()===p.term;
    async function explain() {
        busy(true);fail('');show(undefined);
        try {
            const prompt=question.trim()||'What does '+p.term+' mean in this passage? '+p.text;
            const res=await folioFetch('/api/query',{method:'POST',signal:ctrl.signal,
                headers:{'Content-Type':'application/json'},body:JSON.stringify({sources:[name],top_k:3,question:prompt})});
            if(!res.ok) throw Error();
            show(await res.json());
        } catch {if(!ctrl.signal.aborted) fail('The answer is unavailable. Try again.');}
        finally {busy(false);}
    }
    return <>
        <small>{queue.length} remaining · Missed terms return for another try.</small>
        <p className="flow-text">{p.question}</p>
        <form className="lesson" onSubmit={e=>{e.preventDefault();check(true)}}>
            <input aria-label="Missing term" placeholder="Missing term" value={answer} disabled={checked} onChange={e=>write(e.target.value)}/>
            {!checked && <div className="line"><button type="button" onClick={()=>hints(Math.min(hint+1,2))}>Hint</button>
                <button className="solid" disabled={!answer.trim()}>Check answer</button></div>}
            {hint>0 && !checked && <p>{p.term.length} letters · Starts with {p.term.slice(0,hint===1?1:3)}</p>}
        </form>
        {checked && <>
            <h3 role="status">{right?'Correct':'Try again later'} · {p.term}</h3>
            <p>{p.text}</p>
            <div className="line"><button className="page-link" onClick={()=>visit(p.page,p.text)}>Page {p.page}</button>
            <button onClick={()=>keep({source_pdf:name,page:p.page,chunk_text:p.text},p.question,p.term)}>Save card</button></div>
            <input aria-label="Tutor question" maxLength={1000} placeholder={'Why is '+p.term+' important?'} value={question} onChange={e=>ask(e.target.value)}/>
            <button className="outline" disabled={pending} onClick={explain}>{pending?'Looking up sources…':question.trim()?'Ask tutor':'Explain with sources'}</button>
            {error && <p role="alert">{error}</p>}
            {reply && <div><small>{reply.answer_mode==='ollama'?'Generated answer':'Source excerpts'}</small>
                <CitedText text={reply.answer||'No strong evidence in this PDF.'} rows={reply.results} visit={(row,text)=>visit(row.page,text)}/></div>}
            <button className="solid" disabled={pending} onClick={()=>{
                setQueue(right?queue.slice(1):[...queue.slice(1),p]);
                check(false);write('');hints(0);show(undefined);fail('');ask('');
            }}>{right && queue.length===1?'Finish':'Continue'}</button>
        </>}
    </>;
}
function Exam({points,name,visit,keep}:Props) {
    const [items,setItems]=useState<{point:Point,options:string[]}[]>([]);
    const [limit,setLimit]=useState(5);
    const [end,setEnd]=useState(0);
    const [left,tick]=useState(0);
    const [done,finish]=useState(false);
    const [answers,record]=useState<Record<number,string>>({});
    useEffect(()=>{
        if(!end || done) return;
        function update() {
            const seconds=Math.max(0,Math.ceil((end-Date.now())/1000));
            tick(seconds);
            if(!seconds) finish(true);
        }
        update();
        const timer=setInterval(update,500);
        return ()=>clearInterval(timer);
    },[end,done]);
    const correct=items.filter(({point},i)=>answers[i]?.trim().toLowerCase()===point.term);
    if(!items.length) return <>
        <p>{points.length} questions from this PDF. Unanswered questions count as missed. Leaving the exam ends this attempt.</p>
        <select aria-label="Exam duration" value={limit} onChange={e=>setLimit(Number(e.target.value))}>
            {[1,3,5,10].map(n=><option value={n} key={n}>{n} min</option>)}
        </select>
        <button className="solid" onClick={()=>{
            setItems(shuffle(points).map(point=>{
                const other=shuffle(points.filter(p=>p.term!==point.term)).slice(0,3);
                return {point,options:other.length?shuffle([point,...other].map(p=>p.term)):[]};
            }));
            record({});finish(false);tick(limit*60);setEnd(Date.now()+limit*60000);
        }}>Start exam</button>
    </>;
    return <>
        <div className="line exam-bar"><h3 role="status">{done?'Score '+correct.length+' / '+items.length:
            Math.floor(left/60)+':'+String(left%60).padStart(2,'0')+' remaining'}</h3>
            {done?<button onClick={()=>setItems([])}>Retake</button>:<button className="solid" onClick={()=>finish(true)}>Submit exam</button>}</div>
        {items.map(({point:p,options},i)=>{
            const update=(value:string)=>{if(Date.now()<end) record({...answers,[i]:value});};
            return <article key={i}><p>{i+1}. {p.question}</p>
                {!done && (options.length?options.map(t=><label className="exam-choice" key={t}>
                    <input type="radio" name={'question-'+i} value={t} checked={answers[i]===t} onChange={()=>update(t)}/>{t}</label>):
                    <input aria-label={'Answer '+(i+1)} value={answers[i]||''} onChange={e=>update(e.target.value)}/>)}
                {done && <>
                    <strong>{correct.includes(items[i])?'Correct':'Expected '+p.term+' · You answered '+(answers[i]||'—')}</strong>
                    <p>{p.text}</p>
                    <div className="line"><button onClick={()=>visit(p.page,p.text)}>Page {p.page}</button>
                    <button onClick={()=>keep({source_pdf:name,page:p.page,chunk_text:p.text},p.question,p.term)}>Save card</button></div>
                </>}
            </article>;
        })}
    </>;
}
export function Lesson(props:Props & {mode:string}) {
    return <div className="lesson">
        {props.mode==='Summary'?<Summary {...props}/>:!props.points.length?<p>No suitable practice sentences found.</p>:
            props.mode==='Tutor'?<Tutor {...props}/>:<Exam {...props}/>}
    </div>;
}
