import React from "react";
import { KeyRound, LockKeyhole, Mail, UserRound } from "lucide-react";

const h = React.createElement;

export function request(eventName, detail = {}) {
  window.dispatchEvent(new CustomEvent(eventName, { detail }));
}

export function FormGroup({ label, htmlFor, hint, children, skipDescribe }) {
  const control = !skipDescribe && hint
    ? React.cloneElement(children, { "aria-describedby": htmlFor + "Hint", key: "input" })
    : React.cloneElement(children, { key: "input" });
  return h("div", { className: "form-group" }, [
    h("label", { className: "form-label", htmlFor, key: "label" }, label),
    control,
    hint ? h("p", { className: "form-hint", id: htmlFor + "Hint", key: "hint" }, hint) : null,
  ]);
}

export function AuthIcon({ mode }) {
  const Icon = mode === "profile" ? UserRound : mode === "pin" || mode === "reset" ? KeyRound : mode === "email" ? Mail : LockKeyhole;
  return h("div", { className: "login-icon", "aria-hidden": "true" }, h(Icon, { size: 28, strokeWidth: 1.8 }));
}

export function IconLabel({ icon, text }) {
  return h("span", { className: "auth-icon-label" }, [icon, h("span", { key: "text" }, text)]);
}

export function ErrorMessage({ form, state }) {
  return h("div", {
    className: `login-error${state.error ? " show" : ""}`,
    "data-react-auth-error": form,
    "data-react-auth-error-state": state.error ? "shown" : "empty",
    role: state.error ? "alert" : "status",
  }, state.error);
}

export function LoginForm({ active, supportsPasskeys, state, onValuesChange }) {
  const [showPin, setShowPin] = React.useState(false);
  const identifier = state.values.identifier || "";
  const pin = state.values.pin || "";
  const busy = Boolean(state.busyAction);
  const loginBusy = state.busyAction === "login";
  const passkeyBusy = state.busyAction === "passkey";

  return h("form", {
    className: "login-form",
    id: "loginForm",
    autoComplete: "on",
    hidden: !active,
    onSubmit: (event) => {
      event.preventDefault();
      request("gvdg:member-login-requested", { identifier, pin });
    },
  }, [
    h(FormGroup, {
      label: "Email, PDGA #, or UDisc username",
      htmlFor: "identifierInput",
      hint: "Whichever you registered with the club",
      key: "identifier",
    }, h("input", {
      type: "text",
      className: "form-input",
      id: "identifierInput",
      name: "identifier",
      autoComplete: "username",
      autoCorrect: "off",
      autoCapitalize: "none",
      spellCheck: false,
      enterKeyHint: "next",
      placeholder: "email@example.com, 12345, or UDisc handle",
      value: identifier,
      onChange: (event) => onValuesChange("login", { identifier: event.target.value }),
    })),
    h(FormGroup, {
      label: "PIN",
      htmlFor: "pinInput",
      hint: "New? Use the PIN you chose when you applied, or the temporary one from an admin",
      skipDescribe: true,
      key: "pin",
    }, h("div", { className: "pin-input-wrap", style: { position: "relative", display: "flex", alignItems: "center" } }, [
      h("input", {
        type: showPin ? "text" : "password",
        className: "form-input",
        id: "pinInput",
        name: "pin",
        "aria-describedby": "pinInputHint",
        inputMode: "numeric",
        autoComplete: "current-password",
        enterKeyHint: "done",
        maxLength: 4,
        placeholder: "4-digit PIN",
        style: { paddingRight: "4.2rem" },
        value: pin,
        key: "pin-field",
        onChange: (event) => onValuesChange("login", { pin: event.target.value }),
      }),
      h("button", {
        type: "button",
        className: "pin-visibility-btn",
        "aria-pressed": String(showPin),
        "aria-label": showPin ? "Hide PIN" : "Show PIN",
        key: "pin-toggle",
        style: {
          position: "absolute", right: "0.4rem", minHeight: "36px", minWidth: "48px",
          background: "transparent", border: "0", color: "var(--text-muted)",
          fontSize: "0.82rem", fontWeight: 700, cursor: "pointer",
        },
        onClick: () => setShowPin((v) => !v),
      }, showPin ? "Hide" : "Show"),
    ])),
    h("button", { type: "submit", className: "login-btn", disabled: busy, "data-react-auth-action": "login", key: "login" }, loginBusy ? "Please wait…" : "Log In"),
    h(ErrorMessage, { form: "login", state, key: "error" }),
    h("button", {
      type: "button",
      className: "login-forgot",
      disabled: busy,
      "data-react-auth-action": "reset-open",
      onClick: () => request("gvdg:member-reset-open", { identifier }),
      key: "forgot",
    }, "Forgot PIN?"),
    supportsPasskeys ? h("div", { className: "login-divider", key: "divider" }, h("span", null, "or")) : null,
    supportsPasskeys
      ? h("button", {
        type: "button",
        className: "login-btn login-btn-secondary",
        disabled: busy,
        "data-react-auth-action": "passkey",
        onClick: () => request("gvdg:member-passkey-login-requested"),
        key: "passkey",
      }, passkeyBusy ? "Please wait…" : h(IconLabel, { icon: h(KeyRound, { size: 17, strokeWidth: 2.2, key: "icon" }), text: "Log in with a passkey" }))
      : null,
    h("button", {
      type: "button",
      className: "login-btn login-btn-secondary",
      disabled: busy,
      "data-react-auth-action": "apply-open",
      onClick: () => request("gvdg:member-apply-open"),
      key: "apply",
    }, "Apply for a club login"),
  ].filter(Boolean));
}

export function guestSpotsText(spots) {
  if (!spots) return "Free for the first 100 players: sign up for events, keep score, post in Lost & Found and buy in the marketplace.";
  if (spots.left > 0) {
    return `Free promotion: ${spots.left} of ${spots.limit} guest spots left, with round history and stats included. Sign up for events, keep score, post in Lost & Found and buy in the marketplace.`;
  }
  return `All ${spots.limit} promotional guest spots are taken. A guest account still lets you sign up for events, keep score, post in Lost & Found and buy in the marketplace; round history and stats come with a club membership.`;
}
