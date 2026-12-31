if (navigator.serviceWorker) {
  navigator.serviceWorker.register("/service-worker.js").catch(error => {
    console.warn("Crew konnte den Verbindungs-Hinweis nicht aktivieren.", error);
  });
}

const advertisement = document.querySelector<HTMLElement>('[data-public-advertisement]');
if (advertisement) {
  advertisement.hidden = false;
  window.addEventListener('pagehide', event => {
    if (event.persisted) advertisement.hidden = true;
  });
  window.addEventListener('pageshow', event => {
    if (event.persisted) location.reload();
  });
}
