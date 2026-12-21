'use strict';

// Bind page requests to the account that rendered this tab. The server still
// derives the actual workspace exclusively from the authenticated session.
const folioAccount = document.documentElement.dataset.account;
const folioFetch = (url, options={}) => {
    const headers = new Headers(options.headers);
    headers.set('X-Folio-Account',folioAccount);
    return fetch(url,{...options,headers});
};
const accountURL = path => path + '?_account=' + encodeURIComponent(folioAccount);

// Preserve existing owner keys, and isolate member notes, backups and sync state
// in the interface. Browser profiles remain the OS-level privacy boundary.
const folioStore = (() => {
    const prefix=folioAccount==='owner'?'':'member.'+folioAccount+'.';
    const belongs=key=>prefix?key.startsWith(prefix):!key.startsWith('member.');
    return {
        getItem:key=>localStorage.getItem(prefix+key),
        setItem:(key,value)=>{
            localStorage.setItem(prefix+key,value);
            document.dispatchEvent(new CustomEvent('folio-write',{detail:key}));
        },
        removeItem:key=>{
            localStorage.removeItem(prefix+key);
            document.dispatchEvent(new CustomEvent('folio-write',{detail:key}));
        },
        keys:()=>Object.keys(localStorage).filter(belongs).map(key=>key.slice(prefix.length)),
        onChange:fn=>window.addEventListener('storage',({key})=>{
            if(!key || belongs(key)) fn({key:key?.slice(prefix.length)});
        })
    };
})();
