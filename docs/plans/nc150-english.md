# Plan: an English firmware for the Amstrad NC150

Status: **all seven phases built and tested** (2026-12-30). It is what
NC150 Notepad in the model menu gives, with French and Italian on flags beside it. The facts below were read from the four ROMs, or
seen by running them in zx84. Anything not checked is marked. The plan is kept as it was
written; the results of each phase say where it turned out otherwise.

Amstrad sold the NC150 in France and Italy only. The aim is an English firmware
for it: the NC150's own programs with the UK keyboard, English text, and an
English spelling checker. It would be a zx84 invention, and has to be labelled as
one wherever it appears.

## The approach

- **Base: the Italian ROM (v1.11), not the French (v1.10).** It is the newer
  version. Its keyboard is QWERTY. Its Function commands already use the UK
  letters, where the French ones have moved (alarm is Function+Q, the time manager
  Function+W). Page 31 of the ROM is empty.
- **First layer: the NC200 UK ROM**, for the dictionary, checker, keyboard, spreadsheet
  and terminal text. Its pages are laid out like the NC150's.
- **Second layer, if it is needed: the NC100 UK ROM**, for system text. It has the
  same 8-line screen. *It was not needed.*
- **It is put together in the browser, each time the machine starts.** The app loads
  the two ROMs as Amstrad made them and lays the English parts over the Italian
  one in memory. No modified ROM is ever stored, hosted or shipped.
- **As little as possible is added on top.** The repo holds a list of what to copy
  from where, the addresses to correct, and the few words no donor has. It holds no
  Amstrad text or code.

| ROM | Size | SHA-1 |
| --- | --- | --- |
| NC150 Italian v1.11 (base) | 512K | `67eb6bce0b0d4668401d9c8f5a900dc6bd135c21` |
| NC100 UK | 256K | `ce217d5a298b959ccc3d7bc5c93b1dba043f1339` |
| NC200 UK v2.01 | 512K | `fb5c93b0a3e199202c6a12548d2617f7a09bae47` |

## How the overlay works

1. `romSources` for the English NC150 lists two files already on the ROM host:
   `amstrad/nc150-it.rom` and `amstrad/nc200.rom`. The ROM manager fetches them, joins them in that order and
   keeps the joined image in the browser, unmodified. Nothing in the shared code has
   to change for this.
2. The machine is given the joined image. `englishNc150` in
   `src/machines/nc100/english-nc150.ts` splits it, checks that each part is the ROM
   it expects, and returns a 512K image. The machine pages that as it would any other.
3. The function applies a list, in `english-nc150-table.ts`, of four kinds of entry:
   - **copy**: this many bytes, from this place in a donor to this place in the base;
   - **point**: the address at this place now has this value;
   - **write**: our own bytes, for the few words that no donor has;
   - **picture**: the dots to change in a picture that has words in it.
4. If a ROM is not the one expected, it changes nothing and says so. A 512K ROM the
   user loads by hand is used as it is.

Whole pages and blocks come first: the dictionary, the keyboard table and the
spreadsheet help are a handful of copies. Messages take one copy each, and a changed
address where they move. That is some hundreds of entries, so the list
was made by a development tool that matches the ROMs, and then checked by hand.

The checker comes from the NC200 and not, as first planned, from the NC100. The two
are the same program, but the NC200's already sits where the NC150 expects it. The
NC100's would need its addresses corrected.

## What was found

A page is 16K. Offsets are within the page.

- **No checksum over the whole ROM at start-up.** A cold start reads about 2,000
  different bytes of ROM, so changed bytes will not stop it starting. Other checks
  could still exist, for example in the self-test.
- **The dictionary is pages 26 to 30 on every NC150 and NC200.** Function+1 checks
  the word at the cursor, and reads those pages through code in page 8.
- **Amstrad has already moved the English dictionary once.** NC100 pages 10 to 14
  are byte for byte the same as NC200 pages 26 to 30.
- **Page 8 mixes the checker's code with language data.** Two blocks are found only
  in the Italian ROM: 1,133 bytes at 071Bh, with letter frequencies, abbreviations
  and elided words, and 315 bytes at 211Fh. There are smaller runs too. The NC100
  and NC200 versions of the page are the same but for 65 bytes and the addresses.
- **The keyboard is one table in page 0**, 64 records of 18 bytes, at 169Fh in the
  Italian ROM, 1660h in the NC100's and 17ACh in the NC200's. A record is nine
  codes: plain, Shift, Symbol, Control, Function, Caps Lock, and three whose use is
  not known yet. The Italian and NC100 tables differ in 53 of the 576 codes.
