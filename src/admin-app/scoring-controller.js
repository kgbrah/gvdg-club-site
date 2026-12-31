// Thin lazy wrapper so scoring-controller-impl.js loads on demand outside the initial Admin entry bundle.
const SCORING_EVENTS = [
  "gvdg:admin-scoring-load-events-request",
  "gvdg:admin-scoring-select-event-request",
  "gvdg:admin-scoring-start-request",
  "gvdg:admin-scoring-score-request",
  "gvdg:admin-scoring-override-request",
  "gvdg:admin-scoring-finalize-request",
  "gvdg:admin-scoring-reopen-request",
  "gvdg:admin-scoring-unlock-request",
  "gvdg:admin-scoring-cancel-request",
  "gvdg:admin-scoring-add-player-request",
  "gvdg:admin-scoring-move-card-request",
  "gvdg:admin-scoring-remove-player-request",
  "gvdg:admin-scoring-change-layout-request",
];

export function installScoringController(deps) {
  let impl = null;
  let pending = null;
  const buffered = [];
  const listeners = [];

  function detach() {
    while (listeners.length) {
      const [type, fn] = listeners.pop();
      window.removeEventListener(type, fn);
    }
  }

  function ensure() {
    if (impl) return Promise.resolve(impl);
    if (!pending) {
      pending = import("./scoring-controller-impl.js").then((mod) => {
        detach();
        impl = mod.installScoringController(deps);
        const queued = buffered.splice(0);
        for (const item of queued) {
          window.dispatchEvent(new CustomEvent(item.type, { detail: item.detail }));
        }
        return impl;
      }).catch((error) => {
        pending = null;
        throw error;
      });
    }
    return pending;
  }

  for (const type of SCORING_EVENTS) {
    const fn = (event) => {
      buffered.push({ type, detail: event.detail });
      void ensure().catch(() => {});
    };
    listeners.push([type, fn]);
    window.addEventListener(type, fn);
  }

  return {
    loadEvents: () => ensure().then((c) => c.loadEvents()),
    selectEvent: (detail) => ensure().then((c) => c.selectEvent(detail)),
    getEvents: () => (impl ? impl.getEvents() : []),
    closeWs: () => { if (impl) impl.closeWs(); },
  };
}
