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
  if (!parts.length) return; // the 404 page has no sections to wire up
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
  // pointer or a finger, so routing it can wait for a quiet moment.
  var lens = board.querySelector("[data-lens]");
  var lensKey = "", lensTimer;
  function innerLayer() {
    clearTimeout(lensTimer);
    if (lens) lensTimer = setTimeout(xray, 900);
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
    booted = true; // the slow first run is only for a page that is standing still
    releaseNav();
    readTitles();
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

  // Section titles wait as noise and turn into words when you scroll to them. The real
  // letters stay in place, see-through, so nothing moves and the text is still
  // there for screen readers and search. The noise is drawn over them in CSS.
  function noise(ch) { // thin letters get thin noise, so it never piles up
    var set = /[iljtfr]/.test(ch) ? "|/1\\" : GLYPHS;
    return set[(Math.random() * set.length) | 0];
  }
  var sealed = reduce ? [] : parts.map(function (part) {
    var link = part.querySelector(".part__title[data-decode] a");
    if (!link) return null;
    var text = link.textContent;
    link.setAttribute("aria-label", text);
    link.textContent = "";
    var letters = text.split("").map(function (ch) {
      if (ch === " ") { link.appendChild(document.createTextNode(ch)); return null; }
      var s = document.createElement("span");
      s.className = "cipher";
      s.textContent = ch;
      s.setAttribute("data-noise", noise(ch));
      link.appendChild(s);
      return s;
    }).filter(Boolean);
    return { link: link, text: text, letters: letters };
  }).filter(Boolean);
  function readTitles() {
    var atEnd = window.scrollY + window.innerHeight >= doc.scrollHeight - 4;
    var line = window.innerHeight * (atEnd ? 1 : 0.72);
    sealed = sealed.filter(function (t) {
      var r = t.link.getBoundingClientRect();
      if (r.bottom < 0 || r.top > line) return true;
      unseal(t);
      return false;
    });
  }
  function unseal(t) {
    var start = performance.now(), dur = 200 + t.letters.length * 20, last = 0;
    (function frame(now) {
      var p = (now - start) / dur, flip = now - last > 45;
      if (flip) last = now;
      t.letters.forEach(function (s, i) {
        if (p >= 0.25 + 0.75 * (i / t.letters.length)) s.classList.remove("cipher");
        else if (flip) s.setAttribute("data-noise", noise(s.textContent));
      });
      if (p < 1) { requestAnimationFrame(frame); return; }
      t.link.textContent = t.text;
      t.link.removeAttribute("aria-label");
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
  function relayout() { route(); aim(); readTitles(); if (!raf) raf = requestAnimationFrame(tick); }
  window.addEventListener("resize", function () { clearTimeout(resizeTimer); resizeTimer = setTimeout(relayout, 120); });
  window.addEventListener("scroll", onScroll, { passive: true });

  function boot() {
    route();
    reached = reduce ? trunk.bottom : trunk.top;
    if (!reduce) decode(document.querySelector(".name"));
    aim();
    paint();
    readTitles();
    raf = requestAnimationFrame(tick);
  }
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(boot); else boot();
  window.addEventListener("load", function () { route(); });
  doc.addEventListener("boardresize", relayout);
  // Light mode sets its text in another face, so the wiring is measured again.
  doc.addEventListener("themechange", function () {
    relayout();
    var was = board.offsetHeight;
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { if (board.offsetHeight !== was) relayout(); });
  });
})();

/* Sound, made on the spot by the browser, so there are no files to load. It is
   off until someone turns it on. The hardware below calls these as it runs:
   level sounds (fan, meter, morse) are told how loud to be on every frame. */
var boardSound = (function () {
  var Ctx = window.AudioContext || window.webkitAudioContext;
  var buttons = Array.prototype.slice.call(document.querySelectorAll("[data-sound]"));
  var ctx, master, hiss, on = false, levels = {};
  var none = function () {};
  if (!Ctx || !buttons.length) return { on: function () { return false; }, fan: none, meter: none, morse: none, pop: none, relay: none, power: none, dial: none, done: none };

  function start() {
    ctx = new Ctx();
    master = ctx.createGain();
    master.gain.value = 0;
    var soft = ctx.createDynamicsCompressor(); // no sudden peaks
    master.connect(soft); soft.connect(ctx.destination);
    hiss = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    var d = hiss.getChannelData(0);
    for (var i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    levels.fan = makeFan(); levels.meter = makeMeter(); levels.morse = makeMorse();
  }
  function node(type, freq, q) {
    var f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; if (q) f.Q.value = q; return f;
  }
  function gain(v, to) { var g = ctx.createGain(); g.gain.value = v; g.connect(to || master); return g; }
  function osc(type, freq, to) { var o = ctx.createOscillator(); o.type = type; o.frequency.value = freq; o.connect(to); o.start(); return o; }
  function noise(to) { var n = ctx.createBufferSource(); n.buffer = hiss; n.loop = true; n.connect(to); n.start(); return n; }
  function glide(param, v, t) { param.setTargetAtTime(v, ctx.currentTime, t || 0.05); }

  // Air through the blades, and the motor under it
  function makeFan() {
    var out = gain(0), tone = node("lowpass", 300), motor = gain(0.16, out), air = gain(0.6, out);
    tone.connect(air); noise(tone);
    var hum = osc("triangle", 60, motor);
    return function (v) { glide(out.gain, v * 0.12, 0.2); glide(tone.frequency, 220 + v * 430, 0.2); glide(hum.frequency, 50 + v * 45, 0.2); }; // a soft breeze, not a hair dryer
  }
  // Mains hum that climbs with the needle
  function makeMeter() {
    var out = gain(0), tone = node("lowpass", 500, 3);
    tone.connect(out);
    var a = osc("sawtooth", 100, tone), b = osc("sawtooth", 100.7, tone);
    return function (v) {
      glide(out.gain, v * 0.07); glide(tone.frequency, 300 + v * 1500);
      glide(a.frequency, 100 + v * 180); glide(b.frequency, 100.7 + v * 182);
    };
  }
  function makeMorse() {
    var out = gain(0);
    osc("sine", 620, out);
    return function (v) { glide(out.gain, v * 0.06, 0.006); };
  }
  // One short burst of noise: the body of every click
  function tap(freq, loud, long, wait) {
    var t = ctx.currentTime + (wait || 0), n = ctx.createBufferSource(), f = node("bandpass", freq, 1.4), g = gain(0);
    n.buffer = hiss; n.connect(f); f.connect(g);
    g.gain.setValueAtTime(loud, t); g.gain.exponentialRampToValueAtTime(0.0001, t + long);
    n.start(t, Math.random()); n.stop(t + long);
  }
  function thump(from, to, loud, long) {
    var t = ctx.currentTime, g = gain(0), o = ctx.createOscillator();
    o.frequency.setValueAtTime(from, t); o.frequency.exponentialRampToValueAtTime(to, t + long);
    g.gain.setValueAtTime(loud, t); g.gain.exponentialRampToValueAtTime(0.0001, t + long);
    o.connect(g); o.start(t); o.stop(t + long);
  }
  // A plain computer beep, rounded off a little
  function beep(freq, loud, long, wait) {
    var t = ctx.currentTime + (wait || 0), o = ctx.createOscillator(), f = node("lowpass", freq * 2.5), g = gain(0);
    o.type = "square"; o.frequency.value = freq; o.connect(f); f.connect(g);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(loud, t + 0.004);
    g.gain.setValueAtTime(loud, t + long - 0.015); g.gain.linearRampToValueAtTime(0, t + long);
    o.start(t); o.stop(t + long);
  }
  // Mains power coming up, or running down
  function surge(up) {
    var t = ctx.currentTime + 0.05, long = up ? 0.55 : 0.7, f = node("lowpass", 700), g = gain(0);
    f.connect(g);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.16, t + (up ? 0.3 : 0.04)); g.gain.exponentialRampToValueAtTime(0.0001, t + long);
    [1, 1.007].forEach(function (off) { // two a hair apart, so it throbs
      var o = ctx.createOscillator();
      o.type = "sawtooth"; o.connect(f);
      o.frequency.setValueAtTime((up ? 55 : 170) * off, t); o.frequency.exponentialRampToValueAtTime((up ? 170 : 40) * off, t + long);
      o.start(t); o.stop(t + long);
    });
  }
  function live(fn) { return function (v) { if (on && ctx.state === "running") fn(v); }; }
  var clunk = live(function () { tap(900, 0.5, 0.05); tap(2100, 0.35, 0.04, 0.045); });

  function set(next) {
    on = next;
    buttons.forEach(function (b) { b.setAttribute("aria-pressed", String(on)); });
    if (on && !ctx) start();
    if (!ctx) return;
    clearTimeout(set.rest);
    if (on) { ctx.resume().then(live(function () { beep(1000, 0.1, 0.16); }), none); glide(master.gain, 0.8, 0.02); }
    else { glide(master.gain, 0, 0.03); set.rest = setTimeout(function () { ctx.suspend(); }, 250); }
  }
  buttons.forEach(function (b) {
    b.hidden = false;
    b.addEventListener("click", function () { set(!on); });
  });
  document.addEventListener("visibilitychange", function () {
    if (!ctx || !on) return;
    if (document.hidden) ctx.suspend(); else ctx.resume();
  });
  // Buttons and links tick, and the email switch clunks. The theme switch and the
  // "What I do" names have sounds of their own, played where they are handled.
  document.addEventListener("click", function (e) {
    var hit = e.target.closest && e.target.closest("a, button");
    if (!hit || hit.matches("[data-sound], .fan-btn, .theme-sw, .service__pick")) return;
    if (hit.matches(".toggle")) clunk(); else live(function () { tap(2600, 0.3, 0.03); })();
  });
  return {
    on: function () { return on; },
    fan: live(function (v) { levels.fan(v); }),
    meter: live(function (v) { levels.meter(v); }),
    morse: live(function (v) { levels.morse(v); }),
    pop: live(function () { thump(170, 38, 0.4, 0.28); tap(1800, 0.5, 0.16); tap(3600, 0.4, 0.05, 0.12); tap(3000, 0.3, 0.04, 0.21); }),
    relay: live(function () { tap(1300, 0.45, 0.035); tap(700, 0.3, 0.05, 0.02); }),
    power: live(function (up) { thump(120, 55, 0.4, 0.09); tap(750, 0.7, 0.06); tap(1900, 0.4, 0.04, 0.05); surge(up); }), // the big switch: light is up, dark is down
    dial: live(function (n) { thump(210 + n * 35, 120, 0.25, 0.035); tap(1500 + n * 250, 0.6, 0.02); tap(2400 + n * 250, 0.35, 0.02, 0.055); }), // a notch per name
    done: live(function () { beep(880, 0.08, 0.07, 0.05); beep(1320, 0.08, 0.1, 0.15); })
  };
})();

/* Salvaged hardware, each piece with a job of its own:
   FAN1  blows air at the title, full blast when you point at it or press it
   M1    feeds its title down a copper trace until the fuse blows, when you point at it or press it
   D9    follows how fast you scroll
   OSC1  sends "hi there" in Morse code
   J1    one LED blinks when you press something, the other on its own traffic
   The Nixie tubes keep Jacksonville time and count the years. */
(function () {
  var reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  function find(sel) { return document.querySelector(sel); }
  function isOn(part) { return !!part && part.classList.contains("is-on"); }
  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
  function inView(el) { var r = el.getBoundingClientRect(); return r.bottom > 0 && r.top < window.innerHeight; }
  var fanPart = find('[data-part="U1"]'), meterPart = find('[data-part="U3"]');
  var barPart = find('[data-part="U5"]'), scopePart = find('[data-part="J3"]');

  // Splits a title into letters that can move or light up one by one. Returns
  // nothing while the title is still scrambled.
  function loosen(link) {
    if (!link || link.hasAttribute("aria-label")) return null; // set until it has been decoded
    var text = link.textContent, all = [];
    link.setAttribute("aria-label", text);
    link.textContent = "";
    text.split(" ").forEach(function (word, i) {
      if (i) link.appendChild(document.createTextNode(" "));
      var w = document.createElement("span");
      w.className = "loose";
      word.split("").forEach(function (ch) {
        var s = document.createElement("span");
        s.className = "loose";
        s.textContent = ch;
        w.appendChild(s);
        all.push(s);
      });
      link.appendChild(w);
    });
    return all;
  }
  // Sizes a canvas to its section, sharp on any screen, and wipes it.
  function fit(canvas, ctx, w, h) {
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var cw = Math.round(w * dpr), ch = Math.round(Math.max(h, 1) * dpr);
    if (canvas.width !== cw || canvas.height !== ch) {
      canvas.width = cw; canvas.height = ch;
      canvas.style.width = cw / dpr + "px"; canvas.style.height = ch / dpr + "px";
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
  }

  // The page ships the fan and the meter switched off: with reduced motion or no script they are
  // only pictures, so the keyboard and screen readers pass them by.
  if (!reduce) document.querySelectorAll(".fan-btn").forEach(function (btn) {
    btn.disabled = false;
    btn.removeAttribute("aria-hidden");
  });

  // On a touch screen a finger does what the mouse does: touching a gadget is
  // pointing at it, even at the start of a scroll. Each effect also shows itself
  // once when you first get to it: in full on a touch screen, and only halfway
  // with a mouse, so there is something left to finish by pointing at it.
  var touchOnly = window.matchMedia("(hover: none)").matches;
  var demos = [];
  function onTouch(btn, start, end, tease) {
    btn.addEventListener("pointerdown", function (e) { if (e.pointerType !== "mouse") { start(); wake(); } });
    ["pointerup", "pointercancel"].forEach(function (type) { btn.addEventListener(type, end); });
    // holding a finger down is not a request for the browser's own menu
    btn.addEventListener("contextmenu", function (e) { if (touchOnly) e.preventDefault(); });
    if (reduce) return;
    var demo = { el: btn, play: touchOnly ? start : tease, seen: 0 };
    demos.push(demo);
    btn.addEventListener("pointerenter", function () { demo.done = true; }); // found already
  }
  function runDemos(dt) {
    demos = demos.filter(function (d) {
      if (d.done) return false;
      var r = d.el.getBoundingClientRect(), mid = (r.top + r.bottom) / 2;
      d.seen = mid > window.innerHeight * 0.06 && mid < window.innerHeight * 0.62 ? d.seen + dt : 0;
      if (d.seen < 0.9) return true; // long enough for the title to be readable first
      d.play();
      return false;
    });
  }

  // A gadget stirs as the mouse gets near, before you are on it. 0 is far, 1 is there.
  var mouse = null;
  if (!touchOnly && !reduce) {
    window.addEventListener("pointermove", function (e) { mouse = e.pointerType === "mouse" ? { x: e.clientX, y: e.clientY } : null; }, { passive: true });
    document.documentElement.addEventListener("pointerleave", function () { mouse = null; });
  }
  function nearness(btn) {
    if (!mouse) return 0;
    var r = btn.getBoundingClientRect();
    var dx = Math.max(r.left - mouse.x, 0, mouse.x - r.right), dy = Math.max(r.top - mouse.y, 0, mouse.y - r.bottom);
    return clamp(1 - Math.sqrt(dx * dx + dy * dy) / 160, 0, 1);
  }

  // FAN1: blows air across the top of its section. A light breeze when idle.
  // Point at it or press it and it runs flat out: air streams from the blades
  // and the letters of the title lean and flutter in the wind. The air keeps to
  // the strip beside the title, clear of the text.
  var blades = find("[data-blades]"), blur = find(".fan__blur"), fanBtn = find("[data-fan]");
  var air = find("[data-air]"), airCtx = air && air.getContext && air.getContext("2d");
  var fanTitle = fanPart && fanPart.querySelector(".part__title a"), fanText = fanPart && fanPart.querySelector(".services");
  var angle = 0, spin = 0, power = 0, held = false, streaks = [], owed = 0, letters = null, airRgb = "";
  if (fanBtn) {
    fanBtn.addEventListener("click", function () { power = 2200; wake(); });
    fanBtn.addEventListener("pointerenter", function (e) { if (e.pointerType === "mouse") { held = true; wake(); } });
    fanBtn.addEventListener("pointerleave", function () { held = false; });
    onTouch(fanBtn, function () { power = 2200; }, function () { held = false; }, function () { power = 1700; });
    fanBtn.addEventListener("pointerdown", function (e) { if (e.pointerType !== "mouse") held = true; });
    document.documentElement.addEventListener("themechange", function () { airRgb = ""; });
  }
  function runFan(dt, now) {
    if (!blades || reduce) return;
    power = power > 30 ? power * Math.pow(0.45, dt) : 0;
    var want = isOn(fanPart) ? Math.max(150 + 350 * nearness(fanBtn), held ? 2200 : 0, power) : 0;
    spin += (want - spin) * Math.min(1, dt * (want > spin ? 3.5 : 1.3));
    angle = (angle + spin * dt) % 360;
    blades.setAttribute("transform", "rotate(" + angle.toFixed(2) + " 100 100)");
    var b = clamp((spin - 700) / 2500, 0, 0.4);
    blur.setAttribute("opacity", b.toFixed(3));
    blades.setAttribute("opacity", (1 - b * 0.9).toFixed(3));
    var wind = clamp((spin - 260) / 1500, 0, 1);
    fanBtn.classList.toggle("is-live", wind > 0.25);
    leanTitle(wind, now);
    boardSound.fan(inView(fanBtn) ? wind : 0);
    if (airCtx) blow(wind, dt);
  }
  function leanTitle(wind, now) {
    if (!letters) {
      if (!wind) return;
      letters = loosen(fanTitle);
      if (!letters) return;
    }
    letters.forEach(function (s, i) {
      // the letters nearest the fan catch the most wind
      var pull = wind * (0.65 + 0.35 * i / letters.length);
      var lean = pull * (17 + 7 * Math.sin(now / 70 - i * 0.9));
      s.style.transform = wind ? "translateX(" + (-pull * 3).toFixed(1) + "px) skewX(" + lean.toFixed(1) + "deg)" : "";
    });
  }
  function blow(wind, dt) {
    var part = fanPart.getBoundingClientRect();
    if (part.bottom < 0 || part.top > window.innerHeight) return;
    var fan = blades.ownerSVGElement.getBoundingClientRect(), title = fanTitle.getBoundingClientRect();
    var left = title.left - part.left, right = fan.left - part.left + 4;
    var top = fan.top - part.top + 6, bottom = Math.min(fan.bottom, fanText.getBoundingClientRect().top - 8) - part.top;
    fit(air, airCtx, part.width, bottom + 10);
    if (!airRgb) airRgb = getComputedStyle(document.documentElement).getPropertyValue("--signal-rgb");
    owed += dt * (isOn(fanPart) ? 3 + wind * 27 : 0);
    while (owed > 1) {
      owed--;
      streaks.push({ x: right, y: top + Math.random() * (bottom - top), v: 0.75 + Math.random() * 0.5, sway: Math.random() * 6.3, dust: Math.random() < 0.3 });
    }
    airCtx.lineCap = "round";
    streaks = streaks.filter(function (s) {
      s.x -= (90 + wind * 470) * s.v * dt;
      var far = (s.x - left) / Math.max(1, right - left); // 1 at the fan, 0 at the far end
      if (far <= 0) return false;
      var y = s.y + Math.sin(s.x / 60 + s.sway) * 4;
      airCtx.strokeStyle = airCtx.fillStyle = "rgba(" + airRgb + "," + (Math.min(1, far * 1.6) * (0.18 + wind * 0.14)).toFixed(2) + ")";
      airCtx.beginPath();
      if (s.dust) { airCtx.arc(s.x, y, 1.1, 0, 7); airCtx.fill(); return true; }
      airCtx.lineWidth = 1;
      airCtx.moveTo(s.x, y);
      airCtx.lineTo(Math.min(right, s.x + 10 + wind * 26), y + Math.sin((s.x + 30) / 60 + s.sway) * 2);
      airCtx.stroke();
      return true;
    });
  }

  // M1: measures the power going into its section's title. Point at it or press
  // it and the signal runs down a copper trace to the title, whose letters heat up
  // one by one while the needle climbs. At the top the fuse blows: sparks,
  // darkness, then the letters flicker back on. Left alone, a single pulse passes
  // now and then.
  var needle = find("[data-needle]"), meterBtn = find("[data-meter]"), sparkBox = find("[data-sparks]");
  var sparkCtx = sparkBox && sparkBox.getContext && sparkBox.getContext("2d");
  var meterTitle = meterPart && meterPart.querySelector(".part__title a");
  var steps = Array.prototype.slice.call(document.querySelectorAll(".chain li"));
  var pos = 0, vel = 0, load = 0, feeding = false, teasing = false, pressed = false, blown = -1;
  var bulbs = null, sparks = [], kickAt = 0, kick = 0, pulse = -1, glint = 0, hotRgb = "";
  var feed = find("[data-feed]"), wire = {}, restAt = 0; // a touch also ends in a click: it counts once
  if (meterBtn) {
    var feedAll = function () { if (blown < 0) { feeding = pressed = true; wake(); } };
    meterBtn.addEventListener("click", function () { if (performance.now() > restAt) feedAll(); });
    onTouch(meterBtn, function () { restAt = performance.now() + 6000; feedAll(); }, function () {}, function () { teasing = true; });
    meterBtn.addEventListener("pointerenter", function (e) { if (e.pointerType === "mouse" && blown < 0) { feeding = true; wake(); } });
    meterBtn.addEventListener("pointerleave", function () { if (!pressed) feeding = false; });
    document.documentElement.addEventListener("themechange", function () { hotRgb = ""; });
  }
  function runMeter(dt, now) {
    if (!needle) return;
    var on = isOn(meterPart), to = on ? 0.3 : 0;
    if (reduce) pos = to;
    else {
      if (on) to = runPower(dt, now);
      vel += ((to - pos) * 110 - vel * 9) * dt; pos += vel * dt; // sprung, so it overshoots
    }
    needle.setAttribute("transform", "rotate(" + (-50 + clamp(pos, -0.03, 1.06) * 100).toFixed(2) + " 110 150)");
  }
  // Moves the story along and returns where the needle should point.
  function runPower(dt, now) {
    if (!bulbs) bulbs = loosen(meterTitle);
    if (!bulbs) return 0.3;
    if (blown >= 0) {
      blown += dt;
      if (blown > 1 + bulbs.length * 0.09 + 0.4) blown = -1;
    } else if (feeding) {
      load += dt / 1.7;
      if (load >= 1) { load = 0; blown = 0; feeding = pressed = teasing = false; burst(); if (inView(meterBtn)) boardSound.pop(); }
    } else if (teasing) { // halfway up, then it lets go
      load += dt / 1.7;
      if (load >= 0.66) teasing = false;
    } else load = Math.max(0, load - dt / 0.6);
    if (now > kickAt) { // the idle pulse nudges the needle, and the last letter glints when it lands
      if (kickAt && blown < 0 && !load) { kick = 1; pulse = 0; }
      kickAt = now + 2600 + Math.random() * 2600;
    }
    if (load || blown >= 0) pulse = -1;
    if (pulse >= 0) { pulse += dt / 0.9; if (pulse >= 1) { pulse = -1; glint = 1; } }
    meterBtn.classList.toggle("is-live", load > 0 || (blown >= 0 && blown < 0.12));
    kick = Math.max(0, kick - dt * 2.6);
    glint = Math.max(0, glint - dt * 2);
    lightTitle();
    lightSteps();
    boardSound.meter(inView(meterBtn) ? load : 0);
    if (feed) runFeed(now);
    if (sparkCtx) drawSparks(dt);
    if (blown >= 0) return blown < 1 ? 0 : 0.3;
    return 0.3 + 0.16 * nearness(meterBtn) * (1 - load) + 0.74 * load + 0.22 * kick + (Math.random() - 0.5) * (0.02 + 0.1 * load);
  }
  function lightTitle() {
    var n = bulbs.length;
    bulbs.forEach(function (s, i) {
      var turn = n - 1 - i, heat = 0, out = false; // the letter nearest the meter goes first, once the signal has landed
      if (blown >= 0) {
        heat = blown < 0.12 ? 1 : 0;
        var back = 1 + turn * 0.09;
        out = blown >= 0.12 && (blown < back || (blown < back + 0.25 && Math.random() < 0.45));
      } else {
        heat = clamp(((load - 0.31) * 1.85 - turn / n) * 4, 0, 1) * (load > 0.7 ? 0.75 + Math.random() * 0.25 : 1);
        if (!turn) heat = Math.max(heat, glint * 0.8);
      }
      s.style.setProperty("--heat", heat.toFixed(2));
      s.classList.toggle("is-hot", heat > 0);
      s.classList.toggle("is-out", out);
    });
  }
  // The step lights below the meter double as its level lights while it is
  // feeding the title: blue, green, amber, and red as the needle gets there.
  function lightSteps() {
    var busy = load > 0 || (blown >= 0 && blown < 1);
    steps.forEach(function (li, i) {
      li.classList.toggle("is-level", busy);
      li.classList.toggle("is-reached", blown >= 0 ? blown < 0.12 : load > [0.05, 0.3, 0.55, 0.8][i]);
    });
  }
  function burst() {
    for (var i = 0; i < 16; i++) sparks.push({ x: null, y: 0, vx: -40 - Math.random() * 170, vy: -130 + Math.random() * 130, life: 0.5 + Math.random() * 0.4 });
  }
  // The feed: a copper trace etched from the meter to its title, with two spare
  // lines that end on vias. It is laid out again whenever either end moves.
  function layFeed() {
    var part = meterPart.getBoundingClientRect(), box = needle.ownerSVGElement.getBoundingClientRect(), title = meterTitle.getBoundingClientRect();
    var x0 = Math.round(box.left - part.left), x1 = Math.round(title.right - part.left + 16);
    var y0 = Math.round(box.top - part.top + box.height * 0.5), y1 = Math.round(title.top - part.top + title.height * 0.5);
    var key = [x0, x1, y0, y1].join();
    if (key === wire.key) return;
    wire.key = key; wire.x = x0; wire.y = y0;
    var span = x0 - x1, drop = y0 - y1, bend = x0 - Math.min(span * 0.3, 120);
    function path(shift, end) { // leaves the meter, steps over at 45 degrees, runs on to the title
      return "M" + x0 + "," + (y0 + shift) + " H" + (bend - shift * 0.4) + " L" + (bend - shift * 0.4 - Math.abs(drop)) + "," + (y1 + shift) + " H" + end;
    }
    var roomy = span > 260, d = path(0, x1);
    var up = x1 + span * 0.34, down = x1 + span * 0.16;
    feed.innerHTML = (roomy ? '<path class="cu" d="' + path(-8, up) + '"/><path class="cu" d="' + path(8, down) + '"/>' +
      '<circle class="busvia" cx="' + (up - 4) + '" cy="' + (y1 - 8) + '" r="3.5"/><circle class="busvia" cx="' + (down - 4) + '" cy="' + (y1 + 8) + '" r="3.5"/>' : "") +
      '<path class="cu" d="' + d + '"/><path class="glow" d="' + d + '"/><path class="lit" d="' + d + '"/><path class="pk pk--feed" d="' + d + '"/>' +
      '<rect class="feed__pad" x="' + (x1 - 5) + '" y="' + (y1 - 5) + '" width="10" height="10" rx="1"/>' +
      '<g class="feed__head"><circle class="head__halo" r="8"/><circle class="head__core" r="3"/></g>';
    wire.lit = feed.querySelector(".lit"); wire.glow = feed.querySelector(".glow"); wire.pk = feed.querySelector(".pk");
    wire.head = feed.querySelector(".feed__head"); wire.pad = feed.querySelector(".feed__pad");
    wire.len = wire.lit.getTotalLength();
  }
  function runFeed(now) {
    layFeed();
    // how far the signal has got, or the single pulse that passes when idle
    var reach = blown >= 0 ? (blown < 0.12 ? 1 : 0) : clamp(load * 3.2, 0, 1), full = reach === 1;
    var front = pulse >= 0 ? pulse : reach;
    [wire.lit, wire.glow].forEach(function (p) {
      p.style.strokeDasharray = pulse >= 0 ? "26 " + wire.len * 2 : wire.len + " " + wire.len;
      p.style.strokeDashoffset = pulse >= 0 ? 26 - pulse * wire.len : wire.len * (1 - reach);
    });
    var moving = front > 0 && front < 1, at = wire.lit.getPointAtLength(front * wire.len);
    wire.head.style.opacity = moving ? 1 : 0;
    wire.head.setAttribute("transform", "translate(" + at.x + "," + at.y + ")");
    wire.pk.classList.toggle("on", full);
    wire.pk.style.strokeDashoffset = -now * 0.16 % 61;
    wire.pad.classList.toggle("is-on", full);
  }
  function drawSparks(dt) {
    if (!sparks.length) return;
    if (!hotRgb) hotRgb = getComputedStyle(document.documentElement).getPropertyValue("--nixie-rgb");
    fit(sparkBox, sparkCtx, meterPart.offsetWidth, wire.y + 190);
    sparks = sparks.filter(function (s) {
      if (s.x === null) { s.x = wire.x; s.y = wire.y; }
      s.vy += 520 * dt; s.x += s.vx * dt; s.y += s.vy * dt; s.life -= dt;
      if (s.life <= 0) return false;
      sparkCtx.fillStyle = "rgba(" + hotRgb + "," + Math.min(1, s.life * 2.5).toFixed(2) + ")";
      sparkCtx.beginPath(); sparkCtx.arc(s.x, s.y, 1.5, 0, 7); sparkCtx.fill();
      return true;
    });
  }

  // D9: a load bar. It follows how fast you scroll and settles when you stop.
  var cells = Array.prototype.slice.call(document.querySelectorAll("[data-vbar] i"));
  var lastY = window.scrollY, lastT = performance.now(), speed = 0; // pixels per second, smoothed
  window.addEventListener("scroll", function () {
    var now = performance.now(), dt = Math.max(8, now - lastT);
    speed += (Math.min(Math.abs(window.scrollY - lastY) / dt * 1000, 6000) - speed) * 0.35;
    lastY = window.scrollY; lastT = now;
    wake();
  }, { passive: true });
  function runBar(dt) {
    speed *= Math.pow(0.12, dt);
    var full = isOn(barPart) ? 0.14 + Math.min(0.84, speed / 3600) + (reduce ? 0 : (Math.random() - 0.5) * 0.03) : 0;
    var lit = Math.round(clamp(full, 0, 1) * cells.length);
    cells.forEach(function (c, i) { c.classList.toggle("on", i < lit); });
  }

  // OSC1: "hi there" in Morse, running across the screen like tape. A dot is one
  // unit, a dash three. Each letter appears below once it has gone out.
  var trace = find("[data-scope]"), traceGlow = find("[data-scope-glow]");
  var scopeLamp = find("[data-scope-lamp]"), scopeWord = find("[data-scope-word]");
  var WORD = "HI THERE", MORSE = { H: "....", I: "..", T: "-", E: ".", R: ".-." };
  var tape = [], sent = [];
  WORD.split("").forEach(function (ch) {
    if (ch === " ") { sent.push(tape.length); tape.push(0, 0, 0, 0); return; }
    MORSE[ch].split("").forEach(function (m) {
      tape.push(1);
      if (m === "-") tape.push(1, 1);
      tape.push(0);
    });
    sent.push(tape.length - 1);
    tape.push(0, 0);
  });
  for (var gap = 0; gap < 14; gap++) tape.push(0);
  var clock = reduce ? sent[sent.length - 1] : 0;
  var heard = -1; // how much of the message has been heard, in units
  function level(u) { return u < 0 ? 0 : tape[Math.floor(u) % tape.length]; }
  function runScope(dt) {
    if (!trace) return;
    var on = isOn(scopePart);
    if (!on) return;
    if (!reduce) clock += dt * 6;
    var d = "", span = 26;
    for (var x = 20; x <= 170; x += 0.5) {
      var y = 92 - 44 * level(clock - (170 - x) / 150 * span) + (reduce ? 0 : (Math.random() - 0.5) * 1.2);
      d += (d ? " L" : "M") + x + " " + y.toFixed(1);
    }
    trace.setAttribute("d", d);
    traceGlow.setAttribute("d", d);
    scopeLamp.classList.toggle("on", !!level(clock));
    // With sound on, the message is heard once each time you arrive, from its first letter
    var here = boardSound.on() && inView(trace);
    if (here && heard < 0) heard = clock = 0;
    if (!here) heard = -1;
    else if (heard < tape.length) heard += dt * 6;
    boardSound.morse(here && heard < tape.length ? level(clock) : 0);
    var at = clock % tape.length;
    var word = WORD.slice(0, sent.filter(function (end) { return at >= end; }).length);
    if (scopeWord.textContent !== word) scopeWord.textContent = word;
  }

  // J1: tx blinks when you press a key, click or tap. rx has traffic of its own.
  var tx = find('[data-act="tx"]'), rx = find('[data-act="rx"]'), txUntil = 0, rxFlip = 0;
  ["pointerdown", "keydown"].forEach(function (type) {
    window.addEventListener(type, function () { txUntil = performance.now() + 320; wake(); }, { passive: true });
  });
  function runActivity(now) {
    if (!tx || !rx || reduce) return;
    tx.classList.toggle("on", now < txUntil && now % 110 < 60);
    if (now > rxFlip) {
      var lit = rx.classList.toggle("on", isOn(fanPart) && !rx.classList.contains("on"));
      rxFlip = now + (lit ? 50 : Math.random() < 0.7 ? 70 : 900 + Math.random() * 1800);
    }
  }

  // Current on the copper: a steady flow.
  function runPackets(dt) {
    if (reduce || !window.boardPackets) return;
    window.boardPackets.forEach(function (pk) {
      pk.off -= 60 * dt * pk.rate;
      pk.el.style.strokeDashoffset = pk.off.toFixed(1);
    });
  }

  var raf = 0, prev = 0;
  function wake() { if (!raf) { prev = performance.now(); raf = requestAnimationFrame(loop); } }
  function loop(now) {
    raf = 0;
    var dt = clamp((now - prev) / 1000, 0, 0.05); prev = now;
    runDemos(dt); runFan(dt, now); runMeter(dt, now); runBar(dt); runScope(dt); runActivity(now); runPackets(dt);
    if (!reduce && !document.hidden) raf = requestAnimationFrame(loop);
  }
  [fanPart, meterPart, barPart, scopePart].forEach(function (p) { if (p) p.addEventListener("poweron", wake); });
  document.querySelectorAll("[data-part]").forEach(function (p) { p.addEventListener("poweron", boardSound.relay); });

  // Experience: each entry's LED lights when you reach it, and the bar to the
  // next one charges with scroll, draining again if you scroll back up.
  var jobs = Array.prototype.slice.call(document.querySelectorAll(".job"));
  if (jobs.length) {
    var jobRaf = 0;
    var fillJobs = function () {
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
    window.addEventListener("scroll", function () { if (!jobRaf) jobRaf = requestAnimationFrame(fillJobs); }, { passive: true });
    window.addEventListener("resize", fillJobs);
    fillJobs();
  }

  // Work lamp follows the pointer across the board.
  var board = document.querySelector("[data-board]");
  var lamp = document.querySelector(".lamp");
  var lens = document.querySelector("[data-lens]");
  var nameEl = document.querySelector(".name");
  if (board && lamp) {
    var moveLamp = function (px, py) {
      var r = board.getBoundingClientRect();
      lamp.style.setProperty("--lx", px - r.left + "px");
      lamp.style.setProperty("--ly", py - r.top + "px");
    };
    var moveLens = function (px, py) {
      if (!lens) return;
      var r = board.getBoundingClientRect(), x = px - r.left, y = py - r.top, half = lens.offsetWidth / 2;
      lens.style.transform = "translate(" + (x - half) + "px," + (y - half) + "px)";
      lens.firstElementChild.style.transform = "translate(" + (half - x) + "px," + (half - y) + "px)";
      lens.classList.add("is-on");
    };
    var lightName = function (px, py) {
      if (!nameEl) return;
      var n = nameEl.getBoundingClientRect();
      nameEl.style.setProperty("--nx", (px - n.left) + "px");
      nameEl.style.setProperty("--ny", (py - n.top) + "px");
    };
    var dim = function () {
      lamp.style.setProperty("--lx", "-999px");
      if (lens) lens.classList.remove("is-on");
      if (nameEl) nameEl.style.setProperty("--nx", "-999px");
    };
    board.addEventListener("pointermove", function (e) {
      if (e.pointerType === "touch") return;
      moveLamp(e.clientX, e.clientY); moveLens(e.clientX, e.clientY); lightName(e.clientX, e.clientY);
    });
    board.addEventListener("pointerleave", function (e) { if (e.pointerType !== "touch") dim(); });
    // Touch: the name lights under the finger, and resting a finger on the board
    // brings up the X-ray. A plain scroll does neither, so scrolling stays smooth.
    var rest = 0, from = null, onName = false, xraying = false;
    var lift = function () { clearTimeout(rest); from = null; onName = xraying = false; dim(); };
    board.addEventListener("touchstart", function (e) {
      var t = e.touches[0];
      lift();
      from = { x: t.clientX, y: t.clientY };
      onName = !!e.target.closest(".name");
      if (onName) lightName(from.x, from.y);
      rest = setTimeout(function () { xraying = true; moveLens(from.x, from.y); }, 260);
    }, { passive: true });
    board.addEventListener("touchmove", function (e) {
      var t = e.touches[0];
      if (!from) return;
      if (onName) lightName(t.clientX, t.clientY);
      if (xraying) moveLens(t.clientX, t.clientY);
      else if (Math.abs(t.clientX - from.x) + Math.abs(t.clientY - from.y) > 8) clearTimeout(rest);
    }, { passive: true });
    board.addEventListener("touchend", lift);
    board.addEventListener("touchcancel", lift);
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

  // "What I do": a click on a name picks which text shows. Pages without script
  // keep all three in full.
  var services = document.querySelector(".services");
  if (services) {
    var items = Array.prototype.slice.call(services.querySelectorAll(".service"));
    var picks = items.map(function (li, i) {
      var title = li.querySelector(".service__title"), text = li.querySelector(".service__text");
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "service__pick";
      btn.textContent = title.textContent;
      text.id = "service-" + (i + 1);
      btn.setAttribute("aria-controls", text.id);
      btn.addEventListener("click", function () {
        var was = services.offsetHeight;
        pick(i);
        boardSound.dial(i);
        // stacked, the section fits the chosen text, so the wiring below it moves
        if (services.offsetHeight !== was) document.documentElement.dispatchEvent(new CustomEvent("boardresize"));
      });
      return { title: title, btn: btn };
    });
    var pick = function (n) {
      items.forEach(function (li, i) {
        li.classList.toggle("is-picked", i === n);
        picks[i].btn.setAttribute("aria-expanded", String(i === n));
      });
    };
    services.classList.add("services--pick");
    picks.forEach(function (p) {
      p.title.textContent = "";
      p.title.appendChild(p.btn);
    });
    pick(0);
  }

  // Email switch on the contact connector. The address is decoded only when the
  // switch is first flipped. It shows the address and a copy button, or hides them.
  var sw = document.querySelector("[data-email]");
  if (sw) {
    var label = sw.querySelector("[data-email-label]");
    var slot = document.querySelector("[data-email-slot]");
    var copy = document.createElement("button"), said = copy.appendChild(document.createElement("span"));
    copy.type = "button";
    copy.className = "testpoint";
    copy.insertAdjacentHTML("afterbegin", '<span class="tp" aria-hidden="true"></span>');
    said.textContent = "Copy email";
    var address = "", timer;
    var say = function (msg) {
      said.textContent = msg;
      clearTimeout(timer);
      timer = setTimeout(function () { said.textContent = "Copy email"; }, 2200);
    };
    copy.addEventListener("click", function () {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(address).then(function () { say("Copied!"); boardSound.done(); }, function () { say("Couldn’t copy"); });
      } else { say("Couldn’t copy"); }
    });
    sw.addEventListener("click", function () {
      var show = sw.getAttribute("aria-expanded") !== "true";
      sw.setAttribute("aria-expanded", String(show));
      label.textContent = show ? "Hide my email" : "Show my email";
      if (!show) { slot.textContent = ""; copy.remove(); }
      else {
        address = address || sw.getAttribute("data-email").split(" ").map(function (n, i) { return String.fromCharCode(n - i - 3); }).join("");
        var link = document.createElement("a");
        link.className = "email";
        link.href = "mailto:" + address;
        link.textContent = address;
        slot.appendChild(link);
        slot.after(copy);
      }
      document.documentElement.dispatchEvent(new CustomEvent("boardresize"));
    });
  }
})();

/* The slim menu: slides in once the header has scrolled away, and lights the
   LED of the section you are in. While it is away it can't be tabbed to. */
(function () {
  var dock = document.querySelector("[data-dock]"), header = document.querySelector(".site-header");
  if (!dock || !header) return;
  var links = Array.prototype.slice.call(dock.querySelectorAll('a[href^="#"]:not(.dock__top)'));
  var sections = links.map(function (a) { return document.querySelector(a.getAttribute("href")); });
  var now = -1, queued = false;
  function update() {
    queued = false;
    var h = window.innerHeight, page = document.documentElement;
    dock.classList.toggle("is-out", header.getBoundingClientRect().bottom < 0);
    var at = -1;
    sections.forEach(function (s, i) { if (s.getBoundingClientRect().top <= h * 0.4) at = i; });
    if (window.scrollY > 0 && window.scrollY + h >= page.scrollHeight - 4) at = sections.length - 1;
    if (at === now) return;
    now = at;
    links.forEach(function (a, i) { if (i === at) a.setAttribute("aria-current", "true"); else a.removeAttribute("aria-current"); });
    // on the narrowest phones the row scrolls sideways: keep the lit one in view
    if (at >= 0 && dock.scrollWidth > dock.clientWidth) dock.scrollLeft = links[at].offsetLeft - dock.clientWidth / 2 + links[at].offsetWidth / 2;
  }
  function queue() { if (!queued) { queued = true; requestAnimationFrame(update); } }
  window.addEventListener("scroll", queue, { passive: true });
  window.addEventListener("resize", queue);
  document.documentElement.addEventListener("boardresize", queue);
  update();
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
    boardSound.power(next === "light");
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
