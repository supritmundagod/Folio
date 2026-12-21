import {useEffect,useRef,useState,type FormEvent} from 'react';
import {CitedText} from './citations';

type Passage = {source_pdf:string,page:number,chunk_text:string};
type Thread = {id:string,title:string,available:boolean};
type Turn = {question:string,answer:string|null,results:Passage[],answer_mode:string};

async function fetchData(url:string, signal:AbortSignal, body?:object) {
    const response=await folioFetch('/api/'+url,{signal,method:body?'POST':'GET',
        headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    const data=await response.json();
    if(response.status===401) location.reload();
    if(!response.ok) throw Error(data.error || 'Could not open this conversation.');
    return data;
}

export function Conversation({name,initial,visit,keep}:{name:string,initial?:string,
    visit:(page:number,text:string)=>void,keep:(passage:Passage,prompt:string)=>void}) {
    const [threads,setThreads]=useState<Thread[]>([]);
    const [turns,setTurns]=useState<Turn[]>([]);
    const [current,setCurrent]=useState('');
    const [busy,setBusy]=useState(true);
    const [question,setQuestion]=useState('');
    const [error,setError]=useState('');
    const request=useRef<AbortController|null>(null);
    function start() {
        request.current?.abort();
        const ctrl=request.current=new AbortController();
        setBusy(true);
        setError('');
        return ctrl.signal;
    }
    async function open(id?:string) {
        const signal=start();
        setTurns([]);
        try {
            const list:Thread[]=(await fetchData('conversations?source='+encodeURIComponent(name),signal))
                .conversations.filter((x:Thread)=>x.available);
            if(signal.aborted) return;
            setThreads(list);
            const key=id??list[0]?.id??'';
            setCurrent(key);
            if(key) {
                const data=await fetchData('conversations/'+key,signal);
                if(!signal.aborted && data.source===name) setTurns(data.turns.reverse());
            }
        } catch(err) {
            if(!signal.aborted) {setCurrent('');setError((err as Error).message);}
        } finally {if(!signal.aborted) setBusy(false);}
    }
    useEffect(()=>{
        void open(initial);
        return ()=>request.current?.abort();
    },[name]);
    async function ask(event:FormEvent) {
        event.preventDefault();
        const prompt=question.trim();
        if(!prompt || busy) return;
        const signal=start();
        try {
            const data=await fetchData('chat',signal,{question:prompt,sources:[name],persist:true,
                conversation_id:current||null});
            if(signal.aborted) return;
            if(!current) {
                setThreads(old=>[{id:data.session_id,title:prompt.slice(0,120),available:true},...old]);
                setCurrent(data.session_id);
            }
            setTurns(old=>[{...data,question:prompt},...old]);
            setQuestion('');
        } catch(err) {
            if(!signal.aborted) setError((err as Error).message);
        } finally {if(!signal.aborted) setBusy(false);}
    }
    return <>
        <div className="line thread-controls">
            <select aria-label="Saved conversations" disabled={busy} value={current}
                onChange={e=>{setQuestion('');void open(e.target.value);}}>
                <option value="">New conversation</option>
                {threads.map(t=><option key={t.id} value={t.id}>{t.title}</option>)}
            </select>
            <button className="outline" disabled={busy||!current} onClick={()=>{setQuestion('');void open('');}}>New chat</button>
        </div>
        <form onSubmit={ask} className="pdf-question">
            <textarea aria-label="Ask this PDF" maxLength={1000} rows={3} placeholder={turns.length?'Ask a follow-up…':'Ask a question about this book…'}
                value={question} onChange={e=>setQuestion(e.target.value)}/>
            <button className="solid" disabled={busy||!question.trim()}>{busy?'Working…':'Ask this PDF'}</button>
        </form>
        {error && <p role="alert">{error}</p>}
        <small>Saved with your library. Manage conversations from Home.</small>
        {turns.map((turn,i)=><article key={turns.length-i}>
            <h3>{turn.question}</h3>
            <small>{turn.answer_mode==='ollama'?'Generated answer':turn.answer?'From the text':'Insufficient evidence'}</small>
            <p><CitedText text={turn.answer || 'No strong evidence found in this PDF.'} rows={turn.results} visit={(row,text)=>visit(row.page,text)}/></p>
            {turn.results.map((r,j)=><details key={j}>
                <summary>[{j+1}] Page {r.page}</summary><p>{r.chunk_text}</p>
                <div className="line"><button onClick={()=>visit(r.page,r.chunk_text)}>Open page</button>
                <button onClick={()=>keep(r,turn.question)}>Save passage</button></div>
            </details>)}
        </article>)}
    </>;
}
