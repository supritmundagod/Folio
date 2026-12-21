// Reader-only controls. The second pane uses the preview API so it never
// interrupts PDF.js text selection or changes the main reading position.
export function readerTools({$,el,button,iconButton,bar,state,describe,current,toggleStudy,copy}) {
    const reader=$('reader');
    const panel=el('dialog','reader-dialog');
    const label=el('h2');
    label.id='reader-dialog-title';
    const body=el('div','tool-body');
    panel.setAttribute('aria-labelledby',label.id);
    const heading=el('div','line dialog-head');
    const closePanel=()=>panel.close();
    heading.append(label,iconButton('Close tools','close',closePanel));
    panel.append(heading,body);
    document.body.append(panel);
    function dialog(title,...nodes) {
        label.textContent=title;
        body.replaceChildren(...nodes);
        if(!panel.open) panel.showModal();
        else body.querySelector('button,select,input')?.focus();
    }
    const tools=button('Tools',menu,'reader-tools','tune');
    tools.setAttribute('aria-label','Reader tools');
    $('zoom').before(tools);
    const exit=button('Exit focus',()=>focus(false),'outline exit-focus','close');
    exit.hidden=true;
    const pane=el('section','second-reader');
    pane.hidden=true;
    $('paper').after(pane);
    const player=el('div','audio-bar');
    player.hidden=true;
    reader.append(exit);
    reader.querySelector('.reader-head').after(player);
    let task,previewURL,speech,utterance;
    function focus(active) {
        reader.classList.toggle('focused',active);
        exit.hidden=!active;
        if(active) {
            hideSplit();
            if(!$('study').hidden) toggleStudy(false);
            exit.focus();
        } else tools.focus();
    }
    reader.addEventListener('cancel',event=>{
        if(!exit.hidden) { event.preventDefault(); focus(false); }
    });
    function hideSplit() {
        task?.abort();
        if(previewURL) URL.revokeObjectURL(previewURL);
        previewURL=null;
        pane.hidden=true;
        pane.replaceChildren();
    }
    function split(file) {
        hideSplit();
        if(!$('study').hidden) toggleStudy(false);
        const heading=el('strong','',file.title);
        heading.title=file.title;
        const stop=iconButton('Close second PDF','close',hideSplit);
        const img=el('img');
        const text=el('p');
        text.setAttribute('role','status');
        const scroll=el('div','second-paper');
        scroll.append(text,img);
        const number=el('input');
        number.type='number';
        number.min='1';
        number.setAttribute('aria-label','Second PDF page');
        const pages=el('small');
        let n=1,total=1;
        const back=iconButton('Previous page in second PDF','left',()=>show(n-1));
        const forward=iconButton('Next page in second PDF','right',()=>show(n+1));
        const zoom=iconButton('Zoom second PDF','zoomIn',()=>zoom.setAttribute('aria-pressed',String(scroll.classList.toggle('zoomed'))));
        const retry=button('Retry',()=>show(n),'quiet');
        number.onchange=()=>show(Math.min(total,Math.max(1,Math.trunc(Number(number.value)||1))));
        pane.replaceChildren(bar(heading,zoom,stop),scroll,bar(back,number,pages,forward,retry));
        pane.hidden=false;
        async function show(page) {
            task?.abort();
            const {signal}=task=new AbortController();
            n=page;
            number.value=String(n);
            back.disabled=forward.disabled=number.disabled=img.hidden=retry.hidden=true;
            text.textContent='Loading page…';
            try {
                const response=await folioFetch('/api/preview/'+n+'/'+encodeURIComponent(file.filename),{signal});
                if(!response.ok) throw Error();
                const blob=await response.blob();
                if(signal.aborted) return;
                total=Number(response.headers.get('X-Page-Count'));
                number.max=String(total);
                pages.textContent='of '+total;
                if(previewURL) URL.revokeObjectURL(previewURL);
                img.src=previewURL=URL.createObjectURL(blob);
                img.alt=file.title+', page '+n;
                img.hidden=false;
                text.textContent='';
                scroll.scrollTop=scroll.scrollLeft=0;
                back.disabled=n<=1;
                forward.disabled=n>=total;
                number.disabled=false;
            } catch {
                if(!signal.aborted) {text.textContent='Could not open the second page.';retry.hidden=false;}
            }
        }
        show(1);
    }
    function chooseSecond() {
        const select=el('select');
        select.setAttribute('aria-label','Choose second PDF');
        const choices=state.files.filter(f=>f.filename!==current().name);
        for(const f of choices) select.add(new Option(f.title,f.filename));
        const open=button('Open alongside',()=>{
            closePanel();
            split(choices[select.selectedIndex]);
        },'solid');
        open.disabled=!choices.length;
        dialog('Split view',choices.length?select:el('p','','Add a second PDF to compare pages.'),
            bar(button('Cancel',closePanel),open));
    }

    function silence() {
        if(utterance) {
            utterance.onend=utterance.onerror=null;
            utterance=null;
            speech.cancel();
            if(speech.paused) speech.resume();
        }
        player.hidden=true;
    }
    function listen(text,voice,rate) {
        silence();
        speech=window.speechSynthesis;
        const pieces=text.match(/.{1,180}(?:[.!?]\s+|\s+|$)|.{1,180}/gu)||[];
        let i=0,paused=false;
        const status=el('small');
        const pause=button('Pause',()=>{
            if(paused) speech.resume(); else speech.pause();
            paused=!paused;
            pause.textContent=paused?'Resume':'Pause';
        },'quiet');
        player.replaceChildren(status,pause,button('Stop',silence,'quiet','close'));
        player.hidden=false;
        function next() {
            if(i===pieces.length) return silence();
            const line=utterance=new SpeechSynthesisUtterance(pieces[i++]);
            line.voice=voice;
            line.lang=voice.lang;
            line.rate=rate;
            status.textContent='Reading · '+i+' of '+pieces.length;
            line.onend=next;
            line.onerror=()=>{status.textContent='Could not read aloud.';pause.disabled=true;};
            speech.speak(line);
        }
        next();
    }
    async function audio(selected) {
        const {name,page}=current();
        const info=el('p','','Finding local voices…');
        const voices=el('select');
        voices.setAttribute('aria-label','Local voice');
        const speed=el('select');
        speed.setAttribute('aria-label','Reading speed');
        for(const n of [.75,1,1.25,1.5,2]) speed.add(new Option(n+'×',String(n)));
        speed.value='1';
        let list=[];
        let text=selected || [...document.querySelectorAll('#page-frame .textLayer span')].map(s=>s.textContent).join(' ').trim();
        const start=button('Play',()=>{closePanel();listen(text.replace(/\s+/g,' '),list[voices.selectedIndex],Number(speed.value));},'solid');
        start.disabled=true;
        dialog(selected?'Read selection':'Read page '+page,info,voices,bar(speed,start));
        if(!window.speechSynthesis) {info.textContent='Speech is unavailable in this browser.';return;}
        if(!text) {
            try {text=(await (await folioFetch('/api/scans/'+encodeURIComponent(name))).json()).pages[page]?.trim()||'';}
            catch {text='';}
        }
        if(!info.isConnected || !panel.open) return;
        function refresh() {
            list=speechSynthesis.getVoices().filter(v=>v.localService);
            voices.replaceChildren(...list.map(v=>new Option(v.name+' · '+v.lang)));
            const preferred=list.findIndex(v=>v.default || v.lang===navigator.language);
            if(preferred>=0) voices.selectedIndex=preferred;
            start.disabled=!text || !list.length;
            info.textContent=!text?'No readable text on this page.':list.length?
                'Only voices installed on this device are listed.':'No local voices found. Install a system voice and reopen the reader.';
        }
        speechSynthesis.addEventListener('voiceschanged',refresh);
        panel.addEventListener('close',()=>speechSynthesis.removeEventListener('voiceschanged',refresh),{once:true});
        refresh();
    }
    function citation() {
        const {name,page}=current();
        const file=describe(name);
        const form=el('div','cite-form');
        function field(label,value,placeholder='') {
            const input=el('input');
            input.value=value;
            input.placeholder=placeholder;
            input.maxLength=500;
            const wrapper=el('label','',label);
            wrapper.append(input);
            form.append(wrapper);
            return input;
        }
        const style=el('select');
        style.setAttribute('aria-label','Citation style');
        for(const s of ['APA','MLA','IEEE','BibTeX']) style.add(new Option(s));
        const title=field('Title',file.title);
        const names=field('Authors',file.author.split(/\s+and\s+/i).join('; '),'Given Family; Given Family');
        const year=field('Year','','Optional');
        const publisher=field('Publisher','','Optional');
        const output=el('pre','citation-text');
        const copyButton=button('Copy citation',()=>copy(output.textContent),'solid','copy');
        const save=button('Download',()=>{
            const a=el('a');
            a.download=style.value==='BibTeX'?'citation.bib':'citation.txt';
            a.href=URL.createObjectURL(new Blob([output.textContent+'\n'],{type:'text/plain'}));
            a.click();
            setTimeout(()=>URL.revokeObjectURL(a.href),1000);
        },'outline','download');
        function draw() {
            copyButton.disabled=save.disabled=!title.value.trim();
            output.textContent=formatCitation({title:title.value.trim(),names:names.value,year:year.value.trim(),
                publisher:publisher.value.trim(),page},style.value);
        }
        style.onchange=form.oninput=draw;
        draw();
        dialog('Cite this PDF',el('small','','Draft book reference for page '+page+'. Check the filename-derived title, author order and publication details before use. Separate authors with a semicolon.'),style,form,output,bar(save,copyButton));
    }
    function menu() {
        const s=window.getSelection();
        const selected=s?.rangeCount && $('page-frame').contains(s.getRangeAt(0).commonAncestorContainer)?s.toString().trim():'';
        const list=el('div','reader-menu');
        list.append(button('Focus mode',()=>{closePanel();focus(true);},'','book'),
            button('Split view',chooseSecond,'','cards'),
            button(selected?'Read selection aloud':'Read aloud',()=>audio(selected),'','audio'),
            button('Cite this PDF',citation,'','copy'));
        dialog('Reader tools',list);
    }
    reader.addEventListener('close',()=>{silence();hideSplit();reader.classList.remove('focused');exit.hidden=true;});
    return {silence,hideSplit};
}

