package missav

import (
	"bytes"
	stdhtml "html"
	"net/url"
	"path"
	"regexp"
	"strconv"
	"strings"

	"github.com/ppxb/miyabi/internal/codeid"
	"github.com/ppxb/miyabi/internal/htmlx"
	"golang.org/x/net/html"
)

// Item is one saved movie found on the MissAV saved page.
type Item struct {
	Code  string
	Title string
	Cover string
	URL   string
}

var (
	langPrefixes = map[string]bool{
		"en": true, "ja": true, "zh": true, "cn": true, "tw": true, "ko": true, "th": true, "vi": true,
		"id": true, "es": true, "de": true, "fr": true, "ru": true, "pt": true, "ar": true,
	}
	reservedPaths = map[string]bool{
		"tags": true, "genres": true, "actresses": true, "actors": true, "makers": true, "series": true,
		"labels": true, "search": true, "saved": true, "login": true, "register": true, "signup": true,
		"signin": true, "logout": true, "users": true, "user": true, "account": true, "settings": true,
		"history": true, "watch-later": true, "favorites": true, "about": true, "dmca": true, "terms": true,
		"privacy": true, "contact": true, "uncensored": true, "censored": true, "latest": true, "new": true,
		"trending": true, "random": true, "playlists": true, "channels": true, "videos": true, "movies": true,
		"actress": true, "tag": true, "genre": true, "maker": true, "label": true, "page": true, "pages": true,
	}
	videoSegmentPattern = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_-]{1,79}$`)
	m3u8PackedPattern   = regexp.MustCompile(`(?s)'m3u8(.*?)video`)
	m3u8DirectPattern   = regexp.MustCompile(`https?://[^\s"'<>\\]+\.m3u8(?:\?[^\s"'<>\\]*)?`)
	surritPattern       = regexp.MustCompile(`https?:[\\/]+surrit\.com[\\/]+([a-f0-9-]+)[\\/]+`)
)

// ParseSaved extracts movie cards from a MissAV saved-list page. It returns the
// next page URL when the page links to the following page.
func ParseSaved(body []byte, baseURL *url.URL) ([]Item, string) {
	doc, err := html.Parse(bytes.NewReader(body))
	if err != nil {
		return nil, ""
	}
	type candidate struct {
		anchor *html.Node
		info   anchorInfo
	}
	var candidates []candidate
	anchors := map[*html.Node]anchorInfo{}
	htmlx.FindAll(doc, func(n *html.Node) bool {
		if n.Type != html.ElementNode || n.Data != "a" {
			return false
		}
		info, ok := parseVideoAnchor(n, baseURL)
		if !ok {
			return false
		}
		anchors[n] = info
		candidates = append(candidates, candidate{anchor: n, info: info})
		return false
	})

	seen := make(map[string]int, len(candidates))
	items := make([]Item, 0, len(candidates))
	for _, entry := range candidates {
		item := entry.info.item
		container := cardContainer(entry.anchor, anchors)
		title, cover := cardMeta(container)
		if item.Title == "" {
			item.Title = title
		}
		if item.Cover == "" {
			item.Cover = resolveURL(baseURL, cover)
		}
		if item.Code == "" {
			if code, ok := codeid.Parse(item.Title); ok {
				item.Code = code
			} else {
				item.Code = codeid.Normalize(entry.info.segment)
			}
		}
		key := item.Code
		if key == "" {
			key = item.URL
		}
		if key == "" {
			continue
		}
		if index, exists := seen[key]; exists {
			if items[index].Title == "" && item.Title != "" {
				items[index].Title = item.Title
			}
			if items[index].Cover == "" && item.Cover != "" {
				items[index].Cover = item.Cover
			}
			continue
		}
		seen[key] = len(items)
		items = append(items, item)
	}
	return items, nextPageURL(doc, baseURL)
}

type anchorInfo struct {
	item    Item
	segment string
}

func parseVideoAnchor(n *html.Node, baseURL *url.URL) (anchorInfo, bool) {
	href := strings.TrimSpace(htmlx.Attr(n, "href"))
	if href == "" || strings.HasPrefix(href, "#") || strings.HasPrefix(strings.ToLower(href), "javascript:") {
		return anchorInfo{}, false
	}
	absolute, err := url.Parse(href)
	if err != nil {
		return anchorInfo{}, false
	}
	absolute = baseURL.ResolveReference(absolute)
	if absolute.Host != baseURL.Host || (absolute.Scheme != "http" && absolute.Scheme != "https") {
		return anchorInfo{}, false
	}
	segment, ok := videoSegment(absolute.Path)
	if !ok {
		return anchorInfo{}, false
	}
	title := strings.TrimSpace(htmlx.Attr(n, "title"))
	if title == "" {
		title = strings.TrimSpace(htmlx.Text(n))
	}
	title = normalizeTitle(title)
	item := Item{URL: absolute.String(), Title: title}
	if code, ok := codeid.Parse(segment); ok {
		item.Code = code
	} else if codeid.Valid(segment) {
		item.Code = codeid.Normalize(segment)
	}
	return anchorInfo{item: item, segment: segment}, true
}

func videoSegment(rawPath string) (string, bool) {
	cleaned := strings.Trim(path.Clean("/"+rawPath), "/")
	if cleaned == "" {
		return "", false
	}
	segments := strings.Split(cleaned, "/")
	if len(segments) == 2 && langPrefixes[strings.ToLower(segments[0])] {
		segments = segments[1:]
	}
	if len(segments) != 1 {
		return "", false
	}
	segment := segments[0]
	lower := strings.ToLower(segment)
	if reservedPaths[lower] || langPrefixes[lower] {
		return "", false
	}
	if !videoSegmentPattern.MatchString(segment) || !strings.ContainsAny(segment, "0123456789") {
		return "", false
	}
	return segment, true
}

