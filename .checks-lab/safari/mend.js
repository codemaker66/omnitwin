if (/^Apple/.test(navigator.vendor)) (function () {
  var asked = {};
  addEventListener("error", function (event) {
    var link = event.target, off;
    if (!(link instanceof HTMLLinkElement) || !/preload$/.test(link.rel) || !link.href || asked[link.href]) return;
    asked[link.href] = true;
    off = new AbortController();
    fetch(link.href, { method: "HEAD", signal: off.signal }).catch(function () {});
    off.abort();
  }, true);
})();
