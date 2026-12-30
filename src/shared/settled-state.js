import React from "react";

// A refresh that reports "loading" should not unmount the list already on screen.
// A different scope (filter, queue) still shows loading so stale rows are not
// left under a new query.
export function settleWhileLoading(previous, state, scopeKey) {
  const hold = Boolean(
    state
    && state.status === "loading"
    && previous
    && previous.scopeKey === scopeKey
    && previous.state
    && previous.state.status !== "loading",
  );
  if (hold) return { held: true, snapshot: previous, view: previous.state };
  return { held: false, snapshot: { scopeKey, state }, view: state };
}

export function useSettledWhileLoading(state, scope) {
  const [kept, setKept] = React.useState(null);
  const scopeKey = scope == null ? "" : String(scope);
  const next = settleWhileLoading(kept, state, scopeKey);
  React.useLayoutEffect(() => {
    if (!next.held && (kept?.scopeKey !== scopeKey || kept?.state !== state)) {
      setKept(next.snapshot);
    }
  }, [next.held, next.snapshot, kept, scopeKey, state]);
  return next.view;
}