- **Most messages are found through an address in the same page.** In the French
  ROM, 33 of 34 strings in page 1 have one, 28 of 31 in page 3, and all 10 in page
  17. In page 5 only 71 of 139 do. This has to be counted again on the Italian ROM.
- **There is about 14K of text outside the spreadsheet help**, and the English is
  about the same size.

## Result of phases 1 and 2

- **The checker is one program, from 0200h in page 8 to 5D2Fh in page 9.** Two copies
  bring all of it and the dictionary across: 23,344 bytes at 20200h, and pages 26 to
  30. **No address had to be corrected.**
- **It fits because the firmware only enters it by the jump table it starts with.**
  The Italian and NC200 tables have the same entries in the same order. The RAM the
  checker shares with the firmware is at the same addresses in both too.
- **It gives the NC100's answers.** On about 100 right and wrong words it stopped at
  the same 47 as the NC100, with the same suggestions in the same order.
- **The user dictionary works**: a word can be stored, shown and removed.
- **What is around it is still Italian**: the checker's messages and letters (T, R, I,
  E for Lookup, Store, Ignore, Edit) are in page 5 or 6, and wait for phase 4.
- The overlay takes 2 to 4 ms on the development PC, in Node. It has not been timed in a browser.

So the piece most likely to stop the plan is done, and **it is worth going on**. The
largest risks left are the menu letters (12) and the spreadsheet (15, 17).

## Result of phase 3

- **Two more copies from the NC200, and still no third ROM.** Its keyboard table is
  in the same order as the NC150's, although the keys are wired differently. It has
  what is wanted for every key but F and Menu, and for those the Italian table
  already has it.
- **Every key types what the NC100's does**: alone, with either Shift, Symbol, Symbol
  and Shift, and with Caps Lock. With Control the commands are the same too. In the
  ROM, all 64 keys have the NC100's codes for everything but Function.
- **The Function commands are the NC150's own.** Each was tried in a document and at
  the main menu, and does what it does on the Italian ROM. Function+1 is the English
  checker.
- **Control+Shift+C does more than on the NC100**: it asks for the character to draw
  lines with. That is the newer firmware, not the keyboard.
- **For phase 4**: Symbol+D types "1 Gennaio 1990" where the NC100 types "01 January
  1990", so the day needs its leading zero as well as the month its name.
- **For phase 7**: zx84 still turns a PC's keys into Italian ones on this machine. It
  needs the UK map with the English choice.

## Result of phases 4 to 7

- **Two ROMs are enough.** The NC200 has all the text wanted. Where it speaks of its
  disk or calls itself a Notebook, the words are ours.
- **Every screen in the test scripts reads as the NC100's does**, but for what the newer
  firmware does its own way: no leading zero in a date, "Print P to print" in the
  calendar, the Lapcat transfers, and one line more on each page of some lists.
- **Every letter shown in a menu works** (12). Most are compared one at a time, but the
  question before a document is cleared loads both of its letters at once.
- **The settings pages needed more than their strings.** Each is a list that ends in an
  empty string, so a list that got shorter needs a new end.
- **The sums are the NC200's to the last digit** (17): 24 formulas, and all seven
  demonstration sheets. A sheet can be saved and opened again.
- **The games' text is pictures** (14), so the list holds the dots that change.
- **It found a fault in zx84**, not in the firmware: the serial port's "ready to send"
  interrupt was lost, which froze the terminal on the NC100 and NC150. It is fixed.
- **Text still Italian**: a search of every page found only strings nothing uses.

- **Y and N answer every question tried**: clearing and deleting a document, and
  formatting a card.

Not tried: printing on paper, a file transfer (zx84 connects nothing to either port),
an alarm going off, and the self-test.

## The pieces

