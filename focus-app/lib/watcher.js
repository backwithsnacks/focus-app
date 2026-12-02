// Reports which window is in front: { app, title }, about once a second.
// Windows: one long-running PowerShell process using user32.dll (no native modules).
// macOS: lsappinfo for the front app (no permission needed) + AppleScript for
// the active browser tab title (macOS asks the user once per browser).
const { spawn, execFile } = require('child_process');

const WIN_SCRIPT = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public class FocusFW {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern int GetWindowThreadProcessId(IntPtr h, out int pid);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
}
"@
while ($true) {
  $h = [FocusFW]::GetForegroundWindow()
  $p = 0
  [void][FocusFW]::GetWindowThreadProcessId($h, [ref]$p)
  $sb = New-Object System.Text.StringBuilder 512
  [void][FocusFW]::GetWindowText($h, $sb, 512)
  $n = ''
  try { $n = (Get-Process -Id $p -ErrorAction Stop).ProcessName } catch {}
  $o = @{ app = $n; title = $sb.ToString() } | ConvertTo-Json -Compress
  [Console]::Out.WriteLine($o)
  [Console]::Out.Flush()
  Start-Sleep -Milliseconds 800
}
`;

const MAC_BROWSER_SCRIPTS = {
  'Google Chrome': 'tell application "Google Chrome" to get title of active tab of front window',
  'Brave Browser': 'tell application "Brave Browser" to get title of active tab of front window',
  'Microsoft Edge': 'tell application "Microsoft Edge" to get title of active tab of front window',
  'Arc': 'tell application "Arc" to get title of active tab of front window',
  'Vivaldi': 'tell application "Vivaldi" to get title of active tab of front window',
  'Opera': 'tell application "Opera" to get title of active tab of front window',
  'Safari': 'tell application "Safari" to get name of current tab of front window',
};

function run(cmd, args, timeout = 1500) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout, windowsHide: true }, (err, stdout) => resolve(err ? '' : String(stdout).trim()));
  });
}

function startWindows(onWindow) {
  const encoded = Buffer.from(WIN_SCRIPT, 'utf16le').toString('base64');
  let child = null;
  let stopped = false;
  const launch = () => {
    child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], { windowsHide: true });
    let buf = '';
    child.stdout.on('data', (d) => {
      buf += d.toString('utf8');
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line) continue;
        try {
          const o = JSON.parse(line);
          let app = o.app || '';
          // Store apps (WhatsApp, Instagram...) run inside ApplicationFrameHost; the title names the app.
          if (app.toLowerCase() === 'applicationframehost' && o.title) app = o.title;
          onWindow({ app, title: o.title || '' });
        } catch { /* ignore partial lines */ }
      }
    });
    child.on('exit', () => { if (!stopped) setTimeout(launch, 2000); });
  };
  launch();
  return () => { stopped = true; if (child) child.kill(); };
}

function startMac(onWindow) {
  let stopped = false;
  let timer = null;
  const tick = async () => {
    if (stopped) return;
    let app = '';
    const asn = await run('lsappinfo', ['front']);
    if (asn) {
      const info = await run('lsappinfo', ['info', '-only', 'name', asn]);
      const m = info.match(/"(?:LSDisplayName|name)"\s*=\s*"([^"]*)"/i);
      if (m) app = m[1];
    }
    if (!app) {
      app = await run('osascript', ['-e', 'tell application "System Events" to get name of first application process whose frontmost is true']);
    }
    let title = '';
    if (MAC_BROWSER_SCRIPTS[app]) title = await run('osascript', ['-e', MAC_BROWSER_SCRIPTS[app]]);
    onWindow({ app, title });
    timer = setTimeout(tick, 900);
  };
  tick();
  return () => { stopped = true; clearTimeout(timer); };
}

function startWatcher(onWindow) {
  if (process.platform === 'win32') return startWindows(onWindow);
  if (process.platform === 'darwin') return startMac(onWindow);
  return () => {}; // Other platforms: use Settings > "Test the pause screen".
}

async function listRunningApps() {
  if (process.platform === 'win32') {
    const out = await run('powershell.exe', ['-NoProfile', '-Command',
      "Get-Process | Where-Object { $_.MainWindowTitle } | Select-Object -ExpandProperty ProcessName -Unique"], 6000);
    return out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  }
  if (process.platform === 'darwin') {
    const out = await run('osascript', ['-e', 'tell application "System Events" to get name of every application process whose background only is false'], 6000);
    return out.split(',').map((s) => s.trim()).filter(Boolean);
  }
  return [];
}

module.exports = { startWatcher, listRunningApps };
