/* SiteSpring booking admin (shared by admin.html for the Founder and portal.html for business owners/staff).
   It only ever asks the database for what the signed-in user may see: row level security returns just their own
   business(es). Founder (admin role) sees every business. All changes go through server-checked functions.
   No customer notifications are sent from here: contact customers yourself after deciding. */
(function(){'use strict';
var ST=['pending','approved','rescheduled','rejected','cancelled','completed'];
var MSG={SLOT_UNAVAILABLE:'That time is not available (closed, full, or outside booking hours).',INVALID_TRANSITION:'That change is not allowed for the current status.',FORBIDDEN:'You do not have access to do that.',NOT_FOUND:'Appointment not found (or not yours). Refresh the page.',INVALID_NOTES:'Note is too long (500 characters maximum).'};
function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})}
function t12(t){var h=+String(t).slice(0,2),m=String(t).slice(3,5);return(h%12||12)+':'+m+' '+(h<12?'AM':'PM')}
function today(){var d=new Date();return d.getFullYear()+'-'+('0'+(d.getMonth()+1)).slice(-2)+'-'+('0'+d.getDate()).slice(-2)}
function err(e){return MSG[e&&e.message]||('Could not complete: '+((e&&e.message)||'unknown error'))}
/* Pure helpers (also used by the dashboard KPI) */
function kpis(a){var t=today();return{pending:a.filter(function(x){return x.status==='pending'}).length,upcoming:a.filter(function(x){return(x.status==='approved'||x.status==='rescheduled')&&x.appt_date>=t}).length}}
/* Phone layout turns table rows into cards; each cell needs its column name from the header row, or the numbers mean nothing. */
function bkLabelTables(r){r.querySelectorAll('table').forEach(function(t){var hs=[].map.call(t.querySelectorAll('th'),function(h){return h.textContent.trim()});[].forEach.call(t.querySelectorAll('tr'),function(tr){if(tr.querySelector('th')){tr.classList.add('hd');return}[].forEach.call(tr.children,function(td,i){if(!td.hasAttribute('colspan'))td.setAttribute('data-label',hs[i]||'')})})})}
function bkAutoLabel(r){bkLabelTables(r);try{new MutationObserver(function(){bkLabelTables(r)}).observe(r,{childList:true,subtree:true})}catch(e){}}
function mount(root,o){bkAutoLabel(root);
 var sb=o.sb,toast=o.toast||function(){},LIMIT=1000,S={biz:[],mem:{},rows:[],f:'pending',b:'all',ok:null,msg:'',win:60,cut:false};
 function role(id){return S.mem[id]||(o.founder?'founder':'')}
 function canOwn(id){var r=role(id);return r==='owner'||r==='founder'}
 async function load(){
  var b=await sb.from('bk_businesses').select('id,slug,name,timezone,status,booking_enabled,capacity,slot_minutes,lead_minutes,horizon_days').order('name');
  if(b.error){S.ok=false;S.msg=b.error.message;return paint()}
  /* An owner can read EVERY member row of their business (team tab), so keep only MY rows; otherwise a staff row overwrites the owner's. */
  var m=await sb.from('bk_members').select('business_id,user_id,role');S.mem={};(m.data||[]).forEach(function(x){if(o.userId&&x.user_id===o.userId)S.mem[x.business_id]=x.role});
  /* Never load everything: the API silently stops at 1000 rows, which (oldest first) would hide the NEWEST bookings. Load a window of
     recent and future bookings plus every pending request, newest first, with an explicit limit, and say so when it is cut. */
  var q=sb.from('bk_appointments').select('*');
  if(S.win>0){var c=new Date(Date.now()-S.win*864e5),cut=c.getFullYear()+'-'+String(c.getMonth()+1).padStart(2,'0')+'-'+String(c.getDate()).padStart(2,'0');q=q.or('appt_date.gte.'+cut+',status.eq.pending')}
  var a=await q.order('appt_date',{ascending:false}).order('start_time',{ascending:false}).limit(LIMIT);
  if(a.error){S.ok=false;S.msg=a.error.message;return paint()}
  S.biz=b.data;S.rows=a.data;S.cut=a.data.length>=LIMIT;S.ok=true;if(S.b!=='all'&&!S.biz.some(function(x){return x.id===S.b}))S.b='all';if(S.biz.length===1)S.b=S.biz[0].id;
  if(o.onData)o.onData(S.rows);paint()}
 /* Deposit status shown next to the service. The wording is the database's payment status: it never says "paid" unless the server verified the payment with PayPal. */
 function usd(c){return'$'+(Number(c||0)/100).toFixed(2)}
 function payTag(x){var m={awaiting:'awaiting payment',paid:'paid',partially_refunded:'partly refunded',refunded:'refunded',needs_review:'NEEDS REVIEW: a payment arrived that was not recorded as this deposit. Check PayPal.'}[x.payment_status];
  return m?'<br><small class="paytag" data-pay="'+esc(x.payment_status)+'">Deposit '+esc(usd(x.deposit_cents))+': '+esc(m)+'</small>':''}
 async function refund(id){var x=S.rows.filter(function(y){return y.id===id})[0];if(!x)return;
  var api=((window.SITESPRING_PAYMENTS_CONFIG||{}).bookingApiBase||'').replace(/\/$/,'');
  if(!api)return toast('Online refunds are not set up yet. Refund the payment inside PayPal instead.');
  var p=await sb.from('bk_payments').select('id,status,amount_cents,refunded_cents,created_at').eq('appointment_id',id).in('status',['completed','partially_refunded','needs_review']).order('created_at');
  var list=(p.data||[]).filter(function(r){return r.amount_cents-r.refunded_cents>0});
  if(p.error||!list.length)return toast('No payment with money left to refund was found.');
  var pay=list[0],left=pay.amount_cents-pay.refunded_cents;
  var a=prompt('Refund how many dollars to '+x.customer_name+'? Leave empty to refund everything left ('+usd(left)+').'+(list.length>1?' This booking has '+list.length+' payments; this refunds the first ('+pay.status+'). Repeat for the others.':''),'');
  if(a===null)return;a=a.trim();var cents=null;
  if(a){if(!/^\d{1,4}(\.\d{1,2})?$/.test(a))return toast('Enter an amount like 5 or 5.50.');cents=Math.round(parseFloat(a)*100);if(cents<1||cents>left)return toast('That is more than is left to refund ('+usd(left)+').')}
  if(!confirm('Refund '+usd(cents===null?left:cents)+' to '+x.customer_name+' through PayPal? This cannot be undone here.'))return;
  var ses=await sb.auth.getSession(),jwt=ses&&ses.data&&ses.data.session&&ses.data.session.access_token;if(!jwt)return toast('Please sign in again.');
  var RM={FORBIDDEN:'You do not have access to refund this.',REFUND_EXCEEDS:'That is more than is left to refund.',NOT_REFUNDABLE:'This payment cannot be refunded (already fully refunded?).',PAYPAL_REFUSED:'PayPal refused the refund. Check it inside PayPal.',ALREADY_REFUNDED_AT_PAYPAL:'PayPal says it is already fully refunded.',UNAUTHENTICATED:'Please sign in again.',NOT_CONFIGURED:'Online refunds are not set up yet.',LIVE_NOT_APPROVED:'Online refunds are not set up yet.'};
  try{var r=await fetch(api+'/refund',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+jwt},body:JSON.stringify(cents===null?{paymentId:pay.id}:{paymentId:pay.id,amountCents:cents})});
   var b=await r.json().catch(function(){return{}});
   if(!r.ok)return toast(RM[b.error]||'The refund did not go through. Nothing was changed. Check PayPal before trying again.');
   toast('Refunded '+usd(cents===null?left:cents)+' through PayPal')}catch(e){toast('Could not reach the payment service. Check PayPal before trying again.')}
  await load()}
 function name(id){var x=S.biz.filter(function(y){return y.id===id})[0];return x?x.name:''}
 function paint(){
  if(S.ok===null){root.innerHTML='<div class="card">Loading...</div>';return}
  if(!S.ok){root.innerHTML='<h2>Bookings</h2><div class="note">Booking data is not available: either the booking database has not been set up yet or this account has no access. ('+esc(S.msg)+')</div>';return}
  if(!S.biz.length){root.innerHTML='<h2>Bookings</h2><div class="note">This account is not a member of any business yet. Ask SiteSpring to add you.</div>';return}
  var multi=S.biz.length>1,a=S.rows.filter(function(x){return S.b==='all'||x.business_id===S.b}),cnt=function(s){return a.filter(function(x){return x.status===s}).length};
  var rows=a.filter(function(x){return S.f==='all'||x.status===S.f}).sort(function(p,q){return(p.appt_date+p.start_time).localeCompare(q.appt_date+q.start_time)});
  var btn=function(id,s,l,c){return'<button class="g'+(c?' d':'')+'" data-bk="set" data-id="'+esc(id)+'" data-s="'+s+'">'+l+'</button>'};
  var h='<div class="top"><h2>Bookings'+(S.b!=='all'?' &middot; '+esc(name(S.b)):'')+'</h2>'+(multi?'<label>Business<select data-bk="biz"><option value="all">All businesses ('+S.biz.length+')</option>'+S.biz.map(function(x){return'<option value="'+esc(x.id)+'"'+(S.b===x.id?' selected':'')+'>'+esc(x.name)+'</option>'}).join('')+'</select></label>':'')+'</div>';
  h+='<div class="note">Statuses: pending (waiting for you), approved, rescheduled (you moved it), rejected, cancelled, completed. Customers are NOT notified automatically: contact them by phone or email after you decide. Times are local to each business.</div>';
  if(S.b!=='all'){var b=S.biz.filter(function(x){return x.id===S.b})[0];
   h+='<div class="card"><b>'+esc(b.name)+'</b> &middot; online booking is <b>'+(b.status!=='active'?'PAUSED by SiteSpring':b.booking_enabled?'ON':'OFF')+'</b> &middot; '+esc(b.capacity)+' at a time &middot; '+esc(b.timezone)+' &middot; your role: '+esc(role(b.id)||'?')+
    (canOwn(b.id)&&b.status==='active'?' <button class="g" data-bk="toggle" data-id="'+esc(b.id)+'">'+(b.booking_enabled?'Turn online booking OFF':'Turn online booking ON')+'</button>':'')+'</div>'}
  h+='<div class="card"><label>Show bookings from <select data-bk="win">'+[[30,'the last 30 days onward'],[60,'the last 60 days onward'],[365,'the last year onward'],[0,'all time (can be slow)']].map(function(w){return'<option value="'+w[0]+'"'+(S.win===w[0]?' selected':'')+'>'+w[1]+'</option>'}).join('')+'</select></label> <span class="mu">Waiting requests are always shown.</span></div>'+(S.cut?'<div class="note">Only the newest '+LIMIT+' bookings are shown. Choose a shorter period to see them all.</div>':'');
  h+='<div class="card">'+['all'].concat(ST).map(function(s){return'<button class="g'+(S.f===s?' on':'')+'" data-bk="filter" data-s="'+s+'">'+s+' ('+(s==='all'?a.length:cnt(s))+')</button>'}).join(' ')+'</div>';
  h+='<div class="card wrap"><table><tr class="hd"><th>ref</th>'+(multi?'<th>business</th>':'')+'<th>when</th><th>service</th><th>customer</th><th>status</th><th>notes</th><th></th></tr>';
  h+=rows.length?rows.map(function(x){var open=x.status==='pending'||x.status==='approved'||x.status==='rescheduled',live=x.status==='approved'||x.status==='rescheduled';
   return'<tr><td>'+esc(x.ref_code)+'</td>'+(multi?'<td>'+esc(name(x.business_id))+'</td>':'')+'<td>'+esc(x.appt_date)+' '+esc(t12(x.start_time))+(x.orig_date?'<br><small>moved from '+esc(x.orig_date)+' '+esc(t12(x.orig_time))+'</small>':'')+'</td><td>'+esc(x.service_name)+'<br><small>'+esc(x.price_text)+' &middot; '+esc(x.duration_min)+' min</small>'+payTag(x)+'</td><td>'+esc(x.customer_name)+'<br><small>'+esc(x.customer_phone)+'<br>'+esc(x.customer_email)+'</small></td><td><span class="tag">'+esc(x.status)+'</span>'+(x.status_changed_by&&x.status!=='pending'?'<br><small>changed by '+(x.status_changed_by===o.userId?'you':'another account')+'</small>':'')+'</td><td>'+esc(x.notes||'')+(x.admin_note?'<br><small>Note: '+esc(x.admin_note)+'</small>':'')+'</td><td><div class="acts">'+
    (x.status==='pending'?btn(x.id,'approved','Approve')+btn(x.id,'rejected','Reject',1):'')+(open?'<button class="g" data-bk="res" data-id="'+esc(x.id)+'">Reschedule</button>':'')+(live?btn(x.id,'completed','Complete')+btn(x.id,'cancelled','Cancel',1):'')+(x.status==='pending'?btn(x.id,'cancelled','Cancel',1):'')+(canOwn(x.business_id)&&['paid','partially_refunded','needs_review'].indexOf(x.payment_status)>=0?'<button class="g d" data-bk="refund" data-id="'+esc(x.id)+'">Refund deposit</button>':'')+'</div></td></tr>'}).join('')
   :'<tr><td colspan="'+(multi?8:7)+'" class="mu">No '+(S.f==='all'?'':esc(S.f)+' ')+'requests.</td></tr>';
  root.innerHTML=h+'</table></div>'}
 async function setStatus(id,st){var x=S.rows.filter(function(y){return y.id===id})[0];if(!x)return;
  var msg={approved:'Approve',rejected:'Reject',cancelled:'Cancel',completed:'Mark completed'}[st];if(!msg)return;
  if(!confirm(msg+' the request from '+x.customer_name+' ('+x.service_name+', '+x.appt_date+' '+t12(x.start_time)+')? The customer is not notified automatically.'))return;
  var note=null;if(st==='rejected'||st==='cancelled')note=prompt('Optional note for your records (not sent to the customer):','');
  var r=await sb.rpc('bk_admin_set_status',{p_id:id,p_status:st,p_note:note&&note.trim()?note.trim():null});
  if(r.error)return toast(err(r.error));toast('Status updated: '+st);await load()}
 function resched(id){var x=S.rows.filter(function(y){return y.id===id})[0];if(!x)return;var bz=S.biz.filter(function(y){return y.id===x.business_id})[0];
  var d=o.dialog||(function(){var e=document.getElementById('bk-dlg');if(!e){e=document.createElement('dialog');e.id='bk-dlg';document.body.appendChild(e)}return e})();
  d.innerHTML='<form id="bk-f"><h3>Reschedule '+esc(x.ref_code)+'</h3><div class="note">'+esc(x.customer_name)+' &middot; '+esc(x.service_name)+' ('+esc(x.duration_min)+' min)<br>Currently '+esc(x.appt_date)+' '+esc(t12(x.start_time))+'. The customer is not notified automatically.</div><label>New date<input type="date" name="d" min="'+today()+'" required></label><label>Available time<select name="t" required><option value="">Choose a date first</option></select></label><label>Note (optional, for your records)<textarea name="n" rows="2" maxlength="500"></textarea></label><button>Move appointment</button> <button type="button" class="g" data-bk="close">Cancel</button></form>';
  var F=d.querySelector('#bk-f'),tok=0;
  F.d.onchange=async function(){var me=++tok;F.t.innerHTML='<option value="">Checking...</option>';var r=await sb.rpc('bk_available_slots',{p_business:bz.slug,p_date:F.d.value,p_service:x.service_name,p_exclude:id});if(me!==tok)return;
   if(r.error||!Array.isArray(r.data)){F.t.innerHTML='<option value="">Could not load times</option>';return}
   F.t.innerHTML=r.data.length?'<option value="">Choose a time</option>'+r.data.map(function(t){return'<option value="'+esc(t)+'">'+esc(t12(t))+'</option>'}).join(''):'<option value="">No open times that day</option>'};
  F.onsubmit=async function(ev){ev.preventDefault();if(!F.d.value||!F.t.value)return toast('Choose a date and an available time.');
   var r=await sb.rpc('bk_admin_reschedule',{p_id:id,p_date:F.d.value,p_time:F.t.value,p_note:F.n.value.trim()||null});
   if(r.error)return toast(err(r.error));d.close();toast('Appointment rescheduled');await load()};
  d.querySelector('[data-bk=close]').onclick=function(){d.close()};d.showModal()}
 async function toggle(id){var b=S.biz.filter(function(y){return y.id===id})[0];if(!b)return;var on=!b.booking_enabled;
  if(!confirm((on?'Turn ON':'Turn OFF')+' online booking for '+b.name+'? '+(on?'Customers will be able to request appointments.':'Customers will see that booking is unavailable and cannot submit requests.')))return;
  var r=await sb.from('bk_businesses').update({booking_enabled:on}).eq('id',id).select('id');
  if(r.error||!r.data||!r.data.length)return toast('Could not change booking setting.');toast('Online booking '+(on?'ON':'OFF'));await load()}
 root.addEventListener('click',function(e){var b=e.target.closest('[data-bk]');if(!b)return;var k=b.dataset.bk;
  if(k==='set')setStatus(b.dataset.id,b.dataset.s);else if(k==='res')resched(b.dataset.id);else if(k==='filter'){S.f=b.dataset.s;paint()}else if(k==='toggle')toggle(b.dataset.id);else if(k==='refund')refund(b.dataset.id)});
 root.addEventListener('change',function(e){if(e.target.dataset&&e.target.dataset.bk==='biz'){S.b=e.target.value;paint()}else if(e.target.dataset&&e.target.dataset.bk==='win'){S.win=+e.target.value;S.ok=null;paint();load()}});
 paint();load();return{reload:load}}
window.BKAdmin={mount:mount,kpis:kpis,t12:t12};
})();
