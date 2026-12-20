# Connection Check operations guide

## Set up and start

1. Get a copy of the repository in your workspace. For a new Git checkout, authenticate to GitHub with an account that has access, then run the following from the parent folder where you want to place it.

   ```sh
   git clone https://github.com/xinghaichuping/connection-check.git
   cd connection-check
   ```

2. From the project folder, confirm Node.js is available and start the dashboard. The same commands work in Windows Command Prompt or PowerShell and in a Linux or macOS terminal. Node.js 20 or newer is required. There are no packages to install.

   ```sh
   node --version
   node server.mjs
   ```

3. Leave the server terminal open. Open [http://127.0.0.1:4876/](http://127.0.0.1:4876/) or use the URL printed in the terminal. Use the displayed `127.0.0.1` address. **Server OS** reports where Node is running. For example, a server started in Ubuntu under WSL reports Linux.

## Run a check

- Select **Check connection**. Check once before switching networks or connecting to a VPN, then check again afterward to compare addresses.
- Read the IPv4 and IPv6 cards separately. **Verified** means the lookup service returned an address for that protocol. The displayed time measures that request.
- Use **Copy** to copy a verified address. If clipboard access is unavailable, the dashboard selects the address so you can copy it manually.
- **Address changed** compares with the last verified result for the same protocol. A failed lookup does not replace that comparison point.

## Schedule automatic checks

1. In **Automatic checks**, enter a whole number from 1 to 1440 in **Interval (minutes)**. Select **Save interval**. The default is 15 minutes.
2. Turn on **Auto-check**. The first check is due after one interval. The service schedules the next one after the previous automatic check finishes. Manual checks leave the schedule in place.
3. Turn off **Auto-check** to cancel future automatic checks. A check already running can finish.

The schedule runs in the Node service, so it continues with the browser closed. It pauses when the service stops or the computer sleeps. A restarted service uses the saved setting and starts a new interval when auto-check is on. Checks missed while the service was stopped are skipped.

## Verify, stop, and restart

To confirm the default dashboard is responding from PowerShell, run this in a second terminal. A value of `200` means the page is available. To verify the upstream lookups, use **Check connection** in the browser.

```powershell
(Invoke-WebRequest -Uri 'http://127.0.0.1:4876/' -UseBasicParsing).StatusCode
```

Select **Close service** in the dashboard, then confirm. This stops the local Connection Check process, including when it was started in the background. A lookup already in progress can finish before the process exits. Manual checks stay in the browser, and saved automatic results stay on disk.

To restart, run `node server.mjs` again from the project folder. Refresh the browser once the terminal says Connection Check is ready.

Press **Ctrl+C** in the server terminal if you prefer to stop it there. If the dashboard is unavailable and the process is in the background on Windows, find the process listening on the dashboard port.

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

- The dashboard shows the latest 20 checks across the two sources. The browser saves up to 20 manual checks for its browser profile and dashboard port. If browser storage is unavailable, its manual checks last only while the tab is open.
- The service saves the switch, interval, and up to 20 automatic checks in `.connection-check/auto-check-<port>.json` inside the project. Git ignores that directory. Set `CONNECTION_CHECK_DATA_DIR` to choose another writable directory. Use the same port and data directory to restore the same schedule and results.
- Select **Clear history** and confirm while the service is running to remove this browser’s manual checks and the saved automatic results for that service. Clearing history leaves the schedule in place.
- Every manual or automatic check contacts `icanhazip.com` over HTTPS. The service sees the address used to reach it. Automatic requests only happen while the switch is on.

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| The browser cannot open the dashboard | Confirm Node is still running and use the exact `127.0.0.1` URL printed in the terminal. |
| The server says the port is in use | Open the dashboard if it is already running, or choose a free port as described above. |
| One protocol fails | That protocol may have no working route to the service. Check the network or VPN connection and retry. The other protocol can still succeed. |
| Both lookups fail | Confirm the device can reach `icanhazip.com` and retry. A DNS problem, a network restriction, or a service outage can affect both requests. |
| The interval or setting cannot be saved | Confirm the project directory is writable or set `CONNECTION_CHECK_DATA_DIR` to a writable directory and restart. |
| The automatic schedule does not resume | Use the original port and data directory. If the service cannot read its saved file, it prints a warning and starts with auto-check off. |
| History looks empty | For manual checks, use the same browser profile and port and check whether local storage is allowed. For automatic checks, use the same port and data directory. |

## Update a Git checkout

Stop the dashboard and check the working tree with `git status --short`. When it is clean, run the following commands in order. Continue to the next command only after the previous one succeeds.

```sh
git pull --ff-only
node --test
node server.mjs
```

The test suite runs locally without contacting the public lookup service. Use the browser for a live check after restarting.
