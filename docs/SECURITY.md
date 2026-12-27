# Security note

**Student records stay on one PC inside the office. They open only on PCs a manager has approved, on the office network. Nobody ever sees a full phone number or email, not even a manager. There is no export, and every view is written down before it is shown.**

## What stops each leak

| How data leaks today | What EduCRM does |
| --- | --- |
| Logging in from home | The server goes by the address a connection really comes from, not by what it claims. Anything outside the office network, or passed on by a proxy, is refused, and the manager is told. |
| A personal laptop or a shared password | Each approved PC holds a signing key that its browser will not give up. Every request is signed, works once and expires in two minutes. A sign-in copied to another PC does nothing. |
| Copying numbers to a phone | Numbers and emails sit in their own table under AES-256-GCM. Screens, and the answers behind them, only ever get +91 ••••• ••210. Calls and messages go out through the office line. A number typed inside a chat is hidden too, and staff cannot send one. |
| Exporting or copying the list | There is no export, and a list gives 50 at most. Browser spell-check and translation are off, because they can send text to the browser's maker. A counsellor who opens more than 40 students, pages past 300 or looks up more than 30 numbers in ten minutes is locked out until a team lead has asked why. |
| Nobody knowing who looked | Each view is logged with the person, PC, student and time before the data leaves the server. If it cannot be logged, it is not shown. Entries are chained with a key kept outside the database, so an edit, a deletion or a cut-off end shows. |
| Seeing someone else's students | Counsellors see their own, team leads their team, managers the office. The port that faces the internet cannot read a student at all. |

## The DPDP Act, from 13 May 2027

- **Notice and consent.** The first WhatsApp reply says what details are used for and how to stop. Forms need a tick. Students under 18 stay marked until a parent agrees.
- **Stopping.** STOP works at once, even on a screen that is already open. The record closes to everyone but managers and is erased after a year, the minimum that Rule 8 sets for keeping data and logs.
- **Safeguards in Rule 6.** Encryption, masking, access control, logs and encrypted nightly backups are all in place.
- **After a breach.** The log shows which students were opened, by whom and when. The 72-hour report under Rule 7 starts from those facts.

## What it cannot stop

- **A photo of the screen.** Every page carries the viewer's name, PC and time.
- **AnyDesk or TeamViewer on an office PC.** Block them on the office firewall.
- **A student reading out their number** on a call.
- **Someone with administrator access to the server.** Encrypt its disk, lock the room and keep the master key elsewhere. Contacts and messages are encrypted in the database file. Names and stages are not.
- **Meta, Exotel and your mail host** see the messages they carry. Keep those logins with one manager.

## Check it yourself

Under Manager, Security, **Start the attack** tries 14 break-ins on the running server. `npm test` runs 94 tests, and one of them searches the server's answers for real numbers. A screen that refreshes itself within a minute counts as one view in the log.

**Found a way in?** Tell the owner of this repository privately, not in an issue. Say what you did, what you saw and which version you used. Try it on the demo office, never on real students.
