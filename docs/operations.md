# Connection Check operations guide

## Set up and start

1. Get a copy of the repository in your workspace. For a new Git checkout, authenticate to GitHub with an account that has access, then run the following from the parent folder where you want to place it.

   ```sh
   git clone https://github.com/xinghaichuping/connection-check.git
   cd connection-check
   ```

2. From the project folder, confirm Node.js is available and start the dashboard. Node.js 20 or newer is required. There are no packages to install.

   ```sh
   node --version
   node server.mjs
   ```

3. Leave the server terminal open. Open [http://127.0.0.1:4876/](http://127.0.0.1:4876/) or use the URL printed in the terminal. The dashboard is available on the machine running Node. Use the displayed `127.0.0.1` address.

## Run a check

- Select **Check connection**. Check once before switching networks or connecting to a VPN, then check again afterward to compare addresses.
- Read the IPv4 and IPv6 cards separately. **Verified** means the lookup service returned an address for that protocol. The displayed time measures that request.
- Use **Copy** to copy a verified address. If clipboard access is unavailable, the dashboard selects the address so you can copy it manually.
- **Address changed** compares with the last verified result for the same protocol. A failed lookup does not replace that comparison point.

## Verify and stop

To confirm the default dashboard is responding from PowerShell, run this in a second terminal. A value of `200` means the page is available. To verify the upstream lookups, use **Check connection** in the browser.

```powershell
(Invoke-WebRequest -Uri 'http://127.0.0.1:4876/' -UseBasicParsing).StatusCode
```

Press **Ctrl+C** in the server terminal to stop it. If it was started in the background on Windows, find the process listening on the dashboard port.

```powershell
$listener = Get-NetTCPConnection -LocalAddress '127.0.0.1' -LocalPort 4876 -State Listen -ErrorAction SilentlyContinue
if ($listener) {
    Get-CimInstance -ClassName Win32_Process -Filter "ProcessId = $($listener.OwningProcess)" |
        Select-Object ProcessId, Name, CommandLine
}
```

After confirming that the command line points to your copy of `server.mjs`, run `Stop-Process -Id $listener.OwningProcess` in the same PowerShell window. If you use a different dashboard port, substitute it in the lookup command.

## Use another port

If port 4876 is busy, choose a free port. This PowerShell example starts the dashboard on port 4877.

```powershell
$env:CONNECTION_CHECK_PORT = '4877'
node server.mjs
```

Open [http://127.0.0.1:4877/](http://127.0.0.1:4877/). After stopping the server, clear the variable with `Remove-Item -LiteralPath Env:\CONNECTION_CHECK_PORT` to restore the default for the current terminal.

In Bash, run `CONNECTION_CHECK_PORT=4877 node server.mjs` to apply the setting to that launch.

## History and privacy

- The browser saves up to 20 checks for the dashboard address and port. A different browser profile or port has its own history. If browser storage is unavailable, history lasts only while the tab is open.
- To remove saved results, select **Clear history** and confirm in the browser and at the port where the checks were saved. Stopping the server leaves browser history in place.
- A check contacts `icanhazip.com` over HTTPS. The service sees the address used to reach it. The server keeps no check history and never starts a lookup on its own.

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| The browser cannot open the dashboard | Confirm Node is still running and use the exact `127.0.0.1` URL printed in the terminal. |
| The server says the port is in use | Open the dashboard if it is already running, or choose a free port as described above. |
| One protocol fails | That protocol may have no working route to the service. Check the network or VPN connection and retry. The other protocol can still succeed. |
| Both lookups fail | Confirm the device can reach `icanhazip.com` and retry. A DNS problem, a network restriction, or a service outage can affect both requests. |
| History looks empty | Reopen the same address and port in the browser profile where you ran the checks. Check whether the browser allows local storage. |

## Update a Git checkout

Stop the dashboard and check the working tree with `git status --short`. When it is clean, run the following commands in order. Continue to the next command only after the previous one succeeds.

```sh
git pull --ff-only
node --test
node server.mjs
```

The test suite runs locally without contacting the public lookup service. Use the browser for a live check after restarting.
