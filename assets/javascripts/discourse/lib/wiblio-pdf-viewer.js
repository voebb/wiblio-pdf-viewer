const historyKey = "wiblioPdfViewer";
const hashPattern = /^#wiblio-pdf-(\d+-[a-f0-9]+)(?:-(\d+))?$/;
const decorated = new WeakSet();
const entries = new Map();
const assetLoads = new Map();
let active;

function pdfHash(key, page = 1) {
  return `#wiblio-pdf-${key}${page > 1 ? `-${page}` : ""}`;
}

function element(tag, parent, attributes = {}) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    node.setAttribute(name, value);
  }
  parent.append(node);
  return node;
}

function button(parent, label, onClick, visibleLabel = label) {
  const control = element("button", parent, {
    type: "button",
    "aria-label": label,
  });
  control.textContent = visibleLabel;
  control.addEventListener("click", onClick);
  return control;
}

function iconButton(parent, label, onClick, icon) {
  const control = button(parent, label, onClick, "");
  control.title = label;
  control.append(icon);
  return control;
}

function compactButton(parent, label, onClick, icon) {
  const control = button(parent, label, onClick, "");
  control.title = label;
  element("span", control, { class: "wiblio-pdf-toolbar-label" }).textContent =
    label;
  element("span", control, {
    class: "wiblio-pdf-toolbar-icon",
    "aria-hidden": "true",
  }).append(icon);
  return control;
}

function loadReaderAsset(url) {
  if (!assetLoads.has(url)) {
    const node = document.createElement("script");
    node.src = url;
    const loading = new Promise((resolve, reject) => {
      node.onload = resolve;
      node.onerror = () => {
        node.remove();
        assetLoads.delete(url);
        reject(new Error("PDF viewer asset unavailable"));
      };
    });
    assetLoads.set(url, loading);
    document.head.append(node);
  }
  return assetLoads.get(url);
}

function loadPdfDocument(entry, options = {}) {
  const { getDocument, GlobalWorkerOptions, BinaryDataFactory } =
    globalThis.WiblioPdfJs;
  GlobalWorkerOptions.workerSrc = entry.workerUrl;
  return getDocument({
    url: entry.url,
    isEvalSupported: false,
    useWasm: false,
    BinaryDataFactory,
    ...options,
  });
}

function attachmentKey(url) {
  // The fingerprint stays valid when other attachments in the post are reordered.
  let hash = 0xcbf29ce484222325n;
  for (const byte of new TextEncoder().encode(`${url.origin}${url.pathname}`)) {
    hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * 0x100000001b3n);
  }
  return hash.toString(16);
}

function entryForHash() {
  const match = hashPattern.exec(location.hash);
  if (match) {
    const entry = entries.get(match[1]);
    const state = history.state?.[historyKey];
    if (
      entry?.trigger.isConnected &&
      (entry.postUrl.pathname === location.pathname ||
        (entry.postNumber === 1 &&
          `${entry.postUrl.pathname}/1` === location.pathname) ||
        (state?.key === entry.key && state.post === entry.postUrl.pathname))
    ) {
      return { entry, page: Number(match[2]) || 1 };
    }
  }
}

function syncHistory() {
  const target = entryForHash();
  if (active && active.entry.key !== target?.entry.key) {
    active.finish(true);
  }
  if (target && !active) {
    openViewer(target.entry, target.page, true);
  }
}

function pdfLinks(cooked) {
  const links = cooked.querySelectorAll(
    "a.attachment[href], aside.onebox.pdf a[href]",
  );
  const attachments = [];
  for (const link of links) {
    // Discourse may decorate the post in a detached document with no base URL.
    let url;
    try {
      url = new URL(link.getAttribute("href"), location.href);
    } catch {
      continue;
    }
    if (
      !["http:", "https:"].includes(url.protocol) ||
      url.pathname.endsWith("/404")
    ) {
      continue;
    }
    if (
      /\.pdf$/i.test(url.pathname) ||
      /\.pdf$/i.test(link.textContent.trim()) ||
      /\.pdf(?:\?|$)/i.test(link.dataset.origHref || "")
    ) {
      attachments.push({ link, url });
    }
  }
  return attachments;
}

