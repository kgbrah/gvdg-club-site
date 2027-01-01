// Inline "Inbox Zero" triage card on Admin › Today (lazy-loaded only when applications or donations are pending).
import React from "react";
import { Check, UserCheck } from "lucide-react";

import { adminRequest } from "./admin-api.js";
import { adminConfirm } from "./admin-dialogs.js";

const h = React.createElement;

function money(cents) {
  const amount = Math.round(Number(cents) || 0);
  return `$${amount % 100 ? (amount / 100).toFixed(2) : String(amount / 100)}`;
}

function dispatchRequest(name, detail = {}) {
  window.dispatchEvent(new CustomEvent(name, { detail }));
}

export function AdminTodayQuickTriage({ applicationCount = 0, donationCount = 0 }) {
  const [applications, setApplications] = React.useState([]);
  const [donations, setDonations] = React.useState([]);
  const [busyId, setBusyId] = React.useState("");
  const [status, setStatus] = React.useState("");

  React.useEffect(() => {
    if (!applicationCount) {
      setApplications([]);
      return undefined;
    }
    let active = true;
    function onApps(event) {
      const list = Array.isArray(event.detail?.applications) ? event.detail.applications : [];
      if (active) setApplications(list.slice(0, 3));
    }
    function onActionResult(event) {
      const id = String(event.detail?.id ?? "");
      if (!active) return;
      setBusyId((curr) => (curr === `app:${id}` ? "" : curr));
      if (event.detail?.ok === true) {
        setApplications((curr) => curr.filter((row) => String(row.id) !== id));
      }
    }
    window.addEventListener("gvdg:admin-membership-applications", onApps);
    window.addEventListener("gvdg:admin-membership-action-result", onActionResult);
    adminRequest("/admin/members/applications")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !Array.isArray(data?.applications)) return;
        setApplications(data.applications.slice(0, 3));
      })
      .catch(() => {});
    return () => {
      active = false;
      window.removeEventListener("gvdg:admin-membership-applications", onApps);
      window.removeEventListener("gvdg:admin-membership-action-result", onActionResult);
    };
  }, [applicationCount]);

  React.useEffect(() => {
    if (!donationCount) {
      setDonations([]);
      return undefined;
    }
    let active = true;
    adminRequest("/admin/donations")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !Array.isArray(data?.pending)) return;
        setDonations(data.pending.slice(0, 3));
      })
      .catch(() => {});
    return () => { active = false; };
  }, [donationCount]);

  async function approveApp(row) {
    const key = `app:${row.id}`;
    if (busyId) return;
    const paid = row?.payment?.status && row.payment.status !== "unpaid";
    if (!row.guest && !paid) {
      const ok = await adminConfirm({
        title: `Approve ${row.name} without recorded dues?`,
        message: "Dues are not marked paid yet. Approving creates their active club login right away.",
        confirmText: "Approve anyway",
      });
      if (!ok) return;
    }
    setBusyId(key);
    setStatus("");
    dispatchRequest("gvdg:admin-membership-approve-request", { id: row.id, name: row.name });
  }

  async function confirmDonation(row) {
    const key = `don:${row.id}`;
    if (busyId) return;
    const ok = await adminConfirm({
      title: "Confirm donation received?",
      message: `Mark ${row.memberName}'s ${money(row.amountCents)} donation as received and award karma?`,
      confirmText: "Confirm received",
    });
    if (!ok) return;
    setBusyId(key);
    setStatus("");
    try {
      const res = await adminRequest(`/admin/donations/${row.id}/review`, {
        method: "POST",
        body: { decision: "received", reason: "" },
      });
      if (res.ok) {
        setDonations((curr) => curr.filter((item) => item.id !== row.id));
        setStatus(`Confirmed ${row.memberName}'s ${money(row.amountCents)} donation.`);
        dispatchRequest("gvdg:admin-needs-refresh");
      } else {
        setStatus("Couldn't confirm donation. Open Donations to retry.");
      }
    } catch {
      setStatus("Couldn't confirm donation (network error).");
    } finally {
      setBusyId("");
    }
  }

  if (!applications.length && !donations.length) return null;

  return h("section", {
    "aria-label": "Quick clear",
    className: "admin-surface admin-quick-triage",
    "data-admin-quick-triage": "ready",
  }, [
    h("h3", { className: "admin-pane-kicker", key: "title" }, "Quick clear"),
    h("div", { className: "admin-quick-triage-list", key: "list" }, [
      ...applications.map((row) => h("div", {
        className: "admin-quick-triage-row",
        "data-quick-triage-app": String(row.id),
        key: `app-${row.id}`,
      }, [
        h("div", { className: "admin-quick-triage-copy", key: "copy" }, [
          h("strong", { key: "n" }, row.name || "Applicant"),
          h("span", { className: "admin-event-meta", key: "m" }, row.guest ? "Guest application" : "Member application"),
        ]),
        h("button", {
          className: "admin-btn secondary admin-quick-triage-btn",
          disabled: Boolean(busyId),
          key: "btn",
          onClick: () => { void approveApp(row); },
          type: "button",
        }, [
          h(UserCheck, { "aria-hidden": "true", key: "i", size: 15 }),
          busyId === `app:${row.id}` ? " Approving…" : " Approve",
        ]),
      ])),
      ...donations.map((row) => h("div", {
        className: "admin-quick-triage-row",
        "data-quick-triage-donation": String(row.id),
        key: `don-${row.id}`,
      }, [
        h("div", { className: "admin-quick-triage-copy", key: "copy" }, [
          h("strong", { key: "n" }, `${row.memberName || "Member"} · ${money(row.amountCents)}`),
          h("span", { className: "admin-event-meta", key: "m" }, "PayPal donation"),
        ]),
        h("button", {
          className: "admin-btn secondary admin-quick-triage-btn",
          disabled: Boolean(busyId),
          key: "btn",
          onClick: () => { void confirmDonation(row); },
          type: "button",
        }, [
          h(Check, { "aria-hidden": "true", key: "i", size: 15 }),
          busyId === `don:${row.id}` ? " Saving…" : ` Confirm ${money(row.amountCents)}`,
        ]),
      ])),
    ]),
    status ? h("p", { className: "al-note", key: "status", role: "status" }, status) : null,
  ]);
}
