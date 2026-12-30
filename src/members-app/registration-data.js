import React from "react";

import { invalidateMemberApiCache, requestJson } from "./api.js";
import { useSessionToken } from "./session-token.js";
import { EMPTY_PDGA_REGISTRATIONS, readPdgaRegistrations } from "./pdga-registrations.js";

const h = React.createElement;
const RegistrationContext = React.createContext(null);

const idleState = {
  status: "idle",
  events: [],
  scheduledEvents: [],
  registrations: [],
  casualRequests: [],
  paymentsConfig: { enabled: false },
  pdga: EMPTY_PDGA_REGISTRATIONS,
};

export function RegistrationProvider({ children }) {
  const token = useSessionToken();
  const [version, setVersion] = React.useState(0);
  const [state, setState] = React.useState(() => ({
    ...idleState,
    status: token ? "loading" : "idle",
  }));

  React.useEffect(() => {
    if (!token) {
      setState({ ...idleState });
      return undefined;
    }
    let cancelled = false;
    const controller = new AbortController();
    setState((current) => ({ ...current, status: "loading" }));
    Promise.all([
      requestJson("/payments/config", { signal: controller.signal }).catch(() => ({ enabled: false })),
      requestJson("/registration/open", { signal: controller.signal }).catch(() => ({ events: [] })),
      requestJson("/events", { signal: controller.signal }).catch(() => ({ events: [] })),
      requestJson("/my-registrations", { signal: controller.signal, token }).catch(() => ({ registrations: [] })),
      requestJson("/casual-rounds", { signal: controller.signal, token }).catch(() => ({ requests: [] })),
      // PDGA events members are registered for (checked hourly via PDGA's official API + PDGA Live); optional.
      requestJson("/pdga-registrations", { signal: controller.signal, token }).catch(() => EMPTY_PDGA_REGISTRATIONS),
    ]).then(([paymentsConfig, eventData, allEventData, registrationData, casualData, pdgaData]) => {
      if (cancelled) return;
      if (controller.signal.aborted) return;
      const openEvents = Array.isArray(eventData.events) ? eventData.events : [];
      const openIds = new Set(openEvents.map((row) => row?.id));
      const allEvents = Array.isArray(allEventData.events) ? allEventData.events : [];
      const scheduledEvents = allEvents.filter((row) =>
        row && (row.status === "scheduled" || row.status === "live") && !openIds.has(row.id) && Number(row.registration_open) !== 1,
      );
      setState({
        status: "ready",
        paymentsConfig: paymentsConfig || { enabled: false },
        events: openEvents,
        scheduledEvents,
        registrations: Array.isArray(registrationData.registrations) ? registrationData.registrations : [],
        casualRequests: Array.isArray(casualData.requests) ? casualData.requests : [],
        pdga: readPdgaRegistrations(pdgaData),
      });
    }).catch((error) => {
      if (cancelled) return;
      if (error.name !== "AbortError") setState((current) => ({ ...current, status: "error" }));
    });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [token, version]);

  const reload = React.useCallback(() => {
    invalidateMemberApiCache("/registration/open");
    invalidateMemberApiCache("/events");
    invalidateMemberApiCache("/my-registrations");
    invalidateMemberApiCache("/casual-rounds");
    invalidateMemberApiCache("/pdga-registrations");
    invalidateMemberApiCache("/shop/wallet");
    setVersion((current) => current + 1);
  }, []);
  const value = React.useMemo(() => ({ token, state, reload }), [token, state, reload]);
  return h(RegistrationContext.Provider, { value }, children);
}

export function useRegistrationData() {
  const value = React.useContext(RegistrationContext);
  if (!value) throw new Error("MemberRegistrationPanel requires RegistrationProvider");
  return value;
}
