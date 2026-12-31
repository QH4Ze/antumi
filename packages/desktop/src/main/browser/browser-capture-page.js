// Runs inside the inspected page; kept separate from Electron main’s Node types.
const captureBrowserPage = async (_root, { mode, key, accent, note }) => {
  const part = (element) => {
    if (element.id) return `${CSS.escape(element.localName)}#${CSS.escape(element.id)}`;
    const names = [...element.classList].filter((name) => /^[a-z_][\w-]*$/i.test(name)).slice(0, 2);
    return CSS.escape(element.localName) + names.map((name) => `.${name}`).join("");
  };
  // The shortest path up from the element that finds it alone.
  const pathTo = (element) => {
    const parts = [];
    for (let node = element; node; node = node.parentElement) {
      const own = part(node);
      const alike = [...node.parentElement?.children ?? []].filter((each) => each.localName === node.localName);
      const twin = alike.some((each) => each !== node && each.matches(own));
      parts.unshift(twin ? `${own}:nth-of-type(${alike.indexOf(node) + 1})` : own);
      if (document.querySelectorAll(parts.join(" > ")).length === 1) break;
    }
    return parts.join(" > ");
  };
  const describe = (element, text) => {
    const clone = element?.cloneNode(true);
    if (clone instanceof Element) {
      for (const node of [clone, ...clone.querySelectorAll("input,textarea,script,style")]) {
        node.removeAttribute("value");
        if (node.matches("textarea,script,style")) node.textContent = "";
      }
    }
    const css = element ? getComputedStyle(element) : null;
    const properties = ["display", "position", "width", "height", "margin", "padding", "gap", "font-family", "font-size", "font-weight", "line-height", "color", "background-color", "border", "border-radius", "align-items", "justify-content"];
    const selector = element ? pathTo(element) : null;
    return { url: location.href.slice(0, 4096), title: document.title.slice(0, 500), text: text.slice(0, 16e3), selector: selector?.slice(0, 2e3) ?? null, html: clone instanceof Element ? clone.outerHTML.slice(0, 16e3) : "", styles: Object.fromEntries(css ? properties.map((name) => [name, css.getPropertyValue(name)]) : []) };
  };
  if (mode === "page") return { context: describe(null, ""), clip: null };
  if (mode === "selection") {
    const selection = window.getSelection();
    const text = selection?.toString().trim() ?? "";
    if (!text) return null;
    const node = selection?.anchorNode;
    return { context: describe(node instanceof Element ? node : node?.parentElement ?? null, text), clip: null };
  }
  return await new Promise((resolve) => {
    const glass = document.createElement("div");
    const box = document.createElement("div");
    Object.assign(glass.style, { position: "fixed", inset: "0", zIndex: "2147483647", cursor: mode === "region" ? "crosshair" : "default", touchAction: "none" });
    Object.assign(box.style, { position: "fixed", pointerEvents: "none", border: `2px solid ${accent}`, boxSizing: "border-box" });
    glass.append(box);
    document.documentElement.append(glass);
    let target = null;
    let start = null;
    let comment = null;
    let timer;
    const idle = () => {
      clearTimeout(timer);
      timer = setTimeout(() => finish(null), comment ? 3e5 : 6e4);
    };
    const finish = (result) => {
      clearTimeout(timer);
      for (const name of guarded) window.removeEventListener(name, guard, true);
      document.removeEventListener("scroll", follow, true);
      window.removeEventListener("resize", follow);
      glass.remove();
      Reflect.deleteProperty(window, key);
      resolve(result);
    };
    const rect = (x, y, width, height) => Object.assign(box.style, { left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px` });
    // The highlight, and the comment beside it: below the element, else above it, else over it.
    const follow = () => {
      if (!target) return;
      const b = target.getBoundingClientRect();
      rect(b.x, b.y, b.width, b.height);
      if (!comment) return;
      const { offsetWidth: width, offsetHeight: height } = comment.host;
      // Without the scrollbars, which lie over the page's edge.
      const { clientWidth: across, clientHeight: down } = glass;
      const top = b.bottom + 8 + height <= down - 8 ? b.bottom + 8 : b.top - 8 - height;
      Object.assign(comment.host.style, {
        left: `${Math.max(8, Math.min(b.x, across - width - 8))}px`,
        top: `${Math.max(8, Math.min(top, down - height - 8))}px`
      });
    };
    const finishElement = (written) => {
      const b = target.getBoundingClientRect();
      const x = Math.max(0, b.x), y = Math.max(0, b.y);
      const width = Math.min(innerWidth, b.right) - x, height = Math.min(innerHeight, b.bottom) - y;
      const context = describe(target, (target.innerText ?? target.textContent ?? "").trim());
      finish({ context: { ...context, ...(written ? { note: written.slice(0, 2e3) } : {}) }, clip: width > 0 && height > 0 ? { x, y, width, height } : null });
    };
    // Closed to the page, which sees neither the field nor what is typed in it (guard).
    const openComment = () => {
      const host = document.createElement("div");
      Object.assign(host.style, { all: "initial", position: "fixed", boxSizing: "border-box", width: `${Math.min(320, glass.clientWidth - 16)}px`, colorScheme: "light dark" });
      const card = document.createElement("div");
      Object.assign(card.style, { boxSizing: "border-box", padding: "10px 12px", border: "1px solid color-mix(in srgb, CanvasText 16%, Canvas)", borderRadius: "10px", background: "Canvas", color: "CanvasText", boxShadow: "0 6px 24px rgb(0 0 0 / 0.18)", font: "13px/20px system-ui, sans-serif" });
      const name = document.createElement("div");
      Object.assign(name.style, { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", opacity: "0.65", font: "12px/18px ui-monospace, monospace" });
      const row = document.createElement("div");
      Object.assign(row.style, { display: "flex", alignItems: "center", gap: "8px", marginTop: "6px" });
      const field = document.createElement("input");
      field.placeholder = note.placeholder;
      field.setAttribute("aria-label", note.placeholder);
      field.maxLength = 2000;
      Object.assign(field.style, { flex: "1", minWidth: "0", padding: "0", border: "0", outline: "none", background: "transparent", color: "inherit", font: "inherit" });
      const add = document.createElement("button");
      add.type = "button";
      add.textContent = note.add;
      Object.assign(add.style, { flexShrink: "0", padding: "2px 8px", border: "0", borderRadius: "6px", background: "color-mix(in srgb, CanvasText 10%, Canvas)", color: "inherit", font: "inherit", cursor: "pointer" });
      add.addEventListener("click", (event) => { if (event.isTrusted) finishElement(field.value.trim()); });
      row.append(field, add);
      card.append(name, row);
      host.attachShadow({ mode: "closed" }).append(card);
      glass.append(host);
      comment = { host, name, field };
    };
    const closeComment = () => {
      comment.host.remove();
      comment = null;
      idle();
    };
    // First on the window: the page's own shortcuts and focus traps never see the comment's events.
    const guarded = ["keydown", "keyup", "keypress", "beforeinput", "input", "compositionstart", "compositionupdate", "compositionend", "paste", "copy", "cut", "focusin", "focusout", "focus", "blur"];
    const guard = (event) => {
      const written = comment !== null && event.composedPath().includes(comment.host);
      if (written) event.stopImmediatePropagation();
      if (event.type !== "keydown" || event.isComposing || event.keyCode === 229) return;
      idle();
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (comment) closeComment();
        else finish(null);
      } else if (written && event.key === "Enter" && event.isTrusted) {
        event.preventDefault();
        finishElement(comment.field.value.trim());
      }
    };
    for (const name of guarded) window.addEventListener(name, guard, true);
    document.addEventListener("scroll", follow, true);
    window.addEventListener("resize", follow);
    Reflect.set(window, key, () => finish(null));
    idle();
    const elementAt = (event) => {
      glass.style.pointerEvents = "none";
      const found = document.elementFromPoint(event.clientX, event.clientY);
      glass.style.pointerEvents = "auto";
      return found;
    };
    const onComment = (event) => comment !== null && event.target === comment.host;
    glass.addEventListener("pointermove", (event) => {
      if (mode === "region") {
        if (start) rect(Math.min(start.x, event.clientX), Math.min(start.y, event.clientY), Math.abs(start.x - event.clientX), Math.abs(start.y - event.clientY));
        return;
      }
      // An element being commented on stays the one picked.
      if (comment) return;
      idle();
      target = elementAt(event);
      follow();
    });
    glass.addEventListener("pointerdown", (event) => {
      if (onComment(event)) return;
      event.preventDefault();
      event.stopPropagation();
      start = { x: event.clientX, y: event.clientY };
      glass.setPointerCapture(event.pointerId);
    });
    // Keeps the focus in the comment while another element is picked for it.
    glass.addEventListener("mousedown", (event) => { if (!onComment(event)) event.preventDefault(); });
    glass.addEventListener("pointerup", (event) => {
      if (!start) return;
      event.preventDefault();
      event.stopPropagation();
      if (mode === "element") {
        start = null;
        target = elementAt(event) ?? target;
        if (!target) return finish(null);
        if (!note) return finishElement("");
        if (!comment) openComment();
        comment.name.textContent = pathTo(target);
        follow();
        comment.field.focus({ preventScroll: true });
        idle();
      } else {
        const x = Math.max(0, Math.min(start.x, event.clientX)), y = Math.max(0, Math.min(start.y, event.clientY));
        const width = Math.min(innerWidth - x, Math.abs(start.x - event.clientX)), height = Math.min(innerHeight - y, Math.abs(start.y - event.clientY));
        finish(width >= 3 && height >= 3 ? { context: describe(null, ""), clip: { x, y, width, height } } : null);
      }
    });
  });
};
export {
  captureBrowserPage
};
