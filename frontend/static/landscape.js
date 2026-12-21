// A small, deterministic pen drawing. Paths are built once per dashboard.
export function landscape() {
    const ns='http://www.w3.org/2000/svg';
    const svg=document.createElementNS(ns,'svg');
    svg.setAttribute('viewBox','0 0 500 360');
    svg.setAttribute('aria-hidden','true');
    const path=(d,fill='none',stroke='currentColor',width=1,alpha=1)=>{
        const p=document.createElementNS(ns,'path');
        for(const [name,value] of Object.entries({d,stroke,fill,'stroke-width':width,opacity:alpha}))
            p.setAttribute(name,value);
        svg.append(p);
    };
    let seed=42;
    const rand=()=> (seed=seed*16807%2147483647)/2147483647;
    const point=(x,y)=>Math.round(x*10)/10+' '+Math.round(y*10)/10+' ';
    path('M327 122a58 58 0 1 1 116 0a58 58 0 1 1-116 0','var(--sun)','none',0,.86);
    let clouds='';
    for(let i=0;i<23;i++) {
        const x=rand()*90+329, y=rand()*33+99;
        clouds+='M'+point(x,y)+'h'+Math.round(rand()*60+14);
    }
    path(clouds,'none','var(--paper)',1,.83);
    path('M72 108q11 -2 18 9q1 -10 15 -13M110 82q9 -1 14 8q4 -8 13 -8M59 89q6 -2 11 4q1 -6 9 -8','none','currentColor',1.6);
    // Follow the same ridge with increasingly shallow engraving strokes.
    function ridge(knots,depth,spacing,alpha) {
        const heights=[];
        for(let i=1;i<knots.length;i++) {
            const [x,y]=knots[i-1], [end,h]=knots[i];
            for(let u=x;u<end;u+=2) {
                const noise=3*Math.sin(u*.11)+2*Math.cos(u*.33)+rand()*3;
                heights.push([u,y+(h-y)*(u-x)/(end-x)+noise]);
            }
        }
        const line=f=>heights.map(([x,y])=>point(x,f(x,y))).join('');
        path('M'+line((x,y)=>y)+'L500 312H0Z','var(--paper)','none');
        let strokes='';
        for(let i=0;i<depth;i+=spacing) {
            const a=i/depth;
            strokes+='M'+line((x,y)=>y*(1-a)+310*a+2*a*Math.sin(.04*x+i*.04));
        }
        path(strokes,'none','currentColor',1,alpha);
    }
    ridge([[0,228],[90,153],[120,167],[177,106],[292,219],[390,151],[435,168],[500,130]],124,4,.46);
    ridge([[0,180],[60,201],[116,189],[250,265],[390,195],[464,219],[500,185]],100,3,.65);
    ridge([[0,245],[60,257],[124,231],[260,299],[350,258],[500,215]],72,2,.83);
    let trees='';
    function pine(x,y,height) {
        trees+='M'+point(x,y)+'v-'+height;
        for(let i=4;i<height;i+=2) {
            const reach=(.4+rand()*.65)*i*.22;
            const top=y-height+i;
            trees+='M'+point(x-reach,top+reach*.66)+'L'+point(x,top)+point(x+reach*.87,top+reach*.52);
        }
    }
    for(let i=0;i<60;i++) {
        const x=rand()>.5?390+rand()*110:rand()*145;
        pine(x,300-Math.round(rand()*18),Math.round(14+rand()*54));
    }
    pine(103,303,107);
    pine(82,306,77);
    pine(435,306,134);
    pine(460,302,106);
    path(trees,'none','currentColor',1.6);
    let lake='';
    for(let i=0;i<65;i++)
        lake+='M'+point(30+rand()*370,310+rand()*24)+'h'+Math.round(8+rand()*77);
    path(lake,'none','currentColor',.85,.75);
    return svg;
}
