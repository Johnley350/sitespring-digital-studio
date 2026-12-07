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
  if(r.error)return login('Sign-in failed. Check your email and password.');proceed()});
 c.appendChild(f);main.appendChild(c);i1.focus()}
function bump(){clearTimeout(idle);idle=setTimeout(function(){signOut('Signed out after 30 minutes of inactivity.')},1800000)}
async function signOut(m){try{await sb.auth.signOut()}catch(e){}login(m)}
/* Two-factor sign-in (TOTP). Works only when MFA is enabled for the Supabase project and the person has enrolled (Account security). */
async function proceed(){
 var m=sb.auth.mfa;if(!m)return enter();
 try{var a=await m.getAuthenticatorAssuranceLevel();if(a&&a.data&&a.data.nextLevel==='aal2'&&a.data.currentLevel!=='aal2')return challenge()}catch(e){}
 enter()}
async function challenge(msg){
 out.hidden=true;main.replaceChildren();var c=el('div',{class:'card login'}),f=el('form',{novalidate:''});f.appendChild(el('h2',{},'Two-factor code'));
 if(msg)f.appendChild(el('p',{class:'err',role:'alert'},msg));f.appendChild(el('p',{class:'mu'},'Open your authenticator app and enter the 6-digit code for SiteSpring.'));
 var l=el('label',{},'Code'),i=el('input',{inputmode:'numeric',autocomplete:'one-time-code',maxlength:'6',required:'',id:'mfa'});l.appendChild(i);f.appendChild(l);f.appendChild(el('button',{type:'submit'},'Verify'));
 f.addEventListener('submit',async function(e){e.preventDefault();var fl=await sb.auth.mfa.listFactors(),t=fl&&fl.data&&(fl.data.totp||[]).filter(function(x){return x.status==='verified'})[0];
  if(!t)return challenge('No authenticator is set up for this account.');var v=await sb.auth.mfa.challengeAndVerify({factorId:t.id,code:i.value.trim()});
  if(v.error)return challenge('That code was not accepted. Try the newest code.');enter()});
 c.appendChild(f);main.appendChild(c);i.focus()}
async function security(root){
 root.replaceChildren();var m=sb.auth.mfa;root.appendChild(el('h2',{},'Account security'));var card=el('div',{class:'card'});root.appendChild(card);
  /* Change password: owners/staff get their first password from SiteSpring, so they must be able to replace it themselves. */
 var pw=el('form',{class:'card',novalidate:'','data-sec':'pw'});pw.appendChild(el('b',{},'Change your password'));pw.appendChild(el('p',{class:'mu'},'At least 12 characters. Use a password you use nowhere else. SiteSpring staff never need to know it.'));
 var l1=el('label',{},'New password'),p1=el('input',{type:'password',autocomplete:'new-password',minlength:'12',maxlength:'72',required:'',name:'np'});l1.appendChild(p1);pw.appendChild(l1);
 var l2=el('label',{},'Type it again'),p2=el('input',{type:'password',autocomplete:'new-password',minlength:'12',maxlength:'72',required:'',name:'np2'});l2.appendChild(p2);pw.appendChild(l2);pw.appendChild(el('button',{type:'submit'},'Change password'));
 pw.addEventListener('submit',async function(e){e.preventDefault();var a=p1.value,b=p2.value;
  if(a.length<12)return toast('Use at least 12 characters.');if(a.length>72)return toast('Use 72 characters or fewer.');if(a!==b)return toast('The two passwords do not match.');
  var r=await sb.auth.updateUser({password:a});p1.value='';p2.value='';
  if(r&&r.error)return toast('Password was not changed. '+(/same|different/i.test(r.error.message||'')?'Choose a password you have not used before.':'Sign out, sign in again, and retry.'));toast('Password changed.')});
 root.appendChild(pw);
 if(!m){card.appendChild(el('p',{},'Two-factor sign-in is not available in this browser session.'));return}
 var fl=await m.listFactors(),on=fl&&fl.data&&(fl.data.totp||[]).some(function(x){return x.status==='verified'});
 if(on){card.appendChild(el('p',{},'Two-factor sign-in is ON for your account. You will be asked for a code from your authenticator app each time you sign in.'));card.appendChild(el('p',{class:'mu'},'Lost your phone? Contact SiteSpring to reset it.'));return}
 card.appendChild(el('p',{},'Add a second step to your sign-in. You need an authenticator app (for example Google Authenticator, Microsoft Authenticator or 1Password).'));
 var b=el('button',{},'Set up two-factor sign-in');card.appendChild(b);
 b.addEventListener('click',async function(){var r=await m.enroll({factorType:'totp',friendlyName:'SiteSpring portal '+Date.now()});
  if(r.error||!r.data){toast('Could not start setup. Two-factor may not be enabled for this project yet.');return}
  card.replaceChildren();card.appendChild(el('p',{},'1. Scan this picture with your authenticator app, or type the key by hand.'));
  var img=el('img',{alt:'Authenticator QR code',width:'180',height:'180'});img.src=r.data.totp.qr_code;card.appendChild(img);card.appendChild(el('p',{class:'mu'},'Key: '+r.data.totp.secret));
  card.appendChild(el('p',{},'2. Enter the 6-digit code it shows.'));var f=el('form',{novalidate:''}),i=el('input',{inputmode:'numeric',maxlength:'6',required:'',id:'mfa-setup'});f.appendChild(i);f.appendChild(el('button',{type:'submit'},'Turn on'));card.appendChild(f);
  f.addEventListener('submit',async function(e){e.preventDefault();var v=await m.challengeAndVerify({factorId:r.data.id,code:i.value.trim()});if(v.error)return toast('That code was not accepted.');toast('Two-factor sign-in is ON');security(root)})})}
async function enter(){
 out.hidden=false;main.replaceChildren();bump();var g=await sb.auth.getUser(),uid=g&&g.data&&g.data.user&&g.data.user.id;
 var bar=el('div',{class:'card'}),b1=el('button',{class:'g on','data-p':'bookings'},'Bookings'),b2=el('button',{class:'g','data-p':'manage'},'Manage business'),b3=el('button',{class:'g','data-p':'security'},'Account security'),r1=el('div',{id:'bk-root'}),r2=el('div',{id:'bkm-root',hidden:''}),r3=el('div',{id:'sec-root',hidden:''}),managed=false;
 bar.appendChild(b1);bar.appendChild(b2);bar.appendChild(b3);main.appendChild(bar);main.appendChild(r1);main.appendChild(r2);main.appendChild(r3);
 BKAdmin.mount(r1,{sb:sb,founder:false,toast:toast,userId:uid});
 bar.addEventListener('click',function(e){var b=e.target.closest('button[data-p]');if(!b)return;var p=b.dataset.p;b1.classList.toggle('on',p==='bookings');b2.classList.toggle('on',p==='manage');b3.classList.toggle('on',p==='security');r1.hidden=p!=='bookings';r2.hidden=p!=='manage';r3.hidden=p!=='security';
  if(p==='manage'&&!managed){managed=true;BKManage.mount(r2,{sb:sb,founder:false,toast:toast,userId:uid})}if(p==='security')security(r3)})}
out.addEventListener('click',function(){signOut()});
document.addEventListener('click',bump);document.addEventListener('keydown',bump);
(async function(){
 if(!window.supabase)return login('The sign-in library did not load. Check your connection or ad blocker and reload.');
 if(!cfg.url||!cfg.anonKey)return login('This portal is not configured (supabase-config.js).');
 sb=window.supabase.createClient(cfg.url,cfg.anonKey);var s=await sb.auth.getSession();if(s.data.session)proceed();else login()})();
})();