| # | Piece | In the Italian ROM | Donor | How | Risk |
| --- | --- | --- | --- | --- | --- |
| 1 | Dictionary | Pages 26–30 | NC200, pages 26–30 | Copy whole | **Done** |
| 2 | Checker | Pages 8 and 9 | NC200, pages 8 and 9 | Copy the whole program | **Done** |
| 3 | Keyboard table | Page 0, 169Fh | NC200, page 0, 17ACh | Copy all keys but F and Menu | **Done** |
| 4 | System messages, dates and prompts | Page 0 | NC100 | String by string | Medium: about 1.4K free |
| 5 | Main menu and program menus | Page 1 | NC100; the spreadsheet's entry from the NC200 | String by string, positions checked by eye | Medium: boxes are laid out by position. 11K free |
| 6 | Address book | Page 3 | NC100 | String by string | Low: 8K free |
| 7 | Diary and calendar | Page 4 | NC100 | String by string | Medium: day and month columns line up. 1.3K free |
| 8 | Word processor, document list and checker messages | Pages 5 and 6 | NC100, and the NC200 where it has no match | String by string | **High**: the most text, and half of page 5's strings have no plain address |
| 9 | Mail merge and its error messages | Page 7 | NC200, page 7 | String by string | Low: 6K free |
| 10 | Memory card messages | Page 10 | NC200, page 10 | String by string | Low; drop anything about a disk |
| 11 | Clock, alarms and world time | Page 11 | NC100 page 1, NC200 page 11 | String by string; city table as a block | Medium: 1.1K free. The NC200 lists eight cities, the others six |
| 12 | Command letters inside menus | With each menu, or in code | As the menu | Find where each letter is compared, change both | **High**: a menu could say one letter and answer to another |
| 13 | Serial terminal | Page 13 | NC200, page 13 | String by string | Medium: 256 bytes free. "Ranger Connect" and "RangerDisk3" have no English in the NC200: we write it |
| 14 | Games | Pages 14 and 15 | NC200, pages 15 and 31 | Only the few words on their screens | Medium: the text may be drawn as graphics (not checked) |
| 15 | Spreadsheet text and command letters | Pages 16–23 | NC200, pages 16–23 | String by string | **High**: three of these pages have 0 to 411 bytes free |
| 16 | Spreadsheet help | Pages 24 and 25 | NC200, pages 24 and 25 | Copy whole, with its index | Low: 22,082 bytes against 23,785. "Notebook" appears twice |
| 17 | Number style | Page 17 and the arithmetic code | NC200 | Comma between arguments, where the Italian has a semicolon; the decimal point must change with it | **High**: a mistake gives wrong sums, not wrong words |
| 18 | BBC BASIC | Page 12 | None | Leave alone: it is already English | None |

The clock is left alone too. The Italian firmware goes back to 1 January 1990 at
each switch-on until it is given a date of 1992 or later. The French one does not.
It is odd, but it is genuine.

## Order of work

Each phase ends in something that can be tested, and each can be stopped at.

1. **The overlay itself. Done.** The function above with an empty list, and the English
   choice hidden from the menu. *Done when* the result is identical to the Italian
   ROM, a wrong ROM is refused, and French and Italian are untouched.
2. **Dictionary and checker** (1, 2). **Done.** *Done when* a list of right and wrong English
   words gets the same answers and suggestions as on the NC100, and the user
   dictionary can store and remove a word.
3. **Keyboard** (3). **Done.** *Done when* every key types what the NC100's does, plain, with
   Shift, Symbol and Caps Lock, and the Function commands still work. Function+G,
   +R, +↑ and +Stop must be kept: the NC100 does not have them.
4. **System and word processor. Done** (4 to 12). *Done when* every screen has been seen
   in English, and every letter shown in a menu works.
5. **Spreadsheet. Done** (15, 16, 17). *Done when* the demonstration sheets load, a set of
   sums matches the NC200 to the last digit, and a sheet can be saved and reloaded.
6. **Terminal and games. Done** (13, 14).
7. **zx84 itself. Done.** An English choice for the NC150 in the model menu, its own
   battery memory, the on-screen keyboard, the machine sheet and tests.

## Checking it

- Run every screen headless and read it with the emulator's OCR, beside the same
  screen on the NC100 or NC200.
- Search every page for text that is still Italian, and list what is left.
- Run the existing NC150 tests on the English firmware as a third language: every
  key, snapshots, and a document that survives a reload.
- For each message moved, check that no other code uses its old address.
- Test that no entry writes over another, that every copied address stays inside its
  page, and that each place holds what the list says before it is changed.
- Time the overlay again when the list is complete.

## Risks, worst first

1. **A change breaks something rarely used**, such as printing, a full memory or a
   card error. Moving text only within its own page, and leaving code alone, keeps
   this small. It cannot be ruled out.
2. **Wrong sums after the number style changes.** If it cannot be shown to be right,
   leave the Italian style and say so.
3. **Pages with no room.** English text that does not fit is reworded by us, or moved
   to a page that has space if the code allows it.
4. **It cannot be tried on a real NC150.** The emulator is the only proof.

## Decided (2026-12-29)

- The English ROM is made in the browser, at run time, from the unmodified ROMs. No
  modified ROM is shipped or hosted. All three ROMs are already on the ROM host.

## Chosen while building, and easy to change

- **The on-screen keyboard**: the NC100's UK caps on the NC150's case, with the NC200's
  "Spread" on the white key. There is no photo to draw it from.

## Decided (2026-12-30)

- **English is the NC150's default**, with no flag and no name of its own in the menu. The
  machine sheet says that it is unofficial, and the firmware's own version line says
  "v1.11 (zx84)".
