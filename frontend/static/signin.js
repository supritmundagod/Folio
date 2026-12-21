'use strict';

const form = document.getElementById('signin');
const message = document.getElementById('access-error');
const password = document.getElementById('password');
const verify = document.getElementById('confirm');
const reveal = document.getElementById('show-password');
const submit = form.querySelector('[type=submit]');
document.querySelector('.access-art').append(art.engraving());
submit.append(art.icon('arrow'));
reveal.onclick = () => {
    const show = password.type === 'password';
    password.type = show ? 'text' : 'password';
    if (verify) verify.type = password.type;
    reveal.textContent = show ? 'Hide' : 'Show';
    reveal.setAttribute('aria-pressed',String(show));
};
const toggle=document.getElementById('use-invite');
const code=document.getElementById('invite-code');
if(toggle) toggle.onclick=()=>{
    const joining=form.dataset.mode==='login';
    form.dataset.mode=joining?'join':'login';
    document.getElementById('invitation').hidden=document.getElementById('confirm-fields').hidden=!joining;
    code.required=verify.required=joining;
    password.minLength=joining?15:0;
    password.maxLength=joining?256:1024;
    password.autocomplete=joining?'new-password':'current-password';
    password.value=verify.value=code.value='';
    password.type=verify.type='password';
    reveal.textContent='Show';
    reveal.setAttribute('aria-pressed','false');
    message.textContent='';
    document.getElementById('password-label').textContent=joining?'Create password':'Password';
    document.getElementById('access-intro').textContent=joining?'Enter the username and code from your invitation.':'Sign in to open your library.';
    form.querySelector('h1').replaceChildren(joining?'Join Folio':'Welcome back',form.querySelector('h1 span'));
    submit.replaceChildren(joining?'Create account':'Sign in',art.icon('arrow'));
    toggle.textContent=joining?'Back to sign in':'Use invitation';
    form.elements.username.focus();
};
form.onsubmit = async event => {
    event.preventDefault();
    if (submit.disabled) return;
    message.textContent = '';
    if (verify.required && verify.value !== password.value) {
        message.textContent = 'Passwords do not match.';
        return verify.focus();
    }
    submit.disabled = true;
    if(toggle) toggle.disabled=true;
    try {
        const response = await fetch('/api/auth/'+form.dataset.mode,{
            method:'POST',headers:{'Content-Type':'application/json'},
            body:JSON.stringify({username:form.elements.username.value.trim(),password:password.value,code:code.value.trim()})
        });
        const data = await response.json();
        if (response.ok) {
            form.reset();
            if(typeof BroadcastChannel==='function') new BroadcastChannel('folio-session').postMessage('login');
            location.reload();
            return;
        }
        message.textContent = data.error || 'Could not sign in.';
    } catch {
        message.textContent = 'Could not reach Folio. Check that the local server is running.';
    }
    submit.disabled = false;
    if(toggle) toggle.disabled=false;
};
window.addEventListener('pageshow',event=>{ if (event.persisted) location.reload(); });
