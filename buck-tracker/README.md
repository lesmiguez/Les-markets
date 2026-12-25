# Buck Tracker

A private whitetail tracker that runs on your own computer. Photos, profiles and notes never leave it.

## Install (once)

1. Unzip this folder somewhere permanent, such as `C:\BuckTracker`.
2. Install Python if you don't have it: open PowerShell and run `winget install Python.Python.3.13`
3. Copy your original `tactacam-reveal-export.zip` into the `source` folder. (You can also import it later from anywhere.)
4. Double-click **Start Buck Tracker**. The first start needs the internet for a minute to fetch its free components (about 40 MB). After that it works offline.

If Windows shows "Windows protected your PC", choose **More info**, then **Run anyway**. It appears because the launcher isn't signed.

**To stop:** close the black Buck Tracker window. Everything is already saved.

**Updating from an earlier version:** close Buck Tracker and unzip the new version over the old folder (or anywhere else). Your photos and work live in a separate folder. The first start saves a copy of your data in `backups` (its name starts with `before-upgrade`), then upgrades it and compares every value with the copy. If anything differs, your data is put back as it was and the app says so.

## The four pages

- **My Bucks**: every buck you've named. Open one for his growth timeline: one column per season, the same angle in each, with the age, points and score you've recorded and what changed since the season before. Seasons without photos stay visible as gaps. Orange is measured or confirmed; dashed is estimated or only probably him.
- **Identify**: visits that look like the same buck, grouped so one answer can cover them all. Deer that aren't in a group come one at a time, beside the bucks they most resemble.
- **Activity**: charts, a calendar, every sighting, and camera statistics, for all bucks or one.
- **Photos**: everything, by date, with filters for buck, season and month.

Backup, cameras, history and the rest are behind the settings button at the top right.

## Working through the groups

Open a group in **Identify**. Each visit has its own row.

- Tick the photos you're sure of, then **Name him**. The rest are filed as probable, never confirmed.
- **Different deer** takes a visit out. The two are never put together again, and matching learns from it.
- **Could these be him too?** shows the next most alike visits. Tap one to add it.
- **He's a buck I've named** puts his photos at the top so you can check before filing anything.

Groups only ever cover one season. Two deer in the same photo are never grouped, and neither is a buck you've ruled out. The first time you open this version it compares every buck's antlers in the background; that happens once.

## Comparing one deer at a time

- **Original / Whole deer / Antlers** changes how both photos are framed. The photos themselves are never altered.
- **Zoom together** moves both photos at once. Tap it to zoom each one separately.
- **Front / Side / Rear** picks the same angle for both. If a buck has no photo from that angle, the app says so and shows the nearest thing it has.
- The angle is worked out by the app and is sometimes wrong. Change it in the small menu beside the photo, or in the full-screen view on a phone.

## Nothing is confirmed for you

- When a visit has several photos, saying **Yes** asks which ones you're sure of. Only the ones you tick are confirmed. The rest are filed as probable.
- **Not him** is remembered. That buck isn't offered again for that deer, and the app learns from it.
- **Skip** and **Not sure** put a deer under **Set aside**, linked from My Bucks and Identify, until you decide.

## Putting matches right

Open a buck and choose **Fix matches**:

- **Some photos aren't him**: tap the wrong ones, then say who they are.
- **This is two different bucks**: tap the second one's photos and give him a name.
- **He's the same as another buck**: see both side by side, then join them. Two bucks in the same photo can't be joined.

Every change has an **Undo**, and **Settings → History** can take back older ones.

## How the recognition works

- Deer are compared piece by piece around the antlers, so the feeder and trees behind them count for little. Each result is judged against how alike that deer looks to every other deer.
- It finds animals, decides whether each deer looks like a buck, follows each deer through a visit, and picks his clearest photo. Two bucks at the feeder stay two bucks.
- **Careful** is the default: a deer whose head is hidden goes to the unlikely deer list instead of being dropped. You can change this in Settings without sorting again.
- It starts by saying **Not sure who this is** and only orders the profiles to compare. It recommends a name once it has been right at least 9 times in 10 on 12 or more of your confirmed visits, tested by hiding one whole visit at a time so near-identical photos can't help it. **Settings → How well suggestions are doing** shows the current score.
- Every confirmed photo and every Not him adjusts the weighing. Confirming two or more clear visits of each regular buck helps most.
- It never estimates age, points or score. Those are yours: tap Age, Points or Score on a season.
- **Settings → Photos worth getting in full resolution** lists the small photos whose HD originals would help most. Request them in REVEAL, then import the files. Each joins its small copy.

## Adding photos

Use **Add photos**, or drag any REVEAL ZIP, folder or photos onto the app. Photos you already have are skipped. Add as many ZIPs as you like at once. If the app or computer stops part way, it carries on from the same place next time. A new camera gets its own entry, which you can rename in Settings.

Keyboard, in Identify: `1`–`4` choose a buck, then `Y` yes, `P` probably, `N` not him. `B` new buck, `U` not sure, `X` not a buck, `S` skip.

## What the words mean

- **Confirmed**: you said so. **Probable**: likely, not confirmed.
- **Season**: starts in July by default, so January 2025 is in 2024–25. Change it in Settings.
- **Age**: yours to estimate. If you mark a season as the one to count from, other seasons follow it, but only where you have confirmed him in both.
- **At least 8**: 8 points are visible. **About** marks an estimate.

## Your data

Everything is in `BuckTrackerData` in your user folder (for example `C:\Users\You\BuckTrackerData`), apart from the app so updates can't touch it, and outside Documents so OneDrive doesn't upload it.

- Original photos are stored byte for byte under `originals` and are never edited. **Settings → Check originals** proves it.
- **Back up now** writes one ZIP with everything and checks it. Keep a copy on a USB drive.
- **Going back to the version before an upgrade:** move `BuckTrackerData` aside as a spare, run the older version once so it makes a new folder, then use the backup ZIP you made with the older version (**Settings → Restore from a file**). The `before-upgrade` file is a full copy of your bucks and decisions if anything ever needs to be recovered.
- **Moving to another Surface:** install there, then **Settings → Restore from a file** and choose the backup.
- Restoring saves your current data first and never deletes photos.

Backups and the JSON export contain full file names, which include the camera's serial number. Share them with care.

## For developers

Python, Flask, SQLite and plain JavaScript. There is no build step.

    pip install -r requirements.txt pytest pytest-xdist
    python -m bucktracker
    python -m pytest -n 4 tests

`BUCK_TRACKER_DATA` changes the data folder and `BUCK_TRACKER_PORT` the port. Private starter data belongs in `seed/`, `source/` and `models/`, which git ignores. `models/` holds `detector.onnx` (MegaDetector 1000 spruce, AGPL-3.0), `describer.onnx` (DINOv2-small, Apache-2.0) and `recognition.npz` (classifiers trained on private photos). Without them the app works as a manual catalogue.
