// Package web — gömülü (embed) ön yüz dosyaları.
package web

import "embed"

//go:embed index.html app.js style.css vendor
var FS embed.FS
