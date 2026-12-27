/**
 * Tiny blocking script inlined in <head> of both root layouts. It runs before
 * first paint, so nothing flashes:
 *
 * 0. Browser — sets `<html data-device="phone|firefox|edge|chrome|safari">`
 *    (phone includes iPads; Brave, Arc and Opera are "chrome"), so that CSS can
 *    show the words for it: app/globals.css, "Words for this browser". On
 *    computers also `data-os="windows|mac"`, for the steps that differ.
 * 1. Reveal-on-scroll — replaces a JS animation library: elements marked
 *    `data-reveal` fade in once they enter the viewport (IntersectionObserver
 *    + a MutationObserver so client-side navigations are covered too).
 *    Skipped for reduced motion and old browsers, which simply show content.
 */

const script = `(function(){var d=document.documentElement;
try{var u=navigator.userAgent,v=/Android|iPhone|iPad|iPod/i.test(u)||(/Macintosh/.test(u)&&navigator.maxTouchPoints>1)?"phone":/Firefox\\//.test(u)?"firefox":/Edg\\//.test(u)?"edge":/Chrome\\//.test(u)?"chrome":/Safari\\//.test(u)?"safari":"";
if(v)d.setAttribute("data-device",v);
var o=v==="phone"?"":/Windows/.test(u)?"windows":/Macintosh/.test(u)?"mac":"";if(o)d.setAttribute("data-os",o)}catch(e){}
try{if(!("IntersectionObserver"in window)||!window.MutationObserver||matchMedia("(prefers-reduced-motion: reduce)").matches)return;
var io=new IntersectionObserver(function(es){for(var j=0;j<es.length;j++){if(es[j].isIntersecting){es[j].target.setAttribute("data-shown","");io.unobserve(es[j].target)}}},{rootMargin:"0px 0px -6% 0px"});
var seen=new WeakSet();function scan(){var n=document.querySelectorAll("[data-reveal]:not([data-shown])");for(var j=0;j<n.length;j++){if(!seen.has(n[j])){seen.add(n[j]);io.observe(n[j])}}}
new MutationObserver(scan).observe(d,{childList:true,subtree:true});d.setAttribute("data-rv","");scan()}catch(e){}})();`;

export const HEAD_SCRIPT = script.replace(/\n/g, "");
