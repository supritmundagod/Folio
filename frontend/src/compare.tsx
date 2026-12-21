import {useState,useEffect,useRef} from 'react';
import {createRoot} from 'react-dom/client';
import {CitedText} from './citations';

type FileInfo = {filename:string,title:string,author:string};
type Row = {source_pdf:string,page:number,chunk_text:string};
type Result = {answer:string|null,answer_mode:string,results:Row[]};
type Options = {
    files:FileInfo[];
    question:string;
    open:(name:string,page:number,remember:boolean,quote:string)=>void;
    save:(row:Row,question:string)=>boolean;
};
function Compare({files,question,open,save}:Options) {
    const [names,setNames]=useState([files[0].filename,files[1].filename]);
    const [query,setQuery]=useState(question);
    const [answers,setAnswers]=useState<Result[]>([]);
    const [loading,setLoading]=useState(false);
    const [status,setStatus]=useState('');
    const cancel=useRef<AbortController|null>(null);
    useEffect(()=>()=>cancel.current?.abort(),[]);
    async function compare() {
        if(!query.trim() || names[0]===names[1] || loading) return;
        const ctrl = cancel.current = new AbortController();
        setLoading(true);
        setStatus('Searching both documents…');
        setAnswers([]);
        try {
            const data=await Promise.all(names.map(async name=>{
                const res = await folioFetch('/api/query',{method:'POST',signal:ctrl.signal,
                    headers:{'Content-Type':'application/json'},
                    body:JSON.stringify({question:query.trim(),sources:[name],top_k:3})});
                const result=await res.json();
                if(!res.ok) throw Error(result.error || 'Could not compare documents.');
                return result;
            }));
            setAnswers(data);
            setStatus('');
        } catch(error) {
            if(!ctrl.signal.aborted) setStatus((error as Error).message);
        } finally {setLoading(false)}
    }
    function saveResult(row:Row) {
        setStatus(save(row,query.trim())?'Saved to Notebook.':'Could not save this passage.');
    }
    return <form className="comparison" onSubmit={e=>{e.preventDefault();compare()}}>
        <div className="pair">{names.map((name,i)=><label key={i}>Document {i+1}
            <select disabled={loading} value={name} onChange={e=>{
                setNames(names.map((n,k)=>k===i?e.target.value:n)); setAnswers([]); setStatus('');
            }}>
            {files.map(f=><option key={f.filename} value={f.filename}>{f.title}{f.author?' · '+f.author:''}</option>)}
            </select>
        </label>)}</div>
        <div className="line"><input required maxLength={1000} aria-label="Comparison question"
            placeholder="Ask the same question of both PDFs" value={query} disabled={loading}
            onChange={e=>{setQuery(e.target.value);setAnswers([]);setStatus('')}}/>
            <button className="primary" disabled={loading || !query.trim() || names[0]===names[1]}>Compare</button>
        </div>
        <small role="status">{names[0]===names[1]?'Choose two different PDFs.':status}</small>
        <div className="pair">{answers.map((answer,i)=><article key={i}>
            <h3>{files.find(f=>f.filename===names[i])?.title}</h3>
            <p className="compare-answer"><CitedText text={answer.answer || 'Insufficient evidence in this document.'}
                rows={answer.results} visit={(r,text)=>open(r.source_pdf,r.page,false,text)}/></p>
            {!!answer.results.length && <details className="compare-sources" open={matchMedia('(min-width:681px)').matches}>
            <summary>View passages ({answer.results.length})</summary>
            {answer.results.map((r,k)=>({r,k,cited:!!answer.answer?.includes('['+(k+1)+']')}))
            .sort((a,b)=>Number(b.cited)-Number(a.cited)).map(({r,k,cited},position)=><section key={k}>
                <div className="line">
                    <button type="button" className="page-link" onClick={()=>open(r.source_pdf,r.page,false,r.chunk_text)}>[{k+1}] Page {r.page} ↗</button>
                    <button type="button" className="quiet" onClick={()=>saveResult(r)}>Save passage</button>
                </div>
                <details open={position===0}><summary>{cited?'Cited passage':'Source text'}</summary><p>{r.chunk_text}</p></details>
            </section>)}
            </details>}
        </article>)}</div>
    </form>;
}
export function showComparison(node:HTMLElement,options:Options) {
    const root=createRoot(node);
    root.render(<Compare {...options}/>);
    return ()=>root.unmount();
}
