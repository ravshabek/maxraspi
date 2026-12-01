# MAX bot backend

This folder contains the Node.js backend for the SPbFTU schedule bot.

## Requirements

- Node.js 20 or newer
- A bot token from the MAX developer platform

## Run locally

```bash
cd bot
npm install
```

Set the `BOT_TOKEN` environment variable, then run:

```bash
npm start
```

On Windows PowerShell, for a temporary local run:

```powershell
$env:BOT_TOKEN="YOUR_TOKEN"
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

Deploy this folder as a persistent Node.js service. Set the start command to `npm start` and add `BOT_TOKEN` as a secret environment variable in the hosting dashboard. GitHub Pages only hosts the static mini-app; it does not run this bot process.
