export const VISIBILITY_CHECK_JS = `() => ({
  visible: document.visibilityState === "visible",
  focused: document.hasFocus(),
})`;

export const DOM_EXTRACTION_JS = `() => {
  const hashStr = (str) => {
    let h = 2166136261;
    for (let i = 0; i < str.length; i += 1) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(16);
  };

  const compactSrc = (src) => {
    const clean = (src || "").trim();
    if (!clean) return "";
    if (clean.startsWith("data:")) return \`data:\${clean.length}:\${hashStr(clean)}\`;
    return clean.length > 200 ? \`\${clean.slice(0, 140)}#\${hashStr(clean)}\` : clean;
  };

  const isVisibleBox = (el, minW, minH, minMaxSide) => {
    const rect = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
    if (!rect || rect.width < minW || rect.height < minH) return null;
    if (Math.max(rect.width, rect.height) < minMaxSide) return null;
    const win = el.ownerDocument && el.ownerDocument.defaultView;
    const style = win ? win.getComputedStyle(el) : null;
    if (
      style &&
      (style.display === "none" || style.visibility === "hidden" || parseFloat(style.opacity || "1") === 0)
    ) {
      return null;
    }
    return rect;
  };

  const isTimerLike = (el) => {
    let cur = el;
    for (let depth = 0; cur && depth < 4; depth += 1) {
      const role = (cur.getAttribute && cur.getAttribute("role")) || "";
      if (role === "timer" || role === "progressbar") return true;
      const cls = typeof cur.className === "string" ? cur.className : "";
      const aria = (cur.getAttribute && cur.getAttribute("aria-label")) || "";
      if (/\\b(?:timer|countdown|clock|spinner|loading|loader)\\b/i.test(\`\${cur.id || ""} \${cls} \${aria}\`)) {
        return true;
      }
      cur = cur.parentElement;
    }
    return false;
  };

  const inNavOrFooter = (el) => Boolean(el.closest && el.closest("nav, footer"));
  const visuals = [];
  const visualSet = new Set();
  const pushVisual = (sig) => {
    if (!sig || visualSet.has(sig) || visuals.length >= 60) return;
    visualSet.add(sig);
    visuals.push(sig);
  };

  const imgAlts = [];
  const collectVisuals = (root) => {
    if (!root || !root.querySelectorAll) return;
    for (const img of Array.from(root.querySelectorAll("img"))) {
      const alt = (img.getAttribute("alt") || "").trim();
      if (alt.length >= 3) imgAlts.push(alt);
      if (inNavOrFooter(img)) continue;
      const rect = isVisibleBox(img, 24, 18, 48);
      if (!rect) continue;
      const src = compactSrc(img.currentSrc || img.getAttribute("src") || "");
      const w = img.naturalWidth || Math.round(rect.width);
      const h = img.naturalHeight || Math.round(rect.height);
      pushVisual(\`img:\${src}:\${w}x\${h}:\${alt.slice(0, 60)}\`);
    }
    for (const svg of Array.from(root.querySelectorAll("svg"))) {
      if (svg.parentElement && svg.parentElement.closest && svg.parentElement.closest("svg")) continue;
      if (inNavOrFooter(svg) || isTimerLike(svg)) continue;
      const rect = isVisibleBox(svg, 48, 24, 64);
      if (!rect) continue;
      pushVisual(\`svg:\${Math.round(rect.width)}x\${Math.round(rect.height)}:\${hashStr(svg.outerHTML.slice(0, 4000))}\`);
    }
    for (const canvas of Array.from(root.querySelectorAll("canvas"))) {
      if (inNavOrFooter(canvas) || isTimerLike(canvas)) continue;
      const rect = isVisibleBox(canvas, 48, 32, 64);
      if (!rect) continue;
      let sig = "tainted";
      try { sig = hashStr(canvas.toDataURL("image/png")); } catch (_) {}
      pushVisual(\`canvas:\${canvas.width}x\${canvas.height}:\${sig}\`);
    }
  };

  const collectText = (root, out) => {
    if (!root) return;
    const body = root.body || root;
    if (body && typeof body.innerText === "string" && body.innerText.trim()) {
      out.push(body.innerText.trim());
    }
    collectVisuals(root);
    const all = root.querySelectorAll ? root.querySelectorAll("*") : [];
    for (const el of Array.from(all)) {
      if (el.shadowRoot) collectText(el.shadowRoot, out);
    }
  };

  const parts = [];
  collectText(document, parts);

  const inputs = Array.from(document.querySelectorAll("input, textarea, select"))
    .map((el) => {
      const label = el.getAttribute("aria-label") || el.getAttribute("placeholder") || el.name || "";
      const kind = el.type || el.tagName.toLowerCase();
      let value = "";
      if (el.type === "checkbox" || el.type === "radio") value = el.checked ? "[checked]" : "[unchecked]";
      else if (el.tagName === "SELECT") {
        value = Array.from(el.options).map((o) => (o.selected ? \`*\${o.text}\` : o.text)).join(" | ");
      } else value = el.value || "";
      if (!label && !value) return "";
      return \`\${kind} \${label}: \${value}\`.trim();
    })
    .filter(Boolean);

  const frames = [];
  const collectFrames = (doc) => {
    for (const frame of Array.from(doc.querySelectorAll("iframe"))) {
      let accessed = false;
      try {
        const fdoc = frame.contentDocument;
        if (fdoc) {
          accessed = true;
          const fparts = [];
          collectText(fdoc, fparts);
          if (fparts.length) frames.push(fparts.join("\\n"));
          collectFrames(fdoc);
        }
      } catch (_) {}
      if (!accessed) {
        const rect = isVisibleBox(frame, 100, 80, 120);
        if (rect) pushVisual(\`xiframe:\${compactSrc(frame.getAttribute("src") || "")}:\${Math.round(rect.width)}x\${Math.round(rect.height)}\`);
      }
    }
  };
  collectFrames(document);

  const scrollHeight = Math.max(
    (document.documentElement && document.documentElement.scrollHeight) || 0,
    (document.body && document.body.scrollHeight) || 0,
  );

  return {
    visible: document.visibilityState === "visible",
    focused: document.hasFocus(),
    url: location.href,
    title: document.title || "",
    text: parts.join("\\n\\n").trim(),
    inputs: inputs.join("\\n"),
    images: imgAlts.join("\\n"),
    frames: frames.join("\\n---\\n"),
    visuals,
    viewportHeight: window.innerHeight || 0,
    scrollHeight,
  };
}`;
