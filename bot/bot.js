import { createServer } from 'node:http';
import { Bot, Keyboard } from '@maxhub/max-bot-api';
import pg from 'pg';

const { Pool } = pg;
const token = process.env.BOT_TOKEN;
if (!token) throw new Error('BOT_TOKEN is not set.');

const bot = new Bot(token);
const db = process.env.DATABASE_URL ? new Pool({ connectionString: process.env.DATABASE_URL }) : null;
const memorySubscriptions = new Map();
const memorySentReminders = new Set();
const TEST_GROUP_ID = '19244';
const TEST_GROUP_NAME = 'ЛПб-ИСИТ-26-1';
const SCHEDULE_URL = `https://raw.githubusercontent.com/DeWut/raspisanie.github.io/main/data/${TEST_GROUP_ID}.json`;
const scheduleKeyboard = Keyboard.inlineKeyboard([
  [Keyboard.button.openApp('📅 Открыть расписание', 'se15181557_bot')]
]);

const welcomeText = [
  '🌲 Добро пожаловать в бот расписания СПбГЛТУ!',
  '',
  'Сейчас доступен тест уведомлений для группы ' + TEST_GROUP_NAME + '.',
  '',
  'Команды:',
  '/group — выбрать тестовую группу',
  '/notify_on — включить напоминания за 10 минут',
  '/notify_off — отключить напоминания',
  '/status — проверить настройки',
  '/help — помощь',
  '',
  'Расписание также доступно в мини-приложении.'
].join('\n');

