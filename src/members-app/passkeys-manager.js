import React from "react";
import { KeyRound, Pencil, Trash2 } from "lucide-react";

import { TOKEN_KEY, request, storageGet } from "./api.js";
import { memberConfirm } from "./member-dialogs.js";

const h = React.createElement;

function isValidBase64Url(value) {
  return typeof value === "string"
    && value.length > 0
    && value.length % 4 !== 1
    && /^[A-Za-z0-9_-]+$/.test(value);
}

async function syncAcceptedCredentials(rpId, userId, passkeys) {
  if (typeof window === "undefined" || !window.PublicKeyCredential?.signalAllAcceptedCredentials) return;
  const credentialIds = (Array.isArray(passkeys) ? passkeys : []).map((p) => p?.id).filter(Boolean);
  if (!rpId || !isValidBase64Url(userId) || !credentialIds.every(isValidBase64Url)) return;
  try {
    await window.PublicKeyCredential.signalAllAcceptedCredentials({
      rpId,
      userId,
      allAcceptedCredentialIds: credentialIds,
    });
  } catch (err) {
    console.warn("Passkey Signal API sync skipped:", err);
  }
}

export async function detectPasskeySupport() {
  if (typeof window === "undefined" || typeof window.PublicKeyCredential === "undefined") return false;
  if (typeof window.PublicKeyCredential.getClientCapabilities === "function") {
    try {
      const caps = await window.PublicKeyCredential.getClientCapabilities();
      if (caps && typeof caps.passkeyPlatformAuthenticator === "boolean") {
        return caps.passkeyPlatformAuthenticator || Boolean(caps.hybridTransport);
      }
    } catch {
      return true;
    }
  }
  return true;
}

function transportLabel(transports) {
  const list = Array.isArray(transports) ? transports : [];
  if (list.includes("internal") && list.includes("hybrid")) return "Synced passkey";
  if (list.includes("internal")) return "This device";
  if (list.includes("hybrid")) return "Phone / cross-device";
  if (list.includes("usb") || list.includes("nfc") || list.includes("ble")) return "Security key";
  return "Saved passkey";
}

function shortId(id) {
  const text = String(id || "");
  return text.length > 6 ? `…${text.slice(-6)}` : text;
}

function formatPasskeyDate(ts) {
  if (!Number.isFinite(ts) || ts <= 0) return "";
  try {
    return new Date(ts).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  } catch {
    return "";
  }
}

function passkeyMeta(item) {
  const parts = [];
  if (item.name) parts.push(transportLabel(item.transports));
  const added = formatPasskeyDate(item.createdAt);
  const used = formatPasskeyDate(item.lastUsedAt);
  if (used) parts.push(`Used ${used}`);
  else if (added) parts.push(`Added ${added}`);
  if (!parts.length) parts.push(`ID ${shortId(item.id)}`);
  return parts.join(" · ");
}

