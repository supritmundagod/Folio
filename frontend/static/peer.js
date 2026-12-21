// Peer review is a file exchange. Only the chosen answer and its cited text leave the report.
const labels={supported:'Supported',partial:'Partly supported',unsupported:'Unsupported'};
const validText=(s,max)=>typeof s==='string' && !!s.trim() && s.length<=max;
const validTarget=item=>typeof item.report==='string' && /^[a-f0-9]{32}$/.test(item.report) &&
    Number.isSafeInteger(item.created) && Number.isInteger(item.section) && item.section>=-1 &&
    item.section<=5 && validText(item.answer,16000);
const partFor=(snapshot,index)=>index===-1?snapshot.overview:snapshot.sections[index];
const refs=answer=>[...new Set(Array.from(answer.matchAll(/\[(\d+)\]/g),m=>Number(m[1])))];

export function packetFor(snapshot,section) {
    const part=partFor(snapshot,section);
    const quotes=refs(part.answer).map(number=>{
        const row=part.results[number-1];
        return {number,file:row.source_pdf,page:row.page,text:row.chunk_text};
    });
    return {format:'folio-peer-1',report:snapshot.id,created:snapshot.created,section,
        question:snapshot.question,answer:part.answer,quotes};
}
export function readPacket(item) {
    const fail=()=>{throw Error('Choose a valid Folio review request.');};
    if(item?.format!=='folio-peer-1' || !validTarget(item) || !validText(item.question,1000) ||
            !Array.isArray(item.quotes) || !item.quotes.length || item.quotes.length>5) fail();
    const cited=refs(item.answer);
    if(cited.length!==item.quotes.length || item.quotes.some((q,i)=>!q || q.number!==cited[i] ||
        q.number<1 || q.number>5 || !Number.isInteger(q.page) || q.page<1 ||
        !validText(q.file,1024) || !validText(q.text,65536))) fail();
    return item;
}
export function checkReply(item,snapshot) {
    if(item?.format!=='folio-reply-1' || !validTarget(item) || !validText(item.author,80) ||
        !validText(item.note,2000) || typeof item.verdict!=='string' || !Object.hasOwn(labels,item.verdict)) throw Error('Choose a valid Folio feedback file.');
    if(item.report!==snapshot.id || item.created!==snapshot.created ||
            item.answer!==partFor(snapshot,item.section)?.answer)
        throw Error('This feedback belongs to another report or answer.');
    const {report,created,section,answer,author,verdict,note}=item;
    return {report,created,section,answer,author,verdict,note};
}

function download(item,name) {
    const a=document.createElement('a');
    a.download=name+'.json';
    a.href=URL.createObjectURL(new Blob([JSON.stringify(item)],{type:'application/json'}));
    a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),1500);
}

