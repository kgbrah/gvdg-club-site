// Thin lazy wrapper so registration-controller-impl.js loads on demand outside the initial Admin entry bundle.
const REGISTRATION_EVENTS = [
  "gvdg:admin-registration-event-select-request",
  "gvdg:admin-desk-request",
  "gvdg:admin-desk-tap-request",
  "gvdg:admin-registration-config-save-request",
  "gvdg:admin-registration-assign-request",
  "gvdg:admin-registration-ctp-add-request",
  "gvdg:admin-registration-ace-pot-action-request",
  "gvdg:admin-registration-roster-patch-request",
  "gvdg:admin-registration-roster-credit-request",
  "gvdg:admin-registration-manual-remove-request",
  "gvdg:admin-registration-remove-request",
  "gvdg:admin-registration-manual-player-add-request",
  "gvdg:admin-registration-members-add-request",
  "gvdg:admin-registration-ctp-winner-request",
  "gvdg:admin-registration-ctp-credit-request",
  "gvdg:admin-registration-ctp-delete-request",
];

export function installRegistrationController(deps) {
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
      pending = import("./registration-controller-impl.js").then((mod) => {
        detach();
        impl = mod.installRegistrationController(deps);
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

  for (const type of REGISTRATION_EVENTS) {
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
    setControlsState: (state) => {
      if (impl) impl.setControlsState(state);
      else void ensure().then((c) => c.setControlsState(state)).catch(() => {});
    },
  };
}
