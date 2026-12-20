# Connection Check

A local dashboard for checking your public IPv4 and IPv6 addresses after a network or VPN change.

## Dashboard preview

![Connection Check showing IPv4 and IPv6 results, a 15-minute auto-check schedule, and manual and automatic check history](docs/images/dashboard.png)

The preview uses example IP addresses.

## Quick start

With Node.js 20 or newer, run this from the project folder on Windows, Linux, or macOS. Connection Check detects the OS that runs Node and displays it in the dashboard.

```sh
node server.mjs
```

Open [Connection Check](http://127.0.0.1:4876/) and select **Check connection**. To stop it, select **Close service** and confirm, or press **Ctrl+C** in the server terminal. Run the same command again to restart.

See the [operations guide](docs/operations.md) for setup, alternate ports, updates, and troubleshooting.

## Automatic checks

The **Auto-check** switch is off by default. Set an interval from 1 to 1440 minutes, select **Save interval**, and turn the switch on. The dashboard shows when the next check is due. Checks continue while the local Node service is running, even if you close the browser. Settings and recent automatic results are saved locally and restored when the service restarts.

## What it shows

- IPv4 and IPv6 are checked independently, so one can succeed while the other times out.
- Each verified address has a copy button and shows how long the lookup took.
- Address changes are compared with the last verified result for that protocol. The dashboard shows up to 20 recent manual and automatic checks, labeled by source.

The server listens on `127.0.0.1` and has no package dependencies. Each check contacts `icanhazip.com` over HTTPS. The result reflects the route to that service at the time of the check. Manual results stay in the browser. Automatic results are saved in the project’s ignored `.connection-check` directory by default.

## Tests

From the project folder, run the test suite.

```sh
node --test
```

The tests use controlled responses and a loopback server. They cover address validation, timeouts, address changes, schedule settings and history, and shutdown.
