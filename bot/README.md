# MAX bot backend

This folder contains the Node.js backend for the SPbFTU schedule bot.

## Requirements

- Node.js 20 or newer
- A bot token from the MAX developer platform
- The Russian Trusted Root CA certificate required by MAX Bot API

## Render deployment

Set:

- Root Directory: `bot`
- Build Command: `npm install && curl -fsSL https://gu-st.ru/content/lending/russian_trusted_root_ca_pem.crt -o russian_trusted_root_ca.pem`
- Start Command: `npm start`

Add these Environment Variables in Render:

- `BOT_TOKEN`: your MAX bot token
- `NODE_EXTRA_CA_CERTS`: `./russian_trusted_root_ca.pem`

The certificate is downloaded from the official certificate distribution host during build. Node.js uses it to validate MAX API TLS connections. Do not disable TLS certificate validation.

## Run locally

```bash
cd bot
npm install
```

Download the Russian Trusted Root CA certificate:

```bash
curl -fsSL https://gu-st.ru/content/lending/russian_trusted_root_ca_pem.crt -o russian_trusted_root_ca.pem
```

Set `BOT_TOKEN` and `NODE_EXTRA_CA_CERTS=./russian_trusted_root_ca.pem`, then run:

```bash
npm start
```

On Windows PowerShell, for a temporary local run:

```powershell
$env:BOT_TOKEN="YOUR_TOKEN"
$env:NODE_EXTRA_CA_CERTS="./russian_trusted_root_ca.pem"
npm start
```

Do not put the real token in source files or commit it to GitHub.

## Events and commands

- `bot_started` — sends the welcome message when a user starts or resumes the bot
- `/start` — sends the welcome message
- `/help` — explains the available commands
- ordinary text — explains what the bot can currently do

The welcome message includes an `open_app` button for the MAX mini-app. The mini-app must be registered for this bot in the MAX developer settings.

## Hosting

Deploy this folder as a persistent Node.js service. GitHub Pages only hosts the static mini-app; it does not run this bot process.
