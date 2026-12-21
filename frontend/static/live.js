export function collaboration({el,button,bar,dialog,api,copy}) {
    const labels={supported:'Supported',partial:'Partly supported',unsupported:'Unsupported'};
    function view(title) {
        const host=el('div','peer-box live-review');
        const error=el('p','warn');
        error.setAttribute('role','alert');
        dialog(title,host,error);
        const panel=host.closest('dialog');
        const active=()=>panel.open && host.isConnected;
        panel.scrollTop=0;
        function action(label,handler,style='outline') {
            const control=button(label,async()=>{
                control.disabled=true;
                error.textContent='';
                try {await handler();}
                catch(err) {error.textContent=err.message;}
                finally {control.disabled=false;}
            },style);
            return control;
        }
        return {host,error,active,action};
    }
    async function billing() {
        const {host,error,active,action}=view('Plan & billing');
        host.append(el('p','','Checking plan…'));
        try {
            const plan=await api('billing');
            if(!active()) return;
            const demo=plan.mode==='demo';
            host.replaceChildren(el('h3','',plan.mode==='off'?'Self-hosted access':demo?'Local billing simulation':'Stripe test mode'),
                el('p','',plan.hosting?'Hosting live reviews is included.':'A subscription enables live review hosting. You can still join an invitation and use your library.'),
                el('small','',plan.mode==='off'?'Billing is disabled on this server.':'Status · '+plan.status.replaceAll('_',' ')+' · No real charges'));
            if(demo) {
                for(const [status,title] of [['active','Simulate subscription'],['past_due','Simulate failed payment'],['free','Simulate cancellation']]) {
                    if(status!==plan.status) host.append(action(title,async()=>{
                        await api('billing/demo',{status});
                        if(active()) billing();
                    }));
                }
            }
            if(plan.mode==='stripe_test') {
                const redirect=async endpoint=>{
                    const {url}=await api('billing/'+endpoint,{});
                    const target=new URL(url);
                    if(!['https://checkout.stripe.com','https://billing.stripe.com'].includes(target.origin))
                        throw Error('Unexpected payment destination.');
                    if(active()) location.assign(target.href);
                };
                if(plan.status==='free') host.append(action('Review test subscription',()=>redirect('checkout'),'solid'));
                if(plan.customer) host.append(action('Manage test billing',()=>redirect('portal')));
            }
        } catch(err) {host.replaceChildren();error.textContent=err.message;}
    }
    async function list() {
        const {host,error,active,action}=view('Live reviews');
        const code=el('input');
        code.placeholder='One-time review code';
        code.setAttribute('aria-label',code.placeholder);
        code.maxLength=64;
        const join=action('Join review',async()=>{
            const data=await api('rooms/join',{code:code.value.trim()});
            if(active()) room(data.id);
        },'solid');
        host.append(el('p','','Review a saved answer with one other person on this server. Participants see each other’s usernames and comments.'),
            code,join,el('small','','To host, open a saved report and choose Peer review → Start live review.'));
        try {
            const data=await api('rooms');
            if(!active()) return;
            for(const entry of data.rooms) {
                const link=action('',()=>room(entry.id),'dash-row');
                const info=el('span');
                info.append(el('strong','',entry.question),el('small','',entry.joined?entry.messages+' comments':'Waiting for reviewer'));
                link.append(info);
                host.append(link);
            }
        } catch(err) {error.textContent=err.message;}
    }
    function confirm(packet,back) {
        const {host,active,action}=view('Start live review');
        const start=action('Create invitation',async()=>{
            const result=await api('rooms',{report:packet.report,section:packet.section,confirm:true});
            if(active()) room(result.id);
        },'solid');
        host.append(el('p','','The first other account to redeem your code can read this question, answer and the passages below. Only give the code to your intended reviewer.'),
            el('h3','',packet.question),el('p','',packet.answer));
        for(const quote of packet.quotes) host.append(el('strong','',quote.file+' · p. '+quote.page),el('p','',quote.text));
        host.append(el('small','','Invitation valid for 30 minutes. The review ends four hours after joining or when either participant ends it. Server restarts clear all live reviews.'),
            bar(button('Back',back,'quiet'),start),button('Plan & billing',billing,'quiet'));
    }
    function room(id) {
        const {host,error,active,action}=view('Live review');
        const endpoint='rooms/'+id;
        const status=el('small','','Opening review…');
        const access=el('div','live-access');
        const excerpt=el('div','peer-text');
        const log=el('div','live-log');
        log.setAttribute('role','log');
        const message=el('textarea');
        message.placeholder='Comment on this answer';
        message.setAttribute('aria-label',message.placeholder);
        message.maxLength=1500;
        const rating=el('select');
        rating.setAttribute('aria-label','Review opinion');
        rating.add(new Option('Comment only',''));
        for(const [value,label] of Object.entries(labels)) rating.add(new Option(label,value));
        const posts=[];
        let packet, timer, updating=false, again=false;
        const send=action('Send comment',async()=>{
            const text=message.value.trim();
            if(!text) throw Error('Enter a comment.');
            await api(endpoint,{text,verdict:rating.value});
            if(message.value.trim()===text) message.value=rating.value='';
            await update();
        },'solid');
        const end=action('End review',async()=>{
            if(end.textContent==='End review') {
                end.textContent='End for both people';
                return;
            }
            await api(endpoint,undefined,'DELETE');
            if(active()) list();
        },'danger-text');
        const download=button('Save transcript',()=>{
            const a=el('a');
            a.download='folio-live-review.json';
            a.href=URL.createObjectURL(new Blob([JSON.stringify({packet,posts},null,2)],{type:'application/json'}));
            a.click();
            setTimeout(()=>URL.revokeObjectURL(a.href),1500);
        },'quiet','download');
        host.append(status,access,excerpt,log,rating,message,bar(button('All reviews',list,'quiet'),send),bar(download,end));
        download.disabled=send.disabled=true;
        async function update() {
            if(!active()) return;
            if(updating) {again=true;return;}
            updating=true;
            clearTimeout(timer);
            try {
                const data=await api(endpoint+(packet?'?after='+posts.length:''));
                if(!active()) return;
                if(!packet) {
                    packet=data.excerpt;
                    excerpt.append(el('h3','',packet.question),el('p','',packet.answer));
                    for(const quote of packet.quotes) {
                        const detail=el('details');
                        detail.append(el('summary','','['+quote.number+'] '+quote.file+' · p. '+quote.page),el('blockquote','',quote.text));
                        excerpt.append(detail);
                    }
                    download.disabled=send.disabled=false;
                    if(data.code) {
                        const code=el('input');
                        code.value=data.code;
                        code.readOnly=true;
                        code.setAttribute('aria-label','Invitation code');
                        access.append(code,button('Copy invitation code',()=>copy(data.code),'quiet','copy'));
                    }
                }
                if(data.joined) access.replaceChildren();
                status.textContent=(data.joined?'Reviewer joined · Ends ':'Waiting for reviewer · Code expires ')+
                    new Date(data.expires*1000).toLocaleTimeString();
                for(const row of data.posts) {
                    posts.push(row);
                    const entry=el('div','peer-comment');
                    entry.append(el('strong','',row.author+(row.verdict?' · '+labels[row.verdict]:'')),el('p','',row.text));
                    log.append(entry);
                }
                if(data.posts.length) log.scrollTop=log.scrollHeight;
            } catch(err) {
                if(err.status===404) {
                    host.replaceChildren(el('p','','This review has ended.'),button('All reviews',list,'outline'));
                    return;
                }
                status.textContent='Reconnecting…';
            } finally {updating=false;}
            if(active()) timer=setTimeout(update,again?50:document.hidden?10000:2000);
            again=false;
        }
        update();
    }
    return {billing,list,confirm};
}
