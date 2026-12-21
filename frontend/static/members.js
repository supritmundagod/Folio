export function managePeople({el,button,bar,dialog,api,copy}) {
    const host=el('div','member-tools');
    const form=el('form','member-form');
    const name=el('input');
    name.placeholder='Choose a username';
    name.setAttribute('aria-label','Invite username');
    name.autocomplete='off';
    name.required=true;
    name.maxLength=40;
    const invite=el('button','solid','Create invite');
    invite.type='submit';
    const receipt=el('div','invite-receipt');
    receipt.hidden=true;
    const error=el('small','warn');
    error.setAttribute('role','alert');
    const rows=el('div','member-list');
    form.append(name,invite);
    host.append(el('p','','Each person gets an empty private library. Use separate browser profiles on shared computers.'),form,receipt,error,rows);
    dialog('Manage accounts',host);
    name.focus();
    let serial=0;
    async function list() {
        const token=++serial;
        try {
            const {members}=await api('auth/members');
            if(token!==serial) return;
            rows.replaceChildren();
            for(const item of members) {
                const row=el('div','member-row');
                const status=item.expires?(item.expires*1000<=Date.now()?'Invite expired':'Invited'):
                    item.enabled?'Active':'Access paused';
                const who=el('div');
                who.append(el('strong','',item.username),el('small','',status));
                const action=item.expires?'cancel':item.enabled?'disable':'enable';
                const label={cancel:'Cancel invite',disable:'Pause access',enable:'Resume access'}[action];
                const change=button(label,async()=>{
                    if(action==='disable' && !confirm('Sign out '+item.username+' and pause access? Their library will be kept.')) return;
                    change.disabled=true;
                    error.textContent='';
                    try {
                        await api('auth/members/'+item.id,{action});
                        if(receipt.dataset.invite===item.id) clearCode();
                        await list();
                    } catch(err) {error.textContent=err.message;change.disabled=false;}
                },'quiet');
                row.append(who,change);
                rows.append(row);
            }
            if(!members.length) rows.append(el('small','','No other accounts yet.'));
        } catch(err) {error.textContent=err.message;}
    }
    function clearCode() {
        receipt.replaceChildren();
        receipt.hidden=true;
        invite.disabled=false;
    }
    form.onsubmit=async e=>{
        e.preventDefault();
        if(invite.disabled) return;
        invite.disabled=true;
        error.textContent='';
        try {
            const data=await api('auth/members',{username:name.value.trim()});
            name.value='';
            if(!host.isConnected || !host.closest('dialog[open]')) return;
            const field=el('input');
            field.readOnly=true;
            field.setAttribute('aria-label','Invitation code');
            field.value=data.code;
            field.onclick=()=>field.select();
            receipt.dataset.invite=data.id;
            receipt.hidden=false;
            receipt.append(el('strong','',data.username),el('p','','Share the exact username and this one-time code privately. Choose “Use invitation” on the sign-in page within 24 hours. The code is shown once.'),
                field,bar(button('Copy code',()=>copy(data.code),'outline','copy'),button('Done',clearCode,'quiet')));
            field.focus();
            await list();
        } catch(err) {error.textContent=err.message;invite.disabled=false;}
    };
    host.closest('dialog').addEventListener('close',clearCode,{once:true});
    list();
}
