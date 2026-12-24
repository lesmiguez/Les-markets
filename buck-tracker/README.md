# Buck Tracker

A private whitetail tracker that runs on your own computer. Photos, profiles and notes never leave it.

## Install (once)

1. Unzip this folder somewhere permanent, such as `C:\BuckTracker`.
2. Install Python if you don't have it: open PowerShell and run `winget install Python.Python.3.13`
3. Copy your original `tactacam-reveal-export.zip` into the `source` folder. (You can also import it later from anywhere.)
4. Double-click **Start Buck Tracker**. The first start needs the internet for a minute to fetch its free components (about 40 MB). After that it works offline.

If Windows shows "Windows protected your PC", choose **More info**, then **Run anyway**. It appears because the launcher isn't signed.

**To stop:** close the black Buck Tracker window. Everything is already saved.

**Updating from an earlier version:** close Buck Tracker, make a backup in **Settings**, then unzip the new version over the old folder (or anywhere else). Your photos and work live in a separate folder and are picked up as they are.

## First session

1. Open **Import** and choose **Import it now**. Sorting starts by itself afterwards. You can pause it, or close the app and carry on another day.
2. **Review → Identify bucks**: one deer from one visit at a time, his clearest photo first, beside the profiles he most resembles. Answer **Yes**, **Probably**, **Not him**, **New buck**, **Can't tell** or **Not a buck**.
3. **Review → Quick check**: a page of unlikely deer. Click any with antlers, then set the rest aside with one button.
4. **Review → Possible matches**: proposed identity changes, side by side. Nothing moves until you choose.
5. **Settings → Back up now**.

## A buck's life history

**Bucks** is the front page. Each card shows a buck's latest best photo, a strip of his seasons, and what is recorded about him.

- **His profile** opens on his seasons in order, with the best photos from each. Switch between **Whole photo**, **Deer** and **Antlers** to line them up.
- **Click a season** for every photo of him that year, grouped by visit.
- **Compare seasons** puts any two side by side in the same view, with age, points and gross score lined up beneath.
- **Best photos** are chosen in this order: the front and broadside views you pick in **Record details**, then photos you confirmed, then his cover photo, then the clearest. A photo with an open question about who it shows comes last.
- **Known and estimated are drawn differently.** A known age, a full count or a measured score is plain. An estimate has `~` and a dashed line. `8+` means at least 8 points are visible. Every photo is marked Confirmed or Probable. Possible matches sit in their own box and are never counted.
- What was here before is under **Overview**: what is waiting for you, photos by month and the latest visits.

## How the recognition works

- It finds animals, decides whether each deer looks like a buck, follows each deer through a visit, and picks his clearest photo. Two bucks at the feeder stay two bucks.
- **Cautious** is the default: a deer whose head is hidden goes to Quick check instead of being dropped. You can change this in Settings without sorting again.
- It starts by saying **Not sure who this is** and only orders the profiles to compare. It recommends a name once it has been right at least 9 times in 10 on 12 or more of your confirmed visits, tested by hiding one whole visit at a time so near-identical photos can't help it. **How suggestions learn** shows the current score.
- Every Yes and Not him adjusts the weighing. Confirming two or more clear visits of each regular buck helps most.
- It never estimates age, points or score. Those are yours, in **Record details** on a season.
- **Get full resolution** lists the small photos whose HD originals would help most. Request them in REVEAL, then import the files. Each joins its small copy.

## Later exports

Drop any REVEAL ZIP, folder or photos on **Import**. Photos you already have are skipped, and only new ones are sorted. 

Add as many ZIPs as you like at once, even while photos are being sorted. Each ZIP is its own line in the import queue, with its own progress. If the app or computer stops part way, the queue carries on from the same place next time. A failed import keeps its files and offers **Continue**. The same ZIP twice is recognised and adds nothing. Cameras are recognised from the file name, and a new camera gets its own entry that you can rename.

While identifying: `1`–`3` pick a profile, `Y` yes, `P` probably, `N` not him, `B` new buck, `U` can't tell, `X` not a buck, arrows move. Any answer can be undone.

In **Review → All photos**: arrows move, `Space` selects, `Shift`+arrows extends, `1`–`5` label, `B` identifies a buck, `S` skips, `Enter` opens the photo.

## What the words mean

- **Confirmed**: you said so. **Probable**: likely, not confirmed. **Unassigned**: a buck, not matched to anyone, and not counted as a new one.
- **Season**: starts in July by default, so January 2025 is in 2024–25. Change it in Settings.
- **Visit**: one buck at one camera, with gaps under 15 minutes joined.
- **Age**: yours to estimate. If you mark a baseline, other seasons count from it, but only where you have confirmed him in both.
- **Most changed / Least changed**: a sorting hint comparing each photo with its neighbours. It is separate from the buck recognition above.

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

`BUCK_TRACKER_DATA` changes the data folder and `BUCK_TRACKER_PORT` the port. Private starter data belongs in `seed/`, `source/` and `models/`, which git ignores. `models/` holds `detector.onnx` (MegaDetector 1000 spruce, AGPL-3.0), `describer.onnx` (DINOv2-small, Apache-2.0) and `recognition.npz` (classifiers trained on private photos). Without them the app works as a manual catalogue.
