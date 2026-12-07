/* SiteSpring booking management (portal.html for business owners, admin.html for the Founder).
   Owners manage ONLY their own business: services and prices, opening hours, team, settings, activity, privacy tools, embed code.
   The Founder sees every business and can onboard new ones. Access is enforced by the database (row level security and
   server-checked functions); this page only asks for what the signed-in user may see and shows the database's answer.
   Nothing here sends email or text messages. */
(function(){'use strict';
var DAYS=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
var MSG={FORBIDDEN:'You do not have access to do that.',NOT_FOUND:'Not found (or not yours).',SLUG_TAKEN:'That web name is already used by another business.',INVALID_BUSINESS:'Check the web name (lowercase letters, numbers and dashes) and the business name.',
 INVALID_SERVICES:'One of the services is not valid (name, price and a duration of 15 to 480 minutes are required, and names must be unique).',INVALID_HOURS:'Opening hours are not valid (closing must be after opening).',INVALID_TIMEZONE:'That time zone is not recognised (example: America/New_York).',
 TOO_MANY_INVITES:'There are already 20 unused invitations. Revoke some first.',INVALID_DAYS:'Choose at least 30 days.',INVALID_EMAIL:'Enter a valid email address.',USER_NOT_FOUND:'No account with that email exists yet. Create the account in Supabase first.'};
var ERRCODE={'23505':'That name already exists for this business.','23514':'One of the values is out of range or not allowed.','23503':'This service has appointments, so it cannot be deleted. Turn it off (inactive) instead.','42501':'You do not have access to do that.','22P02':'One of the values is not valid.'};
function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})}
function emsg(e){return(e&&(MSG[e.message]||ERRCODE[e.code]))||('Could not complete: '+((e&&e.message)||'unknown error'))}
function t5(t){return String(t||'').slice(0,5)}
function when(ts){try{return new Date(ts).toLocaleString()}catch(e){return String(ts)}}
var TZS=['America/New_York','America/Chicago','America/Denver','America/Los_Angeles','America/Phoenix','America/Anchorage','Pacific/Honolulu','America/Toronto','Europe/London','Europe/Paris','Australia/Sydney'];
var ACTION={'service.created':'Added a service','service.updated':'Changed a service','service.deleted':'Deleted a service','hours.created':'Set opening hours','hours.updated':'Changed opening hours','hours.deleted':'Closed a weekday',
 'business.updated':'Changed settings','business.created':'Business created','member.added':'Team member added','member.removed':'Team member removed','member.changed':'Team member changed','appointment.requested':'Customer requested an appointment',
 'appointment.approved':'Appointment approved','appointment.rejected':'Appointment rejected','appointment.cancelled':'Appointment cancelled','appointment.completed':'Appointment completed','appointment.rescheduled':'Appointment rescheduled',
 'privacy.erase_customer':'Erased a customer’s personal data','privacy.anonymize_old':'Erased personal data from old appointments'};
function detail(d){if(!d)return'';var o=[];Object.keys(d).forEach(function(k){var v=d[k];if(v&&typeof v==='object'&&'to' in v)o.push(k+': '+(v.from==null?'(none)':v.from)+' → '+(v.to==null?'(none)':v.to));else if(v!=null&&typeof v!=='object'&&k!=='user_id')o.push(k+': '+v)});return o.slice(0,6).join(' · ')}

