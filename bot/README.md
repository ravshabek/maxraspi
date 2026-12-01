# MAX bot backend

Node.js backend for the SPbFTU schedule bot.

## Render service

- Root Directory: `bot`
- Build Command: `npm install && curl -fsSL https://gu-st.ru/content/lending/russian_trusted_root_ca_pem.crt -o russian_trusted_root_ca.pem`
- Start Command: `npm start`

Environment variables:

- `BOT_TOKEN`: MAX bot token
- `NODE_EXTRA_CA_CERTS`: `./russian_trusted_root_ca.pem`
- `DATABASE_URL`: optional PostgreSQL connection URL for persistent subscriptions

The bot creates its PostgreSQL tables automatically when `DATABASE_URL` is set. Without it, the pilot uses temporary in-memory subscriptions, which are lost on restart or spin-down.

## PostgreSQL persistence

Create a PostgreSQL database and copy its connection URL into the Render web service as `DATABASE_URL`. If the database is on Render in the same region, use its Internal Database URL. Never commit the connection URL or share it in chat.

Note: Render's free PostgreSQL databases expire after 30 days. Choose a database provider and plan with retention appropriate for your project.

## Reminder pilot

The first reminder pilot is configured for group `ЛПб-ИСИТ-26-1` (schedule ID `19244`).

Commands in MAX:

- `/group` — set the pilot group
- `/notify_on` — enable reminders 10 minutes before lessons
- `/notify_off` — disable reminders
- `/status` — inspect subscription state
- `/help` — command list

Subscriptions and sent-reminder keys are stored in PostgreSQL when configured. The scheduler checks every 30 seconds and sends reminders using the MAX Bot API.

The schedule is fetched from the public schedule JSON maintained in the source schedule repository. Week parity follows the schedule site's 31 August 2026 anchor.

## Important hosting limitation

Render Free web services spin down after inactivity and can restart at any time. A sleeping service cannot run its in-process reminder loop reliably. Use an always-on service for dependable real-time reminders; the free service is suitable only for development/testing. Render Free Postgres also expires after 30 days.

## TLS certificate

The Build Command downloads the Russian Trusted Root CA certificate. Node.js uses it through `NODE_EXTRA_CA_CERTS` to validate TLS connections to MAX. Do not disable TLS certificate validation.

## Local run

```bash
npm install
curl -fsSL https://gu-st.ru/content/lending/russian_trusted_root_ca_pem.crt -o russian_trusted_root_ca.pem
```

Set `BOT_TOKEN`, optionally `DATABASE_URL`, and `NODE_EXTRA_CA_CERTS=./russian_trusted_root_ca.pem`, then run `npm start`.

Never put real secrets in source files or commit them to GitHub.
