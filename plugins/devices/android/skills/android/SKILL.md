---
name: android
description: 'Drive Android emulators and USB/wireless devices, run Gradle builds, inspect semantic UI trees, and read logcat crashes. Load before any Android build, emulator, or device task.'
---

Use the `android_*` tools for all Android device, build, UI, app, and logcat work.

## Discover first

- Call `android_device(action="env")` or `android_device(action="list")` first to check SDK paths, acceleration, connected devices, and available AVDs.
- Never probe the Android SDK, `adb`, `emulator`, or `avdmanager` in shell.

## Never drive Android from shell

- Never run `adb shell input`, `adb shell uiautomator dump`, or `adb exec-out screencap` in shell.
- Never write `sleep` polling loops to wait for boots, launches, or UI transitions.

## Drive UI semantically

- Call `android_ui(action="snapshot")` to read the current screen as `@eN` refs.
- Use `android_ui` actions (`tap`, `fill`, `long_press`, `key`) with `@eN` refs.
- Use `android_ui(action="scroll_until", match="...")` to find off-screen items instead of blind swipes.
- Use `android_ui(action="wait", mode="stable" | "present" | "absent")` instead of fixed delays.
- Use coordinate fallback (`x`, `y`) ONLY when `android_ui(action="snapshot")` reports `sparse: true` (such as a WebView, Canvas, Flutter view, or game) and ONLY after calling `android_ui(action="screenshot", annotate=true)`.

## Build, launch, and check crashes

- Use `android_build(action="install_run")` to build, install, launch the app, and collect startup crashes in one step.
- Call `android_logs(action="crashes")` after UI actions or app launches to catch fatal exceptions, ANRs, and native crashes.
- Use `android_logs(action="tail")` with `packageName`, `tag`, `level`, or `sinceLastAction: true` when investigating failures.
