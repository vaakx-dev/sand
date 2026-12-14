---
name: ios
description: 'Drive Xcode Simulators, run xcodebuild builds and XCTest suites, inspect semantic UI trees, control iOS apps, and read simulator logs and crash reports. Load before any iOS Simulator or xcodebuild task.'
---

Use the `ios_*` tools for all iOS Simulator, xcodebuild, UI, app, and log work.

## Discover first

- Call `ios_device(action="env")` or `ios_device(action="list")` first to check Xcode paths, UI drivers, available runtimes, and simulators.
- Never probe Xcode, `xcode-select`, or `xcrun simctl` in shell.

## Never drive Simulator from shell

- Never run raw `xcrun simctl` loops for UI driving, screenshots, or app state checks in shell.
- Never write `sleep` polling loops to wait for boots, launches, or UI transitions.

## Drive UI semantically

- Call `ios_ui(action="snapshot")` to read the current screen as `@eN` refs.
- Use `ios_ui` actions (`tap`, `fill`, `swipe`, `button`) with `@eN` refs.
- Use `ios_ui(action="scroll_until", match="...")` to find off-screen items instead of blind swipes.
- Use `ios_ui(action="wait", mode="stable" | "present" | "absent")` instead of fixed delays.
- Use coordinate fallback (`x`, `y`) ONLY when `ios_ui(action="snapshot")` reports `sparse: true` (such as a WebView, Metal or Canvas view, or `simctl`-only fallback) and ONLY after calling `ios_ui(action="screenshot", annotate=true)`.

## Build, launch, and check crashes

- Use `ios_build(action="install_run")` to build, install, launch the app, and collect startup crashes in one step.
- Use `ios_app` for app lifecycle (`install`, `uninstall`, `launch`, `terminate`, `open_url`, `container`) and `ios_sim_settings` for simulator environment & permissions (`privacy`, `push`, `appearance`, `status_bar`, `location`, `clipboard`).
- Call `ios_logs(action="crashes")` after UI actions or app launches to catch `.ips` and `.crash` reports.
- Use `ios_logs(action="tail")` with `process`, `subsystem`, `level`, or `sinceLastAction: true` when investigating failures.
