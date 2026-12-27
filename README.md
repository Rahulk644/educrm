<p align="center"><img src="docs/mark.svg" width="72" alt=""></p>
<h1 align="center">EduCRM</h1>
<p align="center"><b>An admissions CRM where nobody can read a student's phone number.</b><br>
Student data stays on one PC in the office. Seven channels land on one timeline per student.</p>

<p align="center">
<a href="https://educrm-nova.vercel.app"><img alt="Open the live demo" src="https://img.shields.io/badge/live_demo-open-2b44c7"></a>
<a href="https://github.com/Rahulk644/educrm/actions/workflows/test.yml"><img alt="Tests" src="https://github.com/Rahulk644/educrm/actions/workflows/test.yml/badge.svg"></a>
<a href="docs/COST.md"><img alt="₹10.25 a seat a month at 50 seats" src="https://img.shields.io/badge/cost-%E2%82%B910.25_a_seat_at_50_seats-0d8750"></a>
<a href="https://nodejs.org"><img alt="Node.js 22.18 or newer" src="https://img.shields.io/badge/node-22.18%2B-565962"></a>
</p>

<p align="center">
<a href="https://educrm-nova.vercel.app"><b>Live demo</b></a> ·
<a href="docs/ARCHITECTURE.md">Architecture</a> ·
<a href="docs/SECURITY.md">Security note</a> ·
<a href="docs/COST.md">Cost per seat</a> ·
<a href="docs/SETUP.md">Set it up in an office</a> ·
<a href="CONTRIBUTING.md">Contributing</a>
</p>

![A counsellor's day: who to answer next, and one student's timeline across every channel](docs/screens/my-day.jpg)

Made for TAWG Creatology's problem statement at the NOVA '26 AI Hackathon, IIM Bangalore.

## Try it

