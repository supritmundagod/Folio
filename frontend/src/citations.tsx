type Source = {source_pdf:string, page:number, chunk_text:string};
type Props = {text:string, rows:Source[], visit:(source:Source,quote:string)=>void};

export function CitedText({text,rows,visit}:Props) {
    return text.split(/(\[\d+\])/).map((part,i,parts)=>{
        const number = Number(part.match(/^\[(\d+)\]$/)?.[1]);
        const row=rows[number-1];
        if(!row) return part;
        const preceding=parts[i-1].trim();
        const quote=preceding && row.chunk_text.includes(preceding) ? preceding : row.chunk_text;
        return <button key={i} type="button" className="citation"
            aria-label={'Source '+number+', page '+row.page} onClick={()=>visit(row,quote)}>{part}</button>;
    });
}
