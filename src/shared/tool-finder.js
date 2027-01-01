import React from "react";
import { Search } from "lucide-react";
import { requestCrottsHelp } from "./crotts-widget.js";
import { findTools } from "./app-navigation.js";

const h = React.createElement;

function isTypingTarget(node) {
  if (!node || typeof node !== "object") return false;
  const tag = String(node.tagName || "").toUpperCase();
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  return Boolean(node.isContentEditable);
}

export function ToolFinder({
  role = "member",
  isAdmin,
  onNavigate,
  extraResults,
  onSelectExtra,
  onOpenSearch,
  enableShortcut = false,
}) {
  const id = React.useId();
  const listId = `${id}-results`;
  const input = React.useRef(null);
  const onOpenSearchRef = React.useRef(onOpenSearch);
  const [query, setQuery] = React.useState("");
  const [open, setOpen] = React.useState(false);
  const [activeIndex, setActiveIndex] = React.useState(0);

  React.useEffect(() => {
    onOpenSearchRef.current = onOpenSearch;
  }, [onOpenSearch]);

  const trimmed = query.trim();
  const toolMatches = open ? findTools(query, { role, isAdmin }) : [];
  const entityMatches = open && trimmed && typeof extraResults === "function" ? extraResults(query) : [];
  const results = toolMatches.concat(Array.isArray(entityMatches) ? entityMatches : []);
  const showing = open && Boolean(trimmed);
  const clampedIndex = results.length ? Math.min(activeIndex, results.length - 1) : 0;

  React.useEffect(() => {
    if (!enableShortcut) return undefined;
    function onGlobalKeyDown(event) {
      const cmdK = (event.metaKey || event.ctrlKey) && String(event.key || "").toLowerCase() === "k";
      const slash = event.key === "/" && !event.metaKey && !event.ctrlKey && !event.altKey && !isTypingTarget(document.activeElement);
      if (!cmdK && !slash) return;
      event.preventDefault();
      input.current?.focus();
      setOpen(true);
      setActiveIndex(0);
      if (typeof onOpenSearchRef.current === "function") onOpenSearchRef.current();
    }
    window.addEventListener("keydown", onGlobalKeyDown);
    return () => window.removeEventListener("keydown", onGlobalKeyDown);
  }, [enableShortcut]);

  function choose(item) {
    if (!item) return;
    setOpen(false);
    setQuery("");
    setActiveIndex(0);
    if (item.kind && typeof onSelectExtra === "function") {
      onSelectExtra(item);
      return;
    }
    if (item.action === "help") requestCrottsHelp(() => input.current);
    else if (item.key) onNavigate(item.key);
    else if (item.href) location.assign(item.href);
  }

  function handleKeyDown(event) {
    if (event.key === "Escape" && open) {
      event.stopPropagation();
      setOpen(false);
      input.current?.focus();
      return;
    }
    if (!showing || !results.length) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((curr) => (curr + 1) % results.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((curr) => (curr - 1 + results.length) % results.length);
    }
  }

  function renderResultContent(item) {
    if (!item.subtitle && !item.badge) return item.label;
    return h("span", { className: "app-tool-row" }, [
      h("span", { className: "app-tool-row-main", key: "main" }, [
        h("span", { className: "app-tool-row-title", key: "t" }, item.label),
        item.subtitle ? h("span", { className: "app-tool-meta", key: "sub" }, item.subtitle) : null,
      ]),
      item.badge ? h("span", { className: "app-tool-badge", key: "badge" }, item.badge) : null,
    ]);
  }

  return h("div", {
    className: "app-tool-finder",
    onBlur: (event) => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); },
    onKeyDown: handleKeyDown,
  }, [
    h("form", {
      role: "search",
      "aria-label": role === "admin" ? "Admin tools" : "Member tools",
      key: "form",
      onSubmit: (event) => { event.preventDefault(); choose(results[clampedIndex] || results[0]); },
    }, [
      h("label", { htmlFor: id, key: "label", className: "app-tool-label" }, "Find a tool"),
      h("div", { className: "app-tool-field", key: "field" }, [
        h(Search, { "aria-hidden": true, size: 18, className: "app-tool-icon", key: "icon" }),
        h("input", {
          "aria-controls": showing ? listId : undefined,
          ref: input,
          id,
          value: query,
          type: "search",
          autoComplete: "off",
          placeholder: "Find a tool",
          key: "input",
          onChange: (event) => {
            setQuery(event.target.value);
            setOpen(true);
            setActiveIndex(0);
          },
          onFocus: () => {
            setOpen(true);
            if (typeof onOpenSearch === "function") onOpenSearch();
          },
        }),
        enableShortcut ? h("kbd", { "aria-hidden": "true", className: "app-tool-kbd", key: "kbd" }, "\u2318K") : null,
      ]),
    ]),
    showing ? h("div", { className: "app-tool-results", key: "results" }, results.length
      ? h("ul", { "aria-label": "Matching tools", id: listId }, results.map((item, idx) => {
        const active = idx === clampedIndex;
        const attrs = {
          "data-tool-kind": item.kind || "tool",
          "aria-current": active ? "true" : undefined,
        };
        return h("li", { key: item.key || item.label },
          item.href
            ? h("a", { ...attrs, href: item.href, onClick: () => { setOpen(false); setQuery(""); } }, renderResultContent(item))
            : h("button", { ...attrs, type: "button", onClick: () => choose(item) }, renderResultContent(item)));
      }))
      : h("p", { role: "status" }, "No matching tools.")) : null,
  ]);
}
