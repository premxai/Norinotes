/**
 * A stand-in for Lever's application page, for tests on 127.0.0.1. It behaves like the real one where that decides what
 * Nori may say: the location box is emptied when it is left without a choice, the resume is read by the site and typed
 * into empty boxes (wrongly here, on purpose), the button runs the browser's own checks and an invisible bot check, and
 * the form goes out as a plain form post that ends on /thanks. Written for these tests; none of it is Lever's code.
 */
export const PLACES = [
  { id: "1", name: "Portland, OR, USA" }, { id: "2", name: "Portland, ME, USA" }, { id: "3", name: "London, UK" },
];

export type LeverPage = {
  /** Shown above the form, as after a refused post. */
  error?: string;
  /** The bot check asks the person after the click. */
  captcha?: boolean;
  /** The site cannot read the resume. */
  unreadable?: boolean;
  /** Marks the location as required. */
  location?: boolean;
};

const box = (label: string, input: string, required = false) =>
  `<li class="application-question"><label><div class="application-label">${label}${required ? '<span class="required">✱</span>' : ""}</div><div class="application-field">${input}</div></label></li>`;

export const leverPage = (o: LeverPage = {}) => `<!doctype html><html><head><title>Acme - Engineer</title><style>
  .drop, .resume-upload-working, .resume-upload-success, .resume-upload-failure, #sign { display: none }
  #enclave { position: fixed; top: 0; left: 0; width: 1280px; height: 900px; visibility: hidden; border: 0; z-index: 9 }
</style></head><body>
${o.error ? `<div class="message-banner error">${o.error}</div>` : ""}
<form id="application-form" enctype="multipart/form-data" method="POST"><h4>Submit your application</h4><ul>
  <li class="application-question resume"><label><div class="application-label">Resume/CV</div><div class="application-field">
    <span class="filename"></span><span class="default-label">ATTACH RESUME/CV</span><input id="resume-upload-input" name="resume" type="file"><span class="resume-upload-failure">Couldn't auto-read resume.</span><span class="resume-upload-working">Analyzing resume...</span><span class="resume-upload-success">Success!</span></div></label></li>
  ${box("Full name", '<input type="text" name="name" required>', true)}
  ${box("Email", '<input type="email" name="email" required>', true)}
  ${box("Phone", '<input type="text" name="phone">')}
  <li class="application-question" data-qa="structured-contact-location-question"><label><div class="application-label">Current location ${o.location ? '<span class="required">✱</span>' : ""}</div><div class="application-field">
    <input class="location-input" type="text" name="location" ${o.location ? "required" : ""}><input type="hidden" name="selectedLocation"><div class="drop"><div class="dropdown-results"></div></div></div></label></li>
  ${box("Current company", '<input type="text" name="org">')}
  ${box("LinkedIn URL", '<input type="text" name="urls[LinkedIn]">')}
  ${box("Other website", '<input type="text" name="urls[Other]">')}
  <li class="application-question custom-question"><div class="application-label"><div class="text">Why do you want to work here?<span class="required">✱</span></div></div><div class="application-field"><textarea name="cards[1][field0]" required></textarea></div></li></ul>
  <div class="application-question"><label><div class="application-label">Disability status</div><select name="eeo[disability]"><option value="">Select ...</option><option>No, I do not have a disability</option><option>I do not want to answer</option></select></label></div>
  <div id="sign">${box("Name", '<input type="text" name="eeo[disabilitySignature]">')}${box("Date", '<input type="text" name="eeo[disabilitySignatureDate]">')}</div>
  <input type="hidden" name="h-captcha-response"><button id="real" type="submit" hidden></button>
  <button id="btn-submit" type="button">Submit application</button></form>
<iframe id="enclave" src="/hcaptcha-enclave.html#frame=enclave"></iframe>
<script>
  var $ = function (s) { return document.querySelector(s); }, touched = {}, places = [], timer;
  document.querySelectorAll("form [name]").forEach(function (e) { e.addEventListener("change", function () { touched[e.name] = true; }); });
  function guess(name, value) { var e = document.getElementsByName(name)[0]; if (e && !(touched[name] && e.value)) e.value = value; }
  $("#resume-upload-input").addEventListener("change", function () {
    $(".filename").textContent = this.files[0] ? this.files[0].name : "";
    $(".resume-upload-working").style.display = "inline";
    fetch("/parseResume${o.unreadable ? "?unreadable" : ""}", { method: "POST", body: "{}" }).then(function (r) { return r.json(); }).then(function (p) {
      $(".resume-upload-working").style.display = "none";
      $(p.ok ? ".resume-upload-success" : ".resume-upload-failure").style.display = "inline";
      if (!p.ok) return;
      guess("name", "Wrong Name"); guess("email", "wrong@example.test"); guess("phone", "000"); guess("org", "Wrong Company");
      guess("location", "London, UK"); guess("selectedLocation", '{"id":"3","name":"London, UK"}'); guess("urls[LinkedIn]", "https://example.test/wrong"); guess("urls[Other]", "https://example.test/guess");
    });
  });
  var loc = $("[name=location]"), id = $("[name=selectedLocation]"), drop = $(".drop"), list = $(".dropdown-results");
  loc.addEventListener("input", function () { drop.style.display = "block"; });
  loc.addEventListener("keydown", function () { clearTimeout(timer); timer = setTimeout(function () {
    list.innerHTML = "";
    if (loc.value) fetch("/searchLocations?text=" + encodeURIComponent(loc.value)).then(function (r) { return r.json(); }).then(function (p) {
      places = p; list.innerHTML = p.map(function (x, i) { return '<div data-i="' + i + '">' + x.name + "</div>"; }).join("");
    });
  }, 300); });
  loc.addEventListener("blur", function () { if (drop.style.display === "none" || !drop.style.display) return; drop.style.display = "none"; list.innerHTML = ""; loc.value = ""; id.value = ""; });
  list.addEventListener("mousedown", function (e) { drop.style.display = "none"; var p = places[e.target.dataset.i]; loc.value = p.name; id.value = JSON.stringify(p); list.innerHTML = ""; });
  $("[name='eeo[disability]']").addEventListener("change", function () { var on = !!this.value; $("#sign").style.display = on ? "block" : "none"; document.querySelectorAll("#sign input").forEach(function (e) { e.required = on; }); });
  function solved() { $("#enclave").style.visibility = "hidden"; $("[name=h-captcha-response]").value = "ok"; $("#real").click(); }
  function closed() { $("#enclave").style.visibility = "hidden"; }
  $("#btn-submit").addEventListener("click", function () { if (${!!o.captcha}) $("#enclave").style.visibility = "visible"; else solved(); });
</script></body></html>`;

/** What the page's bot check shows: one button that passes it, one that closes it. */
export const LEVER_CHECK = `<body style="margin:0"><button id="ok" style="width:400px;height:300px" onclick="parent.solved()">Verify</button><button id="close" onclick="parent.closed()">Close</button></body>`;
export const LEVER_THANKS = "<html><head><title>Acme</title></head><body><h3>Application submitted!</h3></body></html>";
