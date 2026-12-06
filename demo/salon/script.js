(function(){'use strict';
var $=function(s,r){return(r||document).querySelector(s)},$$=function(s,r){return Array.prototype.slice.call((r||document).querySelectorAll(s))};
document.documentElement.classList.add('js');
/* mobile menu */
var mb=$('.menu-btn'),menu=$('#menu');
mb.addEventListener('click',function(){var o=menu.classList.toggle('open');mb.setAttribute('aria-expanded',o)});
$$('#menu a').forEach(function(a){a.addEventListener('click',function(){menu.classList.remove('open');mb.setAttribute('aria-expanded','false')})});
document.addEventListener('keydown',function(e){if(e.key==='Escape'&&menu.classList.contains('open')){menu.classList.remove('open');mb.setAttribute('aria-expanded','false');mb.focus()}});
/* service tabs (all panels stay visible if JS is off) */
var tabs=$$('.tab'),panels=$$('.panel');
function pick(t,focus){tabs.forEach(function(x){var on=x===t;x.setAttribute('aria-selected',on);x.tabIndex=on?0:-1});panels.forEach(function(p){p.hidden=p.id!==t.getAttribute('aria-controls')});if(focus)t.focus()}
tabs.forEach(function(t,i){t.addEventListener('click',function(){pick(t)});t.addEventListener('keydown',function(e){var n=null;
 if(e.key==='ArrowRight')n=tabs[(i+1)%tabs.length];else if(e.key==='ArrowLeft')n=tabs[(i-1+tabs.length)%tabs.length];else if(e.key==='Home')n=tabs[0];else if(e.key==='End')n=tabs[tabs.length-1];
 if(n){e.preventDefault();pick(n,true)}})});
pick(tabs[0]);
/* gallery lightbox */
var lb=$('#lb'),last=null;
$$('.tile').forEach(function(t){t.addEventListener('click',function(){last=t;var s=$('svg',t).cloneNode(true);s.removeAttribute('data-i');$('#lbimg').replaceChildren(s);$('#lbcap').textContent=$('span',t).textContent;if(lb.showModal)lb.showModal();else lb.setAttribute('open','')})});
function closeLb(){if(lb.close)lb.close();else lb.removeAttribute('open');if(last)last.focus()}
$('#lbclose').addEventListener('click',closeLb);
lb.addEventListener('click',function(e){if(e.target===lb)closeLb()});
lb.addEventListener('close',function(){if(last)last.focus()});
/* appointment request form: DEMO ONLY. No network request is made anywhere in this file. */
var f=$('#f'),res=$('#result'),d=f.elements.date;
(function(){var t=new Date(),z=function(n){return(n<10?'0':'')+n};d.min=t.getFullYear()+'-'+z(t.getMonth()+1)+'-'+z(t.getDate())})();
var rules={name:function(v){return v.trim().length>=2?'':'Please enter your name.'},
 email:function(v){return/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.trim())?'':'Please enter a valid email address.'},
 service:function(v){return v?'':'Please choose a service.'},
 date:function(v){return v&&v>=d.min?'':'Please choose a date today or later.'},
 time:function(v){return v?'':'Please choose a time of day.'}};
function check(n){var el=f.elements[n],m=rules[n](el.value),e=$('#e-'+n);e.textContent=m;el.setAttribute('aria-invalid',m?'true':'false');return!m}
Object.keys(rules).forEach(function(n){f.elements[n].addEventListener('blur',function(){check(n)})});
f.addEventListener('submit',function(e){e.preventDefault();res.hidden=true;var bad=Object.keys(rules).filter(function(n){return!check(n)});
 if(bad.length){f.elements[bad[0]].focus();return}
 var n=f.elements.name.value.trim();
 res.textContent='Thank you, '+n+'. This is a demonstration: your request was NOT sent and NO appointment was made. On a real salon website, this is where the request would be delivered to the salon and a confirmation shown.';
 res.hidden=false;res.scrollIntoView({block:'nearest'});f.reset();Object.keys(rules).forEach(function(k){f.elements[k].removeAttribute('aria-invalid')})});
})();
