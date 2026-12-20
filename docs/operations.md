# Connection Check operations guide

## Set up and start

1. For a new checkout, open a terminal in the directory where you want to keep the project and run these commands. If you already have a copy, open its project folder.

   ```sh
   git clone https://github.com/xinghaichuping/connection-check.git
   cd connection-check
   ```

2. Run these commands from the folder containing `server.mjs`. They work in Windows Command Prompt (CMD), PowerShell, and Linux or macOS terminals. Node.js 20 or newer is required. There are no packages to install.

   ```sh
   node --version
   node server.mjs
   ```

3. Keep the server terminal open and visit [http://127.0.0.1:4876/](http://127.0.0.1:4876/). If you set a different port, use the URL printed in the terminal. The dashboard is available on the machine running Node. **Server OS** shows the OS of the service. A server started in Ubuntu under WSL reports Linux.

See the [dashboard preview](../README.md#dashboard-preview) for the location of the address cards, schedule, and history.

## Run a manual check

- Select **Check connection**. Check once before switching networks or connecting to a VPN, then check again afterward to compare addresses.
- Read the IPv4 and IPv6 cards separately. **Verified** means the lookup service returned an address for that protocol. The displayed time measures that request.
- Use **Copy** to copy a verified address. If clipboard access is unavailable, the dashboard selects the address so you can copy it manually.
- **Address changed** compares with the last verified result for the same protocol. A failed lookup does not replace that comparison point.

## Schedule automatic checks

1. Under **Automatic checks**, set **Interval (minutes)** to a whole number from 1 to 1,440. Select **Save interval** if you change it. The default is 15 minutes.
2. Turn on **Auto-check**. The dashboard shows **Next check**. The first check is due after one interval, and each following interval starts when the previous automatic check finishes. Saving a new interval updates the schedule. Manual checks leave it in place.
3. Look for **Automatic** entries in **Check history**. Turn off **Auto-check** to cancel future checks. A check already running can finish.

Auto-check starts off on a fresh setup. It continues with the browser closed as long as the service is running and the computer is awake. When the service restarts, it restores the saved switch and interval. If the switch is on, the service starts a new interval and skips checks that were due while it was stopped.

## Stop and restart

Select **Close service** and confirm, or press **Ctrl+C** in the terminal where you started it. **Close service** also works if the Node process was started in the background. A lookup already running can finish before the service exits. Stopping the service preserves saved checks.

Run `node server.mjs` from the project folder to restart. When the terminal prints the dashboard URL, reload that page.

### Find the background process in Windows CMD

If you cannot open the dashboard, find the PID at the end of the `LISTENING` row. Substitute your port if you changed it.

```cmd
netstat -ano -p tcp | findstr /C:"127.0.0.1:4876 "
```

Open **Task Manager → Details**, locate that PID, and verify its **Command line** column points to this project's `server.mjs`. Right-click a column heading and choose **Select columns** if you need to show **Command line**. You can then use **End task** on that row. The PID may change each time you start the service.

### Find the background process on Linux

If the dashboard is unavailable and you started the service in the background, run these commands. Replace `12345` with the PID from the first command.

```bash
ss -ltnp 'sport = :4876'
ps -p 12345 -o pid,args
```

Once the command line identifies your Connection Check instance, use `kill -TERM 12345` with its PID. If you launched it with a relative path and have multiple instances, verify the script using `readlink /proc/12345/cwd` and the listening port.

## Use another port

If port 4876 is in use, choose a free port. These examples use 4877.

**Windows CMD**

```cmd
set "CONNECTION_CHECK_PORT=4877"
node server.mjs
```

**PowerShell**

```powershell
$env:CONNECTION_CHECK_PORT = '4877'
node server.mjs
```

**Bash**

```bash
CONNECTION_CHECK_PORT=4877 node server.mjs
```

Open [http://127.0.0.1:4877/](http://127.0.0.1:4877/). After you stop the service, restore the default in the same Windows CMD window with `set "CONNECTION_CHECK_PORT="` or in PowerShell with `Remove-Item -LiteralPath Env:\CONNECTION_CHECK_PORT`. The Bash example sets the port for one launch.

## History and privacy

- The dashboard shows up to 20 recent checks across both sources, newest first. The browser saves up to 20 manual checks for that browser profile and dashboard port. If browser storage is unavailable, manual checks last while the tab is open.
- The service saves the switch, interval, and up to 20 automatic checks in `.connection-check/auto-check-<port>.json` inside the project. Git ignores that directory. Set `CONNECTION_CHECK_DATA_DIR` to choose another writable directory. Use the same port and data directory to restore the same schedule and results.
- Select **Clear history** and confirm while the service is running to remove this browser’s manual checks and the saved automatic results for that service. Clearing history leaves the schedule in place.
- Each check contacts `icanhazip.com` over HTTPS. The lookup provider sees the IP address used to reach it. Keep local check history out of commits and use example addresses or hide real addresses when sharing screenshots.

## Troubleshooting

To check whether the page is available, run `curl.exe -I http://127.0.0.1:4876/` in Windows CMD or PowerShell, or `curl -I http://127.0.0.1:4876/` in a Linux or macOS terminal. Look for `200 OK`. To test the external lookups, select **Check connection** in the dashboard.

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
