"""Start Buck Tracker from its own icon, with no black window: `pythonw -m bucktracker.launch`.

Also makes the Desktop and Start menu icons (`--shortcuts`). Only the standard library is used here, so it can run before anything is installed.
"""
import os
import subprocess
import sys
from pathlib import Path

APP = Path(__file__).resolve().parent.parent
NAME = "Buck Tracker"
QUIET = getattr(subprocess, "CREATE_NO_WINDOW", 0)


def venv():
    return Path(sys.executable).resolve().parent.parent


def log_file():
    folder = Path(os.environ.get("LOCALAPPDATA") or Path.home()) / "BuckTracker"
    folder.mkdir(parents=True, exist_ok=True)
    return folder / "buck-tracker.log"


def tell(text):
    """A plain message box: without a window there is nowhere else to say that something went wrong."""
    try:
        import ctypes
        ctypes.windll.user32.MessageBoxW(0, text, NAME, 0x10)
    except Exception:  # noqa: BLE001 - not Windows
        print(text)


def ensure():
    """After an update, install whatever the new version needs. The .bat does the same; this is for people who start from the icon."""
    for wanted, done, needed in (("requirements.txt", "installed.txt", True), ("requirements-enhanced.txt", "installed-enhanced.txt", False)):
        want, have = APP / wanted, venv() / done
        if not want.exists() or (have.exists() and have.read_bytes() == want.read_bytes()):
            continue
        extra = [] if needed else ["--retries", "0", "--timeout", "8"]
        r = subprocess.run([sys.executable, "-m", "pip", "install", "--quiet", "--disable-pip-version-check", "--only-binary=:all:", *extra, "-r", str(want)], creationflags=QUIET,
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, stdin=subprocess.DEVNULL)
        if r.returncode == 0:
            have.write_bytes(want.read_bytes())
        elif needed:
            return False
    return True


SCRIPT = r"""
$w = New-Object -ComObject WScript.Shell
foreach ($folder in @([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('Programs'))) {
  $s = $w.CreateShortcut((Join-Path $folder ($env:BT_NAME + '.lnk')))
  $s.TargetPath = $env:BT_TARGET
  $s.Arguments = '-X utf8 -m bucktracker.launch'
  $s.WorkingDirectory = $env:BT_APP
  $s.IconLocation = $env:BT_ICON
  $s.Description = 'Whitetail buck identification and tracking'
  $s.Save()
}
"""


def shortcut_job():
    """What to run to make the icons. Paths travel in the environment, so a folder name with a quote or a space in it can't break the command."""
    pythonw = Path(sys.executable).with_name("pythonw.exe")
    env = {**os.environ, "BT_NAME": NAME, "BT_TARGET": str(pythonw), "BT_APP": str(APP), "BT_ICON": str(APP / "bucktracker" / "static" / "icon.ico")}
    return ["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", SCRIPT], env


def shortcuts(force=False):
    """Make the icons once for this folder. If someone deletes one, it stays deleted; if the app folder moves, they are made again."""
    mark = venv() / "shortcuts.txt"
    if not force and mark.exists() and mark.read_text(encoding="utf-8") == str(APP):
        return False
    command, env = shortcut_job()
    try:
        made = subprocess.run(command, env=env, creationflags=QUIET, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, stdin=subprocess.DEVNULL, timeout=60).returncode == 0
    except (OSError, subprocess.TimeoutExpired):
        made = False
    if made:
        mark.write_text(str(APP), encoding="utf-8")
    return made


def main():
    if "--shortcuts" in sys.argv:
        if shortcuts("--again" in sys.argv):
            print(f'\n  "{NAME}" is now on your Desktop and in the Start menu. From now on you can open it from there.\n')
        return 0
    out = open(log_file(), "w", encoding="utf-8", buffering=1)  # noqa: SIM115 - stays open for as long as the app runs
    sys.stdout = sys.stderr = out
    os.chdir(APP)
    try:
        if not ensure():
            tell("Buck Tracker was updated and needs the internet once to finish. Connect and open it again.\n\nYour photos and data have not been touched.")
            return 1
        from .__main__ import main as run
        return run(window=True)
    except Exception:  # noqa: BLE001 - anything at all: say so, because there is no window to show it
        import traceback
        traceback.print_exc()
        tell(f"Buck Tracker couldn't start. The details are in:\n{log_file()}\n\nYour photos and data have not been touched.")
        return 1


if __name__ == "__main__":
    sys.exit(main())
