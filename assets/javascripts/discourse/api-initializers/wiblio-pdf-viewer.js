import { apiInitializer } from "discourse/lib/api";
import getURL from "discourse/lib/get-url";
import { i18n } from "discourse-i18n";
import { decoratePdfAttachments } from "../lib/wiblio-pdf-viewer";

export default apiInitializer((api) => {
  if (
    !api.container.lookup("service:site-settings").wiblio_pdf_viewer_enabled
  ) {
    return;
  }

  const assetUrl = (file) =>
    getURL(`/plugins/wiblio-pdf-viewer/javascripts/${file}.js?v=1.1.0`);
  api.decorateCookedElement(
    (element, helper) => {
      const post = helper?.model;
      if (post?.post_number && post.url) {
        return decoratePdfAttachments(element, {
          postNumber: post.post_number,
          postUrl: post.url,
          libraryUrl: assetUrl("pdf-reader"),
          workerUrl: assetUrl("pdf-worker"),
          translate: (key) => i18n(`wiblio_pdf_viewer.${key}`),
        });
      }
    },
    { onlyStream: true },
  );
});
