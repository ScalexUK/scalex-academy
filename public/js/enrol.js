(function () {
  "use strict";

  var WHATSAPP_NUMBER = "447356031478";

  // TikTok and eBay start on the 1st and 15th of every month. Start dates are
  // worked out from that rule, so the form can't go stale and offer dates that
  // have already passed. FIRST_START is the first 2027 batch.
  var FIRST_START = "2027-01-15";
  var DATES_SHOWN = 3;

  function upcomingStarts() {
    var now = new Date();
    var y = Number(FIRST_START.slice(0, 4));
    var m = Number(FIRST_START.slice(5, 7)) - 1;
    var today = now.getFullYear() + "-" + pad(now.getMonth() + 1) + "-" + pad(now.getDate());
    if (today > FIRST_START) { y = now.getFullYear(); m = now.getMonth(); }
    var out = [];
    while (out.length < DATES_SHOWN) {
      [1, 15].forEach(function (d) {
        var iso = y + "-" + pad(m + 1) + "-" + pad(d);
        if (iso >= FIRST_START && iso > today && out.length < DATES_SHOWN) out.push({ date: iso });
      });
      m += 1;
      if (m > 11) { m = 0; y += 1; }
    }
    return out;
  }

  function pad(n) { return (n < 10 ? "0" : "") + n; }

  // Facts the client hasn't given yet (Etsy fee and length; Amazon, Etsy and
  // Vinted start dates and class times) are never guessed: the form says they
  // are confirmed on WhatsApp.
  var TO_CONFIRM = "Confirmed on WhatsApp";
  var WEEKDAY_NOTE = "Monday to Friday, 1 hour daily \u00b7 Saturday Q&A session";
  var CONFIRM_NOTE = "We'll confirm your start date, class days and times with you on WhatsApp.";
  var PREFERENCE = [
    { id: "Morning", label: "Morning preferred", time: "exact time confirmed on WhatsApp" },
    { id: "Evening", label: "Evening preferred", time: "exact time confirmed on WhatsApp" }
  ];
  var DATE_TO_CONFIRM = [{ date: "tbc" }];

  var COURSES = {
    amazon: { name: "Amazon Mastery Training", feeGbp: 180, duration: "1 month", note: CONFIRM_NOTE, sessions: PREFERENCE, batches: DATE_TO_CONFIRM },
    tiktok: {
      name: "TikTok Seller Centre",
      feeGbp: 120,
      duration: "2 weeks",
      note: WEEKDAY_NOTE,
      sessions: [
        { id: "Morning", label: "Morning", time: "10:00–11:00 UK time" },
        { id: "Evening", label: "Evening", time: "20:00–21:00 UK time" }
      ],
      batches: upcomingStarts()
    },
    ebay: {
      name: "eBay Training",
      feeGbp: 120,
      duration: "2 weeks",
      note: WEEKDAY_NOTE,
      sessions: [
        { id: "Morning", label: "Morning", time: "11:00–12:00 UK time" },
        { id: "Evening", label: "Evening", time: "21:00–22:00 UK time" }
      ],
      batches: upcomingStarts()
    },
    etsy: { name: "Etsy Training", feeGbp: null, duration: TO_CONFIRM, note: CONFIRM_NOTE, sessions: PREFERENCE, batches: DATE_TO_CONFIRM },
    vinted: { name: "Vinted Training", feeGbp: 95, duration: "1 week", note: CONFIRM_NOTE, sessions: PREFERENCE, batches: DATE_TO_CONFIRM }
  };

  function feeText(course) { return course.feeGbp === null ? TO_CONFIRM : "£" + course.feeGbp; }

  var form = document.getElementById("enrol-form");
  if (!form) return;

  function byId(id) { return document.getElementById(id); }
  function val(id) { var el = byId(id); return el ? el.value.trim() : ""; }

  function fmtDate(iso) {
    if (iso === "tbc") return "2027 date confirmed on WhatsApp";
    var d = new Date(iso + "T00:00:00");
    if (isNaN(d.getTime())) return iso;
    return d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
  }

  function makeRef() {
    return "ENR-" + Math.random().toString(36).slice(2, 6).toUpperCase() +
      Date.now().toString(36).slice(-3).toUpperCase();
  }

  function currentCourse() {
    var picked = form.querySelector('input[name="course"]:checked');
    return COURSES[picked ? picked.value : "tiktok"];
  }

  /**
   * Radio "cards" hide the real input and show state via a .checked class,
   * so the visual state has to be synced by hand on every change.
   */
  function syncChecked(groupEl) {
    groupEl.querySelectorAll(".opt").forEach(function (opt) {
      var input = opt.querySelector("input");
      opt.classList.toggle("checked", !!(input && input.checked));
    });
  }

  function renderBatches() {
    var course = currentCourse();
    var group = byId("batch-group");
    group.innerHTML = course.batches.map(function (b, i) {
      return '<label class="opt' + (i === 0 ? " checked" : "") + '">' +
        '<input type="radio" name="batch" value="' + b.date + '"' + (i === 0 ? " checked" : "") + '>' +
        '<span class="opt-title">' + fmtDate(b.date) + "</span>" +
        "</label>";
    }).join("");
  }

  function renderSessions() {
    var course = currentCourse();
    var group = byId("session-group");
    var previous = form.querySelector('input[name="session"]:checked');
    var keep = previous ? previous.value : null;
    group.innerHTML = course.sessions.map(function (s) {
      var checked = s.id === keep;
      return '<label class="opt' + (checked ? " checked" : "") + '">' +
        '<input type="radio" name="session" value="' + s.id + '"' + (checked ? " checked" : "") + ">" +
        '<span class="opt-title">' + s.label + "</span>" +
        '<span class="opt-sub">' + s.time + "</span>" +
        "</label>";
    }).join("");
  }

  function updateSummary() {
    var course = currentCourse();
    var batch = form.querySelector('input[name="batch"]:checked');
    var session = form.querySelector('input[name="session"]:checked');

    byId("sum-course").textContent = course.name;
    byId("sum-batch").textContent = batch ? fmtDate(batch.value) : "Not selected";
    byId("sum-fee").textContent = feeText(course);
    byId("fee-amount").textContent = feeText(course);
    byId("sum-duration").textContent = course.duration;
    byId("sum-note").textContent = course.note;

    if (session) {
      var match = course.sessions.filter(function (s) { return s.id === session.value; })[0];
      byId("sum-session").textContent = match ? match.label + " (" + match.time + ")" : session.value;
    } else {
      byId("sum-session").textContent = "Not selected";
    }
  }

  function setError(fieldId, on) {
    var el = byId(fieldId);
    if (el) el.classList.toggle("has-error", !!on);
  }

  function collect() {
    var ok = true;
    var course = currentCourse();
    var data = {
      course: course,
      batch: form.querySelector('input[name="batch"]:checked'),
      session: form.querySelector('input[name="session"]:checked')
    };

    setError("f_batch", !data.batch);
    if (!data.batch) ok = false;

    setError("f_session", !data.session);
    if (!data.session) ok = false;

    data.fullName = val("full_name");
    setError("f_name", !data.fullName);
    if (!data.fullName) ok = false;

    data.email = val("email").replace(/\s+/g, "");
    var emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email);
    setError("f_email", !emailOk);
    if (!emailOk) ok = false;

    var code = val("wa_code");
    if (code === "other") code = val("wa_code_custom");
    var digits = val("wa_number").replace(/\D/g, "");
    var waOk = /^\+?\d{1,4}$/.test(code) && digits.length >= 7;
    setError("f_whatsapp", !waOk);
    if (!waOk) ok = false;
    data.whatsapp = code + " " + digits;

    data.country = val("country");
    setError("f_country", !data.country);
    if (!data.country) ok = false;

    data.city = val("city");
    setError("f_city", !data.city);
    if (!data.city) ok = false;

    data.altPhone = val("alt_phone");
    data.notes = val("notes");

    var paid = form.querySelector('input[name="paid"]:checked');
    data.paidStatus = paid ? paid.value : "No";
    if (data.paidStatus !== "No") {
      data.paidAmount = val("paid_amount");
      data.paidDate = val("paid_date");
      data.paidMethod = val("paid_method");
      data.paidRef = val("paid_ref");
    }

    var c1 = byId("consent_correct").checked;
    var c2 = byId("consent_use").checked;
    byId("f_consent1").classList.toggle("has-error", !c1);
    byId("f_consent2").classList.toggle("has-error", !c2);
    if (!c1 || !c2) ok = false;

    return ok ? data : null;
  }

  function sessionTime(data) {
    var match = data.course.sessions.filter(function (s) { return s.id === data.session.value; })[0];
    return match ? match.time : "";
  }

  function buildMessage(data, ref) {
    var lines = [
      "NEW ENROLMENT — ScaleX Academy UK",
      "Reference: " + ref,
      "",
      "COURSE",
      "Course: " + data.course.name,
      "Start date: " + fmtDate(data.batch.value),
      "Session: " + data.session.value + " (" + sessionTime(data) + ")",
      "Duration: " + data.course.duration,
      "Course fee: " + feeText(data.course),
      "",
      "STUDENT",
      "Name: " + data.fullName,
      "Email: " + data.email,
      "WhatsApp: " + data.whatsapp
    ];
    if (data.altPhone) lines.push("Alt phone: " + data.altPhone);
    lines.push("Country: " + data.country);
    lines.push("City: " + data.city);

    lines.push("", "PAYMENT");
    if (data.paidStatus === "No") {
      lines.push("Already paid: Not yet — please send bank transfer details");
    } else {
      lines.push("Already paid: " + data.paidStatus);
      if (data.paidAmount) lines.push("Amount paid: £" + data.paidAmount);
      if (data.paidDate) lines.push("Payment date: " + fmtDate(data.paidDate));
      if (data.paidMethod) lines.push("Method: " + data.paidMethod);
      if (data.paidRef) lines.push("Reference: " + data.paidRef);
    }

    if (data.notes) lines.push("", "NOTES", data.notes);

    return lines.join("\n");
  }

  function renderRecap(data, ref) {
    var rows = [
      ["Reference", ref],
      ["Course", data.course.name],
      ["Start date", fmtDate(data.batch.value)],
      ["Session", data.session.value + " (" + sessionTime(data) + ")"],
      ["Name", data.fullName],
      ["Email", data.email],
      ["WhatsApp", data.whatsapp],
      ["Course fee", feeText(data.course)]
    ];
    byId("recap").innerHTML = rows.map(function (r) {
      return "<tr><td>" + r[0] + "</td><td>" + escapeHtml(r[1]) + "</td></tr>";
    }).join("");
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  // ---------- Wiring ----------

  form.addEventListener("change", function (e) {
    var name = e.target.name;
    if (name === "course") {
      syncChecked(byId("course-group"));
      renderBatches();
      renderSessions();
    } else if (name === "batch") {
      syncChecked(byId("batch-group"));
    } else if (name === "session") {
      syncChecked(byId("session-group"));
    } else if (name === "paid") {
      syncChecked(byId("paid-group"));
      byId("paid-details").classList.toggle("hidden", e.target.value === "No");
    }

    if (e.target.id === "wa_code") {
      byId("wa_code_custom").classList.toggle("hidden", e.target.value !== "other");
    }

    updateSummary();
  });

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    var errBox = byId("form-error");
    errBox.classList.add("hidden");

    var data = collect();
    if (!data) {
      errBox.textContent = "Please check the highlighted fields above and tick both boxes.";
      errBox.classList.remove("hidden");
      var firstBad = form.querySelector(".has-error");
      if (firstBad) firstBad.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }

    var ref = makeRef();
    var link = "https://wa.me/" + WHATSAPP_NUMBER + "?text=" + encodeURIComponent(buildMessage(data, ref));

    // Opened synchronously inside the submit handler so browsers treat it as
    // user-initiated and don't block it as a popup.
    window.open(link, "_blank", "noopener");

    byId("ref-code").textContent = ref;
    renderRecap(data, ref);
    byId("wa-again").setAttribute("href", link);

    byId("copy-btn").onclick = function () {
      var text = buildMessage(data, ref);
      var done = function () {
        byId("copy-btn").textContent = "Copied!";
        setTimeout(function () { byId("copy-btn").textContent = "Copy details instead"; }, 1800);
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(done, done);
      } else {
        done();
      }
    };

    form.classList.add("hidden");
    byId("summary-card").classList.add("hidden");
    byId("success-card").classList.remove("hidden");
    window.scrollTo({ top: 0, behavior: "smooth" });
  });

  document.querySelectorAll("[data-year]").forEach(function (el) {
    el.textContent = new Date().getFullYear();
  });

  // enrol.html?course=amazon opens the form with that course already chosen.
  var wanted = new URLSearchParams(window.location.search).get("course");
  if (wanted && Object.prototype.hasOwnProperty.call(COURSES, wanted)) {
    form.querySelector('input[name="course"][value="' + wanted + '"]').checked = true;
    syncChecked(byId("course-group"));
  }

  renderBatches();
  renderSessions();
  updateSummary();
})();
