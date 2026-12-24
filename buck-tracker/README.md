# Buck Tracker

A private whitetail tracker that runs on your own computer. Photos, profiles and notes never leave it.

## Install (once)

1. Unzip this folder somewhere permanent, such as `C:\BuckTracker`.
2. Install Python if you don't have it: open PowerShell and run `winget install Python.Python.3.13`
3. Copy your original `tactacam-reveal-export.zip` into the `source` folder. (You can also import it later from anywhere.)
4. Double-click **Start Buck Tracker**. The first start needs the internet for a minute to fetch three small, free components. After that it works offline.

If Windows shows "Windows protected your PC", choose **More info**, then **Run anyway**. It appears because the launcher isn't signed.

**To stop:** close the black Buck Tracker window. Everything is already saved.

## First session

1. Open **Import** and choose **Import it now**. The 1,000 photos attach to the four working profiles and 37 review windows.
2. Open **Review → Same photo?** and check the HD copy of frame 340.
3. Open **Review → Possible matches** and compare the suggestions.
4. Open a buck, choose **Record details** on a season, and pick his best front and broadside photos.
5. Open **Settings → Back up now**.

## Later exports

Drop any REVEAL ZIP, folder or photos on **Import**. Photos you already have are skipped. Cameras are recognised from the file name, and a new camera gets its own entry that you can rename.

In **Review**: arrows move, `Space` selects, `Shift`+arrows extends, `1`–`5` label, `B` identifies a buck, `S` skips, `Enter` opens the photo.

## What the words mean

- **Confirmed**: you said so. **Probable**: likely, not confirmed. **Unassigned**: a buck, not matched to anyone, and not counted as a new one.
- **Season**: starts in July by default, so January 2025 is in 2024–25. Change it in Settings.
- **Visit**: one buck at one camera, with gaps under 15 minutes joined.
- **Age**: yours to estimate. If you mark a baseline, other seasons count from it, but only where you have confirmed him in both.
- **Most changed / Least changed**: a sorting hint comparing each photo with its neighbours. It does not recognise deer.

## Your data

Everything is in `BuckTrackerData` in your user folder (for example `C:\Users\You\BuckTrackerData`), apart from the app so updates can't touch it, and outside Documents so OneDrive doesn't upload it.

- Original photos are stored byte for byte under `originals` and are never edited. **Settings → Check originals** proves it.
- **Back up now** writes one ZIP with everything and checks it. Keep a copy on a USB drive.
- **Moving to another Surface:** install there, then **Settings → Restore from a file** and choose the backup.
- Restoring saves your current data first and never deletes photos.

Backups and the JSON export contain full file names, which include the camera's serial number. Share them with care.

## For developers

Python, Flask, SQLite and plain JavaScript. There is no build step.

    pip install -r requirements.txt pytest pytest-xdist
    python -m bucktracker
    python -m pytest -n 4 tests

`BUCK_TRACKER_DATA` changes the data folder and `BUCK_TRACKER_PORT` the port. Private starter data belongs in `seed/` and `source/`, which git ignores.
