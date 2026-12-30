// Shared wallet ledger formatting and drill-down component used by both the Wallets recent activity list
// (loaded eagerly in admin-app) and the full member balances pane (loaded lazily).
import React from "react";
import { adminRequest } from "./admin-api.js";

const h = React.createElement;

export function walletMoney(cents) {
  const value = Number(cents) || 0;
  const text = "$" + (Math.abs(value) / 100).toFixed(2);
  return value < 0 ? "-" + text : text;
}

const SOURCE_LABELS = {
  manual_adjustment: "Admin adjustment",
  store_purchase: "Pro shop purchase",
  order_reversal: "Pro shop refund",
  event_entry: "Event entry",
  event_payout: "Event payout",
  sheet_import: "Google Sheet balance",
};

function activityTime(iso) {
  const time = Date.parse(String(iso || "").replace(" ", "T") + (/[zZ]|[+-]\d\d:?\d\d$/.test(String(iso || "")) ? "" : "Z"));
  return Number.isFinite(time) ? new Date(time).toLocaleString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }) : "";
}

/** One ledger entry in words: what it was (and for which event or order), when, the signed amount, who posted it. */
export function describeWalletTx(tx, names = new Map()) {
  const source = String(tx?.source || "");
  const what = SOURCE_LABELS[source] || (source ? source.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase()) : "Wallet entry");
  const detail = tx?.event_name ? tx.event_name : tx?.event_id ? "Event #" + tx.event_id : tx?.order_id ? "Order #" + tx.order_id : "";
  const by = tx?.created_by ? names.get(String(tx.created_by)) || String(tx.created_by) : "";
  // A note that only repeats the label (e.g. "Event payout: <event>") adds nothing.
  const note = tx?.note && !(detail && String(tx.note).includes(detail)) ? String(tx.note) : "";
  return { id: tx?.id, when: activityTime(tx?.created_at), what, detail, note, amountCents: Number(tx?.amount_cents) || 0, by };
}

export function walletLedgerRows(transactions, { balanceCents = 0, newerCents = 0, names = new Map() } = {}) {
  let after = (Number(balanceCents) || 0) - (Number(newerCents) || 0);
  return (Array.isArray(transactions) ? transactions : []).map((tx) => {
    const row = { ...describeWalletTx(tx, names), balanceAfterCents: after };
    after -= row.amountCents;
    return row;
  });
}

export function signedMoney(cents) {
  return (cents > 0 ? "+" : cents < 0 ? "−" : "") + walletMoney(Math.abs(cents));
}

/** A member's transactions, newest first, 25 at a time. */
export function WalletLedger({ member, names }) {
  const [state, setState] = React.useState({ status: "loading", transactions: [], more: false, balanceCents: member.balanceCents });
  const load = React.useCallback(async (before) => {
    setState((current) => ({ ...current, status: before ? "more" : "loading" }));
    try {
      const response = await adminRequest(`/admin/wallets/${encodeURIComponent(member.memberId)}?page=1${before ? "&before=" + before : ""}`);
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error("load");
      setState((current) => ({
        status: "ready",
        balanceCents: Number(data.balance_cents) || 0,
        transactions: before ? current.transactions.concat(data.transactions || []) : (data.transactions || []),
        more: data.more === true,
      }));
    } catch {
      setState((current) => ({ ...current, status: "error" }));
    }
  }, [member.memberId]);
  React.useEffect(() => { load(null); }, [load, member.balanceCents]);
  const rows = walletLedgerRows(state.transactions, { balanceCents: state.balanceCents, names });
  const last = state.transactions[state.transactions.length - 1];
  return h("div", { className: "admin-wallet-ledger", "data-wallet-ledger": state.status }, [
    state.status === "loading" ? h("p", { className: "al-note", key: "loading" }, "Loading transactions…") : null,
    state.status === "error" ? h("p", { className: "al-note", role: "alert", key: "error" }, "Couldn't load transactions.") : null,
    state.status !== "loading" && !rows.length && state.status !== "error" ? h("p", { className: "al-note", key: "none" }, "No transactions yet.") : null,
    rows.length ? h("ol", { className: "admin-wallet-ledger-list", key: "list" }, rows.map((row) => h("li", { className: "admin-wallet-tx", "data-wallet-tx": row.id, key: row.id }, [
      h("div", { className: "admin-wallet-tx-top", key: "top" }, [
        h("span", { className: "admin-wallet-tx-what", key: "what" }, row.detail ? `${row.what}: ${row.detail}` : row.what),
        h("span", { className: "admin-wallet-tx-amount" + (row.amountCents < 0 ? " debit" : " credit"), key: "amount" }, signedMoney(row.amountCents)),
      ]),
      row.note ? h("div", { className: "admin-wallet-tx-note", key: "note" }, row.note) : null,
      h("div", { className: "admin-event-meta", key: "meta" }, [row.when, "balance after " + walletMoney(row.balanceAfterCents), row.by ? "by " + row.by : null].filter(Boolean).join(" · ")),
    ]))) : null,
    state.more ? h("button", { className: "admin-btn secondary", type: "button", key: "older", disabled: state.status === "more", onClick: () => load(last?.id) },
      state.status === "more" ? "Loading…" : "Show older transactions") : null,
  ]);
}
