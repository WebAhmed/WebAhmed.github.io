(function () {
  document.documentElement.classList.add("js");

  // Mobile menu
  var toggle = document.querySelector(".menu-toggle");
  var nav = document.getElementById("site-nav");
  if (toggle && nav) {
    var setOpen = function (open) {
      toggle.setAttribute("aria-expanded", String(open));
      toggle.textContent = open ? "Close" : "Menu";
      nav.classList.toggle("is-open", open);
    };
    toggle.addEventListener("click", function () { setOpen(toggle.getAttribute("aria-expanded") !== "true"); });
    nav.addEventListener("click", function (e) { if (e.target.closest("a")) setOpen(false); });
    document.addEventListener("keydown", function (e) { if (e.key === "Escape") setOpen(false); });
  }

  // Local time in Jacksonville
  var clock = document.querySelector("[data-clock]");
  if (clock && window.Intl) {
    var fmt = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" });
    var tick = function () {
      clock.textContent = "It's " + fmt.format(new Date()).replace("AM", "am").replace("PM", "pm") + " in Jacksonville";
    };
    tick();
    setInterval(tick, 30000);
  }

  // Draw the underline under the email once, when the contact section scrolls into view
  var contact = document.querySelector(".contact");
  if (contact && "IntersectionObserver" in window) {
    var seen = new IntersectionObserver(function (entries) {
      if (entries[0].isIntersecting) { contact.classList.add("is-seen"); seen.disconnect(); }
    }, { threshold: 0.4 });
    seen.observe(contact);
  } else if (contact) {
    contact.classList.add("is-seen");
  }
})();

// The bench board: power switch, selectable LEDs, brightness dimmer
(function () {
  var bench = document.querySelector("[data-board]");
  if (!bench) return;
  var power = bench.querySelector("[data-power]");
  var leds = Array.prototype.slice.call(bench.querySelectorAll("[data-led]"));
  var title = bench.querySelector("[data-readout-title]");
  var text = bench.querySelector("[data-readout-text]");
  var dimmer = bench.querySelector("[data-dimmer]");
  var services = [];
  try { services = JSON.parse(document.getElementById("services-data").textContent); } catch (e) {}
  var on = false;
  var selected = -1;

  function show(t, d) { title.textContent = t; text.textContent = d; }

  function select(i) {
    selected = i;
    leds.forEach(function (led, j) {
      led.classList.toggle("is-selected", j === i);
      led.setAttribute("aria-pressed", String(j === i));
    });
    if (i >= 0 && services[i]) show(services[i].title, services[i].text);
  }

  function setPower(next) {
    on = next;
    bench.classList.toggle("is-on", on);
    power.setAttribute("aria-pressed", String(on));
    if (on) {
      select(selected >= 0 ? selected : 0);
    } else {
      select(-1);
      show("Board is off.", "Press the power switch to turn it back on.");
    }
  }

  function activate(el, fn) {
    el.addEventListener("click", fn);
    el.addEventListener("keydown", function (e) {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fn(); }
    });
  }

  activate(power, function () { setPower(!on); });
  leds.forEach(function (led, i) {
    activate(led, function () {
      if (!on) setPower(true);
      select(i);
    });
  });

  if (dimmer) {
    var setBright = function () { bench.style.setProperty("--bright", dimmer.value / 100); };
    dimmer.addEventListener("input", setBright);
    setBright();
  }

  // Power up once on load, as if someone just flipped the switch.
  var still = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  setTimeout(function () { if (!on) setPower(true); }, still ? 0 : 1400);
})();
