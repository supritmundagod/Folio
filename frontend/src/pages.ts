import {getDocument, GlobalWorkerOptions, TextLayer, type PDFDocumentProxy, type PDFDocumentLoadingTask} from 'pdfjs-dist';
import worker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

GlobalWorkerOptions.workerSrc = worker;
const base = import.meta.env.BASE_URL;
let current: {name:string, task:PDFDocumentLoadingTask} | undefined;
const previews = new Map<number,Blob>();
let layer: TextLayer | undefined;
let observer: ResizeObserver | undefined;

function load(name:string):Promise<PDFDocumentProxy> {
    if (current?.name !== name) {
        release();
        const task = getDocument({
            url:'/api/pdf/'+encodeURIComponent(name),httpHeaders:{'X-Folio-Account':folioAccount},
            cMapUrl:base+'cmaps/', cMapPacked:true, standardFontDataUrl:base+'standard_fonts/',
            wasmUrl:base+'wasm/', useWasm:false, disableAutoFetch:true, disableStream:true
        });
        current = {name, task};
    }
    return current.task.promise;
}
export function resetLayer() {
    layer?.cancel();
    observer?.disconnect();
    layer = observer = undefined;
    document.querySelector('#page-frame .textLayer')?.remove();
}
export function release() {
    resetLayer();
    previews.clear();
    const old = current;
    current = undefined;
    if (old) void old.task.destroy().catch(()=>{});
}

export async function pagePreview(name:string, number:number, signal:AbortSignal, quote:string) {
    const pdf = await load(name);
    signal.throwIfAborted();
    const page = await pdf.getPage(number);
    signal.throwIfAborted();
    const viewport = page.getViewport({scale:1});
    let blob = previews.get(number);
    if (!blob) {
        const scale = Math.min(1700/viewport.width,2300/viewport.height,4);
        const view = page.getViewport({scale});
        const canvas = document.createElement('canvas');
        canvas.width = Math.ceil(view.width);
        canvas.height = Math.ceil(view.height);
        const task = page.render({canvas, viewport:view});
        signal.addEventListener('abort',()=>task.cancel(),{once:true});
        await task.promise;
        blob = await new Promise<Blob>((resolve,reject)=>canvas.toBlob(b=>b ? resolve(b) : reject(Error('Cannot render PDF'))));
        canvas.width = canvas.height = 0;
        signal.throwIfAborted();
        if (previews.size >= 5) previews.delete(previews.keys().next().value!);
        previews.set(number,blob);
    }
    const frame = document.querySelector<HTMLElement>('#page-frame')!;
    const overlay = document.createElement('div');
    overlay.className = 'textLayer';
    overlay.style.setProperty('--total-scale-factor','1');
    frame.append(overlay);
    const textLayer = layer = new TextLayer({textContentSource:page.streamTextContent(),container:overlay,viewport});
    // PDF.js places text in percentages of the original viewport. Scale that viewport once.
    overlay.style.width = viewport.width+'px';
    overlay.style.height = viewport.height+'px';
    const fit = () => overlay.style.transform = 'scale(' + frame.clientWidth / viewport.width + ')';
    observer = new ResizeObserver(fit);
    observer.observe(frame);
    textLayer.render().then(()=>{
        if (signal.aborted) return;
        fit();
        if (!quote) return;
        const clean = (s:string)=>s.normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
        const target = clean(quote);
        const spans = Array.from(overlay.querySelectorAll('span'));
        const words = spans.map(s=>clean(s.textContent || ''));
        const full = words.join('');
        const pos = full.indexOf(target);
        if (target.length<8 || pos<0 || pos!==full.lastIndexOf(target)) return;
        let offset=0;
        spans.forEach((s,i)=>{
            if(offset+words[i].length>pos && offset<pos+target.length) s.classList.add('quoted');
            offset+=words[i].length;
        });
        const reveal = () => {
            if(!signal.aborted) overlay.querySelector('.quoted')?.scrollIntoView({block:'center'});
        };
        const image = frame.querySelector('img')!;
        if (image.hidden || !image.complete) image.addEventListener('load',reveal,{once:true,signal});
        else requestAnimationFrame(reveal);
    }).catch(()=>overlay.remove());
    return {blob,total:pdf.numPages};
}

export async function documentText(name:string,signal:AbortSignal,report:(pages:string[])=>void) {
    const pdf = await load(name);
    const text:string[]=[];
    let scans:Record<number,string>|undefined;
    for(let n=1;n<=pdf.numPages;n++) {
        signal.throwIfAborted();
        const page = await pdf.getPage(n);
        const content = await page.getTextContent();
        signal.throwIfAborted();
        const line=content.items.map(t=>'str' in t?t.str:'').join(' ').replace(/\s+/g,' ').trim();
        if(!line && !scans) {
            const response=await folioFetch('/api/scans/'+encodeURIComponent(name),{signal});
            scans=response.ok ? (await response.json()).pages : {};
        }
        text.push(line || scans?.[n] || '');
        if(n%10===0 || n===pdf.numPages) report([...text]);
    }
}

export async function chapters(name:string) {
    const pdf=await load(name);
    const roots=await pdf.getOutline() || [];
    const links:{title:string,page:number}[]=[];
    for(const item of roots.slice(0,150)) {
        const dst=typeof item.dest==='string' ? await pdf.getDestination(item.dest) : item.dest;
        if (!dst?.length) continue;
        const page = typeof dst[0]==='number' ? dst[0] : await pdf.getPageIndex(dst[0]);
        if(page>=0 && page<pdf.numPages) links.push({title:item.title,page:page+1});
    }
    return links;
}