async function initDatabase() {
  if (!db) {
    console.warn('DATABASE_URL is not set. Using temporary in-memory subscriptions; they will be lost on restart.');
    return;
  }
  await db.query(`
    CREATE TABLE IF NOT EXISTS subscriptions (
      chat_id TEXT PRIMARY KEY,
      group_id TEXT NOT NULL,
      enabled BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await db.query(`
    CREATE TABLE IF NOT EXISTS sent_reminders (
      chat_id TEXT NOT NULL,
      reminder_key TEXT NOT NULL,
      sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (chat_id, reminder_key)
    )
  `);
}

async function setSubscription(chatId, enabled) {
  const id = String(chatId);
  if (db) {
    if (enabled) {
      await db.query(
        `INSERT INTO subscriptions (chat_id, group_id, enabled)
         VALUES ($1, $2, TRUE)
         ON CONFLICT (chat_id) DO UPDATE SET group_id = EXCLUDED.group_id, enabled = TRUE`,
        [id, TEST_GROUP_ID]
      );
    } else {
      await db.query('UPDATE subscriptions SET enabled = FALSE WHERE chat_id = $1', [id]);
    }
    return;
  }
  if (enabled) memorySubscriptions.set(id, { chat_id: id, group_id: TEST_GROUP_ID, enabled: true });
  else if (memorySubscriptions.has(id)) memorySubscriptions.get(id).enabled = false;
}

async function getSubscription(chatId) {
  if (db) {
    const result = await db.query(
      'SELECT group_id, enabled FROM subscriptions WHERE chat_id = $1',
      [String(chatId)]
    );
    return result.rows[0] ?? null;
  }
  return memorySubscriptions.get(String(chatId)) ?? null;
}

async function getEnabledSubscriptions() {
  if (db) {
    const result = await db.query('SELECT chat_id, group_id FROM subscriptions WHERE enabled = TRUE');
    return result.rows;
  }
  return [...memorySubscriptions.values()].filter(s => s.enabled);
}

async function claimReminder(chatId, reminderKey) {
  const id = String(chatId);
  if (db) {
    const result = await db.query(
      'INSERT INTO sent_reminders (chat_id, reminder_key) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING chat_id',
      [id, reminderKey]
    );
    return result.rowCount > 0;
  }
  const key = id + ':' + reminderKey;
  if (memorySentReminders.has(key)) return false;
  memorySentReminders.add(key);
  return true;
}

async function releaseReminder(chatId, reminderKey) {
  const id = String(chatId);
  if (db) {
    await db.query('DELETE FROM sent_reminders WHERE chat_id = $1 AND reminder_key = $2', [id, reminderKey]);
  } else {
    memorySentReminders.delete(id + ':' + reminderKey);
  }
}

async function sendWelcome(ctx) {
  await ctx.reply(welcomeText, { attachments: [scheduleKeyboard] });
}

bot.on('bot_started', sendWelcome);
bot.command('start', sendWelcome);

bot.command('help', async (ctx) => {
  await ctx.reply(
    '🌲 Команды бота:\n' +
    '/group — выбрать тестовую группу ' + TEST_GROUP_NAME + '\n' +
    '/notify_on — включить уведомления за 10 минут до пары\n' +
    '/notify_off — отключить уведомления\n' +
    '/status — состояние подписки'
  );
});

bot.command('group', async (ctx) => {
  await setSubscription(ctx.chat.id, false);
  await ctx.reply(
    'Группа для тестирования установлена: ' + TEST_GROUP_NAME +
    '. Чтобы включить напоминания, отправь /notify_on.'
  );
});

bot.command('notify_on', async (ctx) => {
  await setSubscription(ctx.chat.id, true);
  await ctx.reply(
    '🔔 Напоминания включены!\n' +
    'Группа: ' + TEST_GROUP_NAME + '\n' +
    'Буду писать за 10 минут до начала каждой пары.\n' +
    'Отключить можно командой /notify_off.'
  );
});

bot.command('notify_off', async (ctx) => {
  await setSubscription(ctx.chat.id, false);
  await ctx.reply('🔕 Напоминания отключены. Включить снова: /notify_on');
});

bot.command('status', async (ctx) => {
  const row = await getSubscription(ctx.chat.id);
  if (!row) {
    await ctx.reply('Подписка ещё не настроена. Отправь /group, затем /notify_on.');
    return;
  }
  await ctx.reply(
    'Текущая группа: ' + TEST_GROUP_NAME + '\n' +
    'Напоминания: ' + (row.enabled ? 'включены 🔔' : 'выключены 🔕')
  );
});

bot.on('message_created', async (ctx) => {
  const messageText = ctx.message?.body?.text?.trim() ?? '';
  if (!messageText || messageText.startsWith('/')) return;
  await ctx.reply('Я бот расписания СПбГЛТУ 🌲\nИспользуй /help, чтобы увидеть команды.');
});

function moscowParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Moscow',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  }).formatToParts(date);
  return Object.fromEntries(parts.filter(p => p.type !== 'literal').map(p => [p.type, p.value]));
}

function weekParity(year, month, day) {
  const current = new Date(Date.UTC(year, month - 1, day, 12));
  const weekday = (current.getUTCDay() + 6) % 7;
  current.setUTCDate(current.getUTCDate() - weekday);
  const anchor = new Date(Date.UTC(2026, 7, 31, 12));
  const weeks = Math.round((current - anchor) / 604800000);
  return Math.abs(weeks) % 2 === 0 ? 'нечёт' : 'чёт';
}

async function checkReminders() {
  const local = moscowParts();
  const year = Number(local.year), month = Number(local.month), day = Number(local.day);
  const minuteOfDay = Number(local.hour) * 60 + Number(local.minute);
  const jsDay = new Date(Date.UTC(year, month - 1, day, 12)).getUTCDay();
  const dayNumber = String(jsDay === 0 ? 7 : jsDay);
  const parity = weekParity(year, month, day);
  const subscriptions = await getEnabledSubscriptions();
  if (!subscriptions.length) return;

  const response = await fetch(SCHEDULE_URL, { signal: AbortSignal.timeout(12000) });
  if (!response.ok) throw new Error('Schedule fetch failed: HTTP ' + response.status);
  const schedule = await response.json();
  const lessons = schedule.lessons?.[dayNumber] ?? [];

  for (const lesson of lessons) {
    if (!lesson.name || lesson.name === 'Загрузка…') continue;
    if (lesson.week !== '*' && lesson.week !== parity) continue;
    const [hour, minute] = lesson.start.split(':').map(Number);
    const startMinute = hour * 60 + minute;
    if (minuteOfDay !== startMinute - 10) continue;

    const reminderKey = `${year}-${String(month).padStart(2,'0')}-${String(day).padStart(2,'0')}:${lesson.pair}:${lesson.start}:${lesson.name}`;
    const message = [
      '🔔 Через 10 минут начинается пара!',
      '',
      '📚 ' + lesson.name,
      '🕒 ' + lesson.start + '–' + lesson.end,
      '📍 ' + (lesson.room || 'Аудитория не указана'),
      lesson.teacher ? '👨‍🏫 ' + lesson.teacher : '',
      '',
      'Группа: ' + TEST_GROUP_NAME
    ].filter(Boolean).join('\n');

    for (const sub of subscriptions) {
      if (!await claimReminder(sub.chat_id, reminderKey)) continue;
      try {
        await bot.api.sendMessageToChat(Number(sub.chat_id), message);
      } catch (error) {
        await releaseReminder(sub.chat_id, reminderKey);
        console.error('Reminder send failed for chat', sub.chat_id, error);
      }
    }
  }
}

let reminderCheckRunning = false;
setInterval(async () => {
  if (reminderCheckRunning) return;
  reminderCheckRunning = true;
  try { await checkReminders(); }
  catch (error) { console.error('Reminder check failed:', error); }
  finally { reminderCheckRunning = false; }
}, 30000);

const port = Number(process.env.PORT || 3000);
createServer((req, res) => {
  if (req.url === '/health') {
    res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('ok');
    return;
  }
  res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
  res.end('SPbFTU MAX bot is running');
}).listen(port, '0.0.0.0', async () => {
  try {
    await initDatabase();
    console.log(db ? 'PostgreSQL database ready.' : 'Temporary in-memory mode ready (no DATABASE_URL).');
    console.log('Health server listening on port ' + port);
    bot.start();
    console.log('SPbFTU MAX bot started.');
  } catch (error) {
    console.error('Startup failed:', error);
    process.exit(1);
  }
});
