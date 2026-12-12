# frozen_string_literal: true

extension = File.expand_path("../../lib/uploads_controller_extension.rb", __dir__)
if File.exist?(extension) && !defined?(WiblioPdfViewer::UploadsControllerExtension)
  require extension
  UploadsController.prepend(WiblioPdfViewer::UploadsControllerExtension)
end

RSpec.describe "Wiblio PDF short upload navigation" do
  fab!(:user)
  fab!(:group)

  let(:navigation) do
    { "Sec-Fetch-Dest" => "document", "Sec-Fetch-Mode" => "navigate", "Accept" => "text/html,application/xhtml+xml,*/*;q=0.8" }
  end

  let(:upload) do
    UploadCreator.new(file_from_fixtures("small.pdf", "pdf"), "Anleitung.pdf").create_for(user.id)
  end

  before do
    SiteSetting.authorized_extensions = "pdf|png"
    SiteSetting.stubs(:wiblio_pdf_viewer_enabled).returns(true)
    sign_in(user)
    expect(upload).to be_persisted
  end

  def reference_pdf_in(topic = Fabricate(:topic))
    post = Fabricate(:post, topic: topic)
    post.update_columns(cooked: %(<p><a class="attachment" href="#{upload.short_path}">Anleitung.pdf</a></p>))
    UploadReference.ensure_exist!(upload_ids: [upload.id], target: post)
    post
  end

  it "redirects a browser navigation to the Wiblio reader in the permitted post" do
    post = reference_pdf_in

    get upload.short_path, headers: navigation

    expect(response).to have_http_status(:found)
    expect(URI.parse(response.location).path).to eq(post.relative_url(share_url: true))
    expect(URI.parse(response.location).fragment).to match(/\Awiblio-pdf-#{post.post_number}-[a-f0-9]{1,16}\z/)
    expect(response.headers["Cache-Control"]).to include("no-store")
    expect(response.headers["Vary"]).to include("Sec-Fetch-Dest", "Sec-Fetch-Mode")
  end

  it "keeps PDF.js requests on the inline PDF response" do
    reference_pdf_in

    get upload.short_path, headers: { "Sec-Fetch-Dest" => "empty", "Sec-Fetch-Mode" => "cors", "Accept" => "*/*" }

    expect(response).to have_http_status(:ok)
    expect(response.media_type).to eq("application/pdf")
    expect(response.headers["Content-Disposition"]).to start_with("inline")
    expect(response.headers["Vary"]).to include("Sec-Fetch-Dest", "Sec-Fetch-Mode")
  end

  it "honors an explicit download for a browser navigation" do
    reference_pdf_in

    get upload.short_path, params: { dl: "1" }, headers: navigation

    expect(response).to have_http_status(:ok)
    expect(response.headers["Content-Disposition"]).to start_with("attachment")
  end

  it "serves the inline PDF for the explicit native fallback" do
    reference_pdf_in

    get upload.short_path, params: { wiblio_pdf_native: "1" }, headers: navigation

    expect(response).to have_http_status(:ok)
    expect(response.media_type).to eq("application/pdf")
    expect(response.headers["Content-Disposition"]).to start_with("inline")
  end

  it "does not redirect a PDF embedded in an iframe" do
    reference_pdf_in

    get upload.short_path, headers: navigation.merge("Sec-Fetch-Dest" => "iframe")

    expect(response).to have_http_status(:ok)
  end

  it "keeps an upload without a visible post on the existing file route" do
    category = Fabricate(:private_category, group: group)
    reference_pdf_in(Fabricate(:topic, category: category))

    get upload.short_path, headers: navigation

    expect(response).to have_http_status(:ok)
    expect(response.location).to be_nil
  end

  it "does not disclose an unlisted topic through a PDF upload" do
    reference_pdf_in(Fabricate(:topic, visible: false))

    get upload.short_path, headers: navigation

    expect(response).to have_http_status(:ok)
    expect(response.location).to be_nil
  end

  it "respects the anonymous download restriction" do
    reference_pdf_in
    delete "/session/#{user.username}.json"
    SiteSetting.prevent_anons_from_downloading_files = true

    get upload.short_path, headers: navigation

    expect(response).to have_http_status(:not_found)
  end

  it "keeps the normal response when the viewer plugin is disabled" do
    reference_pdf_in
    SiteSetting.stubs(:wiblio_pdf_viewer_enabled).returns(false)

    get upload.short_path, headers: navigation

    expect(response).to have_http_status(:ok)
    expect(response.location).to be_nil
  end
end
