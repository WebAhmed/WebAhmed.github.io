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
  // A small seeded autorouter. It places little parts (resistors, chips)
  // and vias in the open areas, then routes each trace with A* on an 8px
  // grid in 45 degree steps, from one pad or via to another. Traces keep
  // clear of each other and of the page. Nothing that fails to connect is
  // drawn, so there are no loose ends. Same seed, same board, every time.
  // `opts` picks another seed or packs the parts more tightly.
  function etch(w, h, keep, lines, opts) {
    opts = opts || {};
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
    var seed = opts.seed || 20261221;
    function rnd() { seed |= 0; seed = seed + 0x6D2B79F5 | 0; var t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }
    function areaFree(x0, y0, x1, y1) {
      if (x0 < 2 || y0 < 2 || x1 > gw - 3 || y1 > gh - 3) return false;
      for (var y = y0; y <= y1; y++) for (var x = x0; x <= x1; x++) if (occ[y * gw + x]) return false;
      return true;
    }
    function mark(x0, y0, x1, y1) {
      for (var y = Math.max(0, y0); y <= Math.min(gh - 1, y1); y++)
        for (var x = Math.max(0, x0); x <= Math.min(gw - 1, x1); x++) occ[y * gw + x] = 1;
    }

    // 1. Parts and vias. Each endpoint is a cell a trace may finish on.
    var parts = [], ends = [];
    var tries = Math.round(w * h / (opts.area || 7000));
    for (var i = 0; i < tries; i++) {
      var gx = 3 + Math.floor(rnd() * (gw - 6)), gy = 3 + Math.floor(rnd() * (gh - 6)), r = rnd();
      if (r < 0.45) {                       // 0805 resistor or capacitor: two pads
        var vert = rnd() < 0.5;
        var x1 = gx + (vert ? 0 : 3), y1 = gy + (vert ? 3 : 0);
        if (!areaFree(gx - 2, gy - 2, x1 + 2, y1 + 2)) continue;
        mark(gx - 1, gy - 1, x1 + 1, y1 + 1);
        var pr = { kind: "r", x: gx, y: gy, x1: x1, y1: y1, used: 0, pins: [] };
        pr.pins.push({ x: gx, y: gy, part: pr, max: 1, n: 0 }, { x: x1, y: y1, part: pr, max: 1, n: 0 });
        parts.push(pr); ends.push.apply(ends, pr.pins);
      } else if (r < 0.62) {                // SOIC-8: four pins a side
        if (!areaFree(gx - 3, gy - 2, gx + 6, gy + 8)) continue;
        mark(gx - 1, gy - 1, gx + 4, gy + 7);
        var ic = { kind: "ic", x: gx, y: gy, used: 0, pins: [] };
        for (var k = 0; k < 4; k++) {
          ic.pins.push({ x: gx - 1, y: gy + 1 + k * 2, part: ic, max: 1, n: 0, side: -1 });
          ic.pins.push({ x: gx + 4, y: gy + 1 + k * 2, part: ic, max: 1, n: 0, side: 1 });
        }
        parts.push(ic); ends.push.apply(ends, ic.pins);
      } else {                              // via
        if (!areaFree(gx - 1, gy - 1, gx + 1, gy + 1)) continue;
        mark(gx, gy, gx, gy);
        ends.push({ x: gx, y: gy, via: true, max: 3, n: 0 });
      }
    }

    // 2. Route. A* with octile steps and a small penalty for turning.
    var DX = [1, 1, 0, -1, -1, -1, 0, 1], DY = [0, 1, 1, 1, 0, -1, -1, -1];
    function astar(s, t) {
      var x0 = Math.max(1, Math.min(s.x, t.x) - 10), x1 = Math.min(gw - 2, Math.max(s.x, t.x) + 10);
      var y0 = Math.max(1, Math.min(s.y, t.y) - 10), y1 = Math.min(gh - 2, Math.max(s.y, t.y) + 10);
      var bw = x1 - x0 + 1, bh = y1 - y0 + 1, N = bw * bh;
      var g = new Float32Array(N).fill(1e9), from = new Int32Array(N).fill(-1), dirAt = new Int8Array(N).fill(-1);
      var heap = [], hf = [];
      function push(i, f) { heap.push(i); hf.push(f); var c = heap.length - 1; while (c > 0) { var p = (c - 1) >> 1; if (hf[p] <= hf[c]) break; var ti = heap[p]; heap[p] = heap[c]; heap[c] = ti; var tf = hf[p]; hf[p] = hf[c]; hf[c] = tf; c = p; } }
      function pop() { var top = heap[0], li = heap.pop(), lf = hf.pop(); if (heap.length) { heap[0] = li; hf[0] = lf; var c = 0; for (;;) { var l = 2 * c + 1, r2 = l + 1, m = c; if (l < heap.length && hf[l] < hf[m]) m = l; if (r2 < heap.length && hf[r2] < hf[m]) m = r2; if (m === c) break; var ti = heap[m]; heap[m] = heap[c]; heap[c] = ti; var tf = hf[m]; hf[m] = hf[c]; hf[c] = tf; c = m; } } return top; }
      function hcost(x, y) { var dx = Math.abs(x - t.x), dy = Math.abs(y - t.y); return Math.max(dx, dy) + 0.414 * Math.min(dx, dy); }
      var si = (s.y - y0) * bw + (s.x - x0), ti2 = (t.y - y0) * bw + (t.x - x0);
      g[si] = 0; push(si, hcost(s.x, s.y));
      var steps = 0;
      while (heap.length && steps++ < 6000) {
        var cur = pop();
        if (cur === ti2) break;
        var cx = cur % bw + x0, cy = (cur / bw | 0) + y0;
        for (var d = 0; d < 8; d++) {
          var nx = cx + DX[d], ny = cy + DY[d];
          if (nx < x0 || nx > x1 || ny < y0 || ny > y1) continue;
          var ni = (ny - y0) * bw + (nx - x0);
          if (ni !== ti2 && occ[ny * gw + nx]) continue;
          if (d % 2 && (occ[cy * gw + nx] && occ[ny * gw + cx])) continue; // no squeezing diagonally between two blocks
          var cost = g[cur] + (d % 2 ? 1.414 : 1) + (dirAt[cur] >= 0 && dirAt[cur] !== d ? 0.8 : 0);
          if (cost < g[ni]) { g[ni] = cost; from[ni] = cur; dirAt[ni] = d; push(ni, cost + hcost(nx, ny)); }
        }
      }
      if (from[ti2] < 0) return null;
      var pts = [], c2 = ti2, lastD = -2;
      while (c2 !== -1) {
        var px = c2 % bw + x0, py = (c2 / bw | 0) + y0;
        if (dirAt[c2] !== lastD || from[c2] === -1) pts.push([px, py]);
        lastD = dirAt[c2]; c2 = from[c2];
      }
      return pts;
    }

    var d = "";
    var order = ends.filter(function (e) { return !e.via; });
    order.sort(function () { return rnd() - 0.5; });
    order.forEach(function (sEnd) {
      if (sEnd.n >= sEnd.max || rnd() < 0.3) return;
      // nearest few candidates that are not on the same part
      var cands = ends.filter(function (e) {
        if (e === sEnd || e.n >= e.max || (e.part && e.part === sEnd.part)) return false;
        var dd = Math.max(Math.abs(e.x - sEnd.x), Math.abs(e.y - sEnd.y));
        return dd >= 4 && dd <= 34;
      });
      cands.sort(function (a, b) { return (Math.abs(a.x - sEnd.x) + Math.abs(a.y - sEnd.y)) - (Math.abs(b.x - sEnd.x) + Math.abs(b.y - sEnd.y)); });
      for (var c = 0; c < Math.min(3, cands.length); c++) {
        var tEnd = cands[c];
        occ[sEnd.y * gw + sEnd.x] = 0;
        var path = astar(sEnd, tEnd);
        occ[sEnd.y * gw + sEnd.x] = 1;
        if (!path) continue;
        path.forEach(function (q) { mark(q[0], q[1], q[0], q[1]); });
        // keep a clearance of one cell either side of the new trace
        var full = [];
        for (var k = 0; k < path.length - 1; k++) {
          var ax = path[k][0], ay = path[k][1], bx = path[k + 1][0], by = path[k + 1][1];
          var n2 = Math.max(Math.abs(bx - ax), Math.abs(by - ay));
          for (var j = 0; j <= n2; j++) full.push([ax + Math.round((bx - ax) * j / n2), ay + Math.round((by - ay) * j / n2)]);
        }
        full.forEach(function (q, j) { if (j > 1 && j < full.length - 2) mark(q[0] - 1, q[1] - 1, q[0] + 1, q[1] + 1); });
        d += "M" + path.map(function (q) { return q[0] * C + "," + q[1] * C; }).join(" L");
        sEnd.n++; tEnd.n++;
        if (sEnd.part) sEnd.part.used++;
        if (tEnd.part) tEnd.part.used++;
        break;
      }
    });

    // 3. Draw only what is connected.
    var vias = "", pads = "", silk = "";
    ends.forEach(function (e) {
      if (!e.via || !e.n) return;
      vias += "M" + (e.x * C - 4) + "," + e.y * C + "a4,4 0 1,0 8,0a4,4 0 1,0 -8,0";
    });
    parts.forEach(function (p) {
      if (!p.used) return;
      if (p.kind === "r") {
        p.pins.forEach(function (q) { pads += "M" + (q.x * C - 4) + "," + (q.y * C - 4) + "h8v8h-8z"; });
        var vx = p.x1 === p.x;
        silk += vx ? "M" + (p.x * C - 7) + "," + (p.y * C + 7) + "v" + ((p.y1 - p.y) * C - 14) + "M" + (p.x * C + 7) + "," + (p.y * C + 7) + "v" + ((p.y1 - p.y) * C - 14)
                   : "M" + (p.x * C + 7) + "," + (p.y * C - 7) + "h" + ((p.x1 - p.x) * C - 14) + "M" + (p.x * C + 7) + "," + (p.y * C + 7) + "h" + ((p.x1 - p.x) * C - 14);
      } else {
        p.pins.forEach(function (q) { pads += "M" + (q.x * C - 5) + "," + (q.y * C - 2.5) + "h10v5h-10z"; });
        silk += "M" + (p.x * C + 2) + "," + (p.y * C) + "h" + (2 * C + 12) + "v" + (7 * C + 8) + "h-" + (2 * C + 12) + "z";
        silk += "M" + (p.x * C + 9) + "," + (p.y * C + 7) + "m-2,0a2,2 0 1,0 4,0a2,2 0 1,0 -4,0";
      }
    });
    var g2 = el("g", { class: "etch" });
    g2.appendChild(el("path", { d: silk, class: "etch__silk" }));
    g2.appendChild(el("path", { d: d, class: "etch__cu" }));
    g2.appendChild(el("path", { d: pads, class: "etch__pad" }));
    g2.appendChild(el("path", { d: vias, class: "etch__via" }));
    return g2;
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
    // Every bus line lands on its own gold via. The signal's lights up when it arrives.
    var small = window.matchMedia("(max-width: 640px)").matches;
    (small ? [2, 9.5, sig] : [2.5, 13, 22.5, sig]).forEach(function (x, i, all) {
      var last = i === all.length - 1;
      var via = el("circle", { cx: b.x + x, cy: trunk.bottom + 4, r: small ? 2.8 : 3.5, class: "busvia" + (last ? " busvia--sig" : "") });
      cu.appendChild(via);
      if (last) trunk.via = via;
    });
    // Power rides the widest bus line, flowing down the whole board.
    var px = b.x + 2.5;
    packet("M" + px + "," + trunk.top + " L" + px + "," + trunk.bottom, "pk--pwr", 0.6, true);

    // The head: a short fading tail and a hot point, like a light cycle.
    head = el("g", { class: "head" });
    var grad = el("linearGradient", { id: "tail", x1: "0", y1: "0", x2: "0", y2: "1" });
    grad.appendChild(el("stop", { offset: "0", class: "tail-end" }));
    grad.appendChild(el("stop", { offset: "1", class: "tail-tip" }));
    var defs = el("defs", {});
    defs.appendChild(grad);
    svg.insertBefore(defs, svg.firstChild);
    head.appendChild(el("path", { d: "M0,-150 L-6,-4 A6,6 0 0 0 6,-4 Z", fill: "url(#tail)", class: "head__wake" }));
    head.appendChild(el("rect", { x: -2, y: -90, width: 4, height: 90, fill: "url(#tail)" }));
    head.appendChild(el("circle", { r: 9, class: "head__halo" }));
    head.appendChild(el("circle", { r: 3.2, class: "head__core" }));
    light.appendChild(head);

    // Nav traces: from each menu pin, across under the header, down a lane
    // beside the bus and into the section's pad. Lit on hover, kept on click.
    navTraces = {};
    var fresh = [];
    var laneX = b.x + b.w + 10;
    var hdr = offsetIn(board.querySelector(".site-header"));
    var hy = Math.round(hdr.y + hdr.h + 14);
    Array.prototype.forEach.call(document.querySelectorAll("[data-route]"), function (a, i) {
      var target = document.querySelector('[data-part="' + a.getAttribute("data-route") + '"]');
      var pin = a.querySelector(".pin");
      if (!target || !pin) return;
      var pr = offsetIn(pin), pd = offsetIn(target.querySelector(".part__pad"));
      var px = Math.round(pr.x + pr.w / 2), py = Math.round(pr.y + pr.h);
      var ty = Math.round(pd.y + pd.h / 2), tx = Math.round(pd.x);
      var yy = hy + i * 6;                           // each net gets its own row under the header
      var lx = laneX + i * 6;                        // and its own lane, so they never overlap
      var nd = "M" + px + "," + py + " V" + (yy - 8) + " L" + (px - 8) + "," + yy +
               " H" + (lx + 8) + " L" + lx + "," + (yy + 8) + " V" + (ty - 10) + " L" + (lx + 10) + "," + ty + " H" + tx;
      var glow = el("path", { d: nd, class: "navtrace navtrace--glow" });
      var core = el("path", { d: nd, class: "navtrace" });
      light.appendChild(glow); light.appendChild(core);
      var nl = core.getTotalLength();
      [glow, core].forEach(function (pth) { // start unlit, without animating there
        pth.style.transition = "none";
        pth.style.strokeDasharray = nl + " " + nl; pth.style.strokeDashoffset = nl;
      });
      fresh.push(glow, core);
      navTraces[a.getAttribute("data-route")] = [glow, core];
    });
    svg.getBoundingClientRect();
    fresh.forEach(function (pth) { pth.style.transition = ""; });
    showNav();

    if (reduce) reached = trunk.bottom;
    paint();
    innerLayer();
  }

  // An inner copper layer that the pointer reveals like an X-ray. It starts at
  // the first section, so the hero stays clear. It is only seen under a
  // pointer, so routing it can wait for a quiet moment.
  var lens = board.querySelector("[data-lens]");
  var lensKey = "", lensTimer;
  function innerLayer() {
    clearTimeout(lensTimer);
    if (lens && window.matchMedia("(hover: hover)").matches) lensTimer = setTimeout(xray, 900);
  }
  function xray() {
    var w = board.offsetWidth, h = board.offsetHeight;
    if (lensKey === w + "x" + h) return;
    lensKey = w + "x" + h;
    var inner = lens.querySelector("svg");
    while (inner.firstChild) inner.removeChild(inner.firstChild);
    inner.setAttribute("width", w);
    inner.setAttribute("height", h);
    var first = offsetIn(board.querySelector('[data-part="U1"]'));
    inner.appendChild(etch(w, h, [{ x: 0, y: 0, w: w, h: first.y - 60 }, offsetIn(board.querySelector(".site-footer"))], [], { seed: 4051, area: 2600 }));
  }

  // A clicked menu item stays lit while you're down the page. Once you are back
  // at the menu, its trace stays a moment to show where you came from, then goes out.
  var navTraces = {}, navHover = null, navPinned = null, navLeft = false, navOff = 0;
  function pinNav(key, left) {
    clearTimeout(navOff); navOff = 0;
    navPinned = key; navLeft = left;
    showNav();
  }
  function releaseNav() {
    if (!navPinned) return;
    if (window.scrollY > 200) { navLeft = true; clearTimeout(navOff); navOff = 0; }
    else if (navLeft && window.scrollY < 80 && !navOff) navOff = setTimeout(function () { pinNav(null, false); }, 900);
  }
  function showNav() {
    var on = navHover || navPinned;
    Object.keys(navTraces).forEach(function (k) {
      navTraces[k].forEach(function (pth) { pth.classList.toggle("on", k === on); });
    });
    Array.prototype.forEach.call(document.querySelectorAll("[data-route]"), function (a) {
      var key = a.getAttribute("data-route");
      a.classList.toggle("is-routed", key === on);
      a.classList.toggle("is-current", key === navPinned); // stays highlighted after a click
      if (key === navPinned) a.setAttribute("aria-current", "true"); else a.removeAttribute("aria-current");
    });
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
    var landed = shown >= trunk.len - 1;
    head.style.opacity = landed ? 0 : 1;
    trunk.via.classList.toggle("is-on", landed);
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
    releaseNav();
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

  // Two-way street: a section's title takes you back up to the menu, with
  // that section's trace still lit so you can see where you came from.
  Array.prototype.forEach.call(document.querySelectorAll(".part__back"), function (a) {
    a.addEventListener("click", function (e) {
      e.preventDefault();
      var part = a.closest("[data-part]");
      var key = part && part.getAttribute("data-part");
      var link = document.querySelector('[data-route="' + key + '"]');
      if (link) pinNav(key, true);
      window.scrollTo({ top: 0, behavior: reduce ? "auto" : "smooth" });
      if (link) setTimeout(function () { link.focus({ preventScroll: true }); }, reduce ? 0 : 700);
    });
  });

  // Menu pins: hover lights the net to that section, a click keeps it lit until you are back.
  Array.prototype.forEach.call(document.querySelectorAll("[data-route]"), function (a) {
    var key = a.getAttribute("data-route");
    a.addEventListener("pointerenter", function (e) { if (e.pointerType !== "touch") { navHover = key; showNav(); } });
    a.addEventListener("pointerleave", function () { navHover = null; showNav(); });
    a.addEventListener("focus", function () { if (a.matches(":focus-visible")) { navHover = key; showNav(); } });
    a.addEventListener("blur", function () { navHover = null; showNav(); });
    a.addEventListener("click", function () { pinNav(key, false); });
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
  // Light mode sets its text in another face, so the wiring is measured again.
  doc.addEventListener("themechange", function () {
    relayout();
    var was = board.offsetHeight;
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { if (board.offsetHeight !== was) relayout(); });
  });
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

  // Experience: each entry's LED lights when you reach it, and the bar to the
  // next one charges with scroll, draining again if you scroll back up.
  var jobs = Array.prototype.slice.call(document.querySelectorAll(".job"));
  if (jobs.length) {
    var jobRaf = 0;
    var charge = function () {
      jobRaf = 0;
      var line = window.innerHeight * 0.55;
      jobs.forEach(function (j, i) {
        var top = j.getBoundingClientRect().top + 10;
        var next = jobs[i + 1] ? jobs[i + 1].getBoundingClientRect().top + 10 : top;
        j.classList.toggle("is-lit", reduce || line >= top);
        var f = reduce ? 1 : (jobs[i + 1] ? (line - top) / (next - top) : 0);
        j.style.setProperty("--f", Math.max(0, Math.min(1, f)).toFixed(3));
      });
    };
    window.addEventListener("scroll", function () { if (!jobRaf) jobRaf = requestAnimationFrame(charge); }, { passive: true });
    window.addEventListener("resize", charge);
    charge();
  }

  // Work lamp follows the pointer across the board.
  var board = document.querySelector("[data-board]");
  var lamp = document.querySelector(".lamp");
  var lens = document.querySelector("[data-lens]");
  var nameEl = document.querySelector(".name");
  var seen = null;
  if (board && lamp && window.matchMedia("(hover: hover)").matches) {
    board.addEventListener("pointermove", function (e) {
      var r = board.getBoundingClientRect();
      var x = e.clientX - r.left, y = e.clientY - r.top;
      lamp.style.setProperty("--lx", x + "px");
      lamp.style.setProperty("--ly", y + "px");
      if (lens) {
        var half = lens.offsetWidth / 2;
        lens.style.transform = "translate(" + (x - half) + "px," + (y - half) + "px)";
        lens.firstElementChild.style.transform = "translate(" + (half - x) + "px," + (half - y) + "px)";
        lens.classList.add("is-on");
      }
      // the part under the pointer turns clear there, so the copper shows through it
      var over = e.target.closest ? e.target.closest(".part:not(.part--hero)") : null;
      if (seen && seen !== over) seen.style.removeProperty("--px");
      seen = over;
      if (over) {
        var o = over.getBoundingClientRect();
        over.style.setProperty("--px", (e.clientX - o.left) + "px");
        over.style.setProperty("--py", (e.clientY - o.top) + "px");
      }
      if (nameEl) {
        var n = nameEl.getBoundingClientRect();
        nameEl.style.setProperty("--nx", (e.clientX - n.left) + "px");
        nameEl.style.setProperty("--ny", (e.clientY - n.top) + "px");
      }
    });
    board.addEventListener("pointerleave", function () {
      lamp.style.setProperty("--lx", "-999px");
      if (lens) lens.classList.remove("is-on");
      if (seen) { seen.style.removeProperty("--px"); seen = null; }
      if (nameEl) nameEl.style.setProperty("--nx", "-999px");
    });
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

  // "What I do": on wide screens the names pick which text shows. Small screens
  // and pages without script keep all three in full.
  var services = document.querySelector(".services");
  if (services && window.matchMedia) {
    var items = Array.prototype.slice.call(services.querySelectorAll(".service"));
    var picks = items.map(function (li, i) {
      var title = li.querySelector(".service__title"), text = li.querySelector(".service__text");
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "service__pick";
      btn.textContent = title.textContent;
      text.id = "service-" + (i + 1);
      btn.setAttribute("aria-controls", text.id);
      btn.addEventListener("click", function () { pick(i); });
      btn.addEventListener("pointerenter", function (e) { if (e.pointerType === "mouse") pick(i); });
      return { title: title, btn: btn, name: title.textContent };
    });
    var pick = function (n) {
      items.forEach(function (li, i) {
        li.classList.toggle("is-picked", i === n);
        picks[i].btn.setAttribute("aria-expanded", String(i === n));
      });
    };
    var roomy = window.matchMedia("(min-width: 1000px)");
    var arrange = function () {
      services.classList.toggle("services--pick", roomy.matches);
      picks.forEach(function (p) {
        p.title.textContent = "";
        if (roomy.matches) p.title.appendChild(p.btn); else p.title.textContent = p.name;
      });
    };
    pick(0);
    arrange();
    if (roomy.addEventListener) roomy.addEventListener("change", arrange);
  }

  // Email switch on the contact connector. The address is decoded only on the
  // first tap, which shows it and opens an email; after that the switch copies it.
  var sw = document.querySelector("[data-email]");
  if (sw) {
    var label = sw.querySelector("[data-email-label]");
    var slot = document.querySelector("[data-email-slot]");
    var address = "", timer;
    var done = function (msg) {
      label.textContent = msg;
      clearTimeout(timer);
      timer = setTimeout(function () { sw.setAttribute("aria-pressed", "false"); label.textContent = "Copy email"; }, 2200);
    };
    sw.addEventListener("click", function () {
      sw.setAttribute("aria-pressed", "true");
      if (!address) {
        address = sw.getAttribute("data-email").split(" ").map(function (n, i) { return String.fromCharCode(n - i - 3); }).join("");
        var link = document.createElement("a");
        link.className = "email";
        link.href = "mailto:" + address;
        link.textContent = address;
        slot.appendChild(link);
        done("Opening email");
        link.click();
        return;
      }
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(address).then(function () { done("Copied!"); }, function () { done("Couldn’t copy"); });
      } else { done("Couldn’t copy"); }
    });
  }
})();

