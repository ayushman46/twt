/** "Cite" from outside the Shelf (the command palette): the page takes it up when it is open, or as soon as it opens. */
const EVENT = 'twtdash:cite';
let wanted = false;

export function requestCite() {
  wanted = true;
  window.dispatchEvent(new Event(EVENT));
}

/** Calls `begin` for a request that is waiting, and for every later one. Returns a function that stops that. */
export function onCiteRequest(begin: () => void): () => void {
  const take = () => {
    if (!wanted) return;
    wanted = false;
    begin();
  };
  take();
  window.addEventListener(EVENT, take);
  return () => window.removeEventListener(EVENT, take);
}
