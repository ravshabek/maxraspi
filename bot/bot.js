import { Bot } from '@maxhub/max-bot-api';

const token = process.env.BOT_TOKEN;
if (!token) {
  throw new Error('BOT_TOKEN is not set. Add it to the hosting service environment variables.');
}

const MINI_APP_URL = 'https://ravshabek.github.io/maxraspi/';
const bot = new Bot(token);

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

const keyboard = {
  attachments: [
    {
      type: 'inline_keyboard',
      payload: {
        buttons: [
          [
            {
              type: 'open_app',
              text: '📅 Открыть расписание',
              web_app: 'se15181557_bot'
            }
          ]
        ]
      }
    }
  ]
};

async function sendWelcome(ctx) {
  await ctx.api.sendMessageToChat(ctx.chat.id, welcomeText, keyboard);
}

// Срабатывает, когда пользователь впервые запускает бота
// или возобновляет общение с ним.
bot.on('bot_started', async (ctx) => {
  await sendWelcome(ctx);
});

// Команда /start
bot.command('start', async (ctx) => {
  await sendWelcome(ctx);
});

// Команда /help
bot.command('help', async (ctx) => {
  await ctx.reply(
    '🌲 Помощь по боту расписания СПбГЛТУ\n\n' +
    '/start — приветствие и кнопка открытия расписания\n' +
    '/help — список команд\n\n' +
    'Чтобы посмотреть занятия, нажми «📅 Открыть расписание».'
  );
});

// Ответ на обычные сообщения
bot.on('message_created', async (ctx) => {
  const text = ctx.message?.body?.text?.trim() ?? '';
  if (!text || text.startsWith('/')) return;

  await ctx.reply(
    'Я бот расписания СПбГЛТУ 🌲\n' +
    'Пока я умею открывать расписание и подсказывать команды.\n' +
    'Нажми /start или /help.'
  );
});

bot.start();
console.log('SPbFTU MAX bot started.');
