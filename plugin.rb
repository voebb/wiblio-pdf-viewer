# frozen_string_literal: true

# name: wiblio-pdf-viewer
# about: Opens PDF attachments in the Wiblio viewer with navigation back to the post.
# version: 1.2.0
# required_version: 2026.12.0-latest
# authors: Wiblio

# Developed by enstef.

register_asset 'stylesheets/common/wiblio-pdf-viewer.scss'
enabled_site_setting :wiblio_pdf_viewer_enabled

require_relative 'lib/uploads_controller_extension'

after_initialize do
  reloadable_patch do
    ::UploadsController.prepend(WiblioPdfViewer::UploadsControllerExtension)
  end
end