export function decoratePdfAttachments(cooked, options) {
  if (decorated.has(cooked)) {
    return;
  }
  const postUrl = new URL(options.postUrl, location.href);
  const inlinePositions = new Map();
  const attachments = pdfLinks(cooked).map(({ link, url }) => {
    const key = `${options.postNumber}-${attachmentKey(url)}`;
    const onebox = link.closest("aside.onebox.pdf");
    const title = onebox?.querySelector("h3 a");
    const name = (title || link).textContent.trim() || "PDF";
    const entry = {
      ...options,
      key,
      name,
      postUrl,
      url: url.href,
      trigger: link,
    };
    const previousPopup = link.getAttribute("aria-haspopup");
    const openFromLink = (event) => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey
      ) {
        return;
      }
      event.preventDefault();
      // Discourse's delegated attachment handler can still open the old viewer.
      event.stopPropagation();
      openViewer(entry);
    };
    link.setAttribute("aria-haspopup", "dialog");
    link.addEventListener("click", openFromLink);
    let stopInline;
    if (
      url.origin === location.origin &&
      /\/(?:uploads|secure-uploads)\//.test(url.pathname) &&
      (!onebox || link === title)
    ) {
      const paragraph = link.closest("p");
      const standalone =
        paragraph?.firstElementChild === link &&
        paragraph.childElementCount === 1 &&
        paragraph.textContent.trim() === link.textContent.trim();
      const placement = onebox || paragraph || link;
      const tail = inlinePositions.get(placement) || placement;
      const marker = cooked.ownerDocument.createComment("wiblio-pdf-inline");
      tail.after(marker);
      inlinePositions.set(placement, marker);
      stopInline = observeInlineReader(
        entry,
        marker,
        onebox || (standalone ? paragraph : null),
      );
    }
    entry.cleanup = () => {
      stopInline?.();
      link.removeEventListener("click", openFromLink);
      if (previousPopup === null) {
        link.removeAttribute("aria-haspopup");
      } else {
        link.setAttribute("aria-haspopup", previousPopup);
      }
    };
    if (link === title || !entries.get(key)?.trigger.isConnected) {
      entries.set(key, entry);
    }
    return entry;
  });
  decorated.add(cooked);
  if (hashPattern.test(location.hash)) {
    queueMicrotask(syncHistory);
  }
  return () => {
    for (const entry of attachments) {
      entry.cleanup();
      if (entries.get(entry.key) === entry) {
        entries.delete(entry.key);
      }
    }
    decorated.delete(cooked);
  };
}

function nativePdfUrl(address) {
  const url = new URL(address);
  if (
    url.origin === location.origin &&
    /\/(?:uploads|secure-uploads)\//.test(url.pathname)
  ) {
    url.searchParams.delete("dl");
    if (url.pathname.includes("/uploads/short-url/")) {
      url.searchParams.set("wiblio_pdf_native", "1");
    }
  }
  return url.href;
}

function readerWorkspace(root, entry) {
  const toolbar = element("div", root, {
    class: "wiblio-pdf-toolbar",
    hidden: "",
  });
  const status = element("p", root, {
    class: "wiblio-pdf-status",
    role: "status",
  });
  const workspace = element("div", root, { class: "wiblio-pdf-workspace" });
  const thumbnails = element("nav", workspace, {
    class: "wiblio-pdf-thumbnails",
    "aria-label": entry.translate("pages"),
    hidden: "",
  });
  const container = element("div", workspace, {
    class: "wiblio-pdf-scroll",
    tabindex: "0",
    "aria-label": entry.name,
  });
  const sheets = element("div", container, { class: "pdfViewer" });
  const toast = element("output", workspace, {
    class: "wiblio-pdf-toast",
    role: "status",
  });
  status.textContent = entry.translate("loading");
  return { toolbar, status, thumbnails, container, sheets, toast };
}

