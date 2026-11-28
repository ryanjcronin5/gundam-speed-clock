# Gundam Speed Clock: Gundam TCG phase timer

A two-player phase clock for Gundam TCG speed games. It installs on your phone like an app (PWA), works offline and keeps the screen awake.

## How it works

1. **Setup:** set a time for each phase of a turn (default: Start/Draw/Resource 0:30, Main 2:00, End 0:15). Setting a phase to `0:00` skips it. You can rename, reorder and add phases (up to 8) and save presets.
2. **GO:** the screen splits in two. The top half is flipped for the player across the table.
3. **Who goes first:** that player taps their half.
4. **Tap your half** to end the current phase. Tapping during the last phase ends your turn and starts your opponent's clock.
5. **Timer hits 0:** play moves on to the next phase automatically. In the last phase, it passes the turn.
6. **Middle strip:** ✕ exit · ↶ undo last tap · round counter (+ match info) · ❚❚ pause · 🏁 end game.
7. **End game (🏁):** pick the winner (or a draw) to see the **summary**. It shows each player's time used, number of turns, average and longest turn, and timeouts, plus the rounds played. You can also restart the current game from here.

**Rounds:** a round is one turn each. The counter goes up when the player who went first starts their next turn.

**Match mode** (setup → Match):
- **Best of 1 / 3 / 5:** the strip shows `Game 2 · 1–0`. Draws don't count towards winning, and the match ends once someone has enough wins.
- **Match time limit** (optional, in minutes): one clock for the whole match. It keeps running between games because shuffling time counts, and only stops while the game is paused. At 0 it sounds an alarm and counts overtime (`Time +1:12`) so you can finish with extra turns.

Details:
- Only the active player's half responds. Taps within 0.4 s of each other are ignored, so a double-tap can't skip a phase.
- Last 10 s (adjustable): the half pulses, the timer shows tenths, and you get a beep and a buzz.
- The game pauses itself if you leave the app (a call, a notification, etc.). Tap either half to resume.
- On Android, the back button/gesture asks before ending a game.

## Run it on your computer

```powershell
python -m http.server 8080
```

Then open http://localhost:8080. On a computer, Space or Enter taps the active half and P pauses.

## Put it on your Android phone

The app has to be served over **https** before Chrome can install it and keep the screen awake. GitHub Pages does this for free:

1. Create a GitHub repository (e.g. `speed-clock`) and push these files to it.
2. In the repository, go to **Settings → Pages → Build and deployment**. Set **Source: Deploy from a branch** with branch `main` and folder `/ (root)`.
3. After a minute, open `https://<your-username>.github.io/speed-clock/` in **Chrome on your phone**.
4. Open the Chrome menu ⋮ and tap **Add to Home screen / Install app**.

It then opens full-screen from your home screen and works without internet.

## Updating

The app is cached for offline use. After changing any file, bump `VERSION` in [sw.js](sw.js) (e.g. `v3` → `v4`) and push. Installed copies then update like this:

1. When the app is opened or brought back from the background, it checks for a new version and downloads it quietly. This needs internet.
2. An **"Update ready"** banner appears on the setup screen. It never shows during a game. Tap **Update** to switch over straight away.
3. If you ignore the banner, the new version takes over the next time the app is fully closed (swiped away) and reopened.

## Files

| File | What it is |
| --- | --- |
| `index.html` | Both screens (setup + clock) |
| `styles.css` | All styling |
| `app.js` | Setup screen, clock logic, sound/vibration/wake lock |
| `manifest.webmanifest` | Makes it installable (name, icon, full-screen, portrait) |
| `sw.js` | Offline cache |
| `icons/` | App icons |