export function peerTools({el,button,bar,dialog,api,live}) {
    function pick(label,open,error) {
        const file=el('input');
        file.type='file';
        file.accept='.json';
        file.hidden=true;
        file.setAttribute('aria-label',label+' file');
        file.onchange=async()=>{
            error.textContent='';
            try {
                const chosen=file.files[0];
                if(!chosen) return;
                if(chosen.size>2*1024*1024) throw Error('Choose a file smaller than 2 MB.');
                const data=JSON.parse(await chosen.text());
                if(file.isConnected) open(data);
            } catch(err) {error.textContent=err instanceof SyntaxError?'This file is not JSON.':err.message;}
            finally {file.value='';}
        };
        return [file,button(label,()=>file.click(),'quiet','upload')];
    }
    function show(host,request) {
        host.replaceChildren(el('p','',request.answer));
        for(const q of request.quotes) {
            host.append(el('strong','','['+q.number+'] '+q.file+' · p. '+q.page),el('blockquote','',q.text));
        }
    }
    function readRequest(error,back) {
        return pick('Open review request',data=>{
            const item=readPacket(data);
            const host=el('div','peer-box');
            const text=el('div','peer-text');
            show(text,item);
            const author=el('input');
            author.maxLength=80;
            author.placeholder='Name or initials';
            author.setAttribute('aria-label',author.placeholder);
            const verdict=el('select');
            verdict.setAttribute('aria-label','Peer verdict');
            verdict.add(new Option('Choose a verdict',''));
            for(const [value,label] of Object.entries(labels)) verdict.add(new Option(label,value));
            const note=el('textarea');
            note.setAttribute('aria-label','Feedback');
            note.placeholder='Which passage supports or challenges this answer?';
            note.maxLength=2000;
            const reply=button('Download feedback',()=>{
                const {report,created,section,answer}=item;
                download({format:'folio-reply-1',report,created,section,answer,author:author.value.trim(),
                    verdict:verdict.value,note:note.value.trim()},'folio-feedback');
            },'solid','download');
            function validate() {
                reply.disabled=!author.value.trim() || !verdict.value || !note.value.trim();
            }
            author.oninput=note.oninput=verdict.onchange=validate;
            validate();
            host.append(el('small','','Review the supplied text against the excerpts. The file’s source is unverified.'),
                el('h3','',item.question),text,author,verdict,note,
                el('small','','Return the downloaded file to the requester. It includes the answer, your name, verdict and feedback.'),
                bar(button('Back to reports',back,'quiet'),reply));
            dialog('Review request',host);
        },error);
    }
    function panel(snapshot,back) {
        const host=el('details','peer-panel');
        const title=el('summary');
        const box=el('div','peer-box');
        const select=el('select');
        select.setAttribute('aria-label','Answer for peer review');
        const options=new Map();
        for(const [i,part] of [snapshot.overview,...snapshot.sections].entries()) {
            if(!part?.answer) continue;
            const name=part.file||'Across selected PDFs';
            options.set(i-1,name);
            select.add(new Option(name,i-1));
        }
        const preview=el('details');
        const text=el('div','peer-text');
        preview.append(el('summary','','Preview included text'),text);
        const request=()=>packetFor(snapshot,Number(select.value));
        select.onchange=()=>show(text,request());
        select.onchange();
        const list=el('div','peer-list');
        const incoming=el('div','peer-incoming');
        const error=el('p','warn');
        error.setAttribute('role','alert');
        const feedback=snapshot.feedback ??= [];
        function comment(item) {
            const row=el('div','peer-comment');
            row.append(el('strong','',item.author+' · '+labels[item.verdict]),el('small','',options.get(item.section)),
                el('p','',item.note));
            return row;
        }
        function draw() {
            title.textContent='Peer review'+(feedback.length?' · '+feedback.length:'');
            list.replaceChildren();
            for(const item of feedback) {
                const row=comment(item);
                const remove=button('Remove feedback',async()=>{
                    if(remove.textContent!=='Confirm removal') {
                        remove.textContent='Confirm removal';
                        return;
                    }
                    remove.disabled=true;
                    try {
                        await api('reports/'+snapshot.id+'/feedback/'+item.id,undefined,'DELETE');
                        feedback.splice(feedback.indexOf(item),1);
                        draw();
                    } catch(err) {error.textContent=err.message;remove.disabled=false;}
                },'quiet');
                row.append(remove);
                list.append(row);
            }
        }
        const incomingFile=pick('Read feedback',data=>{
            incoming.replaceChildren();
            const item=checkReply(data,snapshot);
            const accept=button('Import feedback',async()=>{
                accept.disabled=true;
                try {
                    const saved=await api('reports/'+snapshot.id+'/feedback',item);
                    feedback.unshift(saved);
                    incoming.replaceChildren();
                    draw();
                } catch(err) {error.textContent=err.message;accept.disabled=false;}
            },'solid');
            incoming.append(comment(item),bar(button('Cancel',()=>incoming.replaceChildren(),'quiet'),accept));
        },error);
        const save=button('Download request',()=>download(request(),'folio-review'),'outline','download');
        box.append(el('small','','Share one answer by file. It includes the question, answer, cited excerpts, filenames and pages. Only send it to a trusted reviewer.'),
            select,preview,button('Start live review',()=>live.confirm(request(),back),'solid'),bar(save,...incomingFile),
            el('small','','The reviewer opens the file in Saved reports → Open review request. Reviewer names are self-reported. Feedback stays separate from your verdicts.'),
            error,incoming,list);
        host.append(title,box);
        draw();
        return host;
    }
    return {panel,readRequest};
}
