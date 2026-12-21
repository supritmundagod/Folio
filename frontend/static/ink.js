// Rectangle coordinates are fractions of the unzoomed physical PDF page.
export const colors=['gold','mint','sky','rose'];

export function installInk({$,el,button,notebook,notify}) {
    const frame=$('page-frame');
    const layer=el('div','ink-layer');
    layer.setAttribute('aria-hidden','true');
    frame.append(layer);
    const toolbar=el('div','ink-tools');
    toolbar.hidden=true;
    toolbar.setAttribute('role','group');
    toolbar.setAttribute('aria-label','Annotate selection');
    document.querySelector('.reader-foot').before(toolbar);
    let active=null;
    let selection=null;
    function hide() {
        toolbar.hidden=true;
        selection=null;
    }
    function reset() {
        active=null;
        hide();
        layer.replaceChildren();
    }
    function draw() {
        layer.replaceChildren();
        if(!active) return;
        for(const entry of notebook.marks(active.source_pdf)) {
            if(entry.page!==active.page) continue;
            for(const [x,y,width,height] of entry.mark.boxes) {
                const piece=el('i','ink-'+entry.mark.color);
                Object.assign(piece.style,{left:x*100+'%',top:y*100+'%',width:width*100+'%',height:height*100+'%'});
                layer.append(piece);
            }
        }
    }
    function read() {
        if(!active || !$('reader').open) return;
        const text=frame.querySelector('.textLayer');
        const s=window.getSelection();
        if(!text || !s || !s.rangeCount || s.isCollapsed ||
           !text.contains(s.anchorNode) || !text.contains(s.focusNode)) {
            if(!toolbar.contains(document.activeElement)) hide();
            return;
        }
        const quote=s.toString().trim();
        if(!quote || quote.length>4000) return hide();
        const rect=frame.getBoundingClientRect();
        if(!rect.width || !rect.height) return;
        const boxes=[];
        for(const r of s.getRangeAt(0).getClientRects()) {
            const left=Math.max(r.left,rect.left),top=Math.max(r.top,rect.top);
            const w=Math.min(rect.right,r.right)-left,h=Math.min(rect.bottom,r.bottom)-top;
            if(w<0.5 || h<0.5) continue;
            const box=[(left-rect.left)/rect.width,(top-rect.top)/rect.height,w/rect.width,h/rect.height];
            if(!boxes.some(b=>b.every((v,i)=>Math.abs(v-box[i])<0.00001))) boxes.push(box);
            if(boxes.length>250) return hide();
        }
        if(!boxes.length) return hide();
        selection={...active,chunk_text:quote,boxes};
        toolbar.hidden=false;
    }
    function add(color,withNote=false) {
        if(!selection) return;
        const {boxes,...row}=selection;
        if(!notebook.annotate(row,{boxes,color},withNote)) return;
        hide();
        window.getSelection()?.removeAllRanges();
    }
    toolbar.append(el('strong','','Highlight'));
    for(const color of colors) {
        const swatch=button('',()=>add(color),'ink-swatch ink-'+color);
        swatch.title='Highlight '+color;
        swatch.setAttribute('aria-label',swatch.title);
        toolbar.append(swatch);
    }
    toolbar.append(button('Add note',()=>add(colors[0],true),'quiet','edit'));
    toolbar.addEventListener('mousedown',event=>event.preventDefault());
    document.addEventListener('selectionchange',read);
    document.addEventListener('folio-notes',draw);
    $('reader').addEventListener('close',reset);
    return {reset,show:(source_pdf,page)=>{active={source_pdf,page};draw();}};
}
