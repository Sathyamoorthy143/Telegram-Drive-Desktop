<div align="center">

# 🚀 Telegram Drive

### 🗂️ Turn Your Telegram Account Into Unlimited Cloud Storage

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20MacOS%20%7C%20Linux%20%7C%20Web-blue)](https://github.com)
[![Backend](https://img.shields.io/badge/backend-Rust-orange.svg)](https://www.rust-lang.org)
[![Frontend](https://img.shields.io/badge/frontend-React-blue.svg)](https://react.dev)
[![Telegram MTProto](https://img.shields.io/badge/MTProto-API-green.svg)](https://core.telegram.org/api)

</div>

---

## 📚 Documentation Menu

> **👉 Main documentation:** [`web/README.md`](web/README.md)

<details>
<summary><strong>📖 Click to expand README sections</strong></summary>

The canonical [`web/README.md`](web/README.md) covers:

- 🌟 Why Telegram Drive?
- 🏗️ Architecture & request flow
- ⚖️ Desktop vs Web comparison
- ⛓️ Technology choices & justifications
- ⚡ Quick start for backend and frontend
- 🚀 Production deployment to Cloudflare Pages + Render
- 📋 Environment variables
- 📡 Full API endpoint reference
- 🧪 Testing instructions
- 🤝 Contributing guidelines

</details>

---

## 🗂️ Repository Structure

| 📁 Path | 🎯 What It Is |
|---------|--------------|
| `app/` | 🖥️ **Desktop App** — Tauri + Rust + React (native installers) |
| `web/` | 🌐 **Web App** — `web/frontend` (React+Vite) + `web/backend` (Rust Actix-web) |
| `web/frontend/android/` | 📱 **Android App** — Capacitor shell around the web build (APK in Releases) |
| `shared/ui/` | 🧩 **Shared UI** — header tools, command palette, insights, notifications |
| `supabase/migrations/` | 🗄️ **Database SQL** — run these in the Supabase SQL editor |
| `web-server/` | 📦 **Legacy All-in-One** — old copy, no longer tested in CI |
| `screenshots/` | 📸 UI screenshots |
| `.github/workflows/` | ⚙️ CI/CD workflows |

> ℹ️ The canonical README with full documentation is [`web/README.md`](web/README.md).

---

<div align="center">

**Made with ❤️ by [Sathyamoorthy143](https://github.com/Sathyamoorthy143)**

</div>
