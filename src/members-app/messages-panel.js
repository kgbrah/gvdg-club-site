import React from "react";
import { KarmaChip } from "../shared/karma.js";
import { ChevronLeft, Search } from "lucide-react";

import { requestJson } from "./api.js";
import { dashboardShowing } from "./dashboard-router.js";
import { selectDashboardTab } from "./dashboard-shell.js";
import { announceInboxChanged } from "./inbox-summary.js";
import { formatClubListTime } from "../shared/events-model.js";

const h = React.createElement;

function threadFromHash() {
  const hash = String(window.location.hash || "");
  const query = hash.includes("?") ? hash.slice(hash.indexOf("?") + 1) : "";
  const id = new URLSearchParams(query).get("thread");
  return /^\d{1,12}$/.test(id || "") ? id : null;
}

function messageWhen(value) {
  return formatClubListTime(value);
}

function memberDestination(href) {
  if (typeof href !== "string" || !href.startsWith("/gvdg-members.html#")) return null;
  if (href.includes("\\") || href.includes("://")) return null;
  const [tab, query = ""] = href.slice("/gvdg-members.html#".length).split("?");
  if (!/^[a-z0-9-]{1,40}$/.test(tab || "")) return null;
  return { tab, thread: new URLSearchParams(query).get("thread") };
}

export function blogStoryHref(href) {
  if (typeof href !== "string" || href.includes("\\") || href.includes("://")) return null;
  return /^\/gvdg-blog\.html#story\/[a-z0-9-]{1,80}$/i.test(href) ? href : null;
}

function setMessagesHash(id, replace) {
  const next = id ? "#messages?thread=" + id : "#messages";
  if (window.location.hash === next) return;
  const url = window.location.pathname + window.location.search + next;
  if (replace) window.history.replaceState(null, "", url);
  else window.location.hash = next;
}

function PeopleSearch({ token, onPick }) {
  const [query, setQuery] = React.useState("");
  const [people, setPeople] = React.useState([]);
  const [status, setStatus] = React.useState("loading");

  React.useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      requestJson("/me/messages/people?q=" + encodeURIComponent(query.trim()), { token, signal: controller.signal })
        .then((data) => {
          setPeople(Array.isArray(data?.people) ? data.people : []);
          setStatus("ready");
        })
        .catch((error) => {
          if (error?.name === "AbortError") return;
          setStatus("error");
        });
    }, 160);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [query, token]);

  return h("div", { className: "member-people-search" }, [
    h("label", { className: "member-people-search-field", key: "field" }, [
      h(Search, { size: 16, "aria-hidden": true, key: "icon" }),
      h("input", {
        key: "input",
        type: "search",
        value: query,
        maxLength: 40,
        placeholder: "Member name",
        "aria-label": "Find a member",
        autoComplete: "off",
        onChange: (event) => setQuery(event.target.value),
      }),
    ]),
    status === "error" ? h("p", { className: "player-card-meta", role: "status", key: "error" }, "Could not load members.") : null,
    people.length ? h("ul", { className: "member-list-rows", key: "list", style: { listStyle: "none", margin: 0, padding: 0 } }, people.map((person) => h("li", { key: person.memberId }, h("button", {
      type: "button",
      className: "member-list-row",
      onClick: () => onPick(person),
    }, h("span", { className: "member-list-copy" }, h("span", { className: "karma-line" }, [
      h("span", { className: "member-list-name", key: "name" }, person.name || "Member"),
      h(KarmaChip, { key: "karma", memberId: person.memberId }),
    ])))))) : null,
    status === "ready" && !people.length ? h("p", { className: "player-card-meta", key: "empty" }, query.trim() ? "No member matches that name." : "No other members to message yet.") : null,
  ]);
}

function Composer({ label, value, busy, error, onChange, onSubmit }) {
  return h("form", { className: "member-composer", onSubmit }, [
    h("textarea", {
      key: "input",
      rows: 2,
      maxLength: 500,
      value,
      "aria-label": label,
      placeholder: "Write a message",
      onChange: (event) => onChange(event.target.value),
    }),
    h("button", { className: "player-btn primary", type: "submit", disabled: busy || !value.trim(), key: "send" }, busy ? "Sending…" : "Send"),
    error ? h("p", { className: "player-card-meta member-composer-error", role: "status", key: "error" }, error) : null,
  ]);
}

function sendError(error) {
  return error?.status === 429 ? "That's a lot of messages. Wait a little, then try again." : "Could not send that.";
}

