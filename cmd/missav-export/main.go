// Command missav-export runs on a machine that can pass MissAV's Cloudflare
// check and exports the saved list, resolved stream URLs and covers into a
// JSON bundle that the server can import without contacting MissAV.
package main

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"os"
	"os/signal"
	"strings"
	"sync"
	"syscall"
	"time"

	mediaimage "github.com/ppxb/miyabi/internal/image"
	"github.com/ppxb/miyabi/internal/missav"
	"github.com/ppxb/miyabi/internal/netx"
)

const coverWidth = 800

func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, "导出失败:", err)
		os.Exit(1)
	}
}

func run() error {
	var (
		site        = flag.String("site", missav.DefaultSiteURL, "MissAV 站点地址")
		saved       = flag.String("saved", missav.DefaultSavedPath, "收藏页路径或完整地址")
		userAgent   = flag.String("ua", "", "与 Cookie 匹配的浏览器 User-Agent（cf_clearance 绑定）")
		cookie      = flag.String("cookie", os.Getenv("MISSAV_COOKIE"), "浏览器 Cookie（默认读取 MISSAV_COOKIE，避免写入命令历史）")
		proxyURL    = flag.String("proxy", "", "本地访问 MissAV 使用的代理，例如 http://127.0.0.1:7890")
		out         = flag.String("out", "missav-favorites.json", "导出的 JSON 文件路径")
		concurrency = flag.Int("concurrency", 4, "解析播放地址与下载封面的并发数")
	)
	flag.Parse()

	if strings.TrimSpace(*cookie) == "" {
		return fmt.Errorf("请通过 -cookie 或环境变量 MISSAV_COOKIE 提供浏览器 Cookie")
	}
	if *concurrency < 1 {
		*concurrency = 1
	}

	manager, err := netx.NewProxyManager(netx.ProxyConfig{Enabled: strings.TrimSpace(*proxyURL) != "", URL: *proxyURL})
	if err != nil {
		return err
	}
	client, err := missav.NewClient(manager)
	if err != nil {
		return err
	}
	defer client.Close()
	client.SetConfig(missav.Config{SiteURL: *site, SavedPath: *saved, UserAgent: *userAgent, Cookie: *cookie})

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	fmt.Fprintln(os.Stderr, "正在读取 MissAV 收藏页...")
	items, err := client.FetchSaved(ctx)
	if err != nil {
		return err
	}
	if len(items) == 0 {
		return fmt.Errorf("收藏页未解析到影片，请检查 Cookie、User-Agent 或收藏页地址")
	}
	fmt.Fprintf(os.Stderr, "共 %d 部影片，开始解析播放地址与封面...\n", len(items))

	entries := make([]missav.BundleItem, len(items))
	jobs := make(chan int)
	var wg sync.WaitGroup
	for range *concurrency {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for index := range jobs {
				if ctx.Err() != nil {
					return
				}
				entries[index] = exportItem(ctx, client, items[index])
				fmt.Fprintf(os.Stderr, "[%d/%d] %s\n", index+1, len(items), itemLabel(items[index], entries[index]))
			}
		}()
	}
send:
	for index := range items {
		select {
		case jobs <- index:
		case <-ctx.Done():
			break send
		}
	}
	close(jobs)
	wg.Wait()
	if err := ctx.Err(); err != nil {
		return err
	}

	bundle := missav.Bundle{
		Version:    missav.BundleVersion,
		SiteURL:    client.Config().SiteURL,
		ExportedAt: time.Now(),
		Items:      entries,
	}
	body, err := json.MarshalIndent(bundle, "", "  ")
	if err != nil {
		return err
	}
	if err := os.WriteFile(*out, body, 0o600); err != nil {
		return err
	}
	failed := 0
	for _, entry := range entries {
		if entry.Error != "" {
			failed++
		}
	}
	fmt.Fprintf(os.Stderr, "已导出 %d 部影片到 %s（%d 部有解析/下载失败项）\n", len(entries), *out, failed)
	return nil
}

func exportItem(ctx context.Context, client *missav.Client, item missav.Item) missav.BundleItem {
	entry := missav.BundleItem{Code: item.Code, Title: item.Title, URL: item.URL, CoverURL: item.Cover}
	var problems []string
	if stream, err := client.ResolveStream(ctx, item.URL); err != nil {
		problems = append(problems, "播放地址："+err.Error())
	} else {
		entry.StreamURL = stream
	}
	if strings.TrimSpace(item.Cover) != "" {
		if cover, err := client.FetchCover(ctx, item.Cover); err != nil {
			problems = append(problems, "封面："+err.Error())
		} else if resized, _, _ := mediaimage.Thumbnail(cover, coverWidth); len(resized) > 0 {
			entry.Cover = resized
		}
	}
	entry.Error = strings.Join(problems, "；")
	return entry
}

func itemLabel(item missav.Item, entry missav.BundleItem) string {
	label := item.Code
	if label == "" {
		label = item.URL
	}
	if entry.StreamURL == "" {
		label += " [无播放地址]"
	}
	if len(entry.Cover) == 0 {
		label += " [无封面]"
	}
	return label
}
