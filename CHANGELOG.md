# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.1.9] - 2026-12-16

### Added
- Windows **dev** packages (`CelyaVox-dev-<version>-setup.exe`, `.msi`, portable `.exe`): `npm run dist:win:dev` and a "Build for Windows (dev)" CI step
- **RPM** package re-enabled (prod and dev), with the same post-install/post-remove scripts as the .deb (launcher, autostart, headset udev rule); the CI installs `rpm` and uploads the `.rpm` files

### Removed
- Obsolete `package.json.windows` and `package.json.debian.old`: every package (Windows, Linux, macOS) is built from `package.json`

### Fixed
- RPM build failing on the CI (`rpmbuild failed`, `File not found: …/BUILDROOT/…`): `ubuntu-latest` now ships rpm ≥ 4.20, whose build root layout is not supported by the fpm 1.9.3 bundled with electron-builder; the Linux job is pinned to `ubuntu-24.04` (rpm 4.18)
- Linux .deb/.rpm upgrades kept running the **previous** Electron binary: the post-install script only refreshed `celyavox.bin` on first install
- `postremove_debian.sh` now understands rpm arguments (`0` = uninstall, `1` = upgrade)
- Windows post-install scripts assumed the executable was `CelyaVox.exe`; the product name is now passed by the installer (`CelyaVox` or `CelyaVox-dev`)
- `postinstall_windows.bat` built a wrong executable path when the install directory was passed without a trailing backslash
- USB headset plugged in **after** the application started was ignored (hook switch did nothing): on Windows the HID Telephony collection may not be listed yet when the `connect` event fires; the driver now waits for the collections to settle, retries opening the device, and rescans the device list
- Yealink headsets: the `Line Busy` indicator raised on off-hook was handled as a reject button and hung up the incoming call
- System volume jumped to maximum while a call was ringing: the headset's internal ringer is no longer driven (the application already plays its ringtone; the ring LED is kept)

## [1.1.8] - 2026-12-06

### Added
- USB headset call control (HID Telephony: Jabra, Poly/Plantronics, EPOS/Sennheiser, Yealink…):
  - hook switch answers a ringing call / hangs up the current call, mute button toggles mute, reject/drop button rejects a ringing call
  - headset LEDs (off-hook, ring, mute) and ringer follow the call state sent by the web app
  - implemented with WebHID in a hidden window (`headset/`), no native module; requires the matching `app/Phone` (phone.js) change
  - Linux: udev rule `/etc/udev/rules.d/70-celyavox-headsets.rules` installed by the .deb to grant hidraw access

- Automatic start at logon, enabled **at installation for all users**:
  - Windows setup.exe and MSI: `HKLM\Software\Microsoft\Windows\CurrentVersion\Run`, removed on uninstall
  - Linux .deb: `/etc/xdg/autostart/celyavox.desktop`, removed on uninstall (new `postremove_debian.sh`)
  - macOS, AppImage, Windows portable: registered by the app on first launch only, then the user's choice is respected
  - development mode (`npm start`): always forced, with the same environment (`--app-env=`)

### Fixed
- macOS Dock `activate` and SAML login now target the main window explicitly (a hidden window is now always present)
- Automatic start did nothing on Linux (`setLoginItemSettings` is macOS/Windows only)
- Windows portable registered its temporary extraction folder, which no longer exists at next logon
- The app re-enabled automatic start on every launch, overriding users who had disabled it
- Old per-user `HKCU\...\Run` entry is removed (now handled by the installer, avoids a double launch)

## [1.1.7] - 2026-11-26

### Fixed
- `callto:` links now dial the number (previously only `tel:` links were handled; `callto:` opened the app without dialing) — Linux, Windows and macOS
- Windows (NSIS installer): the post-install script registering `tel:`/`callto:` was never executed (`!ifdef INSTALL` block was compiled out); it now runs through the `customInstall` macro
- Windows: `postinstall_windows.ps1` now registers `callto:` in addition to `tel:` (ProgId, URL associations, HKLM/HKCU protocol keys)

### Changed
- Configuration files are now two-level, for multi-user workstations:
  - **administrator** `config.ini` / `sso.ini`, deployed once per workstation: `/etc/celyavox/` (Linux), `%ProgramData%\CelyaVox\` (Windows), `/Library/Application Support/CelyaVox/` (macOS), or the directory set in `CELYAVOX_ADMIN_CONFIG_DIR`; the installation directory is still accepted for compatibility
  - **user** `config.ini` (optional) in the user profile, overriding the administrator values key by key
  - `sso.ini`: the administrator file takes precedence over the user file
- `config.ini` is no longer copied into the user profile on first launch (the copied template used to hide the administrator file from the second launch onwards)
- Single lookup logic for `sso.ini` (`config-locations.js`), shared by the startup check, the renderer check and the SAML loader

### Fixed
- SSO was reported as configured when `sso.ini` contained only `;`-commented lines or a lowercase `[saml]` section, then failed to load
- Files read by the renderer (`profilePicture`, `CustomRingtone`) are restricted to the administrator and user configuration directories with a strict path check (no `/tmp` fallback, no prefix ambiguity)

### Removed
- `config.reloadConfig()` (it re-read the same files and could not update `serverUrl`)
- Unused `package.json.debian` (renamed to `package.json.debian.old`); Debian packages are built from `package.json`

## [1.1.4] - 2026-10-28

### Added
- Support for SAML-based Single Sign-On (SSO) authentication
- Enhanced configuration management with protected config files
- Improved logging capabilities across the application
- Support for multiple platforms: Linux, Windows, and macOS
- Advanced audio features and configuration options

### Changed
- Updated Electron to version 38.2.2
- Improved build process with prebuild script
- Enhanced security with code signing support for macOS and Windows
- Better error handling and reporting

### Fixed
- Configuration file protection mechanisms
- Protocol registration for telephone URLs (tel:, callto:)

## [1.1.3] - 2026-10-20

### Added
- Initial support for Windows code signing
- MAC OS code signing and notarization support

### Changed
- Reorganized build configuration
- Improved installer scripts for multiple platforms

## [1.1.2] - 2026-10-10

### Added
- Cross-platform build support
- Icon generation and management
- Electron builder integration

### Fixed
- Build process reliability
- Asset management

## [1.1.1] - 2026-09-15

### Added
- Basic Electron application structure
- SIP protocol support
- Initial configuration system

## [1.1.0] - 2026-09-01

### Added
- Core CelyaVox Desktop application
- SIP phone functionality with WebRTC
- Configuration management system
