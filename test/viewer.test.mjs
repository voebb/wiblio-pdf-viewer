import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { after, before, test } from "node:test";
import { chromium, firefox } from "playwright";

const browserName = process.env.WIBLIO_BROWSER ?? "chromium";
const browserTypes = { chromium, firefox };
assert.ok(Object.hasOwn(browserTypes, browserName), "Choose chromium or firefox");

let server;
let browser;
let origin;
const modulePath = "/assets/javascripts/discourse/lib/wiblio-pdf-viewer.js";
function makePdf(scanned = false, pages = 1) {
  const content = scanned
    ? "q 280 0 0 280 140 180 cm /Scan Do Q"
    : "BT /F1 24 Tf 80 500 Td (Dokument Wiblio) Tj ET";
  const resources = scanned
    ? "/XObject << /Scan 5 0 R >>"
    : "/Font << /F1 5 0 R >>";
  // One 8-pixel black row. Group 4 horizontal mode, white run 0, black run 8.
  const fax = Buffer.from([0x26, 0xa2, 0x80]);
  const image = `<< /Type /XObject /Subtype /Image /Width 8 /Height 1 /ColorSpace /DeviceGray /BitsPerComponent 1 /Filter /CCITTFaxDecode /DecodeParms << /K -1 /Columns 8 /Rows 1 >> /Length ${fax.length} >>\nstream\n${fax.toString("latin1")}\nendstream`;
  const pageObject = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 560 700] /Resources << ${resources} >> /Contents 4 0 R >>`;
  const extraPages = Array.from(
    { length: pages - 1 },
    (_, index) => `${index + 6} 0 R`,
  );
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [3 0 R ${extraPages.join(" ")}] /Count ${pages} >>`,
    pageObject,
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    scanned ? image : "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ...extraPages.map(() => pageObject),
  ];
  let body = "%PDF-1.4\n";
  const offsets = objects.map((object, index) => {
    const offset = body.length;
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return String(offset).padStart(10, "0") + " 00000 n \n";
  });
  return Buffer.from(
    `${body}xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${body.length}\n%%EOF\n`,
    "latin1",
  );
}
// Discourse gives labels and form fields a bottom margin. Load the field rules after the plugin.
const html = `<!doctype html><meta name="viewport" content="width=device-width"><style>body{min-height:3200px}article{margin-top:1100px}label{margin-bottom:5px}</style><link rel="stylesheet" href="/assets/stylesheets/common/wiblio-pdf-viewer.scss"><style>input[type="number"],input[type="search"]{margin-bottom:9px}</style><article id="post_2"><div class="cooked"><a class="attachment" href="/uploads/short-url/test.pdf">Handbuch.pdf</a> <a class="attachment" href="/uploads/short-url/file.odt">Info.odt</a></div></article><script type="module">
import { decoratePdfAttachments } from '${modulePath}';
const params = new URLSearchParams(location.search);
const original = document.querySelector('.cooked');
const detached = document.implementation.createHTMLDocument('detached');
detached.body.innerHTML = original.outerHTML;
const cooked = params.has('detached') ? detached.querySelector('.cooked') : original;
if (params.has('standalone')) {
  cooked.innerHTML = '<p><a class="attachment" href="/uploads/short-url/test.pdf">Handbuch.pdf</a></p>';
}
if (params.has('onebox')) {
  cooked.innerHTML = '<aside class="onebox pdf"><a href="/uploads/short-url/test.pdf"><span class="pdf-onebox-logo">PDF</span></a><h3><a href="/uploads/short-url/test.pdf">Handbuch.pdf</a></h3></aside>';
}
if (params.has('multi')) {
  cooked.querySelector('a').href = '/uploads/short-url/multiple.pdf';
}
if (params.has('handout')) {
  cooked.querySelector('a').href = '/zlb-community/c/7/handouts/36';
}
if (params.has('scan')) {
  cooked.querySelector('a').href = '/uploads/short-url/scan.pdf';
}
if (params.has('denied')) {
  cooked.querySelector('a').href = '/secure-uploads/original/denied.pdf';
}
if (params.has('more')) {
  cooked.insertAdjacentHTML('afterbegin', '<a class="attachment" href="/uploads/short-url/another.pdf">Another.pdf</a>');
}
const options = {
  postNumber: 2,
  postUrl: '/t/beispiel/57/2',
  libraryUrl: '/public/javascripts/pdf-reader.js',
  workerUrl: '/public/javascripts/pdf-worker.js',
  icon: (name) => {
    const icon = document.createElement('span');
    icon.setAttribute('aria-hidden', 'true');
    icon.dataset.icon = name;
    icon.textContent = ({ 'arrow-rotate-left': '↺', 'table-cells': '▦', expand: '⛶', 'chevron-left': '‹', 'chevron-right': '›', download: '↓', link: '🔗' })[name];
    return icon;
  },
  translate: (key, values) => ({ native_viewer: 'Im Browser öffnen', pages: 'Seitenübersicht', fullscreen: 'Vollbild', page: 'Seite', previous_page: 'Vorherige Seite', next_page: 'Nächste Seite', reset_zoom: 'Zurücksetzen', back: 'Zurück zum Beitrag', download: 'Herunterladen', failed: 'PDF nicht verfügbar', copy_page: 'Link zu Seite ' + values?.page + ' kopieren', copied: 'Link kopiert' })[key] || key
};
window.decorate = () => decoratePdfAttachments(cooked, options);
window.decorate();
window.legacyAttachmentClicks = 0;
if (params.has('legacy')) {
  cooked.addEventListener('click', (event) => {
    if (event.target.closest('a.attachment')) {
      event.preventDefault();
      window.legacyAttachmentClicks++;
    }
  });
}
if (original !== cooked) { original.replaceWith(cooked); }
</script>`;

