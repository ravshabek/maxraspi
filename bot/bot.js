import { createServer } from 'node:http';
import { Bot, Keyboard } from '@maxhub/max-bot-api';

const token = process.env.BOT_TOKEN;
if (!token) {
  throw new Error('BOT_TOKEN is not set. Add it to the hosting service environment variables.');
}

const bot = new Bot(token);

const scheduleKeyboard = Keyboard.inlineKeyboard([
  [Keyboard.button.openApp('📅 Открыть расписание', 'se15181557_bot')]
]);

const welcomeText = [
  '🌲 Добро пожаловать в бот расписания СПбГЛТУ!',
  '',
  'Здесь можно быстро посмотреть:',
  '• расписание на сегодня и неделю;',
  '• время и порядок занятий;',
  '• преподавателей и аудитории.',
  '',
  'Нажми кнопку ниже, чтобы открыть расписание.'
].join('\n');

async function sendWelcome(ctx) {
  await ctx.reply(welcomeText, { attachments: [scheduleKeyboard] });
}

bot.on('bot_started', async (ctx) => {
  await sendWelcome(ctx);
});

bot.command('start', async (ctx) => {
  await sendWelcome(ctx);
});

bot.command('help', async (ctx) => {
  await ctx.reply(
    '🌲 Помощь по боту расписания СПбГЛТУ\n\n' +
    '/start — приветствие и кнопка открытия расписания\n' +
    '/help — список команд\n\n' +
    'Чтобы посмотреть занятия, нажми «📅 Открыть расписание».'
  );
});

bot.on('message_created', async (ctx) => {
  const messageText = ctx.message?.body?.text?.trim() ?? '';
  if (!messageText || messageText.startsWith('/')) return;

  await ctx.reply(
    'Я бот расписания СПбГЛТУ 🌲\n' +
    'Пока я умею открывать расписание и подсказывать команды.\n' +
    'Нажми /start или /help.'
  );
});

// Небольшой HTTP endpoint нужен для размещения как Web Service.
const port = Number(process.env.PORT || 3000);
createServer((req, res) => {
  if (req.url === '/health') {
    res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('ok');
    return;
  }
  res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
  res.end('SPbFTU MAX bot is running');
}).listen(port, '0.0.0.0', () => {
  console.log(`Health server listening on port ${port}`);
});

bot.start();
console.log('SPbFTU MAX bot started.');