**[Open the live demo](https://educrm-nova.vercel.app).** It is a whole made-up office running in your browser tab. Pick a role and you are in. Nothing you type leaves the page, and reloading starts a fresh office.

If you would rather sign in, press **Sign in with a test login instead**:

| Role | Email | Sees |
| --- | --- | --- |
| Counsellor | `priya.nair@tamarind.example` | Only their own students |
| Team lead | `arjun.mehta@tamarind.example` | One team |
| Manager | `kavita.rao@tamarind.example` | The office, its PCs and the log |

The password for all three is `tamarind-demo-2026`. The logins exist only in the made-up office.

### Look around in three minutes

1. **Counsellor, My day.** Open Aditi Sharma. Her nine days with us use all seven channels. Her father's number, which she typed in a chat, shows as `+91 ••••• ••210` and can still be called.
2. **Student's phone**, top right. Write or call as Aditi and watch it arrive on her timeline.
3. **Type a phone number into a reply.** It is not sent, and the manager is told.
4. **New student.** A lead arrives, and its timeline says who got it and why.
5. **Manager, Security, Start the attack.** Fourteen ways in, tried against the running server.
6. **Open it from home.** The same server, with your PC on home broadband. Nothing loads, and the manager gets an alert.

### Run it on your own PC

You need [Node.js](https://nodejs.org) 22.18 or newer. There is no database to install and no account to open.

```
npm ci
npm run demo
```

Open the first address it prints and register your PC. Students' side, with a real enquiry form and web chat, is at http://localhost:4001. The office has 429 students and 15 staff, all from [`seed.ts`](src/core/demo/seed.ts). Stored numbers start +91 00000 and emails end in example.com, so nothing can reach a real person.

## See it

| | |
| --- | --- |
| ![The pipeline board, with seven stages](docs/screens/pipeline.jpg) **Pipeline.** Seven stages, drag to move, a reason for every student lost. | ![A student's phone beside the counsellor's screen](docs/screens/student-phone.jpg) **Student's phone.** Both sides of the conversation, live. |
| ![The Security page with alerts, registered PCs and the break-in test](docs/screens/security.jpg) **Security.** Alerts, registered PCs, and a button that attacks the server. | ![The page shown outside the office: EduCRM only opens in the office](docs/screens/from-home.jpg) **From home.** Same laptop, same password. Nothing opens. |

## How it works

![Architecture: seven channels enter through one door into a PC in the office, registered PCs read through four checks, and everything leaves through one door](docs/architecture.png)

Every request for a student has to pass four checks. Then it is written down, and only then shown.

```mermaid
flowchart LR
  A([A screen asks<br>for a student]) --> B{Office<br>network?}
  B -- yes --> C{Registered<br>PC?}
  C -- yes --> D{Signed in<br>on it?}
  D -- yes --> E{Their<br>student?}
  E -- yes --> F[Write it<br>in the log]
  F --> G([Show it,<br>numbers hidden])
  B -- no --> X([Refused<br>and logged])
  C -- no --> X
  D -- no --> X
  E -- no --> X
  classDef good fill:#d9f5e3,stroke:#0d8750,color:#181c23
  classDef bad fill:#fde4e2,stroke:#c92a22,color:#181c23
  class G good
  class X bad
```

More diagrams, and where each part lives in the code, are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## What it costs

One small PC serves the whole office for **₹512 a month**, so the price of a seat depends only on how many seats share it.

| Counsellors | A seat each month, in the band's smallest office | In its largest office |
| ---: | ---: | ---: |
| 1 to 10 | ₹512.35 | **₹51.24** |
| 11 to 25 | ₹46.58 | **₹20.49** |
| 26 to 50 | ₹19.71 | **₹10.25** |
| 51 to 100 | ₹10.05 | **₹5.12** |
| 101 to 200 | ₹5.07 | **₹2.56** |
| 201 to 500 | ₹2.55 | **₹1.02** |

Calls and messages are billed by the phone and message companies, whichever CRM you use. The workings are in [docs/COST.md](docs/COST.md) and the [spreadsheet](docs/cost-per-seat.xlsx).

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
| One-page security note | [docs/SECURITY.md](docs/SECURITY.md) |
| Cost per seat | [docs/COST.md](docs/COST.md) and the [spreadsheet](docs/cost-per-seat.xlsx) |

## What is real, and what is simulated in the demo

| Channel | In the demo | To make it live | Tested against |
| --- | --- | --- | --- |
| Web chat, enquiry form | Real | A public address | Real browsers |
| Video | Real, straight between two browsers | A public address and `ICE_SERVERS` | Two browsers with test cameras |
| Walk-ins | Real | Nothing | Real browsers |
| Email | Stand-in | Your mailbox | A real IMAP and SMTP server |
| WhatsApp | Stand-in for the Cloud API | A WhatsApp Business account | Meta's published formats, signatures included. No live account yet |
| Calls, SMS | Stand-in for Exotel | An Exotel account | Exotel's published formats. No live account yet |

This is the demo on your own PC. In the live demo, everything runs inside one browser tab. The stand-ins post back the providers' own webhook formats, so the code that handles them is the code that would run live. Check each channel once on a real account before you rely on it.

## Tested

- **94 tests** (`npm test`): every way in, every role, every endpoint searched for real numbers, webhooks, retries, allocation, consent and erasure, backups, and the server itself on real ports.
- **500 counsellors on one server** (`npm run load-test -- 500 60`), each working faster than a person does, with 35,009 students and 6.73 lakh timeline events:

| Requests in a minute | Failed | Half answered within | 95% answered within | Processor | Memory |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 6,025 | 0 | 5 ms | 13 ms | 29% of one core | 171 MB |

That was on an Apple M1 laptop that also ran the test. An earlier version, on two 2.3 GHz cores, gave 6,020 requests, none failed and 95% within 10 ms.

## Not done yet

- A live run on real WhatsApp and Exotel accounts.
- A second server that takes over if the first one fails. Today you restore last night's backup.
- Attachments. A student's photo or PDF shows as "Sent a document", and the file stays with the provider.
- Hindi screens. Messages in Hindi work, and Hindi numerals are hidden like any others.

## Credits and ownership

Under the terms of the case the code becomes TAWG Creatology's, so [LICENSE](LICENSE) is not an open-source licence. Everything EduCRM uses is free to use and listed in [docs/THIRD-PARTY.md](docs/THIRD-PARTY.md).
