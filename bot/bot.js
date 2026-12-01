import { Bot, Keyboard } from '@maxhub/max-bot-api';

const token = process.env.BOT_TOKEN;
if (!token) {
  throw new Error('BOT_TOKEN is not set. Add it to the hosting service environment variables.');
}

const bot = new Bot(token);

// Кнопка запуска мини-приложения, зарегистрированного для этого бота.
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

// Автоматическое приветствие при запуске или возобновлении диалога.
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

bot.start();
console.log('SPbFTU MAX bot started.');