before(async () => {
  const pdf = await (process.env.WIBLIO_TEST_PDF
    ? readFile(process.env.WIBLIO_TEST_PDF)
    : makePdf());
  server = createServer(async (req, res) => {
    const path = new URL(req.url, "http://localhost").pathname;
    if (
      path === "/uploads/short-url/test.pdf" ||
      path === "/uploads/short-url/scan.pdf" ||
      path === "/uploads/short-url/multiple.pdf"
    ) {
      res.writeHead(200, {
        "Content-Type": "application/pdf",
        "Content-Disposition": 'attachment; filename="Handbuch.pdf"',
      });
      res.end(
        path.endsWith("scan.pdf")
          ? makePdf(true)
          : path.endsWith("multiple.pdf")
            ? makePdf(false, 8)
            : pdf,
      );
    } else if (path === "/zlb-community/c/7/handouts/36") {
      res.writeHead(200, {
        "Content-Type": "application/pdf",
        "Content-Disposition": 'attachment; filename="Handbuch.pdf"',
        "Cache-Control": "private, no-store",
      });
      res.end(makePdf(false, 3));
    } else if (path === "/secure-uploads/original/denied.pdf") {
      res.writeHead(403).end();
    } else if (path.startsWith("/t/")) {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(html);
    } else if (
      path === modulePath ||
      path.startsWith("/public/javascripts/") ||
      path === "/assets/stylesheets/common/wiblio-pdf-viewer.scss"
    ) {
      try {
        const body = await readFile(new URL(`..${path}`, import.meta.url));
        const type = /\.(css|scss)$/.test(path)
          ? "text/css"
          : "text/javascript";
        res.writeHead(200, { "Content-Type": type });
        res.end(body);
      } catch {
        res.writeHead(404).end();
      }
    } else {
      res.writeHead(404).end();
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
  const options = browserName === "chromium"
    ? { executablePath: process.env.WIBLIO_CHROME, args: ["--no-sandbox"] }
    : {};
  browser = await browserTypes[browserName].launch(options);
});

after(async () => {
  await browser?.close();
  await new Promise((resolve) => (server ? server.close(resolve) : resolve()));
});

async function openTopic(t, suffix = "", width = 390) {
  const page = await browser.newPage({ viewport: { width, height: 844 } });
  t.after(() => page.close());
  await page.goto(`${origin}/t/beispiel/57/2${suffix}`);
  return page;
}

const fileLink = (page) =>
  page.getByRole("link", { name: "Handbuch.pdf", exact: true });
const viewer = (page) => page.getByRole("dialog");

async function openReader(page) {
  await fileLink(page).click({ timeout: 3000 });
  await viewer(page).waitFor({ state: "visible", timeout: 3000 });
}

test("the original attachment link is the sole entry point and retains its URL", async (t) => {
  const page = await openTopic(t);
  await fileLink(page).waitFor({ timeout: 2500 });
  assert.equal(
    await page
      .locator('script[src="/public/javascripts/pdf-reader.js"]')
      .count(),
    0,
  );
  await page.evaluate(() => window.decorate());
  assert.equal(await fileLink(page).count(), 1);
  assert.equal(await page.locator(".cooked button").count(), 0);
  assert.equal(
    await page.getByRole("link", { name: "Handbuch.pdf" }).getAttribute("href"),
    "/uploads/short-url/test.pdf",
  );
});

for (const width of [390, 900]) {
  test("embeds a full-width PDF reader with a page overview at " + width + "px", async (t) => {
    const page = await openTopic(t, "?multi=1&standalone=1&detached=1", width);
    const file = fileLink(page);
    await file.waitFor({ timeout: 2500 });
    assert.equal(
      await page.locator('script[src="/public/javascripts/pdf-reader.js"]').count(),
      0,
    );

    await file.scrollIntoViewIfNeeded();
    const inline = page.getByRole("region", { name: "Handbuch.pdf" });
    await inline.locator(".pdfViewer canvas").first().waitFor({ timeout: 6000 });
    const [frame, post] = await Promise.all([
      inline.boundingBox(),
      page.locator(".cooked").boundingBox(),
    ]);
    assert.ok(Math.abs(frame.width - post.width) <= 1);
    assert.ok(frame.height < 630);
    assert.equal(await file.isVisible(), false);
    assert.equal(await inline.getByRole("searchbox").count(), 0);
    for (const name of ["zoom_in", "zoom_out", "Zurücksetzen"]) {
      assert.equal(await inline.getByRole("button", { name, exact: true }).count(), 0);
    }

    const inlinePage = inline.getByRole("spinbutton", { name: "Seite" });
    const previous = inline.getByRole("button", { name: "Vorherige Seite" });
    const next = inline.getByRole("button", { name: "Nächste Seite" });
    const [pageBox, previousBox, nextBox] = await Promise.all(
      [inlinePage, previous, next].map((control) => control.boundingBox()),
    );
    for (const arrowBox of [previousBox, nextBox]) {
      assert.equal(pageBox.y, arrowBox.y, "Page field and arrow top edges align");
      assert.equal(pageBox.height, arrowBox.height, "Page field and arrows have equal heights");
    }
    assert.ok(await inline.getByText("Seite:", { exact: true }).isVisible());
    assert.equal(await inline.getByText(/^von \d+$/).count(), 0);
    assert.ok(await previous.isDisabled());
    await next.click();
    assert.equal(await inlinePage.inputValue(), "2");
    await previous.click();
    assert.equal(await inlinePage.inputValue(), "1");
    assert.ok(await previous.isDisabled());
    await inlinePage.fill("8");
    await inlinePage.press("Enter");
    assert.equal(await inlinePage.inputValue(), "8");
    assert.ok(await next.isDisabled());

    const toggle = inline.getByRole("button", { name: "Seitenübersicht" });
    const fullscreen = inline.getByRole("button", { name: "Vollbild" });
    assert.ok(await toggle.locator('[data-icon="table-cells"]').isVisible());
    assert.ok(await fullscreen.locator('[data-icon="expand"]').isVisible());
    assert.equal(await inline.locator(".wiblio-pdf-toolbar-label").count(), 0);
    const overview = inline.getByRole("navigation", { name: "Seitenübersicht" });
    assert.equal(await toggle.getAttribute("aria-expanded"), "false");
    assert.equal(await overview.isVisible(), false);
    await toggle.click();
    assert.equal(await toggle.getAttribute("aria-expanded"), "true");
    assert.ok(await overview.isVisible());
    assert.equal(await overview.evaluate((nav) => getComputedStyle(nav).display),
      width === 390 ? "flex" : "block");
    await toggle.click();
    assert.equal(await overview.isVisible(), false);
    await toggle.click();
    await overview.getByRole("button", { name: "Seite 3", exact: true }).click();
    assert.equal(await inlinePage.inputValue(), "3");
    await fullscreen.click();
    const dialog = viewer(page);
    const fullscreenPage = dialog.getByRole("spinbutton", { name: "Seite" });
    await fullscreenPage.waitFor({ timeout: 6000 });
    assert.equal(await fullscreenPage.inputValue(), "3");
    assert.equal(await dialog.getByRole("searchbox").count(), 1);
    assert.ok(await dialog.getByText("Seite:", { exact: true }).isVisible());
    assert.equal(await dialog.getByText(/^von \d+$/).count(), 0);
    const fullscreenOverview = dialog.getByRole("button", { name: "Seitenübersicht" });
    assert.equal(await fullscreenOverview.innerText(), "▦");
    await dialog.getByRole("button", { name: "Nächste Seite" }).click();
    assert.equal(await fullscreenPage.inputValue(), "4");
    await dialog.getByRole("button", { name: "Vorherige Seite" }).click();
    assert.equal(await fullscreenPage.inputValue(), "3");
    await fullscreenPage.fill("8");
    await fullscreenPage.press("Enter");
    assert.equal(await fullscreenPage.inputValue(), "8");
    assert.ok(await dialog.getByRole("button", { name: "Nächste Seite" }).isDisabled());

    const toolbar = dialog.locator(".wiblio-pdf-toolbar");
    const toolbarControls = await toolbar.locator("button, input").evaluateAll(
      (controls) => controls.map((control) => {
        const { height, top } = control.getBoundingClientRect();
        return { height, top };
      }),
    );
    const headerHeights = await dialog
      .locator(".wiblio-pdf-header :is(button, a)")
      .evaluateAll((controls) => controls.map((control) => control.getBoundingClientRect().height));
    assert.ok(toolbarControls[0].height > 0);
    assert.ok([...headerHeights, ...toolbarControls.map(({ height }) => height)]
      .every((height) => Math.abs(height - toolbarControls[0].height) < 1));
    if (width === 900) {
      assert.ok(toolbarControls.every(({ top }) => Math.abs(top - toolbarControls[0].top) < 1));
    }

    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    assert.ok(await fullscreen.evaluate((button) => document.activeElement === button));
    assert.equal(await inlinePage.inputValue(), "3");
  });
}

test("previews a protected community PDF handout inside the post", async (t) => {
  const page = await openTopic(t, "?standalone=1&handout=1&detached=1");
  await fileLink(page).scrollIntoViewIfNeeded();
  const inline = page.getByRole("region", { name: "Handbuch.pdf" });
  await inline.locator(".pdfViewer canvas").first().waitFor({ timeout: 6000 });
  assert.equal(await fileLink(page).isVisible(), false);
  assert.equal(
    await inline.getByRole("link", { name: "Herunterladen" }).getAttribute("href"),
    `${origin}/zlb-community/c/7/handouts/36`,
  );
  await inline.getByRole("button", { name: "Nächste Seite" }).click();
  assert.equal(await inline.getByRole("spinbutton", { name: "Seite" }).inputValue(), "2");
  await inline.getByRole("button", { name: "Vollbild" }).click();
  const current = viewer(page).getByRole("spinbutton", { name: "Seite" });
  await current.waitFor({ timeout: 6000 });
  assert.equal(await current.inputValue(), "2");
});

test("replaces a PDF onebox with the embedded reader", async (t) => {
  const page = await openTopic(t, "?onebox=1", 900);
  await fileLink(page).scrollIntoViewIfNeeded();
  const inline = page.getByRole("region", { name: "Handbuch.pdf" });
  await inline.locator(".pdfViewer canvas").first().waitFor({ timeout: 6000 });
  assert.equal(await page.locator("aside.onebox.pdf").isVisible(), false);
  assert.equal(await page.getByRole("region", { name: "Handbuch.pdf" }).count(), 1);
});

test("renders an actual PDF and restores focus to its link with browser back", async (t) => {
  const page = await openTopic(t);
  await openReader(page);
  const canvas = viewer(page).locator(".page canvas").first();
  await canvas.waitFor({ timeout: 12000 });
  assert.ok(await canvas.evaluate((el) => el.width > 100));
  assert.equal(
    await viewer(page).getByRole("link", { name: "Im Browser öffnen" }).count(),
    0,
  );
  assert.match(new URL(page.url()).hash, /^#wiblio-pdf-2-[a-f0-9]+$/);
  await page.goBack();
  await viewer(page).waitFor({ state: "hidden" });
  assert.equal(
    await page.evaluate(() => document.activeElement.textContent),
    "Handbuch.pdf",
  );
  assert.equal(new URL(page.url()).pathname, "/t/beispiel/57/2");
});

test("Esc and the visible return control restore the scroll position", async (t) => {
  const page = await openTopic(t);
  await fileLink(page).waitFor({ timeout: 2500 });
  await page.evaluate(() => window.scrollTo(0, 932));
  await openReader(page);
  await page.keyboard.press("Escape");
  await viewer(page).waitFor({ state: "hidden" });
  assert.equal(await page.evaluate(() => window.scrollY), 932);
  await openReader(page);
  await page.getByRole("button", { name: /Zurück zum Beitrag/ }).click();
  await viewer(page).waitFor({ state: "hidden" });
  assert.equal(await page.evaluate(() => window.scrollY), 932);
});

test("a direct PDF link opens the correct attachment and returns to its post", async (t) => {
  const original = await openTopic(t);
  await openReader(original);
  const hash = new URL(original.url()).hash;
  const page = await openTopic(t, `?more=1${hash}`);
  await viewer(page)
    .getByRole("heading", { name: "Handbuch.pdf" })
    .waitFor({ timeout: 2500 });
  await page.getByRole("button", { name: /Zurück zum Beitrag/ }).click();
  await viewer(page).waitFor({ state: "hidden" });
  assert.equal(new URL(page.url()).hash, "");
  assert.equal(new URL(page.url()).pathname, "/t/beispiel/57/2");
});

test("searches the PDF text and keeps the return control available while scrolling and zooming", async (t) => {
  const page = await openTopic(t);
  await openReader(page);
  const search = viewer(page).getByRole("searchbox", { name: "search" });
  await search.fill("Wiblio");
  await search.press("Enter");
  await viewer(page)
    .getByText("1/1", { exact: true })
    .waitFor({ timeout: 6000 });
  await viewer(page).getByRole("button", { name: "zoom_in" }).click();
  await viewer(page)
    .locator(".wiblio-pdf-scroll")
    .evaluate((scroller) => scroller.scrollTo(0, 500));
  const back = viewer(page).getByRole("button", { name: "Zurück zum Beitrag" });
  assert.ok((await back.boundingBox()).y < 32);
  await search.focus();
  await search.press("Escape");
  await viewer(page).waitFor({ state: "hidden" });
});

test("renders a black sample from a CCITT scanned PDF", async (t) => {
  const page = await openTopic(t, "?scan=1");
  await openReader(page);
  const canvas = viewer(page).locator(".page canvas").first();
  await canvas.waitFor({ timeout: 6000 });
  await page.waitForFunction(() => {
    const canvas = document.querySelector(".page canvas");
    return (
      canvas &&
      canvas
        .getContext("2d")
        .getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data[0] < 16
    );
  });
});

test("a denied attachment stays denied and the return and original download remain available", async (t) => {
  const page = await openTopic(t, "?denied=1");
  const response = page.waitForResponse("**/secure-uploads/original/denied.pdf");
  await fileLink(page).scrollIntoViewIfNeeded();
  assert.equal((await response).status(), 403);
  await page.getByRole("region", { name: "Handbuch.pdf" }).waitFor({ state: "hidden" });
  assert.ok(await fileLink(page).isVisible());
  await openReader(page);
  await viewer(page)
    .getByText("PDF nicht verfügbar")
    .waitFor({ timeout: 6000 });
  assert.equal(
    await viewer(page)
      .getByRole("link", { name: "Herunterladen" })
      .getAttribute("href"),
    `${origin}/secure-uploads/original/denied.pdf?dl=1`,
  );
  await viewer(page)
    .getByRole("button", { name: "Zurück zum Beitrag" })
    .click();
  await viewer(page).waitFor({ state: "hidden" });
});

test("resolves relative attachment links while Discourse decorates a detached post", async (t) => {
  const page = await openTopic(t, "?detached=1");
  await openReader(page);
  await viewer(page).locator(".page canvas").first().waitFor({ timeout: 6000 });
});

test("opens the viewer from the file name before the legacy attachment handler and returns focus to the link", async (t) => {
  const page = await openTopic(t, "?legacy=1");
  const file = page.getByRole("link", { name: "Handbuch.pdf" });
  await file.click();
  await viewer(page).locator(".page canvas").first().waitFor({ timeout: 5000 });
  assert.equal(await page.evaluate(() => window.legacyAttachmentClicks), 0);
  await page.keyboard.press("Escape");
  await viewer(page).waitFor({ state: "hidden" });
  assert.equal(
    await file.evaluate((link) => document.activeElement === link),
    true,
  );

  await file.click({ modifiers: ["Control"] });
  assert.equal(await page.evaluate(() => window.legacyAttachmentClicks), 1);
  assert.equal(await viewer(page).count(), 0);
});

test("offers the native viewer only after the Wiblio reader cannot load", async (t) => {
  const page = await openTopic(t);
  await page.route("**/pdf-reader.js", (route) => route.abort());
  await openReader(page);
  const fallback = viewer(page).getByRole("link", {
    name: "Im Browser öffnen",
  });
  await fallback.waitFor({ timeout: 2500 });
  const url = new URL(await fallback.getAttribute("href"));
  assert.equal(url.pathname, "/uploads/short-url/test.pdf");
  assert.equal(url.searchParams.get("wiblio_pdf_native"), "1");
  assert.equal(url.searchParams.get("dl"), null);
});

test("opens the Wiblio viewer from the icon already present in a PDF preview", async (t) => {
  const page = await openTopic(t, "?onebox=1");
  await page.locator(".pdf-onebox-logo").click();
  await viewer(page)
    .getByRole("heading", { name: "Handbuch.pdf" })
    .waitFor({ timeout: 2500 });
});

test("reset is disabled at page width and becomes available for manual zoom", async (t) => {
  const page = await openTopic(t);
  await openReader(page);
  const reader = viewer(page);
  const reset = reader.getByRole("button", {
    name: "Zurücksetzen",
    exact: true,
  });
  await reset.waitFor({ timeout: 2500 });
  assert.ok(await reset.isDisabled());
  const sheet = reader.locator(".pdfViewer > .page").first();
  const initialWidth = (await sheet.boundingBox()).width;

  await reader.getByRole("button", { name: "zoom_in" }).click();
  assert.ok(await reset.isEnabled());
  assert.ok((await sheet.boundingBox()).width > initialWidth);
  await reset.click();
  assert.ok(await reset.isDisabled());
  assert.ok(Math.abs((await sheet.boundingBox()).width - initialWidth) <= 1);

  await reader.getByRole("button", { name: "zoom_out" }).click();
  assert.ok(await reset.isEnabled());
  await reset.click();
  assert.ok(await reset.isDisabled());
});

test("desktop page width follows the sidebar while manual zoom waits for reset", async (t) => {
  const page = await openTopic(t, "", 720);
  await openReader(page);
  const reader = viewer(page);
  await reader
    .locator(".pdfViewer > .page canvas")
    .first()
    .waitFor({ timeout: 6000 });
  const sidebar = reader.getByRole("navigation", { name: "Seitenübersicht" });
  const toggle = reader.getByRole("button", { name: "Seitenübersicht" });
  const sheet = reader.locator(".pdfViewer > .page").first();
  const full = await sheet.boundingBox();

  await toggle.click();
  await sidebar.waitFor({ timeout: 2500 });
  await page.waitForFunction(
    (initialWidth) => {
      const pdf = document
        .querySelector(".wiblio-pdf-dialog .pdfViewer > .page")
        .getBoundingClientRect();
      const side = document
        .querySelector(".wiblio-pdf-thumbnails")
        .getBoundingClientRect();
      const viewport = document
        .querySelector(".wiblio-pdf-scroll")
        .getBoundingClientRect();
      return (
        pdf.width < initialWidth - 10 &&
        pdf.left >= side.right - 1 &&
        pdf.right <= viewport.right + 1
      );
    },
    full.width,
    { timeout: 2500 },
  );
  const fitted = (await sheet.boundingBox()).width;
  await page.setViewportSize({ width: 1000, height: 844 });
  await page.waitForFunction(
    (width) =>
      document.querySelector(".pdfViewer > .page").getBoundingClientRect()
        .width >
      width + 100,
    fitted,
    { timeout: 2500 },
  );

  const reset = reader.getByRole("button", {
    name: "Zurücksetzen",
    exact: true,
  });
  assert.ok(await reset.isDisabled());
  await reader.getByRole("button", { name: "zoom_in" }).click();
  const manual = (await sheet.boundingBox()).width;
  await toggle.click();
  await sidebar.waitFor({ state: "hidden" });
  assert.equal((await sheet.boundingBox()).width, manual);
  assert.ok(await reset.isEnabled());
  await toggle.click();
  await reset.click();
  assert.ok(await reset.isDisabled());
  const area = await reader.locator(".wiblio-pdf-scroll").boundingBox();
  const fit = await sheet.boundingBox();
  assert.ok(
    fit.x >=
      (await sidebar.boundingBox()).x + (await sidebar.boundingBox()).width - 1,
  );
  assert.ok(fit.x + fit.width <= area.x + area.width + 1);
});

test("mobile uses a transparent horizontal bottom overlay and compact toolbar icons", async (t) => {
  const page = await openTopic(t, "?multi=1");
  await openReader(page);
  const reader = viewer(page);
  const reset = reader.getByRole("button", {
    name: "Zurücksetzen",
    exact: true,
  });
  const toggle = reader.getByRole("button", { name: "Seitenübersicht" });
  await reset
    .locator("[data-icon='arrow-rotate-left']")
    .waitFor({ timeout: 2500 });
  assert.ok(await toggle.locator("[data-icon='table-cells']").isVisible());
  assert.ok(await reset.isDisabled());
  assert.equal(await reset.innerText(), "↺");
  assert.equal(await toggle.innerText(), "▦");
  assert.equal(
    await reader
      .getByRole("button", { name: "Zurück zum Beitrag" })
      .evaluate((button) => getComputedStyle(button).borderWidth),
    "0px",
  );
  const scroll = reader.locator(".wiblio-pdf-scroll");
  const fullWidth = (await scroll.boundingBox()).width;
  await toggle.click();
  const overview = reader.getByRole("navigation", { name: "Seitenübersicht" });
  await overview.waitFor();
  const { bottom, height, width, scrollWidth, background } =
    await overview.evaluate((node) => {
      const box = node.getBoundingClientRect();
      return {
        bottom: box.bottom,
        height: box.height,
        width: box.width,
        scrollWidth: node.scrollWidth,
        background: getComputedStyle(node).backgroundColor,
      };
    });
  assert.equal(bottom, (await reader.boundingBox()).height);
  assert.ok(height < 150);
  assert.ok(scrollWidth > width);
  assert.match(background, /(?:rgba\(|color\(.*\/\s*0\.)/);
  assert.equal((await scroll.boundingBox()).width, fullWidth);
  await scroll.evaluate((node) => {
    node.scrollTop = 500;
  });
  assert.equal(
    await overview.evaluate((node) => node.getBoundingClientRect().bottom),
    bottom,
  );
});

for (const width of [390, 900]) {
  test(`copies the selected thumbnail link with a toast at ${width}px`, async (t) => {
    const page = await openTopic(t, "?multi=1", width);
    if (browserName === "chromium") {
      await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    }
    await page.evaluate(() => {
      const writeText = navigator.clipboard.writeText.bind(navigator.clipboard);
      navigator.clipboard.writeText = async (text) => {
        await writeText(text);
        window.copiedPageLink = text;
      };
    });
    await openReader(page);
    const reader = viewer(page);
    await reader.getByRole("button", { name: "Seitenübersicht" }).click();
    const overview = reader.getByRole("navigation", {
      name: "Seitenübersicht",
    });
    const copy = overview.getByRole("button", {
      name: "Link zu Seite 2 kopieren",
    });
    await copy.waitFor({ timeout: 2500 });
    assert.ok(await copy.locator("[data-icon='link']").isVisible());
    assert.equal(
      await reader
        .getByRole("button", { name: "Link zur Seite kopieren", exact: true })
        .count(),
      0,
    );
    const pageNumber = overview.getByText("2", { exact: true });
    const numberBox = await pageNumber.boundingBox();
    const copyBox = await copy.boundingBox();
    const previewBox = await overview
      .getByRole("button", { name: "Seite 2", exact: true })
      .boundingBox();
    assert.ok(numberBox.x < copyBox.x);
    assert.ok(numberBox.y >= previewBox.y + previewBox.height);
    await copy.click();
    assert.equal(await reader.getByRole("spinbutton").inputValue(), "1");
    const toast = reader
      .getByRole("status")
      .filter({ hasText: "Link kopiert" });
    await toast.waitFor({ timeout: 2500 });
    const copied = await page.evaluate(() => window.copiedPageLink);
    assert.match(copied, /\/t\/beispiel\/57\/2#wiblio-pdf-2-[a-f0-9]+-2$/);
    assert.equal(
      await toast.evaluate((node) => getComputedStyle(node).position),
      "absolute",
    );
    await toast.waitFor({ state: "hidden", timeout: 4000 });
  });
}
