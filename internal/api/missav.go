package api

import (
	"context"
	"strings"
	"unicode"

	"github.com/gin-gonic/gin"
	"github.com/ppxb/miyabi/internal/missav"
)

// MissavManager exposes MissAV settings and the saved-list import workflow.
type MissavManager interface {
	Config() missav.PublicConfig
	UpdateConfig(context.Context, missav.Config, bool) (missav.PublicConfig, error)
	StartImport() (missav.ImportStatus, error)
	StartBundleImport(missav.Bundle) (missav.ImportStatus, error)
	StartCodeImport([]string) (missav.ImportStatus, error)
	AddOnlineMovie(context.Context, string, string) (int, error)
	SaveStreamURL(context.Context, string, string) (string, error)
	ImportStatus() missav.ImportStatus
}

// missavImportFileRoute accepts a local export with base64 covers, so it gets
// a larger body limit than ordinary JSON requests.
const missavImportFileRoute = "/api/settings/missav/import-file"

type missavConfigInput struct {
	SiteURL     string `json:"site_url"`
	SavedPath   string `json:"saved_path"`
	UserAgent   string `json:"user_agent"`
	Cookie      string `json:"cookie"`
	BackupURL   string `json:"backup_url"`
	ClearCookie bool   `json:"clear_cookie"`
}

func missavConfigHandler(manager MissavManager) gin.HandlerFunc {
	return func(c *gin.Context) {
		respond(c, manager.Config(), nil)
	}
}

func missavConfigUpdateHandler(manager MissavManager) gin.HandlerFunc {
	return func(c *gin.Context) {
		input, ok := bindJSON[missavConfigInput](c)
		if !ok {
			return
		}
		updated, err := manager.UpdateConfig(c.Request.Context(), missav.Config{
			SiteURL: input.SiteURL, SavedPath: input.SavedPath, UserAgent: input.UserAgent,
			Cookie: input.Cookie, BackupURL: input.BackupURL,
		}, input.ClearCookie)
		respond(c, updated, err)
	}
}

func missavImportStatusHandler(manager MissavManager) gin.HandlerFunc {
	return func(c *gin.Context) {
		respond(c, manager.ImportStatus(), nil)
	}
}

func missavImportStartHandler(manager MissavManager) gin.HandlerFunc {
	return func(c *gin.Context) {
		status, err := manager.StartImport()
		if err != nil {
			c.Error(err)
			return
		}
		respond(c, status, nil)
	}
}

func missavImportFileHandler(manager MissavManager) gin.HandlerFunc {
	return func(c *gin.Context) {
		bundle, ok := bindJSON[missav.Bundle](c)
		if !ok {
			return
		}
		status, err := manager.StartBundleImport(bundle)
		respond(c, status, err)
	}
}

type missavCodeImportInput struct {
	Text string `json:"text"`
}

type addOnlineMovieInput struct {
	Code  string `json:"code" binding:"required,max=200"`
	Title string `json:"title" binding:"max=500"`
}

func addOnlineMovieHandler(manager MissavManager) gin.HandlerFunc {
	return func(c *gin.Context) {
		input, ok := bindJSON[addOnlineMovieInput](c)
		if !ok {
			return
		}
		id, err := manager.AddOnlineMovie(c.Request.Context(), input.Code, input.Title)
		if err != nil {
			c.Error(err)
			return
		}
		respond(c, gin.H{"library_id": id}, nil)
	}
}

type missavStreamInput struct {
	Code      string `json:"code"`
	StreamURL string `json:"stream_url"`
}

func missavStreamHandler(manager MissavManager) gin.HandlerFunc {
	return func(c *gin.Context) {
		input, ok := bindJSON[missavStreamInput](c)
		if !ok {
			return
		}
		code, err := manager.SaveStreamURL(c.Request.Context(), input.Code, input.StreamURL)
		if err != nil {
			c.Error(err)
			return
		}
		respond(c, gin.H{"code": code}, nil)
	}
}

func missavImportCodesHandler(manager MissavManager) gin.HandlerFunc {
	return func(c *gin.Context) {
		input, ok := bindJSON[missavCodeImportInput](c)
		if !ok {
			return
		}
		codes := strings.FieldsFunc(input.Text, func(r rune) bool {
			return unicode.IsSpace(r) || strings.ContainsRune(",，;；、", r)
		})
		status, err := manager.StartCodeImport(codes)
		respond(c, status, err)
	}
}
