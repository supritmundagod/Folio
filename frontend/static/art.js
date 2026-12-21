// Local line drawings. Each cover is derived from its filename, never a PDF thumbnail.
const art = (() => {
    const ns = 'http://www.w3.org/2000/svg';
    function svg(tag, attrs, parent) {
        const node = document.createElementNS(ns, tag);
        for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
        if (parent) parent.append(node);
        return node;
    }
    const path = (parent, d, attrs = {}) => svg('path', {d, ...attrs}, parent);
    const repeat = (count, draw) => Array.from({length: count}, (_, i) => draw(i));
    const icons = {
        audio:'M3 9h4l5-5v16l-5-5H3zM16 8q4 4 0 8M19 5q7 7 0 14',
        more: 'M5 12h.2M12 12h.2M19 12h.2',
        home: 'M3 10 12 3l9 7v11H15v-7H9v7H3Z',
        key:'M14 14a6 6 0 1 0-4-4L3 17v4h4v-3h3v-2Z M16 7h1',
        logout:'M10 4H4v16h6M9 12h12m-5-5 5 5-5 5',
        star: 'M12 3l2.8 5.8 6.4.9-4.6 4.5 1.1 6.4-5.7-3-5.7 3 1.1-6.4-4.6-4.5 6.4-.9z',
        grid: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
        list: 'M4 5h1m3 0h12M4 12h1m3 0h12M4 19h1m3 0h12',
        bookmark: 'M6 3h12v18l-6-4-6 4Z',
        notebook: 'M6 3h14v18H6zM3 7h5M3 12h5M3 17h5M11 8h5M11 12h5',
        edit: 'M15 5l4 4M4 20l1-5L17 3a2.8 2.8 0 0 1 4 4L9 19Z',
        cards: 'M7 6h14v14H7zM3 16V2h14M11 11h6M11 15h3',
        zoomIn: 'M17 10.5a6.8 6.8 0 1 1-13.6 0 6.8 6.8 0 0 1 13.6 0ZM15.5 15.5 21 21M7 10.5h6.4M10.2 7.3v6.4',
        zoomOut: 'M17 10.5a6.8 6.8 0 1 1-13.6 0 6.8 6.8 0 0 1 13.6 0ZM15.5 15.5 21 21M7 10.5h6.4',
        search: 'M17 10.5a6.8 6.8 0 1 1-13.6 0 6.8 6.8 0 0 1 13.6 0ZM15.5 15.5 21 21',
        shelf: 'M4 4v16M8 4v16M12 7v13M16 4l4 16',
        history: 'M3.5 11a8.5 8.5 0 1 1 2 6.7M3.5 5v6H9M12 7.5V12l3 2',
        moon: 'M20.8 14a9 9 0 0 1-11-11 9 9 0 1 0 11 11Z',
        sun: 'M16.5 12a4.5 4.5 0 1 1-9 0 4.5 4.5 0 0 1 9 0ZM12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5',
        plus: 'M5 12h14M12 5v14', close: 'M6 6l12 12M6 18 18 6',
        book: 'M12 6Q8 3 2 4v15q6-1 10 2 4-3 10-2V4q-6-1-10 2v15',
        down: 'M6 9l6 6 6-6', arrow: 'M4 12h16m-7-7 7 7-7 7',
        left: 'M15 5l-7 7 7 7', right: 'M9 5l7 7-7 7',
        tune: 'M3 7h4m4 0h10M3 17h10m4 0h4M11 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0ZM17 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z',
        external: 'M13 4h7v7m0-7-10 10m-1-9H4v15h15v-5',
        download: 'M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4',
        upload: 'M12 16V3m-5 5 5-5 5 5M4 16v4h16v-4',
        info: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM12 11v5m0-9v.2',
        drive: 'M3 14 6 5h12l3 9v5H3zM3 14h18M6 16.5h.3m3 0h.3',
        trash: 'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7',
        copy: 'M8 8h12v13H8zM4 16V3h12', check: 'M4 12l5 5L20 6',
        enter: 'M19 5v10H4m5-5-5 5 5 5', upRight:'M6 18 18 6M6 6h12v12',
        file: 'M5 3h9l5 5v13H5ZM14 3v6h5M9 13h6M9 17h4'
    };
    function icon(name) {
        const root = svg('svg', {viewBox: '0 0 24 24', class: 'icon-art', fill:'none',
            stroke:'currentColor','stroke-width':1.7, 'stroke-linecap':'round',
            'stroke-linejoin':'round', 'aria-hidden':true});
        path(root, icons[name], name==='more' ? {'stroke-width':3.2} : {});
        return root;
    }

    function engraving() {
        const root = svg('svg', {viewBox:'0 0 400 180', fill:'none', 'aria-hidden':true});
        const ink = 'var(--ink)', paper = 'var(--paper)';
        const shade = {stroke:ink,'stroke-width':0.8};
        svg('circle', {cx:267,cy:75,r:64,fill:'var(--sun)'}, root);
        // Small irregular stipples and horizontal shadow cuts recall a two-colour print.
        let seed = 423;
        const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
        let dots = '';
        repeat(760, () => {
            const a = random() * 6.283, r = Math.sqrt(random()) * 63;
            dots += 'M' + (267+r*Math.cos(a)).toFixed(1)+' '+(75+r*Math.sin(a)).toFixed(1)+'h.45';
        });
        path(root, dots, {stroke:paper,opacity:.65,'stroke-width':.7});
        // Uneven ray lengths keep the sun clear of the turned pages.
        const sky = svg('g', {stroke:'var(--accent)','stroke-linecap':'round'},root);
        repeat(11,i=>{
            const a = (i*7-51)*Math.PI/180;
            const point = r => (267+Math.cos(a)*r)+' '+(75+Math.sin(a)*r);
            path(sky,'M'+point(71)+'L'+point(i%2 ? 80 : 89),{'stroke-width':i%2 ? .8 : 1.25});
        });
        const birds = svg('g',{stroke:ink,'stroke-width':1.65,'stroke-linecap':'round'},root);
        path(birds,'M54 60q8 -2 14 4q3 -9 14 -12M83 35q9 0 13 7q5 -8 13 -8M36 82q5 -2 10 2q2 -6 8 -8');
        repeat(17, i => {
            const y = 140 + i * 1.7;
            const x = 9 + random()*34 + Math.abs(i-7)*8;
            path(root,'M'+x+' '+y+'H'+(395-x*.9),{...shade,opacity:.65});
        });
        const book = svg('g', {stroke:ink,'stroke-linecap':'round','stroke-linejoin':'round'}, root);
        path(book, 'M22 144 85 82 205 96 323 83 376 143 214 158Q199 171 184 158Z',
            {fill:ink,'stroke-width':2});
        path(book,'M32 143 189 155Q199 164 210 154L365 142',{stroke:paper});
        path(book,'M98 142l-14 31 14-6 9 8 10-31Z',{fill:'var(--sun)','stroke-width':1.1});
        // Leaf edges, from the bound cover up to the two loose pages.
        repeat(12, i => {
            const l = 34+i*1.38, r = 364-i*1.38, y = 140-i*2;
            const depth = 155-i*.5;
            const a = 133-i*4.7, b = 120-i*3.45;
            path(book,'M198 '+depth+'C153 '+b+' 91 '+a+' '+l+' '+y+
                'L'+(l+62)+' '+(y-57)+'Q157 '+(b-46)+' 207 91Q273 '+(a-46)+' '+(r-55)+' '+(y-57)+
                'L'+r+' '+y+'C293 '+a+' 241 '+b+' 198 '+depth+'Z',
                {fill:paper,'stroke-width':i%4===0?1.6:.85});
        });
        // Lifted pages. Each ruling follows the changing curvature of the paper.
        for (const side of [-1, 1]) {
            const sheet = svg('g', {transform:'translate(198 149) scale('+side+' 1)'},book);
            const end = side===1 ? 122 : 112;
            const lift = side===1 ? 64 : 76;
            const line = t => {
                const base = -t*64, width = end-t*42;
                return 'C'+(16-t*5)+' '+(base-32)+' '+(width-64+t*18)+' '+(base-lift+5+t*18)+
                    ' '+width+' '+(base-lift+t*21);
            };
            path(sheet,'M0 0'+line(0)+'L'+(end-42)+' '+(-43-lift)+
                'C'+(end-88)+' '+(-41-lift)+' 11 -96 0 -64Z',{fill:paper,'stroke-width':1.55});
            repeat(34,i=>{
                const t = (i+1)/35;
                path(sheet,'M0 '+(-64*t)+line(t),{'stroke-width':.5+(i%5===0?.45:0),opacity:.7});
            });
            repeat(14,i=>path(sheet,'M0 '+(-i*4.45)+'q7 -18 '+(19+random()*16)+' -39',
                {'stroke-width':1.25}));
        }
        path(book,'M198 149Q185 87 139 38Q177 55 198 95Q224 52 258 32Q202 95 198 149Z',
            {fill:paper,'stroke-width':1.4});
        repeat(8,i=>path(book,'M198 147Q'+(185+1.5*i)+' 88 '+(140+i*6.1)+' '+(39+i*6.4)+
            'M198 141Q'+(202+i*1.4)+' 96 '+(257-i*5.8)+' '+(34+i*6),{'stroke-width':.95}));
        return root;
    }

    // Small chapter illustrations share ink, paper, and the sun from the frontispiece.
    function chapter(name) {
        const ink = 'var(--ink)', paper = 'var(--paper)', red = 'var(--sun)';
        const root = svg('svg',{class:'chapter',viewBox:'0 0 136 94','aria-hidden':true,
            fill:paper,stroke:ink,'stroke-width':1.75,'stroke-linejoin':'round','stroke-linecap':'round'});
        svg('circle',{cx:89,cy:36,r:32,fill:red,stroke:'none'},root);
        repeat(5,i=>path(root,'M'+(7+i*6)+' '+(80+2*i)+'H'+(130-i*7),{opacity:.6,'stroke-width':.8}));
        if (name === 'library') {
            repeat(3,i=>{
                const x = [14,25,17][i], y = 60-i*21;
                const g = svg('g',{transform:'translate('+x+' '+y+')'},root);
                path(g,'M8 0h88v20H8C-3 20 -3 0 8 0Z',{fill:ink});
                path(g,'M94 3H21C14 3 14 17 21 17H94Q90 10 94 3Z');
                repeat(4,k=>path(g,'M'+(24+k%2*9)+' '+(6+2.5*k)+'h'+(64-k*4),{'stroke-width':.65}));
                path(g,'M7 4Q3 10 7 16',{stroke:paper,fill:'none','stroke-width':1});
                if(i===2) path(g,'M68 9h12l-3 22-5-6-7 4Z',{fill:red,'stroke-width':1.2});
            });
        } else if (name === 'history') {
            svg('circle',{cx:56,cy:45,r:36,fill:ink},root);
            svg('circle',{cx:52,cy:45,r:35},root);
            repeat(60,i=>path(root,i%5 ? 'M52 14v1' : 'M52 14v5',
                {transform:'rotate('+6*i+' 52 45)','stroke-width':i%5 ? .7 : 2}));
            path(root,'M39 32 52 45 70 33',{fill:'none','stroke-width':3});
            path(root,'M58 36 36 69',{stroke:red});
            svg('circle',{cx:52,cy:45,r:2.5,fill:ink},root);
        } else {
            const pad = svg('g',{transform:'translate(23 10) skewX(-9)'},root);
            path(pad,'M1 6h64v64H1Z',{fill:ink});
            path(pad,'M0 0h62v66H0Z');
            repeat(7,i=>path(pad,'M-4 '+(8+8*i)+'h8',{'stroke-width':3}));
            repeat(6,i=>path(pad,'M12 '+(15+7*i)+'h'+(i===5?21:39),{'stroke-width':.85}));
            path(root,'M66 73l3-14 43-44 9 9-44 43Z');
            path(root,'M66 73l2-7 4 4Z M69 59l8 8 M106 21l9 9 M73 63l37-38',{fill:ink});
        }
        return root;
    }

    function pattern(index) {
        const root = svg('svg',{viewBox:'0 0 180 130', fill:'none', stroke:'currentColor',
            'stroke-width':1.25, 'aria-hidden':true, preserveAspectRatio:'xMidYMid slice'});
        switch (index % 8) {
        case 0:
            repeat(22, i => svg('ellipse',{cx:90, cy:66, rx:76, ry:22+i*.45,
                transform:'rotate('+(i*6-63)+' 90 66)'},root));
            break;
        case 1:
            repeat(31,i=>path(root,'M-4 '+(80+2*i)+'C28 '+(94+1.8*i)+' 52 '+(-95+6*i)+
                ' 92 '+(45+2.8*i)+'S154 '+(4+4*i)+' 188 '+(12+3*i)));
            break;
        case 2:
            repeat(4,i=>repeat(3,j=>{
                const x=10+i*40, y=5+j*40;
                const g=svg('g',{transform:'translate('+x+' '+y+') rotate('+((i*3+j)*90)+' 20 20)'},root);
                path(g,'M0 0h40A40 40 0 0 1 0 40Z',{fill:'currentColor',stroke:'none'});
            }));
            break;
        case 3: {
            const points = [3,5,6,5,3].map((n,i)=>repeat(n,j=>[19+i*35,65+(j-(n-1)/2)*22]));
            points.forEach((column,i)=>column.forEach(([x,y])=>{
                for (const [a,b] of points[i+1] || []) {
                    path(root,'M'+x+' '+y+'L'+a+' '+b,{'stroke-width':.65});
                }
                svg('circle',{cx:x,cy:y,r:4,fill:'currentColor'},root);
            }));
            break;
        }
        case 4:
            repeat(23,i=>svg('ellipse',{cx:48+3.9*i,cy:65,rx:30,ry:60,
                transform:'rotate('+(i*3-38)+' '+(48+3.9*i)+' 65)'},root));
            break;
        case 5:
            repeat(10, i => repeat(7, j => svg('circle', {
                cx: 18 + i*16, cy: 16 + j*16, r: 4 + 3.5*Math.sin(i*.6+j*.8),
                fill:'currentColor',stroke:'none'
            }, root)));
            break;
        case 6:
            repeat(16, i => path(root,'M'+(8+i*5)+' 124L'+(90+i*2)+' '+(4+i*6)+'L'+(172-i*4)+' 124Z'));
            break;
        case 7:
            repeat(20, i => svg('rect', {x:44,y:19,width:92,height:92,
                transform:'rotate('+(i*3.5)+' 90 65)'},root));
        }
        return root;
    }
    return {icon, engraving, chapter, pattern};
})();
