type Passage = {text:string,page:number};
type KeyPoint = Passage & {term:string,question:string};
const common = new Set(('their there these those within between number example through because using about would which could other given following where figure examples however chapter section table based called shown while values value function first every should different before after also').split(' '));
for(const word of 'might often since having another various problem problems consider possible method methods according result results using being could described sometimes either always important available without among although usually several under'.split(' ')) common.add(word);

// Keep the source sentence intact so a reader can check each suggested card on its page.
export function guide(pages:string[]) {
    const counts = new Map<string,number>();
    const rows:Passage[]=[];
    const words = (s:string)=>[...new Set((s.toLowerCase().match(/[a-z]{5,}/g)||[]).filter(w=>!common.has(w)))];
    pages.forEach((text,i)=>{
        for (const word of words(text)) counts.set(word,(counts.get(word)||0)+1);
        for(const line of text.split(/(?<=[.!?])\s+/)){
            if(line.length>=45 && line.length<=230 && /^[A-Z]/.test(line) && line.endsWith('.') &&
               !/copyright|contents|chapter|https?:|\.\.|[=\\{}]|(?:figure|table|algorithm|listing) \d|\b(?:ffi|ffl|fi|ﬃ)\b|\b(?:this|they|it) is\b|[a-z]-\s+[a-z]/i.test(line))
                rows.push({page:i+1,text:line});
        }
    });
    const themes=[...counts.entries()].sort((a,b)=>b[1]-a[1]).slice(0,16).map(([w])=>w);
    const scored=rows.map(row=>{
        const vocab=words(row.text);
        const terms=themes.filter(t=>vocab.includes(t));
        const score=terms.length+(/\b(?:refers to|defined as|consists of|means|is a|are used)\b/i.test(row.text)?2:0);
        return {...row,terms,score};
    }).sort((a,b)=>b.score-a.score);
    const points:KeyPoint[]=[];
    const used=new Set<string>();
    for(const row of scored) {
        if(points.some(p=>p.page===row.page && pages.length>5)) continue;
        const term=row.terms.find(w=>!used.has(w) && new RegExp('\\b'+w+'\\b','i').test(row.text));
        if(!term) continue;
        used.add(term);
        points.push({...row,term,question:row.text.replace(new RegExp('\\b'+term+'\\b','gi'),'_____')});
        if(points.length>=6) break;
    }
    return {points:points.sort((a,b)=>a.page-b.page),themes:themes.slice(0,6)};
}