// cardContainer returns the closest ancestor that wraps only this card's
// video link, so a large grid wrapper does not lend its first image or title
// to every card.
func cardContainer(anchor *html.Node, anchors map[*html.Node]anchorInfo) *html.Node {
	best := anchor
	current := anchor
	for depth := 0; depth < 3 && current.Parent != nil; depth++ {
		parent := current.Parent
		if parent.Type != html.ElementNode || parent.Data == "body" || parent.Data == "html" {
			break
		}
		if countAnchors(parent, anchors) > 1 {
			break
		}
		best = parent
		current = parent
	}
	return best
}

func countAnchors(root *html.Node, anchors map[*html.Node]anchorInfo) int {
	count := 0
	var walk func(*html.Node)
	walk = func(n *html.Node) {
		if count > 1 {
			return
		}
		if _, ok := anchors[n]; ok {
			count++
		}
		for child := n.FirstChild; child != nil; child = child.NextSibling {
			walk(child)
		}
	}
	walk(root)
	return count
}

func cardMeta(container *html.Node) (title, cover string) {
	htmlx.FindAll(container, func(n *html.Node) bool {
		if n.Type != html.ElementNode || n.Data != "img" {
			return false
		}
		if cover == "" {
			cover = imageSource(n)
		}
		if title == "" {
			title = normalizeTitle(htmlx.Attr(n, "alt"))
		}
		return cover != "" && title != ""
	})
	return title, cover
}

func imageSource(n *html.Node) string {
	for _, key := range []string{"data-src", "data-original", "data-lazy-src", "src"} {
		value := strings.TrimSpace(htmlx.Attr(n, key))
		if value == "" || strings.HasPrefix(value, "data:") {
			continue
		}
		return value
	}
	if srcset := strings.TrimSpace(htmlx.Attr(n, "srcset")); srcset != "" {
		first := strings.TrimSpace(strings.Split(srcset, ",")[0])
		if fields := strings.Fields(first); len(fields) > 0 && !strings.HasPrefix(fields[0], "data:") {
			return fields[0]
		}
	}
	return ""
}

func normalizeTitle(value string) string {
	return strings.Join(strings.Fields(value), " ")
}

func resolveURL(base *url.URL, raw string) string {
	raw = strings.TrimSpace(raw)
	if raw == "" || base == nil {
		return raw
	}
	parsed, err := url.Parse(raw)
	if err != nil {
		return raw
	}
	return base.ResolveReference(parsed).String()
}

func nextPageURL(doc *html.Node, baseURL *url.URL) string {
	var next string
	var pageLinks = map[int]string{}
	htmlx.FindAll(doc, func(n *html.Node) bool {
		if n.Type != html.ElementNode || n.Data != "a" {
			return false
		}
		href := strings.TrimSpace(htmlx.Attr(n, "href"))
		if href == "" || strings.HasPrefix(href, "#") {
			return false
		}
		parsed, err := url.Parse(href)
		if err != nil {
			return false
		}
		parsed = baseURL.ResolveReference(parsed)
		if parsed.Host != baseURL.Host {
			return false
		}
		rel := strings.ToLower(htmlx.Attr(n, "rel"))
		class := " " + strings.ToLower(htmlx.Attr(n, "class")) + " "
		if rel == "next" || strings.Contains(class, " next ") || strings.Contains(class, "next-page") {
			if next == "" {
				next = parsed.String()
			}
			return false
		}
		if page, err := strconv.Atoi(parsed.Query().Get("page")); err == nil && page > 0 {
			if _, exists := pageLinks[page]; !exists {
				pageLinks[page] = parsed.String()
			}
		}
		return false
	})
	if next != "" && next != baseURL.String() {
		return next
	}
	current := 1
	if page, err := strconv.Atoi(baseURL.Query().Get("page")); err == nil && page > 0 {
		current = page
	}
	if link, ok := pageLinks[current+1]; ok {
		return link
	}
	return ""
}

// ParseStream extracts the HLS playlist URL from a MissAV video page.
func ParseStream(body []byte) string {
	content := string(body)
	if match := m3u8PackedPattern.FindStringSubmatch(content); len(match) > 1 {
		parts := strings.Split(match[1], "|")
		for i, j := 0, len(parts)-1; i < j; i, j = i+1, j-1 {
			parts[i], parts[j] = parts[j], parts[i]
		}
		if len(parts) >= 9 {
			candidate := parts[1] + "://" + parts[2] + "." + parts[3] + "/" +
				strings.Join([]string{parts[4], parts[5], parts[6], parts[7], parts[8]}, "-") + "/playlist.m3u8"
			if cleaned := cleanStreamURL(candidate); cleaned != "" {
				return cleaned
			}
		}
	}
	unescaped := strings.ReplaceAll(content, `\/`, "/")
	unescaped = stdhtml.UnescapeString(unescaped)
	if match := m3u8DirectPattern.FindString(unescaped); match != "" {
		if cleaned := cleanStreamURL(match); cleaned != "" {
			return cleaned
		}
	}
	if match := surritPattern.FindStringSubmatch(content); len(match) > 1 {
		if cleaned := cleanStreamURL("https://surrit.com/" + match[1] + "/playlist.m3u8"); cleaned != "" {
			return cleaned
		}
	}
	return ""
}

func cleanStreamURL(raw string) string {
	raw = strings.TrimSpace(strings.Trim(raw, `"'`))
	raw = strings.ReplaceAll(raw, `\u002F`, "/")
	raw = strings.ReplaceAll(raw, `\/`, "/")
	if strings.HasPrefix(raw, "//") {
		raw = "https:" + raw
	}
	parsed, err := url.Parse(raw)
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" {
		return ""
	}
	return parsed.String()
}