function downloadLink(header, entry) {
  const url = new URL(entry.url);
  if (
    url.origin === location.origin &&
    /\/(?:uploads|secure-uploads)\//.test(url.pathname)
  ) {
    url.searchParams.set("dl", "1");
  }
  return element("a", header, {
    href: url.href,
    download: entry.name,
    target: "_blank",
    rel: "noopener",
  });
}

function observeInlineReader(entry, marker, source) {
  const controller = new AbortController();
  const text = entry.translate;
  let panel;
  let previousHidden;
  let page = 1;

  function stop() {
    if (controller.signal.aborted) {
      return;
    }
    observer.disconnect();
    controller.abort();
    panel?.remove();
    marker.remove();
    if (previousHidden !== undefined) {
      source.hidden = previousHidden;
    }
    delete entry.inlineFullscreen;
  }

  const observer = new IntersectionObserver((changes) => {
    if (
      controller.signal.aborted ||
      !marker.isConnected ||
      !changes.some((change) => change.isIntersecting)
    ) {
      return;
    }
    observer.disconnect();

    panel = document.createElement("section");
    panel.className = "wiblio-pdf-reader wiblio-pdf-inline";
    panel.setAttribute("aria-label", entry.name);
    const header = element("header", panel, { class: "wiblio-pdf-header" });
    element("span", header, { class: "wiblio-pdf-inline-title" }).textContent =
      entry.name;
    const download = downloadLink(header, entry);
    download.title = text("download");
    download.setAttribute("aria-label", text("download"));
    download.append(entry.icon("download"));
    const fullscreen = iconButton(
      header,
      text("fullscreen"),
      () => openViewer(entry, page, false, fullscreen),
      entry.icon("expand"),
    );
    fullscreen.disabled = true;

    const workspace = readerWorkspace(panel, entry);
    marker.after(panel);
    loadReader(entry, 1, workspace, {
      signal: controller.signal,
      inline: true,
      onPageChange: (number) => (page = number),
      onReady: () => {
        fullscreen.disabled = false;
        entry.inlineFullscreen = fullscreen;
        if (source) {
          const hadFocus = source.contains(document.activeElement);
          previousHidden = source.hidden;
          source.hidden = true;
          if (hadFocus) {
            fullscreen.focus({ preventScroll: true });
          }
        }
      },
    }).catch(stop);
  });
  observer.observe(entry.trigger);

  return stop;
}

