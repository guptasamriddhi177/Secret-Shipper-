// Leave empty until a real, authorized public RSVP form URL is available.
// Set this to an HTTPS URL to enable the registration button.
const RSVP_URL = "";
const link = document.getElementById("rsvp-link");
const closed = document.getElementById("rsvp-closed");
const status = document.getElementById("rsvp-status");

if (RSVP_URL.trim()) {
  try {
    const url = new URL(RSVP_URL);
    if (url.protocol !== "https:") throw new Error("RSVP URL must use HTTPS");
    link.href = url.href;
    link.hidden = false;
    closed.hidden = true;
    status.textContent = "Continue to the official registration form.";
  } catch (error) {
    console.warn("RSVP configuration is invalid; registration remains closed.");
  }
}
