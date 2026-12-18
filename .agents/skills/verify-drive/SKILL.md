---
name: verify-drive
description: Verify KOHRA Drive onboarding, alert rendering, crash cancellation, and speed input locking against the local MQTT mock in Chromium.
---

# Verify Drive

From the workspace root, start the normal broker and Vite server in separate terminals.

```powershell
pnpm.cmd mock
pnpm.cmd --filter @kohra/drive dev --host 127.0.0.1 --strictPort
```

Install the browser test runner into an ignored directory if it is missing.

```powershell
npm.cmd install --prefix node_modules/.kohra-verification --no-save --package-lock=false playwright
```

Set `KOHRA_CHROMIUM` to the local Chromium executable if the browser is already installed. Otherwise run `node node_modules/.kohra-verification/node_modules/playwright/cli.js install chromium`. Then run the browser check.

```powershell
node apps/drive/test/verify-drive.mjs
```

The test opens the Vite-only mock entry and injects geolocation on the Nuh fixture. Its severity fixture is separate from the normal app. The broker cycles through braking, stopped, crash and resumed events. A successful run verifies all four screen states, the 10 km/h input lock, the active I'm OK button during the lock, and zero uncaught page errors.

If an alert is missing, check the MQTT server output for tile `tsyz8` and verify that `/tiles/v1/tsyz8.json` returns the Nuh fixture. Use the debug overlay to distinguish a missing road match from a hazard rejected as behind, beyond the alert window, or on another carriageway.

The Chromium run uses synthetic sensors. Use an iPhone on the approved test road for the physical permissions, motion, audio, and wake-lock checks in the Build Plan.