function openViewer(
  entry,
  page = 1,
  fromAddress = false,
  focusTarget = entry.trigger,
) {
  if (active) {
    return;
  }
  const text = entry.translate;
  const originalState = history.state;
  const previous = new URL(location.href);
  const scroll = [window.scrollX, window.scrollY];
  const readerUrl = new URL(fromAddress ? entry.postUrl : previous);
  readerUrl.hash = pdfHash(entry.key, page);
  if (originalState?.[historyKey]?.key !== entry.key) {
    if (fromAddress) {
      history.replaceState(originalState, "", entry.postUrl);
    }
    history.pushState(
      {
        ...originalState,
        [historyKey]: { key: entry.key, post: entry.postUrl.pathname },
      },
      "",
      readerUrl,
    );
  }

  const dialog = element("dialog", document.body, {
    class: "wiblio-pdf-reader wiblio-pdf-dialog",
    "aria-labelledby": "wiblio-pdf-title",
  });
  const header = element("header", dialog, { class: "wiblio-pdf-header" });
  const workspace = readerWorkspace(dialog, entry);
  const controller = new AbortController();
  let closing = false;

  function finish(restoreFocus) {
    active = undefined;
    controller.abort();
    dialog.remove();
    document.documentElement.classList.remove("wiblio-pdf-open");
    if (
      restoreFocus &&
      (location.pathname === previous.pathname ||
        location.pathname === entry.postUrl.pathname)
    ) {
      const replacement = entries.get(entry.key);
      const trigger = [
        focusTarget,
        entry.inlineFullscreen,
        replacement?.inlineFullscreen,
        replacement?.trigger,
      ].find((target) => target?.isConnected && !target.closest("[hidden]"));
      trigger?.focus({ preventScroll: true });
      if (!fromAddress) {
        window.scrollTo(...scroll);
      }
    }
  }

  function close() {
    if (closing) {
      return;
    }
    closing = true;
    if (hashPattern.exec(location.hash)?.[1] === entry.key) {
      history.back();
    } else {
      history.replaceState(history.state, "", entry.postUrl);
      finish(true);
    }
  }

  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    close();
  });
  dialog.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !event.isComposing) {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  });
  const back = button(header, text("back"), close, `← ${text("back")}`);
  back.className = "wiblio-pdf-back";
  back.autofocus = true;
  const title = element("h1", header, { id: "wiblio-pdf-title" });
  title.textContent = entry.name;
  downloadLink(header, entry).textContent = text("download");
  active = { entry, finish };
  dialog.showModal();
  document.documentElement.classList.add("wiblio-pdf-open");

  loadReader(entry, page, workspace, { signal: controller.signal }).catch(
    () => {
      controller.abort();
      if (dialog.isConnected) {
        const { status } = workspace;
        status.textContent = `${text("failed")} `;
        const fallback = element("a", status, {
          href: nativePdfUrl(entry.url),
          target: "_blank",
          rel: "noopener",
        });
        fallback.textContent = text("native_viewer");
      }
    },
  );
}

