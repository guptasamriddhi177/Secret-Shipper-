"use strict";
const form = document.getElementById("rsvp-form");
const button = document.getElementById("submit-rsvp");
const fields = document.getElementById("rsvp-fields");
const status = document.getElementById("rsvp-status");
const heading = document.getElementById("signup-title");
let endpoint = "";
let open = false;
let busy = false;

function show(message, kind = "info") {
  status.textContent = message;
  status.dataset.kind = kind;
}
function setOpen(value) {
  open = value;
  fields.disabled = !value;
  button.disabled = !value || busy;
  heading.textContent = value ? "You in?" : "Save your spot.";
  if (value && !busy) button.textContent = "RSVP ↗";
}
async function checkStatus() {
  if (busy) return;
  setOpen(false);
  show("Checking registration availability…");
  try {
    const origin = RSVP_API_ORIGIN.trim();
    if (origin) {
      const url = new URL(origin);
      if (url.protocol !== "https:" || url.username || url.password || url.pathname !== "/" || url.search || url.hash)
        throw new Error("Invalid API origin");
      endpoint = url.origin;
    } else {
      endpoint = location.origin;
      if (!/^https?:$/.test(location.protocol)) throw new Error("Start the local server");
    }
    const response = await fetch(endpoint + "/api/status", {cache:"no-store", credentials:"omit", signal:AbortSignal.timeout(10000)});
    const data = await response.json();
    if (!response.ok) throw new Error("Backend unavailable");
    setOpen(data.open === true);
    show(open ? "RSVPs are open." : "RSVPs are currently closed.", open ? "success" : "info");
  } catch {
    setOpen(false);
    show("Registration service is not connected. Please try again later.", "error");
  }
}
const email = document.getElementById("email");
const alias = document.getElementById("codename");
form.addEventListener("submit", async event => {
  event.preventDefault();
  if (!open || busy || !form.reportValidity()) return;
  busy = true;
  button.disabled = true;
  button.textContent = "Sending…";
  show("Submitting your RSVP…");
  try {
    const response = await fetch(endpoint + "/api/rsvp", {
      method:"POST", headers:{"Content-Type":"application/json"}, credentials:"omit",
      body: JSON.stringify({email:email.value, codename:alias.value, consent:document.getElementById("consent").checked, website:document.getElementById("website").value}),
      signal:AbortSignal.timeout(12000)
    });
    const data = await response.json();
    if (!response.ok || data.ok !== true) {
      show(typeof data.error === "string" ? data.error : "Could not submit. Try again later.", "error");
      return;
    }
    form.reset();
    setOpen(false);
    heading.textContent = "You're on the list.";
    show("RSVP received. If you registered before, your original RSVP stays unchanged.", "success");
    button.textContent = "RSVP received ✓";
    return;
  } catch {
    show("Couldn't confirm your RSVP. Check your connection and retry; retries won't create duplicates.", "error");
  } finally {
    busy = false;
    button.disabled = !open;
    if (open) button.textContent = "RSVP ↗";
  }
});
document.getElementById("retry-status").addEventListener("click", checkStatus);
checkStatus();
