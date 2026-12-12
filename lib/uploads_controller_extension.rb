# frozen_string_literal: true

require "uri"

module WiblioPdfViewer
  module UploadsControllerExtension
    PDF_LINKS = "a.attachment[href], aside.onebox.pdf h3 a[href]"
    NAVIGATION_HEADERS = %w[Sec-Fetch-Dest Sec-Fetch-Mode].freeze

    def handle_secure_upload_request(upload, path_with_ext = nil)
      if wiblio_pdf_short_link?(upload)
        wiblio_vary_pdf_response
        if wiblio_browser_navigation?
          check_secure_upload_permission(upload)
          return if wiblio_redirect_to_pdf_post(upload)
        end
      end
      super
    end

    private

    def send_file_local_upload(upload)
      if wiblio_pdf_short_link?(upload)
        wiblio_vary_pdf_response
        if wiblio_browser_navigation?
          file_path = Discourse.store.path_for(upload)
          return if file_path && File.file?(file_path) && wiblio_redirect_to_pdf_post(upload)
        end
      end
      super
    end

    def wiblio_pdf_short_link?(upload)
      action_name == "show_short" && SiteSetting.wiblio_pdf_viewer_enabled &&
        !request.env[ApplicationController::NO_PLUGINS] &&
        !request.env[ApplicationController::NO_UNOFFICIAL_PLUGINS] &&
        MiniMime.lookup_by_filename(upload.original_filename)&.content_type == "application/pdf"
    end

    def wiblio_vary_pdf_response
      vary = response.headers["Vary"].to_s.split(/\s*,\s*/).reject(&:empty?)
      response.headers["Vary"] = (vary + NAVIGATION_HEADERS).uniq.join(", ")
    end

    def wiblio_browser_navigation?
      request.get? && !force_download? && params[:wiblio_pdf_native] != "1" &&
        request.headers["Sec-Fetch-Dest"] == "document" &&
        request.headers["Sec-Fetch-Mode"] == "navigate"
    end

    def wiblio_redirect_to_pdf_post(upload)
      ids = upload.upload_references.where(target_type: "Post").select(:target_id)
      base = URI.parse("#{Discourse.base_url}/")
      Post.where(id: ids).includes(:topic).find_each do |post|
        topic = post.topic
        next unless topic && !topic.trashed? && guardian.can_discover_topic?(topic) &&
          guardian.can_see?(post)

        address =
          Nokogiri::HTML.fragment(post.cooked).css(PDF_LINKS).lazy.filter_map do |link|
            wiblio_matching_pdf_address(link["href"], base, upload)
          end.first
        next unless address

        # Must match the plugin's attachmentKey in wiblio-pdf-viewer.js.
        identity = "#{address.scheme}://#{address.authority}#{address.path}"
        key = identity.each_byte.reduce(0xcbf29ce484222325) do |hash, byte|
          ((hash ^ byte) * 0x100000001b3) & 0xffffffffffffffff
        end
        response.headers["Cache-Control"] = "private, no-store"
        redirect_to "#{post.relative_url(share_url: true)}#wiblio-pdf-#{post.post_number}-#{key.to_s(16)}"
        return true
      end
      false
    end

    def wiblio_matching_pdf_address(href, base, upload)
      address = base.merge(href.strip)
      return unless address.is_a?(URI::HTTP) && address.origin == base.origin

      sha1 = Upload.sha1_from_short_path(address.path) || Upload.sha1_from_long_url(address.path)
      address if sha1 == upload.sha1
    rescue URI::InvalidURIError
      nil
    end
  end
end
