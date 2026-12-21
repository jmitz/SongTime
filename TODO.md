## SongList To Dos

[] Import song with SongSelect format to system.

[] Add something that shows there is a set list available and allows the leader to start the set list.
  - The set list and the Performing toggle are in the drawer menu, so nothing on the main page shows that a set list is waiting. A "Start set list" button or a badge on the hamburger would do it.

[] Remove the extraneous wording on the pages.
  - Done on phones ("Now Showing" and "Edit Song" are hidden there); still shown on larger screens.

[] Keep track of the popularity of requested songs

[] Generate a random song picker.

## Known Issues

[] songtime.local is unreliable from Android tablets. Saves failed with "Failed to fetch" while the page itself still worked; the Pi's address (http://192.168.0.111:3000) works and is faster.
  - Reserve 192.168.0.111 for the Pi in the router (MAC d8:3a:dd:3e:37:db) and bookmark the address on the tablet.
  - Turn off the Pi's Wi-Fi power saving (command below; also in scripts/pi-network.sh for new setups). Ping times to the Pi ranged from 2 to 104 ms with it on.
    `sudo nmcli connection modify Lothlorien 802-11-wireless.powersave 2` (and the same for Lothlorien_ext and "SongTime hotspot")

[] Error messages are still raw in places. "Failed to fetch" means SongTime could not be reached; only the song lock explains this in plain words. Use the same wording for chord saves, set list changes, the CCLI log and the editor.

[] Edits made on the Pi stay there until a sync. As of 2026-12-20 the Pi has edits Rainier lacks (More Precious Than Silver, My Father's World). Run `node scripts/sync-pi.js` from Rainier after using the Pi.

[] The Pi's original Wi-Fi setup (from Raspberry Pi Imager) still points at a network named "jdmitz". It is harmless now that Lothlorien and Lothlorien_ext are set up, but remove it if that network is gone.

[] Fallback hotspot not fully tested. It starts by hand and returns to home Wi-Fi on its own, but no phone has joined it yet, and it has not been seen starting by itself away from home. While it checks for home Wi-Fi (every 4 minutes, only when nobody is connected) it is off for 15-40 seconds.

[] 94 songs have no author. Fill them in from the songbook or CCLI.

[] The server test "HTTP administration is protected while audience access stays public" fails now and then and passes on rerun. Find the timing problem.

## Suggestions

[] Show the Pi's address on the home page and in the audience menu (a QR code would let phones open the audience page without typing).

[] Add a "Sync now" button or a reminder on Rainier when the Pi has unsynced edits.

[] Warn before leaving the leader page or switching songs with unsaved chord changes.

[] Add a quick "Save" to the editor that does not need scrolling to the bottom (for example Ctrl+S, or a small save button in the header).

[] Make audience suggestions count toward song popularity (ties in with the popularity item above).

## Completed

[X] Chord picker in the leader's chord toolbar: the song's key (detected from its chords, or saved with the song) with buttons for the chords in the song, the key's six main chords and its common extras, plus 7 / maj7 / sus / 2 / m / bass-note changes and a box for other chords. Pick a chord, then tap the lyrics to place it or tap a chord to replace it. The song editor has a Key menu too.

[X] Saving chords saves every changed section, not only the one on screen (switching sections no longer loses unsaved changes).

[X] Chord data cleanup: section names in chord brackets (Once Again, It Is Well, Mighty to Save, Wayfaring Stranger), broken brackets (His Banner Over Me, Wayfaring Stranger), B#m to Bm (Take My Life), E#m7 to F#m7 (More Precious Than Silver), and GM7/DM7/FMaj7 spelled maj7.

[X] Song lock and chord saves from tablets: sign-ins now survive server restarts, lock errors are shown beside the toggle, chords can be dragged by touch, and saving chords no longer blanks the song's author.

[X] Live-song list in the leader menu keeps its colour coding on phones and tablets (needs first edit, unlocked, locked), with a filter and a key.

[X] Raspberry Pi network setup (scripts/pi-network.sh): home Wi-Fi, a "songtime" fallback hotspot (http://10.42.0.1:3000), and a USB link (10.12.194.1) that works without Wi-Fi.

[X] When in the set list playing setting make the right and left keys move to the next or previous songs.

[X] Add a menu system to hold the options. (Drawer menu from the hamburger in the upper left on every page.)

[X] Keep track of played songs during an event and build a CCLI log to be used for CCLI reporting.

[X] On the Leader page change the Edit Chords check box to a button and add an x in the upper right corner of the Chord Edit dialog to stop editting.

[X] In the Leader pagte Remove the Build Set List dialog and button and add a button to add the current song to set list.

[X] Build a system that allows the audience to pick and suggest songs from the User page and adds user selections to the current set list. The pick dialog should be opened by a pill next to the Show Chords pill. The pick dialog should open over the current User page on the right side of the screen. List only songs that have the initial and chordPlay settings as true.

[X] Add a system to generate a set list and provide the list to the leader.
  - Songs should have the initial edit checked.
  - While performing have only the list of songs present.
  - An X could be in the upper right corner to stop performing.
  - The song list should be one song per line the dialog should be no wider than the Leader dialog on the page.

[X] Move the controls for the Edit page to a floating dialog like in the leader page. The controls that should go into the floating dialog are:
 - Save Song
 - Delete Song
 - Add Section
 - the page status
   - Ready
   - Saved
   - Pending edits

[X] Check how the Delete works. Minimize the chance that something will be deleted accidentally.

[X] Import song with Ultimate Guitare format to system.
