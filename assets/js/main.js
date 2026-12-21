/* The board's wiring.
   The bus lines are drawn in CSS. This script routes a branch from the signal
   line to every part's pad, measured from the real layout, and then moves the
   signal down the board as you scroll. A part powers on when the signal
   reaches its branch, and stays on. */
(function () {
  var doc = document.documentElement;
  doc.classList.add("js");

  var reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var NS = "http://www.w3.org/2000/svg";
  var board = document.querySelector("[data-board]");
  var svg = board && board.querySelector("[data-copper]");
  var bus = board && board.querySelector(".bus");
  if (!board || !svg || !bus) return;

  var parts = Array.prototype.slice.call(document.querySelectorAll("[data-part]"));
  var branches = [];   // { part, y, lit, len }
  var links = [];      // data lines between consecutive parts
  var top = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  top.setAttribute("class", "copper-top");
  top.setAttribute("aria-hidden", "true");
  board.insertBefore(top, svg.nextSibling);
  var trunk = { top: 0, bottom: 0, x: 0, lit: null, glow: null, len: 0 };
  var head = null;     // the bright point at the front of the signal
  var reached = 0;     // furthest y the signal has reached (board coordinates)
  var target = 0;
  var booted = false;

  function el(name, attrs) {
    var n = document.createElementNS(NS, name);
    for (var k in attrs) n.setAttribute(k, attrs[k]);
    return n;
  }

  function offsetIn(node) {
    var r = node.getBoundingClientRect();
    var b = board.getBoundingClientRect();
    return { x: r.left - b.left, y: r.top - b.top, w: r.width, h: r.height };
  }

  function route() {
    var w = board.offsetWidth, h = board.offsetHeight;
    svg.setAttribute("width", w);
    svg.setAttribute("height", h);
    svg.setAttribute("viewBox", "0 0 " + w + " " + h);
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    while (top.firstChild) top.removeChild(top.firstChild);
    top.setAttribute("width", w);
    top.setAttribute("height", h);
    top.setAttribute("viewBox", "0 0 " + w + " " + h);

    var sig = parseFloat(getComputedStyle(doc).getPropertyValue("--sig")) || 32;
    var b = offsetIn(bus);
    trunk.x = b.x + sig;
    trunk.top = b.y;

    // End the bus just below the last pad.
    var lastPad = parts[parts.length - 1].querySelector(".part__pad");
    var lp = offsetIn(lastPad);
    trunk.bottom = lp.y + lp.h / 2 + 46;
    bus.style.bottom = "auto";
    bus.style.height = (trunk.bottom - trunk.top) + "px";

    var cu = el("g", { class: "cu-layer" });
    var light = el("g", { class: "light-layer" });
    svg.appendChild(cu);
    svg.appendChild(light);

    branches = parts.map(function (part) {
      var pad = offsetIn(part.querySelector(".part__pad"));
      var y = Math.round(pad.y + pad.h / 2);
      var x1 = pad.x + 2;
      var j = Math.min(18, (x1 - trunk.x) / 3);
      var d = "M" + trunk.x + "," + (y - j) + " L" + (trunk.x + j) + "," + y + " L" + x1 + "," + y;
      cu.appendChild(el("path", { d: d, class: "cu" }));
      var lit = el("path", { d: d, class: "lit branch-lit" });
      light.appendChild(lit);
      var len = lit.getTotalLength();
      lit.style.strokeDasharray = len;
      lit.style.strokeDashoffset = part.classList.contains("is-on") ? 0 : len;
      return { part: part, y: y - j, lit: lit, len: len };
    });

    // A data line leaves the bottom of each part and enters the top of the next,
    // routed through the gap with 45 degree corners.
    var boxes = parts.filter(function (p) { return p.dataset.part !== "hero"; });
    links = [];
    for (var i = 0; i < boxes.length - 1; i++) {
      var a = offsetIn(boxes[i]), bb = offsetIn(boxes[i + 1]);
      var inset = w < 700 ? 40 : 96;
      var xa = Math.round(a.x + a.w - inset), xb = Math.round(bb.x + bb.w - inset);
      var ya = a.y + a.h, yb = bb.y;
      var mid = Math.round((ya + yb) / 2), dx = xb - xa;
      var c = Math.min(Math.abs(dx) / 2, (yb - ya) / 4, 22);
      var s = dx > 0 ? 1 : -1;
      var ld = Math.abs(dx) < 1
        ? "M" + xa + "," + ya + " V" + yb
        : "M" + xa + "," + ya + " V" + (mid - c) + " L" + (xa + s * c) + "," + mid +
          " H" + (xb - s * c) + " L" + xb + "," + (mid + c) + " V" + yb;
      cu.appendChild(el("path", { d: ld, class: "cu" }));
      var ll = el("path", { d: ld, class: "lit branch-lit" });
      light.appendChild(ll);
      var llen = ll.getTotalLength();
      ll.style.strokeDasharray = llen;
      ll.style.transitionDuration = "0.9s";
      var on = boxes[i + 1].classList.contains("is-on");
      ll.style.strokeDashoffset = on ? 0 : llen;
      var pa = el("rect", { x: xa - 6, y: ya - 6, width: 12, height: 12, rx: 1, class: "epad" + (on ? " is-on" : "") });
      var pb = el("rect", { x: xb - 6, y: yb - 6, width: 12, height: 12, rx: 1, class: "epad" + (on ? " is-on" : "") });
      top.appendChild(pa); top.appendChild(pb);
      links.push({ to: boxes[i + 1], lit: ll, pads: [pa, pb] });
    }

    var td = "M" + trunk.x + "," + trunk.top + " L" + trunk.x + "," + trunk.bottom;
    trunk.len = trunk.bottom - trunk.top;
    trunk.glow = el("path", { d: td, class: "glow" });
    trunk.lit = el("path", { d: td, class: "lit" });
    [trunk.glow, trunk.lit].forEach(function (p) {
      p.style.strokeDasharray = trunk.len + " " + trunk.len;
      light.appendChild(p);
    });

    // The head: a short fading tail and a hot point, like a light cycle.
    head = el("g", { class: "head" });
    var grad = el("linearGradient", { id: "tail", x1: "0", y1: "0", x2: "0", y2: "1" });
    grad.appendChild(el("stop", { offset: "0", "stop-color": "#8cf7ff", "stop-opacity": "0" }));
    grad.appendChild(el("stop", { offset: "1", "stop-color": "#e8feff", "stop-opacity": "1" }));
    var defs = el("defs", {});
    defs.appendChild(grad);
    svg.insertBefore(defs, svg.firstChild);
    head.appendChild(el("rect", { x: -2, y: -90, width: 4, height: 90, fill: "url(#tail)" }));
    head.appendChild(el("circle", { r: 9, fill: "#8cf7ff", opacity: ".22" }));
    head.appendChild(el("circle", { r: 3.2, fill: "#fff" }));
    light.appendChild(head);

    if (reduce) reached = trunk.bottom;
    paint();
  }

  function aim() {
    var b = board.getBoundingClientRect();
    var atEnd = window.scrollY + window.innerHeight >= doc.scrollHeight - 4;
    target = atEnd ? trunk.bottom : (window.innerHeight * (booted ? 0.62 : 0.8) - b.top);
    target = Math.max(trunk.top, Math.min(trunk.bottom, target));
  }

  function paint() {
    var shown = Math.max(0, Math.min(trunk.len, reached - trunk.top));
    trunk.lit.style.strokeDashoffset = trunk.len - shown;
    trunk.glow.style.strokeDashoffset = trunk.len - shown;
    head.setAttribute("transform", "translate(" + trunk.x + "," + (trunk.top + shown) + ")");
    head.style.opacity = shown >= trunk.len - 1 ? 0 : 1;
    branches.forEach(function (br) {
      if (reached >= br.y && !br.part.classList.contains("is-on")) powerOn(br);
    });
  }

  function powerOn(br) {
    br.lit.style.strokeDashoffset = 0;
    br.part.classList.add("is-on");
    links.forEach(function (l) {
      if (l.to !== br.part) return;
      l.lit.style.strokeDashoffset = 0;
      l.pads.forEach(function (p) { p.classList.add("is-on"); });
    });
    var title = br.part.querySelector("[data-decode]");
    if (title && !reduce) decode(title);
  }

  // The signal chases its target; it never runs backwards.
  var raf = 0;
  function tick() {
    raf = 0;
    if (target > reached + 0.5) {
      var speed = booted ? 0.14 : 0.045;
      reached += Math.max(2, (target - reached) * speed);
      if (reached > target) reached = target;
      paint();
      raf = requestAnimationFrame(tick);
    } else {
      booted = true;
    }
  }
  function onScroll() {
    aim();
    if (!raf) raf = requestAnimationFrame(tick);
  }

  // Text arrives as raw signal and settles into words.
  var GLYPHS = "0123456789ABCDEF#=+<>/\\|";
  function decode(node) {
    if (node.dataset.decoded) return;
    node.dataset.decoded = "1";
    var walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    var items = [];
    while (walker.nextNode()) {
      if (walker.currentNode.nodeValue.trim()) items.push({ n: walker.currentNode, t: walker.currentNode.nodeValue });
    }
    var label = node.textContent.replace(/\s+/g, " ").trim();
    node.setAttribute("aria-label", label);
    var total = items.reduce(function (s, it) { return s + it.t.length; }, 0);
    var dur = Math.min(1100, 380 + total * 38);
    var start = performance.now();
    (function frame(now) {
      var p = Math.min(1, (now - start) / dur);
      var i = 0;
      items.forEach(function (it) {
        var out = "";
        for (var c = 0; c < it.t.length; c++, i++) {
          var ch = it.t[c];
          var settle = (i / total) * 0.8 + 0.2;
          out += (ch === " " || ch === "\n" || p >= settle) ? ch : GLYPHS[(Math.random() * GLYPHS.length) | 0];
        }
        it.n.nodeValue = out;
      });
      if (p < 1) requestAnimationFrame(frame);
      else node.removeAttribute("aria-label");
    })(start);
  }

  // Following a pin on the header lights it while the signal travels there.
  Array.prototype.forEach.call(document.querySelectorAll("[data-route]"), function (a) {
    a.addEventListener("click", function () {
      Array.prototype.forEach.call(document.querySelectorAll(".is-routed"), function (x) { x.classList.remove("is-routed"); });
      a.classList.add("is-routed");
      setTimeout(function () { a.classList.remove("is-routed"); }, 1600);
    });
  });

  // Jacksonville time on the real-time clock.
  var clock = document.querySelector("[data-clock]");
  if (clock && window.Intl) {
    var fmt = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" });
    var setTime = function () { clock.textContent = fmt.format(new Date()) + " in Jacksonville"; };
    setTime();
    setInterval(setTime, 30000);
  }

  var resizeTimer;
  function relayout() { route(); aim(); if (!raf) raf = requestAnimationFrame(tick); }
  window.addEventListener("resize", function () { clearTimeout(resizeTimer); resizeTimer = setTimeout(relayout, 120); });
  window.addEventListener("scroll", onScroll, { passive: true });

  function boot() {
    route();
    reached = reduce ? trunk.bottom : trunk.top;
    if (!reduce) decode(document.querySelector(".name"));
    aim();
    paint();
    raf = requestAnimationFrame(tick);
  }
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(boot); else boot();
  window.addEventListener("load", function () { route(); });
})();
