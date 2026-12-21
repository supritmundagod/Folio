import {useEffect,useMemo,useState} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {documentText,release,chapters} from './pages';
import {guide} from './guide';
import {Lesson} from './lesson';
import {Conversation} from './conversation';
export {pagePreview,resetLayer} from './pages';

type Passage = {source_pdf:string,page:number,chunk_text:string};
type Mark = Passage & {id:string,note:string,mark:{color:string}};
type Props = {
    name:string; page:number; total:number; initialThread?:string; initialTab?:'Ask'|'Guide'; marks:(name:string)=>Mark[]; edit:(entry:Mark)=>void;
    jump:(page:number,text?:string)=>void;
    save:(passage:Passage,prompt:string,answer?:string)=>boolean;
    close:()=>void;
};
let root:Root|undefined;
const labels = ['Ask','Find','Read','Guide','Marks'] as const;
function Study({name,page,total,jump,save,close,initialThread,initialTab,marks,edit}:Props) {
    const [tab,setTab] = useState<typeof labels[number]>(initialTab ?? 'Ask');
    const [annotations,setAnnotations]=useState(()=>marks(name));
    useEffect(()=>{
        const sync=()=>{setAnnotations(marks(name));setSelected('');};
        document.addEventListener('folio-notes',sync);
        return ()=>document.removeEventListener('folio-notes',sync);
    },[name,marks]);
    const [filter,setFilter] = useState('');
    const [pages,setPages] = useState<string[]>([]);
    const [outline,setOutline]=useState<{title:string,page:number}[]>([]);
    const [mode,setMode]=useState('Excerpts');
    const [quiz,setQuiz]=useState(false);
    const [revealed,setRevealed]=useState<number[]>([]);
    const summary=useMemo(()=>pages.length===total && tab==='Guide' ? guide(pages) : null,[pages,total,tab]);
    const [error,setError] = useState('');
    const [selected,setSelected] = useState('');
    const [message,setMessage] = useState('');
    const needText = tab!=='Ask' && tab!=='Marks';
    useEffect(()=>{
        if(!needText || pages.length===total) return;
        const ctrl=new AbortController();
        chapters(name).then(setOutline).catch(()=>setOutline([]));
        documentText(name,ctrl.signal,setPages).catch(()=>{
            if(!ctrl.signal.aborted) setError('Text unavailable. Try the original PDF.');
        });
        return ()=>ctrl.abort();
    },[name,needText,total]);
    useEffect(()=>{
        function selection() {
            const s=window.getSelection();
            if(s?.anchorNode && s.focusNode && document.querySelector('#page-frame')?.contains(s.anchorNode)
                && document.querySelector('#page-frame')?.contains(s.focusNode)) {
                const quote=s.toString().trim();
                if(quote) setSelected(quote.slice(0,4000));
            }
        }
        document.addEventListener('selectionchange',selection);
        return ()=>document.removeEventListener('selectionchange',selection);
    },[]);
    useEffect(()=>{setSelected('');setMessage('')},[page]);
    function keep(row:Passage,prompt='',answer='') {
        if(!save(row,prompt,answer)) {
            setError('Could not save to this browser.');
            return;
        }
        setSelected('');
        setMessage('Saved to Notebook');
    }
    const fragment=filter.trim().toLowerCase();
    function visit(n:number,text?:string) {
        jump(n,text);
        if(matchMedia('(max-width: 850px)').matches) close();
    }
    return <>
        <div className="line"><h2>Study this PDF</h2><button className="icon" aria-label="Close study tools" onClick={close}>×</button></div>
        <div className="study-tabs">{labels.map(t=><button key={t} aria-pressed={tab===t}
            onClick={()=>{setTab(t);setError('')}}>{t}</button>)}</div>
        {selected && <button className="outline" onClick={()=>keep({source_pdf:name,page,chunk_text:selected})}>Save selected text</button>}
        {message && <small role="status">{message}</small>}
        {error && <p role="alert">{error}</p>}
        <div hidden={tab!=='Ask'}>
            <Conversation name={name} initial={initialThread} keep={keep} visit={visit}/>
        </div>
        {tab==='Marks' && <>
            <p className="study-hint">Select text on the page, then choose a highlight color or add a note.</p>
            {annotations.map(item=><article key={item.id}>
                <div className="line">
                    <button className="page-link" onClick={()=>visit(item.page,item.chunk_text)}>
                        <span className={'ink-dot ink-'+item.mark.color}/> Page {item.page}
                    </button>
                    <button onClick={()=>edit(item)}>Edit highlight</button>
                </div>
                <p>{item.chunk_text}</p>
                {item.note && <p className="mark-comment">{item.note}</p>}
            </article>)}
        </>}
        {needText && pages.length<total && !error && <small role="status">Reading pages · {pages.length} of {total}</small>}
        {tab==='Find' && <>
            <input type="search" aria-label="Find text in PDF" placeholder="Find text in this PDF" value={filter} onChange={e=>setFilter(e.target.value)}/>
            {fragment && pages.map((text,i)=>{
                const at=text.toLowerCase().indexOf(fragment);
                if(at<0) return null;
                return <button className="page-hit" key={i} onClick={()=>visit(i+1,filter.trim())}>
                    <strong>Page {i+1}</strong><span>{text.slice(Math.max(0,at-54),at)}<mark>{text.slice(at,at+fragment.length)}</mark>{text.slice(at+fragment.length,at+fragment.length+65)}</span>
                </button>;
            })}
            {fragment && pages.length===total && !pages.some(p=>p.toLowerCase().includes(fragment)) && <p>No text matches.</p>}
        </>}
        {tab==='Read' && outline.length>0 && <select aria-label="Go to chapter" value="" onChange={e=>visit(Number(e.target.value))}>
            <option value="" disabled>Jump to chapter</option>
            {outline.map((c,i)=><option value={c.page} key={i}>{c.page} · {c.title}</option>)}
        </select>}
        {tab==='Read' && pages.map((text,i)=><article key={i}><button className="page-link" onClick={()=>visit(i+1)}>Page {i+1}</button>
            <p className="flow-text">{text||'No extractable text on this page.'}</p></article>)}
        {summary && <>
            <select className="guide-mode" aria-label="Study activity" value={mode} onChange={e=>setMode(e.target.value)}>
                <option value="Excerpts">Key excerpts</option><option>Summary</option><option>Tutor</option><option value="Exam">Mock exam</option>
            </select>
            {mode!=='Excerpts'?<Lesson key={mode} mode={mode} name={name} pages={pages} outline={outline} points={summary.points} visit={visit} keep={keep}/>:<>
            <div className="line"><h3>{quiz?'Fill in the blanks':'Key excerpts'}</h3>
            <button className="outline" onClick={()=>{setQuiz(!quiz);setRevealed([])}}>{quiz?'Show guide':'Quiz me'}</button></div>
            {!summary.points.length && <p>Too little readable text to build a guide.</p>}
            {!quiz && <div className="tags">{summary.themes.map(w=><button key={w} onClick={()=>{setFilter(w);setTab('Find')}}>{w}</button>)}</div>}
            {summary.points.map((point,i)=><article key={i}>
                <p>{quiz?point.question:point.text}</p>
                {quiz && (revealed.includes(i)?<strong>{point.term}</strong>:
                    <button className="page-link" onClick={()=>setRevealed([...revealed,i])}>Reveal answer</button>)}
                <div className="line">
                    <button className="page-link" onClick={()=>visit(point.page,point.text)}>Page {point.page}</button>
                    <button className="quiet" onClick={()=>keep({source_pdf:name,page:point.page,chunk_text:point.text},point.question,point.term)}>Save study card</button>
                </div>
            </article>)}
            </>}
        </>}
    </>;
}

export function mount(element:HTMLElement,props:Props) {
    root ??= createRoot(element);
    root.render(<Study key={props.name} {...props}/>);
}
export function dispose() {
    root?.unmount();
    root=undefined;
    release();
}
