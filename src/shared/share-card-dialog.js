import React from "react";
import { Copy, Download, Share2, X } from "lucide-react";

import { useAccessibleDialog } from "./a11y.js";
import {
  blogShareUrl,
  buildBlogShareText,
  canvasToPngBlob,
  renderBlogShareCanvas,
  shareCardFilename,
} from "./blog-share-card.js";

const h = React.createElement;

export function ShareCardDialog({
  open,
  onClose,
  post,
  dialogTitle = "Share recap card",
  imageAltPrefix = "Share card for",
}) {
  const titleId = React.useId();
  const { panelRef } = useAccessibleDialog({ open, onClose, labelledBy: titleId, label: dialogTitle });
  const [preview, setPreview] = React.useState({ url: "", blob: null, error: "" });
  const [status, setStatus] = React.useState("");

  React.useEffect(() => {
    if (!open || !post) return undefined;
    let active = true;
    let objectUrl = "";
    setStatus("");
    try {
      const siteLabel = typeof window !== "undefined" && window.location?.host ? window.location.host : "gvdgclub.com";
      const canvas = renderBlogShareCanvas(post, { siteLabel });
      canvasToPngBlob(canvas)
        .then((blob) => {
          if (!active) return;
          objectUrl = URL.createObjectURL(blob);
          setPreview({ url: objectUrl, blob, error: "" });
        })
        .catch(() => {
          if (active) setPreview({ url: "", blob: null, error: "Could not render share graphic on this device." });
        });
    } catch {
      setPreview({ url: "", blob: null, error: "Could not render share graphic on this device." });
    }
    return () => {
      active = false;
      if (objectUrl) {
        try { URL.revokeObjectURL(objectUrl); } catch {}
      }
      setPreview({ url: "", blob: null, error: "" });
    };
  }, [open, post]);

  const origin = typeof window !== "undefined" && window.location?.origin ? window.location.origin : "https://gvdgclub.com";
  const shareText = post ? buildBlogShareText(post, origin) : "";
  const shareUrl = post ? blogShareUrl(post, origin) : `${origin}/`;
  const filename = post ? shareCardFilename(post) : "gvdg-share.png";

  async function shareNative() {
    if (!post || typeof navigator === "undefined" || typeof navigator.share !== "function") return;
    try {
      const payload = { title: post.headline, text: shareText, url: shareUrl };
      if (preview.blob && typeof File === "function") {
        const file = new File([preview.blob], filename, { type: "image/png" });
        if (typeof navigator.canShare !== "function" || navigator.canShare({ files: [file] })) {
          await navigator.share({ title: post.headline, text: shareText, files: [file] });
          setStatus("Shared graphic.");
          return;
        }
      }
      await navigator.share(payload);
      setStatus("Shared link.");
    } catch (error) {
      if (error?.name !== "AbortError") setStatus("Share cancelled — try Download PNG or Copy caption.");
    }
  }

  async function copyCaption() {
    if (!shareText) return;
    try {
      await navigator.clipboard.writeText(shareText);
      setStatus("Copied caption and link.");
    } catch {
      setStatus("Clipboard blocked — copy the link from your browser.");
    }
  }

  const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";
  return h("dialog", {
    "aria-labelledby": titleId,
    className: "blog-share-dialog",
    "data-a11y-lock-scroll": "true",
    "data-blog-share-dialog": open ? "open" : "closed",
    ref: panelRef,
  }, [
    h("div", { className: "blog-share-head", key: "head" }, [
      h("h3", { className: "blog-share-title", id: titleId, key: "t" }, dialogTitle),
      h("button", { "aria-label": "Close share dialog", className: "blog-share-close", key: "x", onClick: onClose, type: "button" },
        h(X, { "aria-hidden": "true", size: 18 })),
    ]),
    preview.url
      ? h("img", { alt: `${imageAltPrefix} ${post?.headline || "club update"}`, className: "blog-share-preview", key: "img", src: preview.url })
      : preview.error
        ? h("p", { className: "blog-share-status err", key: "err", role: "alert" }, preview.error)
        : h("p", { className: "blog-share-status", key: "wait", role: "status" }, "Rendering share graphic…"),
    h("div", { className: "blog-share-actions", key: "actions" }, [
      canShare ? h("button", { className: "blog-share-primary", key: "share", onClick: () => { void shareNative(); }, type: "button" }, [
        h(Share2, { "aria-hidden": "true", key: "i", size: 16 }),
        " Share",
      ]) : null,
      preview.url ? h("a", {
        className: "blog-share-btn",
        download: filename,
        href: preview.url,
        key: "dl",
        onClick: () => setStatus("Downloaded PNG share card."),
      }, [
        h(Download, { "aria-hidden": "true", key: "i", size: 16 }),
        " Download PNG",
      ]) : null,
      h("button", { className: "blog-share-btn", key: "copy", onClick: () => { void copyCaption(); }, type: "button" }, [
        h(Copy, { "aria-hidden": "true", key: "i", size: 16 }),
        " Copy caption & link",
      ]),
    ]),
    status ? h("p", { className: "blog-share-status", key: "status", role: "status" }, status) : null,
  ]);
}
