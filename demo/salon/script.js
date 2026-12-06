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
})();

/* While the booking form is on screen, hide the other "Request appointment" buttons (header and mobile bar) so the form's own button is the only one. */
(function(){var b=document.getElementById('book');if(!b||!('IntersectionObserver' in window))return;
new IntersectionObserver(function(e){document.body.classList.toggle('in-book',e[0].isIntersecting)},{threshold:0.05}).observe(b)})();
