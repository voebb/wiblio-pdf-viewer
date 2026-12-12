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

function renderPageCanvas(page, canvas, scale) {
  const viewport = page.getViewport({ scale });
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  return page.render({ canvas, viewport }).promise;
}

function observePostPreview(entry) {
  const link = entry.trigger;
  let loading;
  let preview;
  let disposed = false;

  function releaseDocument() {
    const task = loading;
    loading = undefined;
    task?.destroy().catch(() => {});
  }

  const observer = new IntersectionObserver(async (changes) => {
    if (!changes.some((change) => change.isIntersecting)) {
      return;
    }
    observer.disconnect();

    try {
      await loadReaderAsset(entry.libraryUrl);
      if (disposed || !link.isConnected) {
        return;
      }

      loading = loadPdfDocument(entry, {
        disableAutoFetch: true,
        disableStream: true,
      });
      const pdf = await loading.promise;
      const firstPage = await pdf.getPage(1);
      const size = firstPage.getViewport({ scale: 1 });
      const scale = 160 / Math.max(size.width, size.height);
      const density = Math.min(window.devicePixelRatio || 1, 2);
      const canvas = document.createElement("canvas");
      canvas.className = "wiblio-pdf-post-preview";
      canvas.setAttribute("aria-hidden", "true");
      canvas.style.width = `${Math.ceil(size.width * scale)}px`;
      await renderPageCanvas(firstPage, canvas, scale * density);

      if (!disposed && link.isConnected) {
        preview = canvas;
        link.prepend(preview);
      }
    } catch {
      // The original link stays available if the first page cannot be rendered.
    } finally {
      releaseDocument();
    }
  });
  observer.observe(link);

  return () => {
    disposed = true;
    observer.disconnect();
    releaseDocument();
    preview?.remove();
  };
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
  const attachments = pdfLinks(cooked).map(({ link, url }) => {
    const key = `${options.postNumber}-${attachmentKey(url)}`;
    const onebox = link.closest("aside.onebox.pdf");
    const title = onebox?.querySelector("h3 a");
    const logoLink = onebox?.querySelector(".pdf-onebox-logo")?.closest("a");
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
    const stopPreview =
      url.origin === location.origin &&
      /\/(?:uploads|secure-uploads)\//.test(url.pathname) &&
      (!onebox || link === (logoLink || title))
        ? observePostPreview(entry)
        : undefined;
    entry.cleanup = () => {
      stopPreview?.();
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

function openViewer(entry, page = 1, fromAddress = false) {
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
    class: "wiblio-pdf-dialog",
    "aria-labelledby": "wiblio-pdf-title",
  });
  const header = element("header", dialog, { class: "wiblio-pdf-header" });
  const toolbar = element("div", dialog, {
    class: "wiblio-pdf-toolbar",
    hidden: "",
  });
  const status = element("p", dialog, {
    class: "wiblio-pdf-status",
    role: "status",
  });
  const workspace = element("div", dialog, { class: "wiblio-pdf-workspace" });
  const thumbnails = element("nav", workspace, {
    class: "wiblio-pdf-thumbnails",
    "aria-label": text("pages"),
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
  let disposeReader;
  let closing = false;

  function finish(restoreFocus) {
    active = undefined;
    disposeReader?.();
    dialog.remove();
    document.documentElement.classList.remove("wiblio-pdf-open");
    if (
      restoreFocus &&
      (location.pathname === previous.pathname ||
        location.pathname === entry.postUrl.pathname)
    ) {
      const trigger = entry.trigger.isConnected
        ? entry.trigger
        : entries.get(entry.key)?.trigger;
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
  const downloadUrl = new URL(entry.url);
  if (
    downloadUrl.origin === location.origin &&
    /\/(?:uploads|secure-uploads)\//.test(downloadUrl.pathname)
  ) {
    downloadUrl.searchParams.set("dl", "1");
  }
  const download = element("a", header, {
    href: downloadUrl.href,
    download: entry.name,
    target: "_blank",
    rel: "noopener",
  });
  download.textContent = text("download");
  status.textContent = text("loading");
  active = { entry, finish };
  dialog.showModal();
  document.documentElement.classList.add("wiblio-pdf-open");

  loadReader(entry, page, {
    toolbar,
    status,
    thumbnails,
    container,
    sheets,
    toast,
  })
    .then((dispose) => {
      if (dialog.isConnected) {
        disposeReader = dispose;
      } else {
        dispose?.();
      }
    })
    .catch(() => {
      if (dialog.isConnected) {
        status.textContent = `${text("failed")} `;
        const fallback = element("a", status, {
          href: nativePdfUrl(entry.url),
          target: "_blank",
          rel: "noopener",
        });
        fallback.textContent = text("native_viewer");
      }
    });
}

async function loadReader(
  entry,
  page,
  { toolbar, status, thumbnails, container, sheets, toast },
) {
  const text = entry.translate;
  await loadReaderAsset(entry.libraryUrl);
  if (!container.isConnected) {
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
  const findController = new PDFFindController({ eventBus, linkService });
  const viewer = new PDFViewer({
    container,
    viewer: sheets,
    eventBus,
    linkService,
    findController,
    annotationMode: AnnotationMode.ENABLE,
  });
  linkService.setViewer(viewer);
  const loading = loadPdfDocument(entry);
  const dialog = container.closest("dialog");
  const abort = new MutationObserver(() => {
    if (!dialog.isConnected) {
      abort.disconnect();
      loading.destroy().catch(() => {});
    }
  });
  abort.observe(document.body, { childList: true });
  let pdf;
  try {
    pdf = await loading.promise;
  } catch (error) {
    abort.disconnect();
    await loading.destroy().catch(() => {});
    throw error;
  }
  if (!container.isConnected) {
    abort.disconnect();
    await loading.destroy().catch(() => {});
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
  const pageButton = compactButton(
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
  const pageInput = element("input", toolbar, {
    type: "number",
    min: "1",
    max: pdf.numPages,
    "aria-label": text("page"),
  });
  pageInput.value = String(Math.min(page, pdf.numPages));
  pageInput.addEventListener("change", () => {
    viewer.currentPageNumber = Math.max(
      1,
      Math.min(pdf.numPages, Math.trunc(pageInput.valueAsNumber || 1)),
    );
    pageInput.value = String(viewer.currentPageNumber);
  });
  element("span", toolbar).textContent = `${text("total")} ${pdf.numPages}`;
  button(toolbar, text("zoom_out"), () => viewer.decreaseScale(), "−");
  button(toolbar, text("zoom_in"), () => viewer.increaseScale(), "+");
  const pageWidthZoom = "page-width";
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
  eventBus.on("pagesinit", () => {
    viewer.currentScaleValue = pageWidthZoom;
    viewer.currentPageNumber = Math.min(page, pdf.numPages);
    status.textContent = "";
    toolbar.hidden = false;
  });
  eventBus.on("pagechanging", ({ pageNumber, previous }) => {
    pageInput.value = String(pageNumber);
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
          const scale = 72 / pdfPage.getViewport({ scale: 1 }).width;
          return renderPageCanvas(pdfPage, canvas, scale);
        })
        .catch(() => {});
    }
  }

  return () => {
    abort.disconnect();
    observer.disconnect();
    fitObserver.disconnect();
    clearTimeout(toastTimer);
    viewer.setDocument(null);
    loading.destroy().catch(() => {});
  };
}

window.addEventListener("popstate", syncHistory);
window.addEventListener("hashchange", syncHistory);
