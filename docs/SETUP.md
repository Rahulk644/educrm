# Set EduCRM up in an office

You need one PC that stays on, with [Node.js](https://nodejs.org) 22.18 or newer. On that PC:

```
npm ci
npm run build
npm run setup
npm start
```

```mermaid
flowchart LR
  A[Set up<br>the server PC] --> B[Trust its certificate<br>on every office PC]
  B --> C[Manager opens it<br>and adds people]
  C --> D[Manager approves<br>each PC]
  D --> E[Connect<br>channels]
  E --> F[Give students<br>a way in]
```

1. **`npm run setup`** asks for the institute, its programmes, the office network and the first manager. It also makes an https certificate for this PC.
2. **Trust the certificate** on every office PC, once. On Windows, as administrator: `certutil -addstore -f Root educrm.crt`. It vouches for this one server and nothing else.
3. **Open the address** that `npm start` prints on the manager's PC. That registers it. Add people under Team.
4. **Everyone else** opens the same address on their own PC and reads the code to the manager, who approves it under Security.
5. **Connect channels** by copying [`.env.example`](../.env.example) to `.env`. WhatsApp and SMS templates have to be approved first. Their wording is in [`templates.ts`](../src/core/gateway/templates.ts).
6. **Give students a way in.** Put https in front of port 4001 and set `PUBLIC_URL`. With [Caddy](https://caddyserver.com) it takes three lines, and it fetches the certificate itself:

   ```
   connect.your-institute.in {
       reverse_proxy 127.0.0.1:4001
   }
   ```

   Only 4001. The office side refuses anything that arrives through a proxy, so a mistake here does not open it.
7. **Add the chat to your website:** `<script src="https://connect.your-institute.in/widget.js" async></script>`
8. **Start it with the PC.** On Linux use [`deploy/educrm.service`](../deploy/educrm.service). On Windows add `npm start` to Task Scheduler, at startup.

Do not run it behind Docker's default network. Docker hides each PC's address, and the office check needs it.

## Backups

They are made at 2 am, encrypted, and the last 14 are kept. Set `BACKUP_DIR` to a pen drive. Keep a copy of `data/master.key` somewhere else, because no backup opens without it.

To put one back, stop EduCRM and run `npm run restore -- <file>`.

## Locked out?

On the server, `npm run account -- name@institute.in` unlocks an account or sets a new password.
