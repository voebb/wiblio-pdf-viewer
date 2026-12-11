import { themePrefix } from "virtual:theme";
import { apiInitializer } from "discourse/lib/api";
import { i18n } from "discourse-i18n";
import { decoratePdfAttachments } from "../lib/wiblio-pdf-viewer";

export default apiInitializer((api) => {
  const libraryUrl = settings.theme_uploads_local?.pdf_reader;
  const workerUrl = settings.theme_uploads_local?.pdf_worker;

  if (!libraryUrl || !workerUrl) {
    return;
  }

  api.decorateCookedElement(
    (element, helper) => {
      const post = helper?.model;
      if (post?.post_number && post.url) {
        return decoratePdfAttachments(element, {
          postNumber: post.post_number,
          postUrl: post.url,
          libraryUrl,
          workerUrl,
          translate: (key) => i18n(themePrefix(key)),
        });
      }
    },
    { onlyStream: true },
  );
});
