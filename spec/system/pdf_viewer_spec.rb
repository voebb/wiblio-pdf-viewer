# frozen_string_literal: true

RSpec.describe "Wiblio PDF viewer in a Discourse post", type: :system do
  fab!(:user)

  before do
    SiteSetting.wiblio_pdf_viewer_enabled = true
    SiteSetting.authorized_extensions = "pdf|png"
    sign_in(user)
  end

  it "aligns the inline controls and returns to them from fullscreen" do
    upload =
      UploadCreator.new(file_from_fixtures("small.pdf", "pdf"), "Viewer-Test.pdf").create_for(
        user.id,
      )
    expect(upload).to be_persisted

    post =
      Fabricate(
        :post,
        user: user,
        raw: "PDF viewer test\n\n[Viewer-Test.pdf|attachment](#{upload.short_url})",
      )

    visit(post.topic.relative_url)

    inline = ".cooked .wiblio-pdf-inline"
    expect(page).to have_css("#{inline} .pdfViewer canvas")
    offsets = page.evaluate_script(<<~JS, inline)
      (selector => {
        const group = document.querySelector(selector + " .wiblio-pdf-toolbar-group");
        const field = group.querySelector("input").getBoundingClientRect();
        return Array.from(group.querySelectorAll("button"), button => {
          const rect = button.getBoundingClientRect();
          return [field.top - rect.top, field.bottom - rect.bottom];
        }).flat();
      })(arguments[0]);
    JS
    expect(offsets).to all(be_within(0.1).of(0))

    fullscreen = "#{inline} button[aria-label='Full screen']"
    find(fullscreen).click
    expect(page).to have_css(".wiblio-pdf-dialog[open] .pdfViewer canvas")

    find(".wiblio-pdf-dialog .wiblio-pdf-back").click
    expect(page).to have_no_css(".wiblio-pdf-dialog[open]")
    expect(page).to have_css("#{fullscreen}:focus")
  end
end
