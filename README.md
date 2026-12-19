# Connection Check

A local dashboard for checking your public IPv4 and IPv6 addresses after a network or VPN change.

## Quick start

With Node.js 20 or newer, run this from the project folder.

```sh
node server.mjs
```

Open [Connection Check](http://127.0.0.1:4876/) and select **Check connection**. Press **Ctrl+C** in the server terminal to stop it.

See the [operations guide](docs/operations.md) for setup, alternate ports, updates, and troubleshooting.

## What it shows

- IPv4 and IPv6 are checked independently, so one can succeed while the other times out.
- Each verified address has a copy button and shows how long the lookup took.
- Address changes are compared with the last verified result for that protocol. The browser keeps up to 20 recent checks and lets you clear them.

The server listens on `127.0.0.1` and has no package dependencies. Each check contacts `icanhazip.com` over HTTPS. The result reflects the route to that service at the time of the check. The server runs no background checks and keeps no history.

## Tests

From the project folder, run the test suite.

```sh
node --test
```

The tests use controlled responses and a loopback server. They cover address validation, timeouts, partial results, request restrictions, and address changes.
