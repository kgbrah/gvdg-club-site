function loadImage(src) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("image"));
    image.src = src;
  });
}

function jpegCanvas(source, maxEdge) {
  const width = source.videoWidth || source.naturalWidth || source.width;
  const height = source.videoHeight || source.naturalHeight || source.height;
  if (!width || !height) return "";
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) return "";
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.72);
}

export async function photoDataUrl(file) {
  const url = URL.createObjectURL(file);
  try {
    const image = await loadImage(url);
    return jpegCanvas(image, 1280);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function seekVideo(video, time) {
  if (Math.abs((video.currentTime || 0) - time) < 0.01 && video.readyState >= 2) {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (fn, arg) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      video.removeEventListener("seeked", onSeeked);
      video.removeEventListener("error", onError);
      fn(arg);
    };
    const onSeeked = () => finish(resolve);
    const onError = () => finish(reject, new Error("video"));
    const timer = window.setTimeout(() => finish(resolve), 4000);
    video.addEventListener("seeked", onSeeked, { once: true });
    video.addEventListener("error", onError, { once: true });
    video.currentTime = time;
  });
}

async function readVideoFrames(video, url) {
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  video.src = url;
  await new Promise((resolve, reject) => {
    video.onloadeddata = () => resolve();
    video.onerror = () => reject(new Error("video"));
  });
  const duration = Number.isFinite(video.duration) ? video.duration : 0;
  const times = [Math.min(0.15, Math.max(0, duration - 0.05))];
  if (duration > 0.8) times.push(duration * 0.5);
  if (duration > 1.6) times.push(Math.max(0, duration - 0.15));
  const frames = [];
  for (const time of times.slice(0, 3)) {
    await seekVideo(video, time);
    const frame = jpegCanvas(video, 960);
    if (frame) frames.push(frame);
  }
  return frames;
}

export async function videoFrames(file) {
  const video = document.createElement("video");
  const url = URL.createObjectURL(file);
  try {
    return await readVideoFrames(video, url);
  } finally {
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
}
