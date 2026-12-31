package missav

import (
	"net/url"
	"testing"
)

func TestParseSavedExtractsCardsAndNextPage(t *testing.T) {
	base, err := url.Parse("https://missav.ai/cn/saved")
	if err != nil {
		t.Fatal(err)
	}
	body := []byte(`<html><body>
<nav>
  <a href="/cn/saved">Saved</a>
  <a href="/cn/tags/featured">Tags</a>
  <a href="/cn/search/SSIS-123">Search</a>
  <a href="/cn/actresses/someone">Actress</a>
</nav>
<div class="grid">
  <div class="card">
    <a href="/cn/SSIS-123" title="SSIS-123 测试标题">
      <img data-src="https://cdn.example.com/ssis-123.jpg" alt="SSIS-123">
    </a>
  </div>
  <div class="card">
    <a href="https://missav.ai/cn/SSIS-123">
      <img src="https://cdn.example.com/ssis-123-dup.jpg">
      <span>SSIS-123 重复链接</span>
    </a>
  </div>
  <div class="card">
    <a href="/en/MIDE-456">
      <img src="/images/mide-456.jpg">
      <div class="title">MIDE-456 Title</div>
    </a>
  </div>
  <a href="/cn/SSIS-123?utm_source=share">Share</a>
</div>
<div class="pagination">
  <a href="/cn/saved?page=2" rel="next">Next</a>
</div>
</body></html>`)

	items, next := ParseSaved(body, base)
	if len(items) != 2 {
		t.Fatalf("expected 2 items, got %d: %+v", len(items), items)
	}
	if items[0].Code != "SSIS-123" || items[0].Title != "SSIS-123 测试标题" || items[0].Cover != "https://cdn.example.com/ssis-123.jpg" {
		t.Errorf("unexpected first item: %+v", items[0])
	}
	if items[0].URL != "https://missav.ai/cn/SSIS-123" {
		t.Errorf("unexpected first URL: %q", items[0].URL)
	}
	if items[1].Code != "MIDE-456" || items[1].Title != "MIDE-456 Title" || items[1].Cover != "https://missav.ai/images/mide-456.jpg" {
		t.Errorf("unexpected second item: %+v", items[1])
	}
	if next != "https://missav.ai/cn/saved?page=2" {
		t.Errorf("unexpected next page: %q", next)
	}
}

func TestParseSavedFindsPageLinks(t *testing.T) {
	base, err := url.Parse("https://missav.ai/saved")
	if err != nil {
		t.Fatal(err)
	}
	body := []byte(`<a href="/cn/SSIS-123"><img src="https://cdn.example.com/a.jpg" alt="SSIS-123"></a>
<div class="pagination"><a href="/saved?page=2">2</a><a href="/saved?page=3">3</a></div>`)
	items, next := ParseSaved(body, base)
	if len(items) != 1 {
		t.Fatalf("expected 1 item, got %d", len(items))
	}
	if next != "https://missav.ai/saved?page=2" {
		t.Errorf("unexpected next page: %q", next)
	}
}

func TestParseStreamPacked(t *testing.T) {
	body := []byte(`<script>eval("'m3u8x|a|b|c|d|11111111-2222-3333-4444-555555555555|com|surrit|https|zvideo")</script>`)
	got := ParseStream(body)
	if got != "https://surrit.com/11111111-2222-3333-4444-555555555555-d-c-b-a/playlist.m3u8" {
		t.Fatalf("unexpected stream: %q", got)
	}
}

func TestParseStreamDirectAndSurrit(t *testing.T) {
	direct := ParseStream([]byte(`<video src="https:\/\/cdn.example.com\/path\/index.m3u8?token=1"></video>`))
	if direct != "https://cdn.example.com/path/index.m3u8?token=1" {
		t.Errorf("unexpected direct stream: %q", direct)
	}
	surrit := ParseStream([]byte(`<script>var x="https://surrit.com/abcdef12-3456/video"</script>`))
	if surrit != "https://surrit.com/abcdef12-3456/playlist.m3u8" {
		t.Errorf("unexpected surrit stream: %q", surrit)
	}
	if ParseStream([]byte(`<html></html>`)) != "" {
		t.Error("expected empty stream for unrecognized page")
	}
}

func TestVideoSegment(t *testing.T) {
	cases := map[string]string{
		"/cn/SSIS-123":   "SSIS-123",
		"/SSIS-123":      "SSIS-123",
		"/cn/SSIS-123/":  "SSIS-123",
		"/cn/tags/x":     "",
		"/cn":            "",
		"/cn/a/b/SSIS-1": "",
		"/saved":         "",
	}
	for raw, want := range cases {
		got, _ := videoSegment(raw)
		if got != want {
			t.Errorf("videoSegment(%q) = %q, want %q", raw, got, want)
		}
	}
}
