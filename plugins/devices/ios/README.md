iOS Simulator lets your agents build, install, stream, and drive iOS apps on local Xcode Simulators.

![Live iOS Simulator stream with accessibility ref overlay, build status, hardware controls, and Logs crash card in the side panel](media/panel.png)

## What it adds

- **Simulators and runtimes**: Check your Xcode setup, list simulators and installed runtimes, boot, shut down, erase, create, or open Simulator.
- **Live screen stream**: View and interact with running simulators in sand with live frame streaming.
- **xcodebuild and XCTest**: Run builds, test suites, and `install_run` with structured `file:line:col` Swift and Objective-C compiler diagnostics, test failure summaries, and automatic crash collection.
- **Semantic UI driving**: Inspect screens as `@eN` elements, tap, type, scroll until matching text appears, press hardware buttons, wait for UI states, and capture annotated screenshots.
- **App controls and logs**: Install or uninstall apps, launch or terminate, open URLs, manage privacy permissions, send simulated push notifications, change light/dark appearance, status bar, GPS location, or clipboard, and inspect unified simulator logs and `.ips`/`.crash` reports.

## Good for

- "Boot the iPhone 16 Pro simulator, build and launch the app, and verify the sign-in flow."
- "Run the checkout XCTest suite and summarize any failures with file and line numbers."
- "Switch to dark mode, open `example://orders/42`, and capture a screenshot."

## Prerequisites

- **macOS host with Xcode**: Xcode and at least one iOS Simulator runtime must be installed on the macOS machine running sand. On Windows and Linux hosts, the add-on loads safely and reports clear platform diagnostics.
- **idb or axe (optional)**: Install Facebook's `idb` or `axe` for full accessibility-tree inspection (`@eN` semantic UI driving). Without them, the add-on falls back to `simctl` screenshots and limited UI interaction.

## Configuration

sand detects Xcode, `xcrun`, `xcodebuild`, `idb`, and `axe` automatically. To override them, add a `[plugins.ios]` section to `sand.toml`:

```toml
[plugins.ios]
xcode_path = "/Applications/Xcode.app/Contents/Developer"
xcrun = "/usr/bin/xcrun"
xcodebuild = "/usr/bin/xcodebuild"
idb = "/opt/homebrew/bin/idb"
axe = "/opt/homebrew/bin/axe"
```
