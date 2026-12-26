# Telegram Drive for Windows

**Windows x64 installer · 26 December 2026**

## Install the built app

Open [Windows drive checks on GitHub](https://github.com/Sathyamoorthy143/Telegram-Drive-Desktop/actions/workflows/windows-drive.yml), choose a successful run that includes the installer job, and download **Telegram-Drive-Unified-Windows-x64** under Artifacts while signed in. Extract the archive. Match the installer hash to the GitHub build log and run **Telegram-Drive-Unified-x64-Setup.exe**. This test build is unsigned. It has its own Windows app name and desktop profile. The optional drive runtime is shared with earlier unified development builds.

1. Open **Telegram Drive Unified** and sign in using your Telegram developer application. See section 3 for account setup.
2. Finish pending transfers and close standalone Tele2Drive. Open **Windows drive** in the sidebar. Click **Set up Windows drive** if prompted, then review the console prompt. Setup offers to install missing tools with Windows Package Manager and downloads the pinned Tele2Drive package locally. If Windows Package Manager is missing, install Node.js LTS x64 with npm, WinFsp and rclone x64 separately and restart the app.
3. After the temporary drive test passes, authorize the same account in the drive panel. Choose a free letter and **Mount**. Test disposable files first. Exit using **Quit and unmount** in the tray.
4. To repair an old runtime, quit the app and run `drive\Setup-Drive.cmd` in the installed app folder.

Sections 1 and 2 below are for developers building from source. Installer users can skip to section 3.

Keep your changes in **Sathyamoorthy143/Telegram-Drive-Desktop**. The existing desktop app remains the main program. Its Windows sidebar now includes a drive panel that can mount Telegram storage as a drive letter. The browser app, standalone web server, macOS and Linux clients retain their existing roles.

**Start with a test account and disposable files.** The drive engine is beta software. A deletion inside a linked channel folder can delete the matching message from Telegram. Keep an independent backup of important files. Index backups describe file locations and cannot restore deleted message contents.

## 1. Prepare a Windows x64 PC

Use Windows 10 or 11 x64. Open the project in VS Code, Cursor or another IDE. The first setup and the first build need internet access. Use a short local path such as `C:\Dev\Telegram-Drive-Desktop`. Keep the source and caches off the mounted drive.

| Install | What it does |
|---|---|
| [Git for Windows](https://git-scm.com/download/win) | Fetches the pinned Rust Telegram client and supports repository updates |
| [Node.js](https://nodejs.org/en/download) x64 with npm | Use Node 22.12 or later in the 22 series, or Node 24 |
| [Rust via rustup](https://rustup.rs/) | Choose the stable MSVC toolchain on Windows |
| [Visual Studio Build Tools](https://visualstudio.microsoft.com/downloads/) | Select Desktop development with C++ and the Windows SDK |
| [WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/) | Renders the Tauri user interface |
| [WinFsp](https://winfsp.dev/rel/) 2.x and [rclone](https://rclone.org/downloads/) x64 | Install WinFsp and make the real `rclone.exe` available on PATH |

Restart the terminal after installation. Check the tools in PowerShell.

```powershell
git --version
node --version
npm.cmd --version
rustc --version
cargo --version
where.exe rclone.exe
```

If rclone is outside PATH, point this PowerShell session at its actual executable. Avoid a package manager shim.

```powershell
$env:TD_RCLONE = 'C:\Tools\rclone\rclone.exe'
```

## 2. Launch and test

Close any existing Telegram Drive instance from its tray menu. Run **Start-Windows.cmd** in the repository root, or run `.\Start-Windows.cmd` in the terminal where you set `TD_RCLONE`. This installs the frontend dependencies, prepares the local runtime, tests a temporary memory-backed Windows drive, then starts Tauri in development mode. The temporary drive test uses no Telegram login. If it fails, resolve the error before testing with live data.

For individual steps, start at the repository root.

```powershell
Set-Location .\app
npm.cmd ci
npm.cmd run drive:setup
npm.cmd run drive:smoke
npm.cmd run tauri dev
```

When developing after setup, `npm.cmd run tauri dev` is enough. Run `npm.cmd run drive:setup` again after updating the engine, Node or rclone. The IDE commands below assume you are still in `app`.

## 3. Connect the same account

1. Create or use your Telegram developer app at [my.telegram.org](https://my.telegram.org). Enter the API ID and hash in the existing desktop sign-in wizard. Keep these credentials private.
2. Open **Windows drive** above **Saved Messages** in the sidebar. Choose **Use desktop API credentials** or enter your app key directly in the drive panel.
3. Choose **Show QR code**, then open Telegram on your phone and go to **Settings → Devices → Link Desktop Device**. You can also use your phone number, verification code and two-step password. Authorize the same Telegram account. A mismatched account is rejected before channel setup.
4. The desktop uses Rust grammers and the drive uses GramJS. Each has its own Telegram session. Reusing the API credentials avoids retyping them. A separate Telegram authorization is still required for the drive.
5. The drive creates or reuses the private **Tele2Drive** channel. If you previously used the other program, close it before connecting. The engine can restore an existing index and its linked folders. Avoid running both programs against the same index during migration.
6. In **Overview**, select a free letter such as `T:` and click **Mount**. Use **Open Explorer**. Open the **Files** tab to browse the drive index inside the Tauri window.

## 4. Understand where files go

| Action | Result and important limits |
|---|---|
| Create a desktop folder | A private Telegram channel with a `[TD]` suffix can be discovered by the drive. Choose **Sync now**. |
| Create a root folder in Explorer | The adapter adds `[TD]` to the Telegram channel title. Use the regular desktop sidebar’s **Sync** to discover it. |
| Create a subfolder in Explorer | The drive index preserves the path under the top-level channel. The original desktop channel list can appear flatter. |
| Copy a file to the drive root | It belongs to the main Tele2Drive channel. Use Explorer or the drive’s Files tab to see its logical path. |
| Copy an encrypted or multipart file | The drive index joins its messages. The ordinary desktop file list and global search hide recognized index messages, encrypted payloads and numbered parts. Use Explorer to open the logical file. |
| Import Saved Messages or selected chats | Choose **Sync → Choose Saved Messages, groups or channels**, check sources, save, then **Sync now**. The engine indexes references by category under `\Telegram`. Deleting an imported reference leaves its original message in the source chat. |
| Hide a linked folder | **Sync → Hide** keeps the channel and its link for **Restore**. The existing desktop **Delete folder** command can delete the channel. |
| Delete a file in a linked folder | This can remove the original Telegram message. Use disposable data first. |
| Enable discovery of all owned private channels | Other private channels become linked. Leave this off unless intended. Previously linked channels can be hidden separately. |

Use different names for top-level folders. A shared Telegram account does not make the desktop folder database and drive index identical. The drive’s Files tab shows the indexed hierarchy, while the regular dashboard continues to list files by Telegram chat.

## 5. Configure the drive

- **Transfer mode.** Direct upload is the default. The engine sends large files in parts of up to 1,900 MiB. Enable **Disk cache for editing** for applications that update files in place. Wait for pending uploads to finish before unmounting or shutting down the PC.
- **Cache limits.** Unmount first, choose a local writable disk, and set the disk limit from 1 to 500 GB. Set the preview limit to 0 to disable the preview cache, or up to 10,240 MB. Thumbnail preloading is a separate option. A configured disk uses `D:\TelegramDriveCache\<account-id>` or the corresponding selected drive.
- **Encryption.** Enable it for future drive uploads. Existing plaintext, filenames in index metadata, browser uploads and local caches are outside this setting. Keep the password separately. On a new PC unlock the vault, check the encryption status, then mount. Changing the password rewraps the key. Turning off encryption affects future uploads.
- **Sync.** Select an interval from 5 to 1,440 minutes or a local time each day. The app must be running. Chat import scheduling is independent of the engine’s checks for other computers and linked channels. Use **Back up index** before moving to another PC.
- **Tray.** Enable **Mount on desktop sign-in** if desired. Closing the window while the worker is running keeps it in the tray. Use **Open Telegram Drive** to return and **Quit and unmount** to stop it. This integration does not register a Windows startup task.
- **Sign-out.** Settings can sign out just the drive. The main desktop sign-out also stops the active drive session. Index files and cached content can remain on the PC. Check **Telegram → Settings → Devices** for older sessions if you lose a device.

## 6. Architecture and comparison

The implementation uses the [desktop base at 8c586d0](https://github.com/Sathyamoorthy143/Telegram-Drive-Desktop/tree/8c586d0243fb9732dc06802ddc6b5a37ebc90a3c) and [Tele2Drive 0.11.1 at 4dc2b73](https://github.com/dimzfrantic/Tele2Drive/tree/4dc2b73a3426addabc7f0a7f5c1bb016c4d7e364).

| Area | Telegram-Drive-Desktop | Tele2Drive | Combined project |
|---|---|---|---|
| Interface | Tauri, React and web clients | Electron window | Tauri sidebar and four drive tabs. No second Electron UI. |
| Telegram access | Rust grammers, peer cache | GramJS | Independent sessions checked against the same user ID |
| File model | Saved Messages and folder channels | JSON index with message references and multi-PC merge | Shared tagged channels plus a browsable drive index |
| Transfer path | Existing uploads, downloads, previews and streaming | Authenticated loopback WebDAV, rclone, WinFsp | Explorer operations use the local worker. Dashboard operations retain the original code. |
| Performance | Existing query and media handling | Direct writes, cached editing, partial reads, thumbnails | The panel pages 100 items at a time. Speed is unbenchmarked and depends on Telegram, network and cache mode. |
| Updates | The original updater referenced another account | Separate upstream release notices | Release notices point to Sathyamoorthy143. The engine stays pinned until explicitly upgraded. |

```mermaid
flowchart TD
  A["Tauri desktop"] --> B["Existing Rust commands"]
  A --> C["Windows drive panel"]
  C --> D["Rust command and private pipes"]
  D --> E["Local Node worker"]
  F["Windows Explorer"] --> G["WinFsp and rclone"]
  G --> H["Authenticated loopback WebDAV"]
  H --> E
  E --> I["Telegram channels and index"]
  B --> I
```

The worker uses a per-account local profile in `%LOCALAPPDATA%\TelegramDrive\profiles\<account-id>`. Windows DPAPI protects the worker configuration for the current Windows user. The pre-existing desktop credential store is separate. The index and local caches are not encrypted by this profile protection. Never commit sessions, app hashes, profile files, caches, login QR codes or Telegram data.

## 7. Edit one feature without changing the others

| To change | Edit this file in the repository |
|---|---|
| Sidebar entry and position | `app/src/components/dashboard/Sidebar.tsx` |
| Overview, Files, Sync and Settings | `app/src/components/drive/WindowsDrive.tsx` and `drive.css` |
| Channel tags, cache rules, schedule and drive operations | `app/windows-drive/adapter.cjs` |
| Worker startup, private pipes and DPAPI profile | `app/windows-drive/worker.cjs` |
| Account identity, tray, shutdown and worker lifecycle | `app/src-tauri/src/windows_drive.rs` |
| Normal desktop file listing and internal message filtering | `app/src-tauri/src/commands/fs.rs` |
| Windows install and packaged resources | `app/windows-drive/install.cjs` and `app/src-tauri/tauri.windows.conf.json` |
| Engine version | `app/windows-drive/package.json` and its lockfile |
| Local tests and Windows mount verification | `app/windows-drive/test.cjs` and `app/windows-drive/smoke.cjs` |
| App update notices | `app/src-tauri/tauri.conf.json`, `app/src-tauri/src/commands/network.rs` and `app/src/hooks/useUpdateCheck.ts` |
| Web-only changes | `web/frontend` and `web/backend`. Review `web-server` separately for the bundled web deployment. |

Change integration behavior in the adapter. Avoid editing `node_modules` or `%LOCALAPPDATA%\TelegramDrive\runtime-v1`. A reinstall replaces them. For a deeper engine change, maintain a reviewed patch in this repository for your personal setup, or point the dependency at an authorized fork. Review the dependency terms before publishing changes.

## 8. Verify and build

Run these commands from `app`. The local test suite uses temporary folders and an in-memory Telegram substitute.

```powershell
npm.cmd ci --prefix windows-drive --ignore-scripts
npm.cmd run drive:test
npm.cmd run build
cargo check --locked --manifest-path .\src-tauri\Cargo.toml
npm.cmd run drive:setup
npm.cmd run drive:smoke
npm.cmd run tauri build
```

Find the Windows installer under `app\src-tauri\target\release\bundle`. The installer packages the Tauri interface and the project’s adapter and worker. The external engine, Node executable and rclone are prepared separately on each PC by `drive:setup`. WinFsp must be installed on that PC. The source ZIP is a developer project.

**Before merging**, open a pull request for the feature branch. The included Windows workflow checks the frontend, Rust, DPAPI and a temporary drive. Separately use a test Telegram account to verify the following.

1. Mount a free letter and create a new root folder. Confirm the tagged channel appears with desktop Sync.
2. Upload a small disposable file in each direction and compare the downloaded contents. Use `Get-FileHash` on local and mounted copies.
3. Exercise encryption, restart, unlock and verify an encrypted file. Confirm normal search does not expose its raw payload.
4. Check cached edits and cancellation, then try quitting while an upload is active.
5. Back up the index, connect a second PC, test independent changes, sync and confirm both files survive. Test a multipart upload before relying on large-file support.
6. Verify that hiding and restoring a linked folder keeps the Telegram channel intact. Delete only test files.
7. Confirm the tray can reopen the app, unmount, sign out and verify the drive letter disappears.

## 9. Update the engine or roll back

The project has one editable integration branch, `feature/unified-telegram-drive`. The upstream engine is an exact dependency. A change to either upstream project cannot silently rewrite this checkout.

To evaluate a new engine commit, inspect the upstream changes and license first. From `app` in a Git checkout, use the full reviewed commit ID.

```powershell
git switch -c maintenance/drive-engine-update
$revision = Read-Host 'Reviewed Tele2Drive commit SHA'
if ($revision -notmatch '^[0-9a-fA-F]{40}$') { throw 'Use the full 40-character SHA' }
npm.cmd install --prefix windows-drive --ignore-scripts --save-exact "tele2drive@https://codeload.github.com/dimzfrantic/Tele2Drive/tar.gz/$revision"
git diff -- windows-drive/package.json windows-drive/package-lock.json
npm.cmd run drive:test
npm.cmd run drive:setup
npm.cmd run drive:smoke
```

Keep the pin and lockfile together in one commit. Recheck private engine methods used by the adapter, especially login, channel discovery and shutdown. Review the runtime’s compatibility with existing indexes. To roll back, close the app, switch to the last tested branch, rerun `drive:setup` and rebuild the desktop app. Keep the local profile and caches until you have verified there are no unsent files.

## 10. Troubleshooting and release plan

| Symptom | Next check |
|---|---|
| No Windows drive entry | Start the Windows Tauri app. The Vite browser preview does not expose native commands. |
| Worker stopped or setup missing | Quit duplicate copies, check WinFsp and the real rclone path, then rerun setup as the same Windows user. |
| Drive letter busy | Refresh letters and choose another. Pick an existing local disk for caching. |
| Sign-in or protected profile error | Confirm the Telegram and Windows accounts match. Keep the existing profile safe. A copied DPAPI profile generally cannot be read by another Windows user. |
| Folder missing | Check its `[TD]` tag, owner, saved links, hidden status and chat selection. Run drive Sync now and desktop Sync separately. |
| No scheduled imports | Select sources, save the schedule, and leave the desktop running. |
| Build stops during native dependency setup | Confirm the MSVC C++ tools and Windows SDK are installed. If a Tauri build reports a build-directory error, check the Rust toolchain and Tauri build helper versions together. |

**Release sequence.** First pass the Windows tests above. Then test account recovery, disconnected edits, cache exhaustion, multi-PC conflicts and interrupted multipart transfers. Before publishing an installer, review the updater signing configuration and the existing automatic release workflow on `main`. Release notices currently open this repository’s GitHub release page. Signed in-app installation needs your own public key, signed artifacts and update manifest. Keep the private signing key outside Git. Review the archived GramJS dependency and test migration separately before a long-lived deployment.

**Credits.** Tele2Drive is the English fork by dimzfrantic of Xerife TeleDisco, created by Xerife Tech. The project installs that pinned engine locally and does not bundle its source or vendor binaries in the repository. Read the [English license](https://github.com/dimzfrantic/Tele2Drive/blob/4dc2b73a3426addabc7f0a7f5c1bb016c4d7e364/LICENSE) and [Portuguese terms](https://github.com/dimzfrantic/Tele2Drive/blob/4dc2b73a3426addabc7f0a7f5c1bb016c4d7e364/LICENCA.txt) before redistributing. This project is independent of Telegram.