function DraftView({ token, person, onBack, onSent }) {
  const [text, setText] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");

  async function submit(event) {
    event.preventDefault();
    const body = text.trim();
    if (!body || busy) return;
    setBusy(true);
    setError("");
    try {
      const saved = await requestJson("/me/messages", { token, method: "POST", body: { to: person.memberId, body } });
      announceInboxChanged();
      onSent(String(saved.threadId));
    } catch (caught) {
      setError(sendError(caught));
      setBusy(false);
    }
  }

  return h("section", { className: "member-inbox member-thread", "aria-label": "New message" }, [
    h("button", { type: "button", className: "member-parent-link", onClick: onBack, key: "back" }, [
      h(ChevronLeft, { size: 16, "aria-hidden": true, key: "icon" }),
      "Inbox",
    ]),
    h("h2", { key: "who" }, [person.name || "Member", h(KarmaChip, { key: "karma", memberId: person.memberId })]),
    h(Composer, { label: "Message", value: text, busy, error, onChange: setText, onSubmit: submit, key: "composer" }),
  ]);
}

function ThreadView({ token, threadId, onBack }) {
  const [thread, setThread] = React.useState(null);
  const [messages, setMessages] = React.useState([]);
  const [missing, setMissing] = React.useState(false);
  const [text, setText] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const log = React.useRef(null);
  const lastMessageIdRef = React.useRef(null);

  const load = React.useCallback((quiet, signal) => requestJson("/me/messages/" + threadId, { token, signal }).then((data) => {
    if (signal?.aborted) return;
    setThread(data.thread || null);
    setMessages(Array.isArray(data.messages) ? data.messages : []);
    setMissing(false);
    announceInboxChanged();
  }).catch((caught) => {
    if (caught?.name === "AbortError" || signal?.aborted) return;
    if (caught?.status === 404) setMissing(true);
    else if (!quiet) setError("Could not load this conversation.");
  }), [threadId, token]);

  React.useEffect(() => {
    const controller = new AbortController();
    load(false, controller.signal);
    const timer = window.setInterval(() => {
      if (!document.hidden && dashboardShowing("messages")) load(true, controller.signal);
    }, 8000);
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [load]);

  React.useEffect(() => {
    const node = log.current;
    const latestId = messages.length ? (messages[messages.length - 1]?.id ?? messages.length) : null;
    if (!node || latestId === lastMessageIdRef.current) return;
    const initial = lastMessageIdRef.current === null;
    const nearBottom = node.scrollHeight - node.scrollTop - node.clientHeight < 120;
    lastMessageIdRef.current = latestId;
    if (initial || nearBottom) node.scrollTop = node.scrollHeight;
  }, [messages]);

  async function submit(event) {
    event.preventDefault();
    const body = text.trim();
    if (!body || busy) return;
    setBusy(true);
    setError("");
    try {
      const saved = await requestJson("/me/messages/" + threadId, { token, method: "POST", body: { body } });
      setText("");
      if (saved?.message) {
        setMessages((current) => current.some((row) => row.id === saved.message.id) ? current : current.concat(saved.message));
      }
      announceInboxChanged();
    } catch (caught) {
      setError(sendError(caught));
    } finally {
      setBusy(false);
    }
  }

  const name = thread?.with?.name || "Member";
  return h("section", { className: "member-inbox member-thread", "aria-label": "Conversation with " + name }, [
    h("button", { type: "button", className: "member-parent-link", onClick: onBack, key: "back" }, [
      h(ChevronLeft, { size: 16, "aria-hidden": true, key: "icon" }),
      "Inbox",
    ]),
    h("h2", { key: "who" }, missing ? "Conversation unavailable" : [name, h(KarmaChip, { key: "karma", memberId: thread?.with?.memberId })]),
    missing
      ? h("p", { className: "player-card-meta", key: "missing" }, "This conversation isn't available.")
      : h("div", { className: "member-message-log", ref: log, "aria-label": "Messages", key: "log" }, messages.map((message) => h("div", {
        className: "member-bubble" + (message.mine ? " is-mine" : ""),
        key: message.id,
      }, [
        h("p", { key: "body" }, message.body),
        messageWhen(message.at) ? h("time", { dateTime: message.at, key: "time" }, messageWhen(message.at)) : null,
      ]))),
    missing ? null : h(Composer, { label: "Reply", value: text, busy, error, onChange: setText, onSubmit: submit, key: "composer" }),
  ]);
}

export function markNoticesSeenLocal(notices, ids) {
  const rows = Array.isArray(notices) ? notices : [];
  const target = Array.isArray(ids) && ids.length ? new Set(ids) : null;
  return rows.map((row) => (!target || target.has(row.id) ? { ...row, seen: true } : row));
}

function InboxView({ token, onOpen }) {
  const [threads, setThreads] = React.useState([]);
  const [composing, setComposing] = React.useState(false);
  const [status, setStatus] = React.useState("loading");

  const loadThreads = React.useCallback((signal) => requestJson("/me/messages", { token, signal }).then((data) => {
    if (signal?.aborted) return;
    setThreads(Array.isArray(data?.threads) ? data.threads : []);
    setStatus("ready");
  }).catch((caught) => {
    if (caught?.name === "AbortError" || signal?.aborted) return;
    setStatus("error");
  }), [token]);

  React.useEffect(() => {
    const controller = new AbortController();
    loadThreads(controller.signal);
    const timer = window.setInterval(() => {
      if (!document.hidden && dashboardShowing("messages")) loadThreads(controller.signal);
    }, 20000);
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [loadThreads, token]);

  return h("section", { className: "member-inbox", "aria-label": "Messages" }, [
    h("div", { className: "member-inbox-toolbar", key: "toolbar" }, [
      h("p", { className: "player-card-meta", key: "note" }, "Direct messages stay between the two of you."),
      h("button", {
        type: "button",
        className: "player-btn" + (composing ? " primary" : ""),
        "aria-expanded": composing ? "true" : "false",
        onClick: () => setComposing((open) => !open),
        key: "new",
      }, composing ? "Close" : "New message"),
    ]),
    composing ? h(PeopleSearch, { token, onPick: (person) => onOpen({ draft: person }), key: "people" }) : null,
    h("div", { className: "member-inbox-threads player-card", key: "threads" }, [
      h("h2", { key: "title" }, "Conversations"),
      status === "loading" ? h("p", { className: "player-card-meta", key: "loading" }, "Loading messages…") : null,
      status === "error" ? h("p", { className: "player-card-meta", role: "status", key: "error" }, "Could not load messages.") : null,
      status === "ready" && !threads.length ? h("p", { className: "player-card-meta", key: "empty" }, "No messages yet. Start one with a member.") : null,
      threads.length ? h("div", { className: "member-list-rows", key: "rows" }, threads.map((thread) => h("button", {
        type: "button",
        className: "member-list-row" + (thread.unread ? " is-unread" : ""),
        key: thread.id,
        onClick: () => onOpen(String(thread.id)),
      }, [
        h("span", { className: "member-list-copy", key: "copy" }, [
          h("span", { className: "karma-line", key: "name" }, [
            h("span", { className: "member-list-name", key: "name" }, thread.with?.name || "Member"),
            h(KarmaChip, { key: "karma", memberId: thread.with?.memberId }),
          ]),
          h("small", { className: "member-list-meta", key: "preview" }, (thread.fromMe ? "You: " : "") + (thread.preview || "")),
        ]),
        h("span", { className: "member-thread-side", key: "side" }, [
          h("span", { className: "member-list-date", key: "when" }, messageWhen(thread.at)),
          thread.unread ? h("span", { className: "member-unread-count", key: "unread" }, thread.unread > 9 ? "9+" : String(thread.unread)) : null,
        ]),
      ]))) : null,
    ]),
  ]);
}

export function MemberMessagesPanel({ token }) {
  const [threadId, setThreadId] = React.useState(threadFromHash);
  const [draft, setDraft] = React.useState(null);

  React.useEffect(() => {
    const sync = () => {
      setThreadId(threadFromHash());
      setDraft(null);
    };
    window.addEventListener("hashchange", sync);
    window.addEventListener("popstate", sync);
    return () => {
      window.removeEventListener("hashchange", sync);
      window.removeEventListener("popstate", sync);
    };
  }, []);

  function open(target) {
    if (target && typeof target === "object") {
      setDraft(target.draft || null);
      setThreadId(null);
      setMessagesHash(null, true);
      return;
    }
    setDraft(null);
    setThreadId(target);
    setMessagesHash(target, !target);
  }

  if (draft) return h(DraftView, { token, person: draft, onBack: () => setDraft(null), onSent: (id) => open(id) });
  if (threadId) return h(ThreadView, { token, threadId, onBack: () => open(null) });
  return h(InboxView, { token, onOpen: open });
}

export function MemberNoticesPanel({ token }) {
  const [notices, setNotices] = React.useState([]);
  const [status, setStatus] = React.useState("loading");
  const [markingAll, setMarkingAll] = React.useState(false);
  const [actionError, setActionError] = React.useState("");

  const loadNotices = React.useCallback((signal) => requestJson("/me/notices", { token, signal }).then((data) => {
    if (signal?.aborted) return;
    setNotices(Array.isArray(data?.notices) ? data.notices : []);
    setStatus("ready");
  }).catch((caught) => {
    if (caught?.name === "AbortError" || signal?.aborted) return;
    setStatus("error");
  }), [token]);

  React.useEffect(() => {
    const controller = new AbortController();
    loadNotices(controller.signal);
    const timer = window.setInterval(() => {
      if (!document.hidden && dashboardShowing("notices")) loadNotices(controller.signal);
    }, 20000);
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [loadNotices, token]);

  const unseenCount = notices.filter((row) => !row.seen).length;

  async function markAllRead() {
    if (markingAll || unseenCount === 0) return;
    setMarkingAll(true);
    setActionError("");
    try {
      await requestJson("/me/notices/seen", { token, method: "POST", body: {} });
      setNotices((current) => markNoticesSeenLocal(current, null));
      announceInboxChanged();
    } catch {
      setActionError("Could not mark notifications read.");
    } finally {
      setMarkingAll(false);
    }
  }

  function openNotice(notice) {
    if (!notice.seen) {
      setNotices((current) => markNoticesSeenLocal(current, [notice.id]));
      requestJson("/me/notices/seen", { token, method: "POST", body: { ids: [notice.id] } })
        .catch(() => {})
        .finally(() => announceInboxChanged());
    }
    const storyHref = blogStoryHref(notice.href);
    if (storyHref) {
      window.location.href = storyHref;
      return;
    }
    const destination = memberDestination(notice.href);
    if (!destination) return;
    if (destination.tab === "messages" && /^\d{1,12}$/.test(destination.thread || "")) {
      window.location.hash = "#messages?thread=" + destination.thread;
      return;
    }
    selectDashboardTab(destination.tab);
  }

  return h("section", { className: "member-inbox member-notices", "aria-label": "Notifications", "data-member-notices": status }, [
    h("div", { className: "member-inbox-toolbar", key: "toolbar" }, [
      h("p", { className: "player-card-meta", key: "note" }, unseenCount > 0
        ? `${unseenCount} unread ${unseenCount === 1 ? "notification" : "notifications"}`
        : "All caught up."),
      h("button", {
        type: "button",
        className: "player-btn",
        disabled: markingAll || unseenCount === 0,
        "data-notices-mark-all": "true",
        onClick: () => { void markAllRead(); },
        key: "mark-all",
      }, markingAll ? "Marking…" : "Mark all read"),
    ]),
    actionError ? h("p", { className: "player-card-meta member-composer-error", role: "status", key: "action-error" }, actionError) : null,
    h("div", { className: "member-inbox-threads player-card", key: "list" }, [
      h("h2", { key: "title" }, "Updates"),
      status === "loading" ? h("p", { className: "player-card-meta", key: "loading" }, "Loading notifications...") : null,
      status === "error" ? h("p", { className: "player-card-meta", role: "status", key: "error" }, "Could not load notifications.") : null,
      status === "ready" && !notices.length ? h("p", { className: "player-card-meta", key: "empty" }, "No notifications yet.") : null,
      notices.length ? h("div", { className: "member-list-rows", key: "rows" }, notices.map((notice) => h("button", {
        type: "button",
        className: "member-list-row" + (notice.seen ? "" : " is-unread"),
        key: notice.id,
        onClick: () => openNotice(notice),
      }, [
        h("span", { className: "member-list-copy", key: "copy" }, [
          h("span", { className: "member-notices-title-line", key: "title-line" }, [
            h("span", { className: "member-list-name", key: "title" }, notice.title),
            !notice.seen ? h("span", { className: "member-notices-unread-pill", key: "new" }, "New") : null,
          ]),
          h("small", { className: "member-list-meta", key: "body" }, notice.body),
        ]),
        h("span", { className: "member-list-date", key: "when" }, messageWhen(notice.at)),
      ]))) : null,
    ]),
  ]);
}