/* Phone layout turns table rows into cards; each cell needs its column name from the header row, or the numbers mean nothing. */
function bkLabelTables(r){r.querySelectorAll('table').forEach(function(t){var hs=[].map.call(t.querySelectorAll('th'),function(h){return h.textContent.trim()});[].forEach.call(t.querySelectorAll('tr'),function(tr){if(tr.querySelector('th')){tr.classList.add('hd');return}[].forEach.call(tr.children,function(td,i){if(!td.hasAttribute('colspan'))td.setAttribute('data-label',hs[i]||'')})})})}
function bkAutoLabel(r){bkLabelTables(r);try{new MutationObserver(function(){bkLabelTables(r)}).observe(r,{childList:true,subtree:true})}catch(e){}}
function mount(root,o){bkAutoLabel(root);
 var sb=o.sb,toast=o.toast||function(){},S={biz:[],mem:{},sel:null,tab:'services',data:{},ok:null,msg:'',invite:null,emails:{},view:o.founder?'overview':'business',ov:[]};
 function me(){return o.userId}
 function role(id){return S.mem[id]||(o.founder?'founder':'')}
 function isOwner(id){var r=role(id);return r==='owner'||r==='founder'}
 function cur(){return S.biz.filter(function(b){return b.id===S.sel})[0]}
 async function loadBiz(){
  var b=await sb.from('bk_businesses').select('*').order('name');
  if(b.error){S.ok=false;S.msg=b.error.message;return paint()}
  var m=await sb.from('bk_members').select('business_id,user_id,role,label');S.mem={};S.members=m.data||[];S.members.forEach(function(x){if(x.user_id===me())S.mem[x.business_id]=x.role});
  S.biz=b.data||[];S.ok=true;if(!S.sel||!cur())S.sel=S.biz.length?S.biz[0].id:null;
  if(o.founder){var ov=await sb.rpc('bk_admin_overview');S.ov=Array.isArray(ov.data)?ov.data:[];S.ovErr=ov.error?emsg(ov.error):''}
  if(o.founder&&S.view==='overview')return paint();await loadTab()}
 async function loadTab(){
  var id=S.sel,t=S.tab,d=S.data;if(!id){return paint()}
  if(!isOwner(id)){return paint()}
  if(t==='services'){var r=await sb.from('bk_services').select('*').eq('business_id',id).order('sort_order');d.services=r.data||[]}
  else if(t==='hours'){var r2=await sb.from('bk_hours').select('*').eq('business_id',id);d.hours=r2.data||[]}
  else if(t==='team'){var m=await sb.from('bk_members').select('business_id,user_id,role,label').eq('business_id',id);d.members=m.data||[];
   var iv=await sb.from('bk_invites').select('id,business_id,role,label,created_at,expires_at,used_at').eq('business_id',id).order('created_at');d.invites=(iv.data||[]).filter(function(x){return!x.used_at});
   S.emails={};if(o.founder){var l=await sb.rpc('bk_list_members',{p_business:id});(l.data||[]).forEach(function(x){S.emails[x.user_id]=x.email})}}
  else if(t==='activity'){var a=await sb.from('bk_audit_log').select('*').eq('business_id',id).order('created_at',{ascending:false}).limit(100);d.audit=a.data||[];
   var q=await sb.from('bk_outbox').select('id,kind,to_email,subject,created_at,sent_at,last_error,attempts').eq('business_id',id).order('created_at',{ascending:false}).limit(50);d.outbox=q.data||[]}
  paint()}
 function tabs(){var T=[['services','Services & prices'],['hours','Opening hours'],['team','Team'],['settings','Settings'],['activity','Activity'],['privacy','Privacy tools'],['embed','Website embed']];
  return'<div class="card">'+T.map(function(t){return'<button class="g'+(S.tab===t[0]?' on':'')+'" data-m="tab" data-t="'+t[0]+'">'+t[1]+'</button>'}).join(' ')+'</div>'}
 function vOverview(){
  var h='<div class="top"><h2>All businesses</h2><span><button data-m="refresh" class="g">Refresh</button> <button data-m="new">+ New business</button></span></div>';
  if(S.ovErr)h+='<div class="note">Could not load the overview ('+esc(S.ovErr)+'). Showing the list only.</div>';
  if(!S.biz.length)return h+'<div class="note">No businesses yet. Use "New business" to onboard the first client.</div>';
  var tot=S.ov.reduce(function(a,x){a.p+=+x.pending||0;a.u+=+x.upcoming||0;a.g+=(x.setup_gaps||[]).length?1:0;return a},{p:0,u:0,g:0});
  h+='<div class="card"><b>'+S.ov.length+'</b> businesses &middot; <b>'+tot.p+'</b> requests waiting &middot; <b>'+tot.u+'</b> upcoming appointments &middot; <b>'+tot.g+'</b> need setup attention</div>';
  h+='<div class="card wrap"><table><tr class="hd"><th>business</th><th>status</th><th>waiting</th><th>upcoming</th><th>services</th><th>team</th><th>last request</th><th>setup</th><th></th></tr>'
   +S.ov.map(function(x){var g=(x.setup_gaps||[]);return'<tr><td><b>'+esc(x.name)+'</b><div class="mu">'+esc(x.slug)+'</div></td><td>'+(x.status==='active'?(x.booking_enabled?'<span class="tag">live</span>':'<span class="tag">booking off</span>'):'<span class="tag">paused</span>')+'</td><td>'+esc(x.pending)+'</td><td>'+esc(x.upcoming)+'</td><td>'+esc(x.services)+'</td><td>'+esc(x.owners)+' owner, '+esc(x.staff)+' staff</td><td>'+(x.last_request_at?esc(when(x.last_request_at)):'never')+'</td><td>'+(g.length?'<span class="m-warn">'+esc(g.join(', '))+'</span>':'ready')+'</td><td><button class="g" data-m="open" data-id="'+esc(x.id)+'">Manage</button></td></tr>'}).join('')+'</table></div>';
  return h}
 function paint(){
  if(o.founder&&S.view==='overview'&&S.ok){root.innerHTML=vOverview();return}
  if(S.ok===null){root.innerHTML='<div class="card">Loading...</div>';return}
  if(!S.ok){root.innerHTML='<h2>Manage business</h2><div class="note">Not available yet: the booking database has not been set up, or this account has no access. ('+esc(S.msg)+')</div>';return}
  var h='<div class="top"><h2>Manage business</h2><span>'+(S.biz.length>1||o.founder?'<label class="m-inl">Business <select data-m="biz">'+S.biz.map(function(b){return'<option value="'+esc(b.id)+'"'+(b.id===S.sel?' selected':'')+'>'+esc(b.name)+'</option>'}).join('')+'</select></label> ':'')+(o.founder?'<button class="g" data-m="ov">All businesses</button> <button data-m="new">+ New business</button>':'')+'</span></div>';
  if(!S.biz.length){root.innerHTML=h+'<div class="note">'+(o.founder?'No businesses yet. Use "New business" to onboard the first client.':'This account is not a member of any business yet. If you were given an invitation code, enter it below.')+'</div>'+claimBox();return}
  var b=cur();
  if(!isOwner(b.id)){root.innerHTML=h+'<div class="note">You are a staff member of '+esc(b.name)+'. Only owners can change services, hours, team and settings. Use the Bookings tab to handle appointments.</div>'+claimBox();return}
  h+=tabs()+'<div id="m-body">'+body(b)+'</div>'+claimBox();root.innerHTML=h}
 function claimBox(){if(o.founder)return'';return'<div class="card"><b>Have an invitation code?</b> <form class="m-fx" data-m="claim"><input name="code" placeholder="XXXXX-XXXXX-XXXXX-XXXXX" autocomplete="off" required><button>Join</button></form></div>'}
 function body(b){var t=S.tab;return t==='services'?vServices(b):t==='hours'?vHours(b):t==='team'?vTeam(b):t==='settings'?vSettings(b):t==='activity'?vActivity(b):t==='privacy'?vPrivacy(b):vEmbed(b)}

 /* ---- services ---- */
 function vServices(b){var rows=(S.data.services||[]);
  return'<div class="note">Prices are shown to customers exactly as typed (for example "$65" or "$85+"). Turning a service off hides it from booking but keeps past appointments intact. Changes apply to NEW requests only.</div>'
  +'<div class="card wrap"><table><tr class="hd"><th>order</th><th>category</th><th>name</th><th>price</th><th>minutes</th><th>on</th><th></th></tr>'
  +rows.map(function(s){return'<tr data-sid="'+esc(s.id)+'"><td><input class="m-w64" name="sort_order" type="number" value="'+esc(s.sort_order)+'"></td><td><input name="category" value="'+esc(s.category)+'" maxlength="60"></td><td><input name="name" value="'+esc(s.name)+'" maxlength="120"></td><td><input class="m-w90" name="price_text" value="'+esc(s.price_text)+'" maxlength="40"></td><td><input class="m-w80" name="duration_min" type="number" min="15" max="480" step="5" value="'+esc(s.duration_min)+'"></td><td><input class="m-auto" name="is_active" type="checkbox"'+(s.is_active?' checked':'')+'></td><td class="acts"><button class="g" data-m="svc-save" data-id="'+esc(s.id)+'">Save</button><button class="g d" data-m="svc-del" data-id="'+esc(s.id)+'">Delete</button></td></tr>'}).join('')
  +'<tr data-new="1"><td><input class="m-w64" name="sort_order" type="number" value="'+(rows.length+1)+'"></td><td><input name="category" placeholder="Category" maxlength="60"></td><td><input name="name" placeholder="New service name" maxlength="120"></td><td><input class="m-w90" name="price_text" placeholder="$0" maxlength="40"></td><td><input class="m-w80" name="duration_min" type="number" min="15" max="480" step="5" value="30"></td><td><input class="m-auto" name="is_active" type="checkbox" checked></td><td><button data-m="svc-add">Add service</button></td></tr></table></div>'}
 function rowVals(tr){var v={};['sort_order','category','name','price_text','duration_min'].forEach(function(k){v[k]=tr.querySelector('[name='+k+']').value.trim()});v.is_active=tr.querySelector('[name=is_active]').checked;
  v.sort_order=parseInt(v.sort_order,10)||0;v.duration_min=parseInt(v.duration_min,10);return v}
 function svcOk(v){if(!v.category||!v.name||!v.price_text)return'Category, name and price are required.';if(!(v.duration_min>=15&&v.duration_min<=480))return'Duration must be 15 to 480 minutes.';return''}
 async function svcAdd(tr){var v=rowVals(tr),e=svcOk(v);if(e)return toast(e);v.business_id=S.sel;var r=await sb.from('bk_services').insert(v).select('id');if(r.error)return toast(emsg(r.error));toast('Service added');await loadTab()}
 async function svcSave(tr,id){var v=rowVals(tr),e=svcOk(v);if(e)return toast(e);var r=await sb.from('bk_services').update(v).eq('id',id).eq('business_id',S.sel).select('id');if(r.error||!r.data||!r.data.length)return toast(r.error?emsg(r.error):'Could not save (no access).');toast('Saved');await loadTab()}
 async function svcDel(id){var s=(S.data.services||[]).filter(function(x){return x.id===id})[0];if(!s||!confirm('Delete "'+s.name+'"? This cannot be undone. If it has appointments it cannot be deleted; turn it off instead.'))return;
  var r=await sb.from('bk_services').delete().eq('id',id).eq('business_id',S.sel).select('id');if(r.error)return toast(emsg(r.error));if(!r.data||!r.data.length)return toast('Could not delete (no access).');toast('Deleted');await loadTab()}

 /* ---- hours ---- */
 function vHours(b){var by={};(S.data.hours||[]).forEach(function(h){by[h.dow]=h});
  return'<div class="note">Times are local to the business ('+esc(b.timezone)+'). Customers can only request times that fit inside these hours. Untick a day to close it.</div><form data-m="hours-save" class="card"><table class="m-hrs">'
  +[1,2,3,4,5,6,0].map(function(d){var h=by[d];return'<tr><td class="m-w140"><label class="m-lab"><input class="m-auto" type="checkbox" name="open'+d+'"'+(h?' checked':'')+'> '+DAYS[d]+'</label></td><td><input class="m-w130" type="time" name="o'+d+'" value="'+(h?t5(h.open_time):'09:00')+'"> to <input class="m-w130" type="time" name="c'+d+'" value="'+(h?t5(h.close_time):'17:00')+'"></td></tr>'}).join('')
  +'</table><button>Save hours</button></form>'}
 async function hoursSave(f){var up=[],del=[];for(var d=0;d<7;d++){if(f.elements['open'+d].checked){var o1=f.elements['o'+d].value,c1=f.elements['c'+d].value;if(!o1||!c1||c1<=o1)return toast(DAYS[d]+': closing must be after opening.');up.push({business_id:S.sel,dow:d,open_time:o1,close_time:c1})}else del.push(d)}
  var r=await sb.from('bk_hours').upsert(up,{onConflict:'business_id,dow'});if(r.error)return toast(emsg(r.error));
  if(del.length){var x=await sb.from('bk_hours').delete().eq('business_id',S.sel).in('dow',del);if(x.error)return toast(emsg(x.error))}
  toast('Hours saved');await loadTab()}

 /* ---- team ---- */
 function vTeam(b){var ms=S.data.members||[],iv=S.data.invites||[];
  var h='<div class="note">Staff can handle appointments but cannot change services, hours or settings. To add someone, create an invitation code and give it to them. They sign in to this portal with their own account and enter the code. Codes work once and expire.</div>'
  +'<div class="card wrap"><table><tr class="hd"><th>who</th><th>role</th><th></th></tr>'+ms.map(function(m){var self=m.user_id===me(),canRm=!self&&(o.founder||m.role==='staff');
   return'<tr><td>'+esc(S.emails[m.user_id]||m.label||'Team member')+(self?' <span class="tag">you</span>':'')+'</td><td>'+esc(m.role)+'</td><td>'+(canRm?'<button class="g d" data-m="rm" data-u="'+esc(m.user_id)+'" data-r="'+esc(m.role)+'">Remove</button>':'')+'</td></tr>'}).join('')+'</table></div>'
  +'<form data-m="invite" class="card"><b>Invite someone</b><div class="m-fx"><input class="m-f2" name="label" placeholder="Name or note (for example Front desk)" maxlength="60">'+(o.founder?'<select class="m-f1" name="role"><option value="staff">Staff</option><option value="owner">Owner</option></select>':'<input type="hidden" name="role" value="staff">')+'<button>Create invitation code</button></div></form>';
  if(S.invite)h+='<div class="card m-okb"><b>Invitation code (shown once):</b> <code class="m-big" id="m-code">'+esc(S.invite.code)+'</code> <button class="g" data-m="copy">Copy</button><div class="mu">Role: '+esc(S.invite.role)+'. Expires '+esc(when(S.invite.expires_at))+'. Send it privately to the person. It cannot be shown again.</div></div>';
  if(iv.length)h+='<div class="card wrap"><b>Unused invitations</b><table><tr class="hd"><th>for</th><th>role</th><th>expires</th><th></th></tr>'+iv.map(function(i){return'<tr><td>'+esc(i.label||'')+'</td><td>'+esc(i.role)+'</td><td>'+esc(when(i.expires_at))+'</td><td><button class="g d" data-m="revoke" data-id="'+esc(i.id)+'">Revoke</button></td></tr>'}).join('')+'</table></div>';
  if(o.founder)h+='<form data-m="addm" class="card"><b>Founder: add an existing account by email</b><div class="mu">The account must already exist in Supabase Authentication.</div><div class="m-fx"><input class="m-f2" name="email" type="email" placeholder="person@example.com" required><select class="m-f1" name="role"><option value="owner">Owner</option><option value="staff">Staff</option></select><button>Add</button></div></form>';
  return h}
 async function invite(f){var r=await sb.rpc('bk_create_invite',{p_business:S.sel,p_role:f.elements.role.value,p_label:f.elements.label.value.trim()||null});if(r.error)return toast(emsg(r.error));S.invite=r.data;await loadTab()}
 async function removeM(u,rl){var self=false;if(!confirm('Remove this '+rl+' from the business? They lose access immediately.'))return;
  var r=o.founder?await sb.rpc('bk_remove_member',{p_business:S.sel,p_user:u}):await sb.rpc('bk_remove_staff',{p_business:S.sel,p_user:u});if(r.error)return toast(emsg(r.error));toast('Removed');await loadTab()}
 async function revoke(id){var r=await sb.from('bk_invites').delete().eq('id',id).select('id');if(r.error)return toast(emsg(r.error));toast('Invitation revoked');await loadTab()}
 async function addM(f){var r=await sb.rpc('bk_add_member',{p_business:S.sel,p_email:f.elements.email.value.trim(),p_role:f.elements.role.value});if(r.error)return toast(emsg(r.error));toast('Added');await loadTab()}
 async function claim(f){var r=await sb.rpc('bk_claim_invite',{p_code:f.elements.code.value.trim(),p_label:null});
  if(r.error)return toast(emsg(r.error));var x=r.data||{};if(!x.ok)return toast(x.error==='RATE_LIMITED'?'Too many attempts. Try again in an hour.':'That code is not valid, has expired, or was already used.');toast('Joined '+(x.business||'the business'));S.ok=null;paint();await loadBiz()}

 /* ---- settings ---- */
 function vSettings(b){var n=function(k,l,min,max,help){return'<label>'+l+'<input name="'+k+'" type="number" min="'+min+'" max="'+max+'" value="'+esc(b[k])+'">'+(help?'<span class="mu">'+help+'</span>':'')+'</label>'};
  var warn=b.require_consent&&!b.privacy_url?'<div class="note">Customers are asked to agree to a privacy notice, but no privacy notice link is set yet. Until you add one below, the public booking form shows as closed, so no real bookings can come in.</div>':'';
  return warn+'<form data-m="settings" class="card"><div class="m-grid">'
  +'<label>Business name<input name="name" value="'+esc(b.name)+'" maxlength="120" required></label>'
  +'<label>Time zone<input name="timezone" list="m-tz" value="'+esc(b.timezone)+'" required><datalist id="m-tz">'+TZS.map(function(z){return'<option value="'+z+'">'}).join('')+'</datalist></label>'
  +'<label>Web name (fixed)<input value="'+esc(b.slug)+'" disabled></label>'
  +(o.founder?'<label>Status (Founder only)<select name="status"><option value="active"'+(b.status==='active'?' selected':'')+'>Active</option><option value="paused"'+(b.status==='paused'?' selected':'')+'>Paused (booking closed)</option></select></label>':'<label>Status<input value="'+esc(b.status)+'" disabled></label>')
  +n('capacity','Appointments at the same time',1,50,'How many customers you can serve at once.')+'<label>Slot spacing<select name="slot_minutes">'+[15,30,60].map(function(v){return'<option'+(b.slot_minutes===v?' selected':'')+'>'+v+'</option>'}).join('')+'</select><span class="mu">Minutes between start times.</span></label>'
  +n('lead_minutes','Minimum notice (minutes)',0,10080,'Customers cannot book sooner than this.')+n('horizon_days','Book up to (days ahead)',1,365)
  +n('max_pending_per_email','Pending requests per email',1,20,'Stops one person flooding you.')+n('max_pending_total','Pending requests in total',1,1000,'New requests pause when this many wait for you.')
  +n('max_requests_per_hour','Requests per hour (all visitors)',1,1000,'Spam brake for the whole business.')+n('max_requests_per_ip_hour','Requests per hour per visitor',1,100)
  +'<label><input class="m-auto" type="checkbox" name="booking_enabled"'+(b.booking_enabled?' checked':'')+'> Online booking is ON</label>'
  +'<label><input class="m-auto" type="checkbox" name="require_consent"'+(b.require_consent?' checked':'')+'> Ask customers to agree to the privacy notice</label>'
  +'<label>Privacy notice link (https)<input name="privacy_url" type="url" value="'+esc(b.privacy_url||'')+'" placeholder="https://your-site.com/privacy" maxlength="300"></label><label>Terms link (https, optional)<input name="terms_url" type="url" value="'+esc(b.terms_url||'')+'" maxlength="300"></label>'
  +'<label>Notice version<input name="notice_version" value="'+esc(b.notice_version)+'" maxlength="20"><span class="mu">Change it when you change the privacy notice. It is stored with each request.</span></label>'
  +'<label><input class="m-auto" type="checkbox" name="notifications_enabled"'+(b.notifications_enabled?' checked':'')+'> Queue email notifications</label><label>Your notification email<input name="notify_email" type="email" value="'+esc(b.notify_email||'')+'" maxlength="200"><span class="mu">New-request alerts go here.</span></label></div>'
  +'<div class="mu m-mb">Email notifications are only QUEUED here. They are sent only after SiteSpring connects an email service (see the notifications guide). Until then customers receive nothing, and the booking confirmation page says so.</div><button>Save settings</button></form>'}
 async function settingsSave(f){var b=cur(),E=f.elements,v={name:E.name.value.trim(),timezone:E.timezone.value.trim(),slot_minutes:parseInt(E.slot_minutes.value,10),booking_enabled:E.booking_enabled.checked,require_consent:E.require_consent.checked,
   privacy_url:E.privacy_url.value.trim()||null,terms_url:E.terms_url.value.trim()||null,notice_version:E.notice_version.value.trim()||'1',notifications_enabled:E.notifications_enabled.checked,notify_email:E.notify_email.value.trim()||null};
  ['capacity','lead_minutes','horizon_days','max_pending_per_email','max_pending_total','max_requests_per_hour','max_requests_per_ip_hour'].forEach(function(k){v[k]=parseInt(E[k].value,10)});
  if(v.name.length<2)return toast('Enter the business name.');for(var k in v){if(typeof v[k]==='number'&&isNaN(v[k]))return toast('Check the numbers: '+k.replace(/_/g,' '))}
  if(v.privacy_url&&!/^https:\/\//.test(v.privacy_url)||v.terms_url&&!/^https:\/\//.test(v.terms_url))return toast('Links must start with https://');
  if(v.notifications_enabled&&!v.notify_email&&!confirm('Customer emails will be queued, but you have not set your own notification email, so you will not be alerted to new requests. Continue?'))return;
  if(o.founder)v.status=E.status.value;
  var r=await sb.from('bk_businesses').update(v).eq('id',b.id).select('id');if(r.error||!r.data||!r.data.length)return toast(r.error?emsg(r.error):'Could not save (no access).');toast('Settings saved');await loadBiz()}

 /* ---- activity + email queue ---- */
 function vActivity(b){var a=S.data.audit||[],q=S.data.outbox||[];
  var h='<div class="note">A permanent record of changes: who changed what, and when. It never contains customer names, emails or phone numbers and cannot be edited.</div><div class="card wrap"><table><tr class="hd"><th>when</th><th>who</th><th>what</th><th>details</th></tr>'
  +(a.length?a.map(function(x){return'<tr><td>'+esc(when(x.created_at))+'</td><td>'+(x.actor===me()?'You':x.actor?'Another account':'Customer / system')+'</td><td>'+esc(ACTION[x.action]||x.action)+'</td><td>'+esc(detail(x.detail))+'</td></tr>'}).join(''):'<tr><td colspan="4" class="mu">Nothing recorded yet.</td></tr>')+'</table></div>';
  h+='<div class="card wrap"><b>Email queue</b> <span class="mu">(latest 50)</span><table><tr class="hd"><th>queued</th><th>to</th><th>subject</th><th>status</th></tr>'
  +(q.length?q.map(function(x){return'<tr><td>'+esc(when(x.created_at))+'</td><td>'+esc(x.to_email)+'</td><td>'+esc(x.subject)+'</td><td>'+(x.sent_at?'handed to email service':x.last_error?'failed ('+esc(x.last_error)+')':'waiting')+'</td></tr>'}).join(''):'<tr><td colspan="4" class="mu">No emails queued. (Emails are queued only when notifications are switched on in Settings.)</td></tr>')+'</table><div class="mu m-mt">"handed to email service" means the email provider accepted the message. SiteSpring cannot confirm it reached the inbox.</div></div>';
  return h}

 /* ---- privacy tools ---- */
 function vPrivacy(b){return'<div class="note">Use these when a customer asks you to delete their information, or to clear out old records. Only FINISHED appointments (completed, cancelled, rejected) are erased: open ones are left alone. The appointment itself stays for your records; the person’s name, email, phone and notes are replaced. This cannot be undone.</div>'
  +'<form data-m="export" class="card"><b>Download one customer’s data (access request)</b><div class="mu m-mb">Everything this business holds about that email address, as a file for you to give to the customer. Nothing is changed.</div><div class="m-fx"><input class="m-f2" name="email" type="email" placeholder="customer@example.com" required><button class="g">Download</button></div></form>'
  +'<form data-m="erase" class="card"><b>Erase one customer’s personal data</b><div class="m-fx"><input class="m-f2" name="email" type="email" placeholder="customer@example.com" required><button class="d">Erase</button></div></form>'
  +'<form data-m="anon" class="card"><b>Erase personal data from old appointments</b><div class="m-fx"><label class="m-m0">Older than (days, at least 30)<input name="days" type="number" min="30" value="365" required></label><button class="d m-end">Erase old data</button></div></form>'}
 async function exportCust(f){var em=f.elements.email.value.trim().toLowerCase();if(!em)return toast('Type the customer’s email address.');
  var r=await sb.from('bk_appointments').select('ref_code,service_name,price_text,duration_min,appt_date,start_time,status,customer_name,customer_email,customer_phone,notes,consent_at,consent_version,created_at').eq('business_id',S.sel).eq('customer_email',em).order('appt_date');
  if(r.error)return toast(emsg(r.error));var rows=r.data||[];if(!rows.length)return toast('No appointments found for that email in this business.');
  var b=cur(),doc={exported_at:new Date().toISOString(),business:b?b.name:'',customer_email:em,appointment_count:rows.length,appointments:rows};
  var blob=new Blob([JSON.stringify(doc,null,2)],{type:'application/json'}),a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='customer-data-'+(b?b.slug:'business')+'-'+doc.exported_at.slice(0,10)+'.json';a.hidden=true;document.body.appendChild(a);a.click();
  setTimeout(function(){URL.revokeObjectURL(a.href);a.remove()},1500);toast('Downloaded '+rows.length+' appointment(s). The file contains personal data: keep it private.')}
 async function erase(f){var em=f.elements.email.value.trim();if(!confirm('Erase the personal data of '+em+' from finished appointments of this business? This cannot be undone.'))return;
  var r=await sb.rpc('bk_erase_customer',{p_business:S.sel,p_email:em});if(r.error)return toast(emsg(r.error));var x=r.data||{};toast('Erased '+(x.erased||0)+' appointment(s)'+(x.skipped_open?'; '+x.skipped_open+' open one(s) left untouched':''));f.reset()}
 async function anon(f){var d=parseInt(f.elements.days.value,10);if(!(d>=30))return toast('Choose at least 30 days.');if(!confirm('Erase personal data from every finished appointment older than '+d+' days? This cannot be undone.'))return;
  var r=await sb.rpc('bk_anonymize_old',{p_business:S.sel,p_days:d});if(r.error)return toast(emsg(r.error));toast('Erased '+((r.data||{}).erased||0)+' appointment(s)')}

 /* ---- embed ---- */
 function base(){try{return location.href.replace(/[^\/]*$/,'')}catch(e){return'https://YOUR-SITE/'}}
 function snippet(b,bs){return'<link rel="stylesheet" href="'+bs+'booking-widget.css">\n<div data-bk-widget="'+b.slug+'"></div>\n<script src="'+bs+'supabase-config.js"><\/script>\n<script src="'+bs+'booking-widget.js"><\/script>'}
 function pageLink(b){var o='';try{o=location.href.replace(/[^\/]*$/,'')}catch(e){}return o+'book.html?b='+b.slug}
 function vEmbed(b){return'<div class="card"><b>Ready-made booking page</b><div class="mu">No website needed: share this link (or a QR code) with customers. It shows only this business.</div><input readonly id="m-plink" value="'+esc(pageLink(b))+'" aria-label="Booking page link"></div>'+'<div class="note">Paste this where the booking form should appear on the client’s website. The form builds itself from this business’s own services and hours. Change the address if the files are hosted somewhere else.</div>'
  +'<div class="card"><label>Where the SiteSpring files are hosted<input id="m-base" value="'+esc(base())+'"></label><pre class="m-pre" id="m-snip">'+esc(snippet(b,base()))+'</pre><button class="g" data-m="copy-snip">Copy</button>'
  +'<div class="mu m-mt">If the website uses a Content-Security-Policy, allow the SiteSpring files in <code>script-src</code> and <code>style-src</code>, and your Supabase project URL in <code>connect-src</code>. The web name for this business is <b>'+esc(b.slug)+'</b>.</div></div>'}

 /* ---- Founder onboarding ---- */
 function newBiz(){var d=o.dialog||(function(){var e=document.getElementById('bkm-dlg');if(!e){e=document.createElement('dialog');e.id='bkm-dlg';document.body.appendChild(e)}return e})();
  d.innerHTML='<form id="bkm-f"><h3>Onboard a new business</h3><label>Business name<input name="name" required maxlength="120"></label><label>Web name (lowercase letters, numbers, dashes; cannot be changed later)<input name="slug" required pattern="[a-z0-9][a-z0-9\\-]{1,38}[a-z0-9]" maxlength="40"></label>'
  +'<label>Time zone<input name="tz" list="m-tz2" value="America/New_York" required><datalist id="m-tz2">'+TZS.map(function(z){return'<option value="'+z+'">'}).join('')+'</datalist></label><label>Appointments at the same time<input name="cap" type="number" min="1" max="50" value="1" required></label>'
  +'<label>Owner notification email (optional)<input name="notify" type="email"></label><label>Services, one per line: Category | Name | Price | Minutes<textarea name="svc" rows="6" placeholder="Hair | Haircut | $30 | 30&#10;Hair | Color | $90+ | 90"></textarea></label>'
  +'<div class="mu">Opening hours start as Monday to Friday 9:00 to 17:00. Change them in the Hours tab afterwards. The business is created with email notifications OFF.</div><div id="bkm-out"></div><button>Create business</button> <button type="button" class="g" data-m="dlg-close">Close</button></form>';
  var F=d.querySelector('#bkm-f');F.querySelector('[data-m=dlg-close]').onclick=function(){d.close()};
  F.onsubmit=async function(ev){ev.preventDefault();var E=F.elements,sv=[],lines=E.svc.value.split('\n').map(function(x){return x.trim()}).filter(Boolean);
   for(var i=0;i<lines.length;i++){var p=lines[i].split('|').map(function(x){return x.trim()});if(p.length!==4||!p[0]||!p[1]||!p[2]||!(parseInt(p[3],10)>=15))return toast('Service line '+(i+1)+' must look like: Category | Name | Price | Minutes (15 or more).');sv.push({category:p[0],name:p[1],price:p[2],duration_min:parseInt(p[3],10)})}
   var r=await sb.rpc('bk_admin_create_business',{p_slug:E.slug.value.trim(),p_name:E.name.value.trim(),p_timezone:E.tz.value.trim(),p_capacity:parseInt(E.cap.value,10),p_services:sv,p_hours:null,p_notify_email:E.notify.value.trim()||null});
   if(r.error)return toast(emsg(r.error));var x=r.data||{};F.querySelector('#bkm-out').innerHTML='<div class="card m-okb"><b>Created.</b> Owner invitation code (shown once, expires in 14 days):<br><code class="m-big">'+esc(x.owner_invite)+'</code><div class="mu">Give it privately to the owner. They create or use their account, sign in to the business portal, and enter this code. No email was sent.</div></div>';
   S.sel=null;await loadBiz()};
  d.showModal()}

 root.addEventListener('click',function(e){var b=e.target.closest('[data-m]');if(!b||b.tagName==='FORM')return;var k=b.dataset.m,tr=b.closest('tr');
  if(k==='tab'){S.tab=b.dataset.t;S.invite=null;loadTab()}else if(k==='svc-add')svcAdd(tr);else if(k==='svc-save')svcSave(tr,b.dataset.id);else if(k==='svc-del')svcDel(b.dataset.id);
  else if(k==='rm')removeM(b.dataset.u,b.dataset.r);else if(k==='revoke')revoke(b.dataset.id);else if(k==='new')newBiz();else if(k==='open'){S.sel=b.dataset.id;S.view='business';S.tab='services';S.invite=null;loadTab()}else if(k==='ov'||k==='refresh'){S.view='overview';loadBiz()}
  else if(k==='copy'){try{navigator.clipboard.writeText(S.invite.code);toast('Copied')}catch(x){toast('Select the code and copy it.')}}
  else if(k==='copy-snip'){try{navigator.clipboard.writeText(document.getElementById('m-snip').textContent);toast('Copied')}catch(x){toast('Select the text and copy it.')}}});
 root.addEventListener('submit',function(e){var f=e.target,k=f.dataset&&f.dataset.m;if(!k)return;e.preventDefault();
  if(k==='hours-save')hoursSave(f);else if(k==='invite')invite(f);else if(k==='addm')addM(f);else if(k==='claim')claim(f);else if(k==='settings')settingsSave(f);else if(k==='erase')erase(f);else if(k==='export')exportCust(f);else if(k==='anon')anon(f)});
 root.addEventListener('change',function(e){var t=e.target;if(t.dataset&&t.dataset.m==='biz'){S.sel=t.value;S.invite=null;loadTab()}
  else if(t.id==='m-base'){var b=cur();var v=t.value.trim();if(/^https?:\/\/\S+\/$/.test(v)||v===''){document.getElementById('m-snip').textContent=snippet(b,v)}else toast('The address must start with https:// and end with /')}});
 paint();loadBiz();return{reload:loadBiz}}
window.BKManage={mount:mount};
})();
