/* SiteSpring business portal: sign in as a business owner or staff member and manage ONLY your own business's bookings.
   Access is enforced by the database (row level security + server-checked functions), not by this page. */
(function(){'use strict';
var $=function(s){return document.querySelector(s)},cfg=window.SITESPRING_SUPABASE_CONFIG||{},sb=null,idle=null,main=$('#main'),out=$('#out');
function toast(m){var t=$('#toast');t.textContent=m;t.style.display='block';clearTimeout(toast.t);toast.t=setTimeout(function(){t.style.display='none'},3500)}
function el(tag,attrs,txt){var e=document.createElement(tag);Object.keys(attrs||{}).forEach(function(k){e.setAttribute(k,attrs[k])});if(txt!=null)e.textContent=txt;return e}
function login(msg){
 out.hidden=true;main.replaceChildren();var c=el('div',{class:'card login'}),f=el('form',{novalidate:''});
 f.appendChild(el('h2',{},'Sign in'));
 if(msg)f.appendChild(el('p',{class:'err',role:'alert'},msg));
 var l1=el('label',{},'Email'),i1=el('input',{type:'email',autocomplete:'username',required:'',id:'em'});l1.appendChild(i1);
 var l2=el('label',{},'Password'),i2=el('input',{type:'password',autocomplete:'current-password',required:'',id:'pw'});l2.appendChild(i2);
 f.appendChild(l1);f.appendChild(l2);f.appendChild(el('button',{type:'submit'},'Sign in'));
 f.appendChild(el('p',{class:'mu'},'Accounts are created by SiteSpring. Forgot your password? Contact SiteSpring.'));
 f.addEventListener('submit',async function(e){e.preventDefault();var r=await sb.auth.signInWithPassword({email:i1.value.trim(),password:i2.value});
  if(r.error)return login('Sign-in failed. Check your email and password.');enter()});
 c.appendChild(f);main.appendChild(c);i1.focus()}
function bump(){clearTimeout(idle);idle=setTimeout(function(){signOut('Signed out after 30 minutes of inactivity.')},1800000)}
async function signOut(m){try{await sb.auth.signOut()}catch(e){}login(m)}
async function enter(){
 out.hidden=false;main.replaceChildren();bump();var g=await sb.auth.getUser(),uid=g&&g.data&&g.data.user&&g.data.user.id;
 var bar=el('div',{class:'card'}),b1=el('button',{class:'g on','data-p':'bookings'},'Bookings'),b2=el('button',{class:'g','data-p':'manage'},'Manage business'),r1=el('div',{id:'bk-root'}),r2=el('div',{id:'bkm-root',hidden:''}),managed=false;
 bar.appendChild(b1);bar.appendChild(b2);main.appendChild(bar);main.appendChild(r1);main.appendChild(r2);
 BKAdmin.mount(r1,{sb:sb,founder:false,toast:toast,userId:uid});
 bar.addEventListener('click',function(e){var b=e.target.closest('button[data-p]');if(!b)return;var m=b.dataset.p==='manage';b1.classList.toggle('on',!m);b2.classList.toggle('on',m);r1.hidden=m;r2.hidden=!m;
  if(m&&!managed){managed=true;BKManage.mount(r2,{sb:sb,founder:false,toast:toast,userId:uid})}})}
out.addEventListener('click',function(){signOut()});
document.addEventListener('click',bump);document.addEventListener('keydown',bump);
(async function(){
 if(!window.supabase)return login('The sign-in library did not load. Check your connection or ad blocker and reload.');
 if(!cfg.url||!cfg.anonKey)return login('This portal is not configured (supabase-config.js).');
 sb=window.supabase.createClient(cfg.url,cfg.anonKey);var s=await sb.auth.getSession();if(s.data.session)enter();else login()})();
})();
