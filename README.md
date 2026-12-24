<div align="center">

# 🚀 Telegram Drive

### Desktop file manager, web client and optional Windows drive

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20MacOS%20%7C%20Linux%20%7C%20Web-blue)](https://github.com)
[![Backend](https://img.shields.io/badge/backend-Rust-orange.svg)](https://www.rust-lang.org)
[![Frontend](https://img.shields.io/badge/frontend-React-blue.svg)](https://react.dev)
[![Telegram MTProto](https://img.shields.io/badge/MTProto-API-green.svg)](https://core.telegram.org/api)

</div>

---

## Windows drive preview

Open [the setup and IDE guide](docs/Unified_Drive_Guide.md) first. On Windows x64, install the prerequisites and run **Start-Windows.cmd**. In the desktop sidebar, choose **Windows drive** to link the same Telegram account, browse the index, schedule imports and mount a free drive letter.

The desktop app uses a pinned local Tele2Drive dependency. Created by Xerife Tech, with the English fork by dimzfrantic. The drive runtime has [separate terms](https://github.com/dimzfrantic/Tele2Drive/blob/4dc2b73a3426addabc7f0a7f5c1bb016c4d7e364/LICENSE) and is installed on each PC for personal use. Test with disposable files. Deleting a linked file can delete its Telegram message.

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
| `web-server/` | 📦 **All-in-One** — backend + frontend in one binary (Docker/Render/Vercel) |
| `ai_proxy.py` | 🤖 **AI Helper** — standalone Flask proxy to Google Gemini |
| `screenshots/` | 📸 UI screenshots |
| `.github/workflows/` | ⚙️ CI/CD workflows |

> ℹ️ The canonical README with full documentation is [`web/README.md`](web/README.md).

---

<div align="center">

**Made with ❤️ by [Sathyamoorthy143](https://github.com/Sathyamoorthy143)**

</div>
