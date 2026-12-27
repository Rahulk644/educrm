# Architecture

One Node.js program on one PC in the office, with one SQLite file. No database server, no cloud.

![Seven channels enter through one door into a PC in the office, registered PCs read through four checks, and everything leaves through one door](architecture.png)

- **Port 4000 is for the office.** It can read students, after four checks.
- **Port 4001 faces the internet.** It can only take things in. No address on it returns a student record.
- **`src/core` uses nothing from Node**, so the same server code also runs in the tests and inside the [live demo](https://educrm-nova.vercel.app/demo)'s browser tab.

## Someone opens a student

The checks are in [`guard.ts`](../src/core/guard.ts). They run in this order on every request for student data.

```mermaid
sequenceDiagram
  autonumber
  participant PC as Office PC
  participant G as Four checks
  participant L as Access log
  participant D as Database
  PC->>G: Open this student (signed, used once)
  G->>G: Office network? Goes by the real connection
  G->>G: Registered PC? Checks the signature
  G->>G: Signed in on this PC?
  G->>D: Is this student theirs?
  D-->>G: Yes, with contacts already masked
  G->>L: Write who, when, which PC, which student
  L-->>G: Written
  G-->>PC: The student, +91 ••••• ••210
  Note over PC,L: If any check fails, nothing is sent and the try is logged. If the log cannot be written, nothing is shown.
```

## A message comes in

Every channel is turned into the same shape and goes through [`receive.ts`](../src/core/gateway/receive.ts), the one door in.

```mermaid
flowchart TD
  W[WhatsApp] & C[Call] & S[SMS] & M[Email] & T[Web chat] & V[Video] & K[Walk-in] --> N[Turned into one shape]
  N --> Q{Seen before?}
  Q -- yes --> Z([Ignored])
  Q -- no --> F{Know this<br>person?}
  F -- yes --> E[Add to their timeline,<br>numbers hidden]
  F -- no --> P[New student]
  P --> E
  E --> X{Is it STOP?}
  X -- yes --> Y([Record closes<br>to everyone but managers])
  X -- no --> A{New student?}
  A -- yes --> B[Share out the lead]
  A -- no --> R([Tell their counsellor])
  B --> R
  classDef good fill:#d9f5e3,stroke:#0d8750,color:#181c23
  classDef bad fill:#fde4e2,stroke:#c92a22,color:#181c23
  class R good
  class Y bad
```

## A new lead finds its counsellor

The rules are in [`allocation.ts`](../src/core/allocation.ts). The reason is written on the student's timeline.

```mermaid
flowchart TD
  A[New lead] --> B{Anyone in,<br>with room?}
  B -- no --> C([Waits, and goes to the<br>first person who is])
  B -- yes --> D{Handles the course and<br>speaks the language?}
  D -- yes --> G[The one with the most room]
  D -- nobody does both --> E{Handles<br>the course?}
  E -- yes --> G
  E -- nobody --> F[Everyone who is in]
  F --> G
  G --> H([Lead given, reason written down])
  H --> I{Contacted in<br>15 minutes?}
  I -- yes --> J([Stays with them])
  I -- "no, up to 3 people" --> A
  classDef good fill:#d9f5e3,stroke:#0d8750,color:#181c23
  class H,J good
```

## Calling a number nobody can see

[`send.ts`](../src/core/gateway/send.ts) is the one door out, and the only file that can turn a stored contact back into a number. A test fails if any other file tries.

```mermaid
sequenceDiagram
  autonumber
  actor P as Counsellor
  participant S as One door out
  participant L as Access log
  participant X as Phone company
  actor F as Student's father
  P->>S: Call the number ending 210
  S->>S: Has this student said STOP?
  S->>L: Contact used, by whom, when
  S->>S: Open the number for this one call
  S->>X: Connect these two phones
  X->>P: Desk phone rings, showing the office number
  X->>F: Phone rings, showing the office number
```

## What is stored

Numbers and emails sit in their own table, encrypted with AES-256-GCM. Message text is encrypted too. Names and stages are not.

```mermaid
erDiagram
  TEAMS ||--o{ USERS : "has"
  USERS ||--o{ SESSIONS : "signs in"
  DEVICES ||--o{ SESSIONS : "on one PC"
  USERS ||--o{ STUDENTS : "looks after"
  STUDENTS ||--o{ CONTACTS : "encrypted"
  STUDENTS ||--o{ EVENTS : "one timeline"
  STUDENTS ||--o{ ACCESS_LOG : "every view"
  STUDENTS {
    text name
    text programme
    text stage
    text consent
  }
  CONTACTS {
    text value "encrypted"
    text masked "what screens get"
    text lookup "to match, not to read"
  }
  EVENTS {
    text channel
    text body "encrypted"
    int at
  }
  ACCESS_LOG {
    text who
    text device
    text action
    text hash "covers the entry before it"
  }
```

**The access log is a chain.** Each entry's hash covers the entry and the hash before it, using a key kept outside the database. Change, remove or reorder one and every later hash stops matching. A seal on the last entry shows if the newest ones were cut off.

## Map of the code

| Folder | What is in it |
| --- | --- |
| [`src/core`](../src/core) | The checks, the vault, the log, students, allocation, reports |
| [`src/core/gateway`](../src/core/gateway) | One file per provider, one door in, one door out |
| [`src/core/demo`](../src/core/demo) | The made-up office and the stand-in providers |
| [`src/server`](../src/server) | What needs a real PC: ports, database file, mailbox, backups, set-up |
| [`src/web`](../src/web) | The office screens |
| [`src/student`](../src/student) | What students see: enquiry form, chat, video, website widget |
| [`src/preview`](../src/preview) | The whole system in one browser tab, for the live demo |
| [`tests`](../tests), [`scripts`](../scripts) | Tests, the load test, the one-page demo |
