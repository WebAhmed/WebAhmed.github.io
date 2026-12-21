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
  var packets = window.boardPackets = []; // moving light on the copper: { el, rate }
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


  // ---------- Copper etched across the whole board ----------
  // A seeded router: short traces wander in 45 degree steps on an 8px grid,
  // keep clear of each other and of everything on the page, and end in vias
  // or pads. Same seed, same board, every time.
  function etch(w, h, keep, lines) {
    var C = 8, gw = Math.ceil(w / C), gh = Math.ceil(h / C);
    var occ = new Uint8Array(gw * gh);
    function block(x0, y0, x1, y1) {
      var a = Math.max(0, Math.floor(x0 / C)), b = Math.min(gw - 1, Math.ceil(x1 / C));
      var c = Math.max(0, Math.floor(y0 / C)), d = Math.min(gh - 1, Math.ceil(y1 / C));
      for (var y = c; y <= d; y++) for (var x = a; x <= b; x++) occ[y * gw + x] = 1;
    }
    keep.forEach(function (r) { block(r.x - 10, r.y - 10, r.x + r.w + 10, r.y + r.h + 10); });
    lines.forEach(function (path) {
      var L = path.getTotalLength();
      for (var t = 0; t <= L; t += 6) { var pt = path.getPointAtLength(t); block(pt.x - 10, pt.y - 10, pt.x + 10, pt.y + 10); }
    });
    var seed = 20261221;
    function rnd() { seed |= 0; seed = seed + 0x6D2B79F5 | 0; var t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }
    var DX = [1, 1, 0, -1, -1, -1, 0, 1], DY = [0, 1, 1, 1, 0, -1, -1, -1];
    function free(x, y) { return x > 0 && y > 0 && x < gw - 1 && y < gh - 1 && !occ[y * gw + x]; }
    var d = "", vias = "", pads = "";
    var trunkCells = [];   // cells of earlier traces, so later ones can branch off them
    var walkers = Math.round(w * h / 5200);
    for (var n = 0; n < walkers; n++) {
      var sx, sy, dir, branched = false;
      if (trunkCells.length && rnd() < 0.55) {
        // Branch off an existing trace at a 45 or 90 degree angle: the copper reads as one network.
        var tc = trunkCells[Math.floor(rnd() * trunkCells.length)];
        sx = tc[0]; sy = tc[1];
        dir = (tc[2] + [1, 2, 6, 7][Math.floor(rnd() * 4)]) % 8;
        branched = true;
      } else {
        sx = 1 + Math.floor(rnd() * (gw - 2)); sy = 1 + Math.floor(rnd() * (gh - 2));
        if (!free(sx, sy)) continue;
        dir = [0, 2, 4, 6, 1, 7][Math.floor(rnd() * 6)];
      }
      var plan = [], len = 14 + Math.floor(rnd() * 60);
      for (var k = 0; k < len; k++) {
        if (rnd() < 0.07) dir = (dir + (rnd() < 0.5 ? 1 : 7)) % 8;
        plan.push(dir);
      }
      var lanes = !branched && rnd() < 0.4 ? 2 + Math.floor(rnd() * 3) : 1;   // small buses of parallel traces
      for (var l = 0; l < lanes; l++) {
        var perp = (plan[0] + 2) % 8;
        var x = sx + DX[perp] * 2 * l, y = sy + DY[perp] * 2 * l;
        if (!branched && !free(x, y)) break;
        var cells = [[x, y, plan[0]]], pts = [[x, y]], last = -1;
        for (var k2 = 0; k2 < plan.length; k2++) {
          var nx = x + DX[plan[k2]], ny = y + DY[plan[k2]];
          var skip = branched && k2 < 2;   // let a branch leave the trace it grows from
          if (!skip && (!free(nx, ny) || !free(nx + DX[plan[k2]], ny + DY[plan[k2]]))) break;
          if (skip && !(nx > 0 && ny > 0 && nx < gw - 1 && ny < gh - 1)) break;
          if (plan[k2] !== last && cells.length > 1) pts.push([x, y]);
          x = nx; y = ny; last = plan[k2]; cells.push([x, y, plan[k2]]);
        }
        if (cells.length < 10) continue;
        pts.push([x, y]);
        cells.forEach(function (c, i) {
          block(c[0] * C - 6, c[1] * C - 6, c[0] * C + 6, c[1] * C + 6);
          if (i > 3 && i < cells.length - 3 && i % 3 === 0) trunkCells.push(c);
        });
        d += "M" + pts.map(function (q) { return q[0] * C + "," + q[1] * C; }).join(" L");
        // Only the free end gets a via or pad, and not always.
        var e = pts[pts.length - 1], ex = e[0] * C, ey = e[1] * C, r = rnd();
        if (r < 0.28) vias += "M" + (ex - 3.5) + "," + ey + "a3.5,3.5 0 1,0 7,0a3.5,3.5 0 1,0 -7,0";
        else if (r < 0.4) pads += "M" + (ex - 4) + "," + (ey - 3) + "h8v6h-8z";
        if (!branched && rnd() < 0.15) { var st = pts[0]; vias += "M" + (st[0] * C - 3.5) + "," + st[1] * C + "a3.5,3.5 0 1,0 7,0a3.5,3.5 0 1,0 -7,0"; }
      }
    }
    var g = el("g", { class: "etch" });
    g.appendChild(el("path", { d: d, class: "etch__cu" }));
    g.appendChild(el("path", { d: pads, class: "etch__pad" }));
    g.appendChild(el("path", { d: vias, class: "etch__via" }));
    return g;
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

    packets.length = 0;
    function packet(d, cls, rate, on) {
      var pk = el("path", { d: d, class: "pk " + cls + (on ? " on" : "") });
      pk.style.strokeDasharray = cls === "pk--pwr" ? "2 110" : "3 58";
      light.appendChild(pk);
      packets.push({ el: pk, rate: rate, off: Math.random() * 100 });
      return pk;
    }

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
      var on = part.classList.contains("is-on");
      var pk = packet(d, "pk--sig", 1, on);
      return { part: part, y: y - j, lit: lit, len: len, pk: pk };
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
      var lpk = packet(ld, "pk--sig", 0.8, on);
      links.push({ to: boxes[i + 1], lit: ll, pads: [pa, pb], pk: lpk });
    }

    // Etch the rest of the board around everything that is already placed.
    var keep = [];   // the copper runs behind the sections too; their mask is translucent
    ["[data-part=hero] .hero__text", ".site-header", ".site-footer", ".rework", ".pins", ".rtc"].forEach(function (sel) {
      var n = board.querySelector(sel); if (n) keep.push(offsetIn(n));
    });
    keep.push({ x: b.x - 8, y: 0, w: b.w + 16, h: h });           // the bus lane
    keep.push({ x: 0, y: 0, w: 30, h: h }, { x: w - 30, y: 0, w: 30, h: h }); // edge vias
    keep.push({ x: 0, y: 0, w: w, h: 22 }, { x: 0, y: h - 22, w: w, h: 22 });
    var routed = Array.prototype.slice.call(cu.querySelectorAll("path"));
    cu.insertBefore(etch(w, h, keep, routed), cu.firstChild);

    var td = "M" + trunk.x + "," + trunk.top + " L" + trunk.x + "," + trunk.bottom;
    trunk.len = trunk.bottom - trunk.top;
    trunk.glow = el("path", { d: td, class: "glow" });
    trunk.lit = el("path", { d: td, class: "lit" });
    [trunk.glow, trunk.lit].forEach(function (p) {
      p.style.strokeDasharray = trunk.len + " " + trunk.len;
      light.appendChild(p);
    });
    trunk.pk = packet(td, "pk--sig on", 1.4, true);
    // Power rides the widest bus line, flowing down the whole board.
    var px = b.x + 2.5;
    packet("M" + px + "," + trunk.top + " L" + px + "," + trunk.bottom, "pk--pwr", 0.6, true);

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
    trunk.pk.setAttribute("d", "M" + trunk.x + "," + trunk.top + " L" + trunk.x + "," + (trunk.top + shown));
    head.style.opacity = shown >= trunk.len - 1 ? 0 : 1;
    branches.forEach(function (br) {
      if (reached >= br.y && !br.part.classList.contains("is-on")) powerOn(br);
    });
  }

  function powerOn(br) {
    br.lit.style.strokeDashoffset = 0;
    br.pk.classList.add("on");
    br.part.classList.add("is-on");
    links.forEach(function (l) {
      if (l.to !== br.part) return;
      l.lit.style.strokeDashoffset = 0;
      l.pk.classList.add("on");
      l.pads.forEach(function (p) { p.classList.add("is-on"); });
    });
    br.part.dispatchEvent(new CustomEvent("poweron"));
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

/* Salvaged hardware that reacts to you: the fan and meter follow how fast
   you scroll, the power-in LEDs flicker with traffic, the Nixie tubes keep
   Jacksonville time, and the copy switch throws. */
(function () {
  var reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var hero = document.querySelector('[data-part="U1"]');     // FAN1 lives here
  var meterPart = document.querySelector('[data-part="U3"]'); // M1 lives here
  var barPart = document.querySelector('[data-part="U5"]');   // D9 lives here
  var scopePart = document.querySelector('[data-part="J3"]'); // OSC1 lives here
  var trace = document.querySelector("[data-scope]");
  var traceGlow = document.querySelector("[data-scope-glow]");
  var scopeLamp = document.querySelector("[data-scope-lamp]");
  var phase = 0;
  var bars = Array.prototype.slice.call(document.querySelectorAll("[data-vbar] i"));
  var loadTubes = document.querySelectorAll("[data-load] .nixie");
  var lastLoad = 0;
  var blades = document.querySelector("[data-blades]");
  var blur = document.querySelector(".fan__blur");
  var needle = document.querySelector("[data-needle]");
  var fanBtn = document.querySelector("[data-fan]");
  var leds = Array.prototype.slice.call(document.querySelectorAll("[data-act]"));

  // Scroll speed, smoothed
  var lastY = window.scrollY, lastT = performance.now(), speed = 0;
  window.addEventListener("scroll", function () {
    var now = performance.now(), dt = Math.max(8, now - lastT);
    var inst = Math.abs(window.scrollY - lastY) / dt * 1000; // px per second
    speed += (Math.min(inst, 6000) - speed) * 0.35;
    lastY = window.scrollY; lastT = now;
    wake();
  }, { passive: true });

  var angle = 0, rpm = 0, boost = 0;
  var pos = 0, vel = 0; // needle, 0..1
  if (fanBtn) fanBtn.addEventListener("click", function () { boost = Math.min(boost + 1400, 2400); wake(); });

  var raf = 0, prev = performance.now(), idleFrames = 0;
  function wake() { if (!raf) { prev = performance.now(); raf = requestAnimationFrame(loop); } }
  function loop(now) {
    raf = 0;
    var dt = Math.min(0.05, (now - prev) / 1000); prev = now;
    var powered = hero && hero.classList.contains("is-on");
    speed *= Math.pow(0.12, dt);   // scroll speed fades out
    boost *= Math.pow(0.35, dt);   // a tap spins down over a few seconds

    // Fan: idle spin once powered, plus scroll and taps, with inertia.
    var want = (powered ? 160 : 0) + speed * 0.55 + boost;
    rpm += (want - rpm) * Math.min(1, dt * 2.2);
    if (blades && !reduce) {
      angle = (angle + rpm * dt) % 360;
      blades.setAttribute("transform", "rotate(" + angle.toFixed(2) + " 100 100)");
      var b = Math.max(0, Math.min(0.4, (rpm - 700) / 2500));
      blur.setAttribute("opacity", b.toFixed(3));
      blades.setAttribute("opacity", (1 - b * 0.9).toFixed(3));
    }

    // Meter: a sprung needle that overshoots, with a little noise when live.
    var mOn = meterPart && meterPart.classList.contains("is-on");
    var target = mOn ? 0.14 + Math.min(0.84, speed / 3600 + boost / 6000) : 0;
    if (mOn) target += (Math.random() - 0.5) * 0.012;
    if (reduce) { pos = target; }
    else { vel += ((target - pos) * 70 - vel * 7.5) * dt; pos += vel * dt; }
    var p = Math.max(-0.02, Math.min(1.03, pos));
    if (needle) needle.setAttribute("transform", "rotate(" + (-50 + p * 100).toFixed(2) + " 110 150)");

    // Load readout: LED bar and Nixie percentage follow the needle.
    var load = Math.round(Math.max(0, Math.min(0.99, p)) * 100);
    var barOn = barPart && barPart.classList.contains("is-on");
    var bp = barOn ? 0.14 + Math.min(0.84, speed / 3600 + boost / 6000) + (Math.random() - 0.5) * 0.03 : 0;
    var lit = Math.round(Math.max(0, Math.min(1, bp)) * bars.length);
    bars.forEach(function (bar, i) { bar.classList.toggle("on", i < lit); });
    if (loadTubes.length === 2 && now - lastLoad > 90) {
      lastLoad = now;
      var txt = (load < 10 ? "0" : "") + load;
      loadTubes[0].textContent = txt[0]; loadTubes[1].textContent = txt[1];
    }

    // Packets run along the copper, faster while you scroll.
    if (!reduce && window.boardPackets) {
      var flow = (55 + speed * 0.35 + boost * 0.05) * dt;
      window.boardPackets.forEach(function (pk) {
        pk.off -= flow * pk.rate;
        pk.el.style.strokeDashoffset = pk.off.toFixed(1);
      });
    }

    // Oscilloscope: the outgoing signal, taller and busier while you scroll.
    if (trace) {
      var sOn = scopePart && scopePart.classList.contains("is-on");
      if (scopeLamp) scopeLamp.classList.toggle("on", !!sOn);
      if (sOn) {
        var amp = 7 + Math.min(36, speed / 90 + boost / 120);
        var freq = 2 + Math.min(4, speed / 1200);
        if (!reduce) phase += dt * (5 + speed / 300);
        var d = "";
        for (var k = 0; k <= 60; k++) {
          var x = 20 + k * 2.5, u = k / 60;
          var y = 68 - amp * Math.sin(u * freq * Math.PI * 2 - phase) * (0.8 + 0.2 * Math.sin(u * 9 + phase * 0.7))
                  + (reduce ? 0 : (Math.random() - 0.5) * (1 + speed / 900));
          y = Math.max(20, Math.min(116, y));
          d += (k ? " L" : "M") + x.toFixed(1) + " " + y.toFixed(1);
        }
        trace.setAttribute("d", d);
        traceGlow.setAttribute("d", d);
      }
    }

    // Activity LEDs flicker with traffic.
    leds.forEach(function (l) { l.classList.toggle("on", powered && Math.random() < Math.min(0.85, 0.04 + speed / 1500 + boost / 4000)); });

    var busy = speed > 2 || boost > 2 || Math.abs(want - rpm) > 1 || Math.abs(vel) > 0.002 || (powered && !reduce);
    if (busy && !document.hidden) raf = requestAnimationFrame(loop);
  }
  if (hero) hero.addEventListener("poweron", wake);
  if (meterPart) meterPart.addEventListener("poweron", wake);
  if (barPart) barPart.addEventListener("poweron", wake);
  if (scopePart) scopePart.addEventListener("poweron", wake);

  // The Experience trace fills as you read down it, and never drains.
  var jobs = document.querySelector(".jobs");
  if (jobs) {
    var fill = 0, fillRaf = 0;
    var measure = function () {
      fillRaf = 0;
      var r = jobs.getBoundingClientRect();
      var f = reduce ? 1 : (window.innerHeight * 0.62 - r.top) / r.height;
      f = Math.max(0, Math.min(1, f));
      if (f > fill) { fill = f; jobs.style.setProperty("--fill", fill.toFixed(4)); }
    };
    window.addEventListener("scroll", function () { if (!fillRaf) fillRaf = requestAnimationFrame(measure); }, { passive: true });
    measure();
  }

  // Work lamp follows the pointer across the board.
  var board = document.querySelector("[data-board]");
  var lamp = document.querySelector(".lamp");
  if (board && lamp && window.matchMedia("(hover: hover)").matches) {
    board.addEventListener("pointermove", function (e) {
      var r = board.getBoundingClientRect();
      lamp.style.setProperty("--lx", (e.clientX - r.left) + "px");
      lamp.style.setProperty("--ly", (e.clientY - r.top) + "px");
    });
    board.addEventListener("pointerleave", function () { lamp.style.setProperty("--lx", "-999px"); });
  }
  document.addEventListener("visibilitychange", function () { if (!document.hidden) wake(); });
  wake();

  // Nixie clock in the header
  var tubes = document.querySelectorAll("[data-nixie-clock] .nixie");
  var colon = document.querySelector("[data-nixie-clock] .nixie-colon");
  var where = document.querySelector("[data-clock]");
  if (tubes.length === 4 && window.Intl) {
    var fmt = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", hour12: false });
    var spoken = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" });
    var tickClock = function () {
      var d = new Date();
      var t = fmt.format(d).replace(/[^0-9]/g, "").replace(/^24/, "00");
      for (var i = 0; i < 4; i++) tubes[i].textContent = t[i] || "0";
      if (where) where.textContent = spoken.format(d) + " in Jacksonville";
      if (colon && !reduce) colon.classList.toggle("off", d.getSeconds() % 2 === 1);
    };
    tickClock();
    setInterval(tickClock, 1000);
  }

  // Nixie counter: cathodes cycle, then settle on the real number.
  Array.prototype.forEach.call(document.querySelectorAll("[data-count]"), function (box) {
    var digits = String(box.getAttribute("data-count")).split("");
    var tubes = box.querySelectorAll(".nixie");
    var part = box.closest("[data-part]");
    function settle() { digits.forEach(function (d, i) { if (tubes[i]) tubes[i].textContent = d; }); }
    if (reduce || !part) { settle(); return; }
    part.addEventListener("poweron", function () {
      var start = performance.now();
      (function roll(now) {
        var t = now - start;
        Array.prototype.forEach.call(tubes, function (tb, i) {
          tb.textContent = t > 500 + i * 350 ? digits[i] : String((Math.random() * 10) | 0);
        });
        if (t < 500 + tubes.length * 350) setTimeout(function () { requestAnimationFrame(roll); }, 55);
      })(start);
    });
  });

  // Copy switch on the contact connector
  var sw = document.querySelector("[data-copy]");
  if (sw) {
    var label = sw.querySelector("[data-copy-label]");
    var timer;
    sw.addEventListener("click", function () {
      var text = sw.getAttribute("data-copy");
      sw.setAttribute("aria-pressed", "true");
      var done = function (msg) {
        label.textContent = msg;
        clearTimeout(timer);
        timer = setTimeout(function () { sw.setAttribute("aria-pressed", "false"); label.textContent = "Copy email"; }, 2200);
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(function () { done("Copied"); }, function () { done("Couldn't copy"); });
      } else { done("Couldn't copy"); }
    });
  }
})();