/* SW1: switch between the dark board and the daylight board, and remember it.
   The new theme floods out across the board from the switch. */
(function () {
  var sw = document.querySelector("[data-theme-switch]");
  if (!sw) return;
  var root = document.documentElement, label = sw.querySelector("[data-theme-label]");
  var meta = document.querySelector('meta[name="theme-color"]');
  function sync() {
    var light = root.getAttribute("data-theme") === "light";
    sw.setAttribute("aria-checked", String(light));
    label.textContent = light ? "Dark mode" : "Light mode";
    sw.setAttribute("aria-label", light ? "Switch to dark mode" : "Switch to light mode");
    if (meta) meta.setAttribute("content", light ? "#b7c5bc" : "#000000");
  }
  function apply(next) {
    root.setAttribute("data-theme", next);
    try { localStorage.setItem("theme", next); } catch (e) {}
    sync();
    root.dispatchEvent(new CustomEvent("themechange"));
  }
  // Fetch the light mode text face as you reach for the switch, before it is needed.
  sw.addEventListener("pointerenter", function () {
    if (document.fonts && document.fonts.load) document.fonts.load('500 1em "Atkinson Hyperlegible Next"');
  }, { once: true });
  sw.addEventListener("click", function () {
    var next = root.getAttribute("data-theme") === "light" ? "dark" : "light";
    if (!document.startViewTransition || window.matchMedia("(prefers-reduced-motion: reduce)").matches) { apply(next); return; }
    var r = sw.querySelector(".theme-sw__track").getBoundingClientRect();
    var x = r.left + r.width / 2, y = r.top + r.height / 2;
    var far = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
    root.classList.add("is-switching");
    var vt = document.startViewTransition(function () { apply(next); });
    vt.ready.then(function () {
      root.animate(
        { clipPath: ["circle(0px at " + x + "px " + y + "px)", "circle(" + far + "px at " + x + "px " + y + "px)"] },
        { duration: 650, easing: "cubic-bezier(.45, 0, .2, 1)", pseudoElement: "::view-transition-new(root)" }
      );
    }, function () {});
    vt.finished.then(function () { root.classList.remove("is-switching"); }, function () { root.classList.remove("is-switching"); });
  });
  sync();
})();