export function PasskeysManager({ refreshTick = 0, onStatus }) {
  const [state, setState] = React.useState({ loading: false, loaded: false, rpId: "", userId: "", passkeys: [] });
  const [editingId, setEditingId] = React.useState("");
  const [draftName, setDraftName] = React.useState("");
  const [busyId, setBusyId] = React.useState("");

  const load = React.useCallback(async () => {
    const token = storageGet(TOKEN_KEY);
    if (!token) return;
    setState((prev) => ({ ...prev, loading: !prev.loaded }));
    try {
      const data = await request("/me/passkeys", { token, cache: false });
      const passkeys = Array.isArray(data?.passkeys) ? data.passkeys : [];
      const rpId = typeof data?.rpId === "string" ? data.rpId : "";
      const userId = typeof data?.userId === "string" ? data.userId : "";
      setState({ loading: false, loaded: true, rpId, userId, passkeys });
      void syncAcceptedCredentials(rpId, userId, passkeys);
    } catch {
      setState((prev) => ({ ...prev, loading: false, loaded: true }));
    }
  }, []);

  React.useEffect(() => {
    void load();
  }, [load, refreshTick]);

  async function saveRename(event, item) {
    event.preventDefault();
    const token = storageGet(TOKEN_KEY);
    const name = draftName.trim();
    if (!token || !name) return;
    setBusyId(item.id);
    try {
      const res = await request(`/me/passkeys/${encodeURIComponent(item.id)}`, {
        method: "PATCH",
        token,
        body: { name },
      });
      const updated = typeof res?.name === "string" ? res.name : name;
      setState((prev) => ({
        ...prev,
        passkeys: prev.passkeys.map((p) => (p.id === item.id ? { ...p, name: updated } : p)),
      }));
      setEditingId("");
      setDraftName("");
      onStatus?.("Passkey renamed.");
    } catch {
      onStatus?.("Could not rename passkey.");
    } finally {
      setBusyId("");
    }
  }

  async function removeItem(item) {
    const label = item.name || transportLabel(item.transports);
    const ok = await memberConfirm({
      title: "Remove passkey?",
      message: `Remove "${label}" from your account? You can still sign in with your PIN or any other saved passkey.`,
      confirmText: "Remove passkey",
      tone: "danger",
    });
    if (!ok) return;
    const token = storageGet(TOKEN_KEY);
    if (!token) return;
    setBusyId(item.id);
    try {
      await request(`/me/passkeys/${encodeURIComponent(item.id)}`, { method: "DELETE", token });
      const next = state.passkeys.filter((p) => p.id !== item.id);
      setState((prev) => ({ ...prev, passkeys: next }));
      if (editingId === item.id) setEditingId("");
      onStatus?.("Passkey removed.");
      void syncAcceptedCredentials(state.rpId, state.userId, next);
    } catch {
      onStatus?.("Could not remove passkey.");
    } finally {
      setBusyId("");
    }
  }

  if (!state.loaded || (!state.loading && state.passkeys.length === 0)) return null;

  return h("div", { className: "member-passkey-list", "data-react-passkey-list": "ready", "aria-label": "Saved passkeys" }, [
    h("div", { className: "member-passkey-list-head", key: "head" }, [
      h("span", { key: "label" }, `Saved passkeys (${state.passkeys.length})`),
    ]),
    h("ul", { className: "member-passkey-items", key: "items" }, state.passkeys.map((item) => {
      const label = item.name || `${transportLabel(item.transports)} (${shortId(item.id)})`;
      const isEditing = editingId === item.id;
      const busy = busyId === item.id;
      return h("li", { className: "member-passkey-item", key: item.id, "data-passkey-id": item.id }, [
        isEditing
          ? h("form", { className: "member-passkey-rename", key: "rename", onSubmit: (e) => saveRename(e, item) }, [
            h("input", {
              "aria-label": "Passkey name",
              autoFocus: true,
              className: "member-passkey-input",
              disabled: busy,
              key: "input",
              maxLength: 60,
              onChange: (e) => setDraftName(e.target.value),
              placeholder: "e.g. iPhone 16, Work Mac",
              required: true,
              type: "text",
              value: draftName,
            }),
            h("button", { className: "member-passkey-act primary", disabled: busy || !draftName.trim(), key: "save", type: "submit" }, "Save"),
            h("button", { className: "member-passkey-act", disabled: busy, key: "cancel", onClick: () => setEditingId(""), type: "button" }, "Cancel"),
          ])
          : h("div", { className: "member-passkey-row", key: "row" }, [
            h(KeyRound, { className: "member-passkey-icon", size: 16, "aria-hidden": true, key: "icon" }),
            h("div", { className: "member-passkey-copy", key: "copy" }, [
              h("strong", { key: "name" }, label),
              h("small", { key: "meta" }, passkeyMeta(item)),
            ]),
            h("div", { className: "member-passkey-btns", key: "btns" }, [
              h("button", {
                "aria-label": `Rename ${label}`,
                className: "member-passkey-icon-btn",
                disabled: busy,
                key: "edit",
                onClick: () => { setEditingId(item.id); setDraftName(item.name || transportLabel(item.transports)); },
                title: "Rename passkey",
                type: "button",
              }, h(Pencil, { size: 15, "aria-hidden": true })),
              h("button", {
                "aria-label": `Remove ${label}`,
                className: "member-passkey-icon-btn danger",
                disabled: busy,
                key: "remove",
                onClick: () => removeItem(item),
                title: "Remove passkey",
                type: "button",
              }, h(Trash2, { size: 15, "aria-hidden": true })),
            ]),
          ]),
      ]);
    })),
  ]);
}