export function formatCitation({title,names,year,publisher,page},style) {
    const people=names.split(';').map(n=>n.trim()).filter(Boolean);
    const formatted=people.map(n=>{
        const parts=n.split(/\s+/);
        const last=parts.pop();
        const initials=parts.map(part=>part[0].toUpperCase()+'.').join(' ');
        return {last,apa:[last,initials].filter(Boolean).join(', '),ieee:[initials,last].filter(Boolean).join(' '),
            mla:[last,parts.join(' ')].filter(Boolean).join(', ')};
    });
    function join(names,word) {
        if(names.length<=1) return names[0]||'';
        return names.slice(0,-1).join(', ')+(names.length>2?', ':' ')+word+' '+names.at(-1);
    }
    const sentence=s=>s ? s.replace(/[.?!]?$/,end=>end||'.')+' ' : '';
    if(style==='BibTeX') {
        const key=((formatted[0]?.last||'folio')+year+title.split(' ')[0]).replace(/[^a-z0-9]/gi,'')||'folio';
        const fields={title,author:people.join(' and '),year,publisher,note:'Cited page '+page};
        const entries=Object.entries(fields).filter(([,v])=>v).map(([k,v])=>
            '  '+k+' = {'+v.replace(/[\\{}]/g,'').replace(/[&%_$#]/g,'\\$&')+'}');
        return '@'+(publisher && year && people.length?'book':'misc')+'{'+key+',\n'+entries.join(',\n')+'\n}';
    }
    if(style==='IEEE') {
        const author=join(formatted.map(p=>p.ieee),'and');
        return '[1] '+(author?author+', ':'')+sentence(title)+[publisher,year,'p. '+page].filter(Boolean).join(', ')+'.';
    }
    if(style==='MLA') {
        const author=people.length>2?formatted[0].mla+', et al.':join([formatted[0]?.mla,...people.slice(1)].filter(Boolean),'and');
        return sentence(author)+sentence(title)+sentence([publisher,year].filter(Boolean).join(', '))+'p. '+page+'.';
    }
    const author=join(formatted.map(p=>p.apa),'&');
    return (author?author+' ('+(year||'n.d.')+'). '+sentence(title):sentence(title)+'('+(year||'n.d.')+'). ')+
        sentence(publisher)+'(p. '+page+')';
}
