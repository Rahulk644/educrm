# Working on EduCRM

You need Node.js 22.18 or newer.

```
npm ci
npm run demo     # a fresh made-up office on your own PC
npm run check    # types
npm test         # 94 tests, about half a minute
```

Run the last two before you send a change. GitHub runs them again on every push to `main` and every pull request.

## Rules that keep student data in

1. **Only [`send.ts`](src/core/gateway/send.ts) opens a stored number.** A test fails if any other file tries.
2. **Every query about students goes through `scope()`** in [`students.ts`](src/core/students.ts). It decides who may see whom.
3. **Log first, show second.** An answer with a student in it goes out through `show()` in [`office.ts`](src/core/office.ts), which writes the log before it replies.
4. **Port 4001 never reads a student.** It only takes things in.
5. **`src/core` uses nothing from Node.** Anything that needs a real PC goes in `src/server`.
6. **Never use a real person's details**, in code, tests or screenshots. [`seed.ts`](src/core/demo/seed.ts) makes everyone up.
7. **Add only packages with a permissive licence,** such as MIT, ISC or Apache-2.0. List each one in [`docs/THIRD-PARTY.md`](docs/THIRD-PARTY.md).

## Where things go

- **A new channel or provider:** one file in `src/core/gateway` that turns its format into the shared one in [`receive.ts`](src/core/gateway/receive.ts), and a stand-in for the demo.
- **A new way someone might break in:** an attack in [`break-in.ts`](src/core/break-in.ts) and a test in [`security.test.ts`](tests/security.test.ts). The number of attacks is also said on the Security page and in the documents.

## The live demo

[educrm-nova.vercel.app](https://educrm-nova.vercel.app) opens on a front page with two choices: the video, and the demo at [`/demo`](https://educrm-nova.vercel.app/demo). The demo is one file, the whole system in a browser tab. To update them:

1. Run `npm run build:one-file`.
2. Copy [`deploy/live-demo`](deploy/live-demo) to a folder outside this repository. Add `dist/educrm-demo.html` as `demo.html`, and the video as `video.mp4`. The video stays out of the repository because of its size.
3. Deploy that folder.

The settings in [`vercel.json`](deploy/live-demo/vercel.json) stop both pages from contacting any other site.

## Found a security problem?

Tell the owner of this repository privately, not in an issue. [The security note](docs/SECURITY.md) says what to include.
