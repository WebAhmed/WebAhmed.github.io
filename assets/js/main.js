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