async function loadReader(
  entry,
  page,
  { toolbar, status, thumbnails, container, sheets, toast },
  { signal, inline = false, onReady, onPageChange },
) {
  const text = entry.translate;
  await loadReaderAsset(entry.libraryUrl);
  if (signal.aborted || !container.isConnected) {
    return;
  }
  const {
    AnnotationMode,
    EventBus,
    FindState,
    LinkTarget,
    PDFFindController,
    PDFLinkService,
    PDFViewer,
    viewerStyles,
  } = globalThis.WiblioPdfJs;
  document.adoptedStyleSheets = [
    ...new Set([...document.adoptedStyleSheets, viewerStyles]),
  ];
  const eventBus = new EventBus();
  const linkService = new PDFLinkService({
    eventBus,
    externalLinkTarget: LinkTarget.BLANK,
  });
  const findController = inline
    ? undefined
    : new PDFFindController({ eventBus, linkService });
  const viewer = new PDFViewer({
    container,
    viewer: sheets,
    eventBus,
    linkService,
    findController,
    annotationMode: AnnotationMode.ENABLE,
    abortSignal: signal,
  });
  linkService.setViewer(viewer);
  const loading = loadPdfDocument(
    entry,
    inline ? { disableAutoFetch: true, disableStream: true } : undefined,
  );
  let releaseViewer;
  const destroy = () => {
    releaseViewer?.();
    viewer.l10n.destroy().catch(() => {});
    loading.destroy().catch(() => {});
  };
  signal.addEventListener("abort", destroy, { once: true });
  const pdf = await loading.promise;
  await pdf.getPage(1);
  if (signal.aborted || !container.isConnected) {
    signal.removeEventListener("abort", destroy);
    if (!signal.aborted) {
      destroy();
    }
    return;
  }

  const observer = new IntersectionObserver(renderThumbnails, {
    root: thumbnails,
  });
  let toastTimer;
  async function copyPageLink(number) {
    const permalink = new URL(entry.postUrl);
    permalink.hash = pdfHash(entry.key, number);
    let message;
    try {
      await navigator.clipboard.writeText(permalink.href);
      message = text("copied");
    } catch {
      message = text("copy_failed");
    }
    if (toast.isConnected) {
      clearTimeout(toastTimer);
      toast.textContent = message;
      toastTimer = setTimeout(() => (toast.textContent = ""), 2500);
    }
  }

  const thumbButtons = [];
  const overviewButton = inline ? iconButton : compactButton;
  const pageButton = overviewButton(
    toolbar,
    text("pages"),
    () => {
      thumbnails.hidden = !thumbnails.hidden;
      pageButton.setAttribute("aria-expanded", String(!thumbnails.hidden));
      if (!thumbnails.hidden && thumbButtons.length === 0) {
        for (let number = 1; number <= pdf.numPages; number++) {
          const item = element("div", thumbnails, {
            class: "wiblio-pdf-thumbnail",
          });
          const thumb = button(
            item,
            `${text("page")} ${number}`,
            () => {
              viewer.currentPageNumber = number;
              thumbnails.hidden = true;
              pageButton.setAttribute("aria-expanded", "false");
              container.focus();
            },
            "",
          );
          thumb.className = "wiblio-pdf-thumbnail-preview";
          thumb.dataset.page = number;
          observer.observe(thumb);
          thumbButtons.push(thumb);

          const footer = element("div", item, {
            class: "wiblio-pdf-thumbnail-footer",
          });
          element("span", footer).textContent = String(number);
          const label = text("copy_page", { page: number });
          const copy = button(footer, label, () => copyPageLink(number), "");
          copy.className = "wiblio-pdf-thumbnail-copy";
          copy.title = label;
          copy.append(entry.icon("link"));
        }
        thumbButtons[viewer.currentPageNumber - 1]?.setAttribute(
          "aria-current",
          "page",
        );
      }
    },
    entry.icon("table-cells"),
  );
  pageButton.setAttribute("aria-expanded", "false");
  const updatePageNavigation = addPageNavigation(toolbar, entry, viewer, {
    inline,
    pageCount: pdf.numPages,
    initialPage: Math.min(page, pdf.numPages),
  });
  const pageWidthZoom = "page-width";
  if (!inline) {
    button(toolbar, text("zoom_out"), () => viewer.decreaseScale(), "−");
    button(toolbar, text("zoom_in"), () => viewer.increaseScale(), "+");
    const resetZoom = compactButton(
      toolbar,
      text("reset_zoom"),
      () => {
        viewer.currentScaleValue = pageWidthZoom;
      },
      entry.icon("arrow-rotate-left"),
    );
    resetZoom.disabled = true;
    eventBus.on("scalechanging", () => {
      resetZoom.disabled = viewer.currentScaleValue === pageWidthZoom;
    });
  }

  let availableWidth = container.clientWidth;
  const fitObserver = new ResizeObserver(() => {
    const width = container.clientWidth;
    if (width !== availableWidth) {
      availableWidth = width;
      if (viewer.currentScaleValue === pageWidthZoom) {
        viewer.currentScaleValue = pageWidthZoom;
      }
    }
  });
  fitObserver.observe(container);
  if (!inline) {
    addSearch(toolbar, eventBus, text, FindState);
  }
  eventBus.on("pagesinit", () => {
    viewer.currentScaleValue = pageWidthZoom;
    viewer.currentPageNumber = Math.min(page, pdf.numPages);
    status.textContent = "";
    toolbar.hidden = false;
    onReady?.();
  });
  eventBus.on("pagechanging", ({ pageNumber, previous }) => {
    updatePageNavigation(pageNumber);
    onPageChange?.(pageNumber);
    thumbButtons[previous - 1]?.removeAttribute("aria-current");
    thumbButtons[pageNumber - 1]?.setAttribute("aria-current", "page");
  });
  linkService.setDocument(pdf);
  viewer.setDocument(pdf);

  function renderThumbnails(visible) {
    for (const result of visible) {
      if (!result.isIntersecting) {
        continue;
      }
      const thumb = result.target;
      observer.unobserve(thumb);
      pdf
        .getPage(Number(thumb.dataset.page))
        .then((pdfPage) => {
          if (!thumb.isConnected) {
            return;
          }
          const canvas = element("canvas", thumb, { "aria-hidden": "true" });
          const viewport = pdfPage.getViewport({
            scale: 72 / pdfPage.getViewport({ scale: 1 }).width,
          });
          canvas.width = Math.ceil(viewport.width);
          canvas.height = Math.ceil(viewport.height);
          return pdfPage.render({ canvas, viewport }).promise;
        })
        .catch(() => {});
    }
  }

  releaseViewer = () => {
    observer.disconnect();
    fitObserver.disconnect();
    clearTimeout(toastTimer);
    viewer.setDocument(null);
  };
}

