# EduCRM

An admissions CRM for counselling teams. Student data stays on one PC in the office. Calls, WhatsApp, SMS, email, web chat, video and walk-ins all land on one timeline per student.

Made for TAWG Creatology's problem statement at the NOVA '26 AI Hackathon, IIM Bangalore. [Watch the video](docs/demo-video.mp4), 2 min 41 s.

![A counsellor's day: who to answer next, and one student's timeline across every channel](docs/screens/my-day.jpg)

## Run it

You need [Node.js](https://nodejs.org) 22.18 or newer. There is no database to install and no account to open.

```
npm ci
npm run demo
```

Open the first address it prints. That registers your PC, and then you pick who to be. The office is made up: 429 students and 15 staff. Their stored numbers all start +91 00000 and their emails end in example.com, so nothing can reach a real person. The synthetic data comes from [`src/core/demo/seed.ts`](src/core/demo/seed.ts) and tells the same stories every time. Each start makes a fresh office. To carry on with the last one, use `npm run demo -- --keep`.

## Look around in three minutes

1. **Counsellor, My day.** Open Aditi Sharma. Her nine days with us use all seven channels. Her father's number, which she typed in a chat, shows as `+91 ••••• ••210` and can still be called.
2. **Student's phone**, top right. Write or call as Aditi and watch it arrive on her timeline.
3. **Type a phone number into a reply.** It is not sent, and the manager is told.
4. **New student.** A lead arrives, and its timeline says who got it and why.
5. **Manager, Security, Start the attack.** Fourteen ways in, tried against the running server.
6. **Open it from home.** The same server, on an address where it treats your PC as being on home broadband. Nothing loads, and the manager gets an alert.
7. **http://localhost:4001** is what students see: an enquiry form and a web chat, both real.

## Where to find what the brief asked for

| The brief | In EduCRM |
| --- | --- |
| Only registered office devices on the office network | Three locks before anything opens: network, PC, sign-in. A manager approves each PC under Security |
| Contacts stay masked | Every screen, and every answer behind it. Numbers typed inside messages too |
| Bulk export is blocked | There is no export. Lists give 50 at most, cannot be selected or printed, and copying by hand locks the account |
| Every view is logged | Security, Who saw what. If a view cannot be logged, it is not shown |
| One timeline, one gateway, seven channels | Any student. The Gateway page shows each channel's health |
| Lead capture and allocation | Website form, web chat, walk-in desk, or any first message or call. Shared out by programme, language and room. A lead nobody contacts in 15 minutes moves on |
| Counselling pipeline | Pipeline: seven stages, drag to move, a reason for every student lost |
| Role-based views | Counsellors see their own students, team leads their team, managers the office, its PCs and the log |
| Three-minute video | [docs/demo-video.mp4](docs/demo-video.mp4), with captions |
| One-page security note | [docs/SECURITY.md](docs/SECURITY.md), also as a [PDF](docs/security-note.pdf) |
| Cost per seat | [docs/COST.md](docs/COST.md) and the [spreadsheet](docs/cost-per-seat.xlsx): **₹10.25 a counsellor a month at 50 seats** |

## How it works

![Architecture: seven channels enter through one door into a PC in the office, registered PCs read through four checks, and everything leaves through one door](docs/architecture.png)

- **Two listeners.** Port 4000 is for the office and can read students. Port 4001 faces the internet and can only take things in. No address on 4001 returns a student record.
- **One door in**, [`receive.ts`](src/core/gateway/receive.ts). Every channel is turned into the same shape, checked, matched to a student and saved.
- **One door out**, [`send.ts`](src/core/gateway/send.ts). The only file that can turn a stored contact back into a number. A test fails if any other file tries.
- **Four checks on every request**, [`guard.ts`](src/core/guard.ts): the address of the connection, a signature from a key the PC's browser will not give up, a sign-in tied to that PC, and whose student it is.
- **SQLite, inside Node.** One file, no database server, and a backup is one encrypted file.

`src/core` uses nothing from Node, so the same server code also runs in the tests and in the one-page demo (`npm run build:one-file`).

## What is real, and what is simulated in the demo

| Channel | In the demo | To make it live | Tested against |
| --- | --- | --- | --- |
| Web chat, enquiry form | Real | A public address | Real browsers |
| Video | Real, straight between two browsers | A public address and `ICE_SERVERS` | Two browsers with test cameras |
| Walk-ins | Real | Nothing | Real browsers |
| Email | Stand-in | Your mailbox | A real IMAP and SMTP server |
| WhatsApp | Stand-in for the Cloud API | A WhatsApp Business account | Meta's published formats, signatures included. No live account yet |
| Calls, SMS | Stand-in for Exotel | An Exotel account | Exotel's published formats. No live account yet |

The stand-ins post back the providers' own webhook formats, so the code that handles them is the code that would run live. Check each channel once on a real account before you rely on it.

## Set it up in an office

On the PC that will be the server:

```
npm ci
npm run build
npm run setup
npm start
```

1. **`npm run setup`** asks for the institute, its programmes, the office network and the first manager. It also makes an https certificate for this PC.
2. **Trust the certificate** on every office PC, once. On Windows, as administrator: `certutil -addstore -f Root educrm.crt`. It vouches for this one server and nothing else.
3. **Open the address** that `npm start` prints on the manager's PC. That registers it. Add people under Team.
4. **Everyone else** opens the same address on their own PC and reads the code to the manager, who approves it under Security.
5. **Connect channels** by copying [`.env.example`](.env.example) to `.env`. WhatsApp and SMS templates have to be approved first. Their wording is in [`templates.ts`](src/core/gateway/templates.ts).
6. **Give students a way in.** Put https in front of port 4001 and set `PUBLIC_URL`. With [Caddy](https://caddyserver.com) it takes three lines, and it fetches the certificate itself:

   ```
   connect.your-institute.in {
       reverse_proxy 127.0.0.1:4001
   }
   ```

   Only 4001. The office side refuses anything that arrives through a proxy, so a mistake here does not open it.
7. **Add the chat to your website:** `<script src="https://connect.your-institute.in/widget.js" async></script>`
8. **Start it with the PC.** On Linux use [`deploy/educrm.service`](deploy/educrm.service). On Windows add `npm start` to Task Scheduler, at startup.

Do not run it behind Docker's default network. Docker hides each PC's address, and the office check needs it.

**Backups** are made at 2 am, encrypted, and the last 14 are kept. Set `BACKUP_DIR` to a pen drive. Keep a copy of `data/master.key` somewhere else, because no backup opens without it. To put one back, stop EduCRM and run `npm run restore -- <file>`.

**Locked out?** On the server, `npm run account -- name@institute.in` unlocks an account or sets a new password.

## Tested

- `npm test` runs 94 tests: every way in, every role, every endpoint searched for real numbers, webhooks, retries, allocation, consent and erasure, backups, and the server itself on real ports.
- `npm run load-test -- 500 60` puts 500 counsellors on one server, each working faster than a person does. With 35,009 students and 6.73 lakh timeline events, on an Apple M1 laptop that also ran the test, it answered 6,025 requests in a minute and none failed. Half took under 5 ms and 95% under 13 ms. The server used 29% of one core and 171 MB of memory. An earlier version, on two 2.3 GHz cores, gave 6,020 requests, none failed and 95% under 10 ms.

## Map of the code

| Folder | What is in it |
| --- | --- |
| `src/core` | The checks, the vault, the log, students, allocation, reports |
| `src/core/gateway` | One file per provider, one door in, one door out |
| `src/core/demo` | The made-up office and the stand-in providers |
| `src/server` | What needs a real PC: ports, database file, mailbox, backups, set-up |
| `src/web` | The office screens |
| `src/student` | What students see: enquiry form, chat, video, website widget |
| `tests`, `scripts` | Tests, the load test, the one-page demo |

## Not done yet

- A live run on real WhatsApp and Exotel accounts.
- A second server that takes over if the first one fails. Today you restore last night's backup.
- Attachments. A student's photo or PDF shows as "Sent a document", and the file stays with the provider.
- Hindi screens. Messages in Hindi work, and Hindi numerals are hidden like any others.

Everything this uses is free to use and listed in [docs/THIRD-PARTY.md](docs/THIRD-PARTY.md).