function addPageNavigation(toolbar, entry, viewer, { inline, pageCount, initialPage }) {
  const text = entry.translate;
  let previous;
  let next;
  let field = toolbar;
  if (inline) {
    previous = iconButton(
      toolbar,
      text("previous_page"),
      () => viewer.previousPage(),
      entry.icon("chevron-left"),
    );
    field = element("label", toolbar, { class: "wiblio-pdf-page-label" });
    field.append(`${text("page")}:`);
  }

  const input = element("input", field, {
    type: "number",
    min: "1",
    max: pageCount,
    "aria-label": text("page"),
  });

  function goToPage() {
    viewer.currentPageNumber = Math.max(
      1,
      Math.min(pageCount, Math.trunc(input.valueAsNumber || 1)),
    );
    update(viewer.currentPageNumber);
  }

  input.addEventListener("change", goToPage);
  if (inline) {
    next = iconButton(
      toolbar,
      text("next_page"),
      () => viewer.nextPage(),
      entry.icon("chevron-right"),
    );
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        goToPage();
      }
    });
  } else {
    element("span", toolbar).textContent = `${text("total")} ${pageCount}`;
  }

  function update(page) {
    input.value = String(page);
    if (inline) {
      previous.disabled = page <= 1;
      next.disabled = page >= pageCount;
    }
  }

  update(initialPage);
  return update;
}

function addSearch(toolbar, eventBus, text, FindState) {
  const search = element("form", toolbar, {
    class: "wiblio-pdf-search",
    role: "search",
  });
  const query = element("input", search, {
    type: "search",
    "aria-label": text("search"),
    placeholder: text("search"),
  });
  const matches = element("output", search, { "aria-live": "polite" });
  let lastQuery;
  function find(findPrevious = false) {
    const value = query.value.trim();
    eventBus.dispatch("find", {
      source: search,
      type: value === lastQuery ? "again" : "",
      query: value,
      highlightAll: true,
      findPrevious,
    });
    lastQuery = value;
    if (!value) {
      matches.value = "";
    }
  }
  search.addEventListener("submit", (event) => {
    event.preventDefault();
    find();
  });
  query.addEventListener("search", () => {
    if (!query.value) {
      find();
    }
  });
  button(search, text("previous_match"), () => find(true), "↑");
  element("button", search, {
    type: "submit",
    "aria-label": text("next_match"),
  }).textContent = "↓";

  eventBus.on("updatefindmatchescount", ({ matchesCount }) => {
    if (matchesCount.total) {
      matches.value = `${matchesCount.current}/${matchesCount.total}`;
    }
  });
  eventBus.on("updatefindcontrolstate", ({ state, matchesCount }) => {
    matches.value =
      state === FindState.NOT_FOUND
        ? text("no_match")
        : matchesCount?.total
          ? `${matchesCount.current}/${matchesCount.total}`
          : "";
  });
}

window.addEventListener("popstate", syncHistory);
window.addEventListener("hashchange", syncHistory);
