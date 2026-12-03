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
const pendingGroupChoice = new Set();

const API_BASE = 'https://maxraspi.onrender.com';
const GROUPS_URL = API_BASE + '/api/eios/groups';
const SCHEDULE_URL = id => API_BASE + '/api/eios/schedule?group=' + encodeURIComponent(id);
const APP_URL = 'https://ravshabek.github.io/maxraspi/';

const scheduleKeyboard = Keyboard.inlineKeyboard([
  [Keyboard.button.openApp('📅 Открыть расписание', 'se15181557_bot')]
]);

const normaliseGroupName = value => String(value ?? '')
  .trim()
  .replaceAll('ё', 'е')
  .replaceAll('Ё', 'Е')
  .replace(/\s+/g, '')
  .toLocaleUpperCase('ru-RU');

let groupsCache = null;
let groupsCacheAt = 0;

async function getGroups(force = false) {
  if (!force && groupsCache && Date.now() - groupsCacheAt < 5 * 60_000) return groupsCache;
  const response = await fetch(GROUPS_URL, { signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error('Could not load groups list: HTTP ' + response.status);
  const payload = await response.json();
  const data = Array.isArray(payload) ? payload : payload.groups;
  if (!Array.isArray(data)) throw new Error('Invalid groups API response');
  groupsCache = data.filter(item => /^\d+$/.test(String(item.id)) && item.name);
  groupsCacheAt = Date.now();
  return groupsCache;
}

async function findGroup(input) {
  const groups = await getGroups();
  const key = normaliseGroupName(input);
  return groups.find(group => normaliseGroupName(group.name) === key) ?? null;
}

async function initDatabase() {
  if (!db) {
    console.warn('DATABASE_URL is not set. Subscriptions are temporary and will be lost on restart.');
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

async function saveGroup(chatId, group) {
  const id = String(chatId);
  if (db) {
    await db.query(
      `INSERT INTO subscriptions (chat_id, group_id, enabled)
       VALUES ($1, $2, FALSE)
       ON CONFLICT (chat_id) DO UPDATE
       SET group_id = EXCLUDED.group_id, enabled = FALSE`,
      [id, String(group.id)]
    );
    return;
  }
  const old = memorySubscriptions.get(id);
  memorySubscriptions.set(id, { chat_id: id, group_id: String(group.id), enabled: false });
}

async function setNotifications(chatId, enabled) {
  const id = String(chatId);
  if (db) {
    await db.query('UPDATE subscriptions SET enabled = $2 WHERE chat_id = $1', [id, enabled]);
    return;
  }
  const sub = memorySubscriptions.get(id);
  if (sub) sub.enabled = enabled;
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
  return [...memorySubscriptions.values()].filter(sub => sub.enabled);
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
  await ctx.reply(
    '🌲 Добро пожаловать в бот расписания СПбГЛТУ!\n\n' +
    'Выбери свою группу командой /group, затем включи напоминания через /notify_on.\n\n' +
    'Напоминания приходят за 10 минут до пары.\n' +
    'Команды: /group, /notify_on, /notify_off, /status, /help',
    { attachments: [scheduleKeyboard] }
  );
}

bot.on('bot_started', sendWelcome);
bot.command('start', sendWelcome);

bot.command('help', async ctx => {
  await ctx.reply(
    '🌲 Помощь по боту\n\n' +
    '/group — выбрать или изменить свою группу\n' +
    '/notify_on — включить напоминания за 10 минут\n' +
    '/notify_off — отключить напоминания\n' +
    '/status — посмотреть группу и настройки\n' +
    '/help — показать эту справку\n\n' +
    'Чтобы выбрать группу, отправь /group, а затем точное название, например ЛПб-ИСиТ-26-1.'
  );
});

bot.command('group', async ctx => {
  const text = ctx.message?.body?.text?.trim() ?? '';
  const requestedName = text.replace(/^\/group(?:@\w+)?\s*/i, '').trim();
  if (requestedName) {
    const group = await findGroup(requestedName);
    if (!group) {
      await ctx.reply('Не нашёл такую группу. Проверь написание или отправь /group, чтобы выбрать её отдельным сообщением.');
      return;
    }
    await saveGroup(ctx.chatId, group);
    pendingGroupChoice.delete(String(ctx.chatId));
    await ctx.reply(
      '✅ Группа сохранена: ' + group.name + '\n' +
      'Теперь включи напоминания командой /notify_on. Изменить группу можно через /group.'
    );
    return;
  }
  pendingGroupChoice.add(String(ctx.chatId));
  await ctx.reply(
    '🎓 Напиши название своей группы следующим сообщением.\n' +
    'Например: ЛПб-ИСиТ-26-1\n\n' +
    'Я проверю её по списку групп университета.'
  );
});

bot.command('notify_on', async ctx => {
  const sub = await getSubscription(ctx.chatId);
  if (!sub) {
    await ctx.reply('Сначала выбери группу: отправь /group, затем напиши её название.');
    return;
  }
  await setNotifications(ctx.chatId, true);
  const groups = await getGroups();
  const group = groups.find(item => String(item.id) === String(sub.group_id));
  await ctx.reply('🔔 Напоминания включены!\nГруппа: ' + (group?.name ?? sub.group_id) + '\nБуду писать за 10 минут до начала каждой пары.\nОтключить: /notify_off');
});

bot.command('notify_off', async ctx => {
  await setNotifications(ctx.chatId, false);
  await ctx.reply('🔕 Напоминания отключены. Включить снова: /notify_on');
});

bot.command('status', async ctx => {
  const sub = await getSubscription(ctx.chatId);
  if (!sub) {
    await ctx.reply('Группа ещё не выбрана. Отправь /group.');
    return;
  }
  const groups = await getGroups();
  const group = groups.find(item => String(item.id) === String(sub.group_id));
  await ctx.reply(
    '🎓 Группа: ' + (group?.name ?? sub.group_id) + '\n' +
    '🔔 Напоминания: ' + (sub.enabled ? 'включены' : 'выключены')
  );
});

bot.on('message_created', async ctx => {
  const messageText = ctx.message?.body?.text?.trim() ?? '';
  if (!messageText || messageText.startsWith('/')) return;
  const chatId = String(ctx.chatId);
  if (pendingGroupChoice.has(chatId)) {
    const group = await findGroup(messageText);
    if (!group) {
      await ctx.reply('Не нашёл группу «' + messageText + '». Попробуй ещё раз или отправь /help.');
      return;
    }
    await saveGroup(ctx.chatId, group);
    pendingGroupChoice.delete(chatId);
    await ctx.reply(
      '✅ Отлично! Твоя группа: ' + group.name + '\n' +
      'Теперь отправь /notify_on, чтобы получать напоминания за 10 минут до пары.'
    );
    return;
  }
  await ctx.reply('Я бот расписания СПбГЛТУ 🌲\nИспользуй /help, чтобы увидеть команды.');
});

function moscowParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Moscow',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  }).formatToParts(date);
  return Object.fromEntries(parts.filter(part => part.type !== 'literal').map(part => [part.type, part.value]));
}

function weekParity(year, month, day) {
  const current = new Date(Date.UTC(year, month - 1, day, 12));
  const weekday = (current.getUTCDay() + 6) % 7;
  current.setUTCDate(current.getUTCDate() - weekday);
  const anchor = new Date(Date.UTC(2026, 7, 31, 12));
  const weeks = Math.round((current - anchor) / 604800000);
  return Math.abs(weeks) % 2 === 0 ? 'нечёт' : 'чёт';
}

const scheduleCache = new Map();
async function getSchedule(groupId) {
  const cached = scheduleCache.get(String(groupId));
  if (cached && Date.now() - cached.at < 60_000) return cached.data;
  const response = await fetch(SCHEDULE_URL(groupId), { signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error('Schedule ' + groupId + ' fetch failed: HTTP ' + response.status);
  const data = await response.json();
  scheduleCache.set(String(groupId), { at: Date.now(), data });
  return data;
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

  const schedules = new Map();
  for (const sub of subscriptions) {
    const groupId = String(sub.group_id);
    if (!schedules.has(groupId)) {
      try { schedules.set(groupId, await getSchedule(groupId)); }
      catch (error) {
        console.error('Could not load schedule for group', groupId, error);
        schedules.set(groupId, null);
      }
    }
    const schedule = schedules.get(groupId);
    if (!schedule) continue;

    const lessons = schedule.lessons?.[dayNumber] ?? [];
    for (const lesson of lessons) {
      if (!lesson.name || lesson.name === 'Загрузка…' || !lesson.start) continue;
      if (lesson.week !== '*' && lesson.week !== parity) continue;
      const [hour, minute] = lesson.start.split(':').map(Number);
      const startMinute = hour * 60 + minute;
      if (minuteOfDay !== startMinute - 10) continue;

      const reminderKey = `${year}-${String(month).padStart(2,'0')}-${String(day).padStart(2,'0')}:${groupId}:${lesson.pair}:${lesson.start}:${lesson.name}`;
      if (!await claimReminder(sub.chat_id, reminderKey)) continue;
      const message = [
        '🔔 Через 10 минут начинается пара!',
        '',
        '📚 ' + lesson.name,
        '🕒 ' + lesson.start + '–' + lesson.end,
        '📍 ' + (lesson.room || 'Аудитория не указана'),
        lesson.teacher ? '👨‍🏫 ' + lesson.teacher : '',
        '',
        '🎓 Группа: ' + (schedule.name || groupId)
      ].filter(Boolean).join('\n');

      try {
        await bot.api.sendMessageToChat(Number(sub.chat_id), message);
      } catch (error) {
        await releaseReminder(sub.chat_id, reminderKey);
        console.error('Reminder send failed for chat', sub.chat_id, error);
      }
    }
  }
}

bot.catch((error, ctx) => {
  console.error('MAX update handler failed:', ctx.update?.update_type, error);
});

let reminderCheckRunning = false;
setInterval(async () => {
  if (reminderCheckRunning) return;
  reminderCheckRunning = true;
  try { await checkReminders(); }
  catch (error) { console.error('Reminder check failed:', error); }
  finally { reminderCheckRunning = false; }
}, 30_000);


function decodeEiosText(value) {
  return String(value ?? '')
    .replace(/<br\s*\/?\s*>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([\da-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/\s+/g, ' ')
    .trim();
}

function parseEiosSchedule(html, groupId, groupName = String(groupId)) {
  const dayNumbers = new Map([
    ['Понедельник', '1'], ['Вторник', '2'], ['Среда', '3'],
    ['Четверг', '4'], ['Пятница', '5'], ['Суббота', '6'], ['Воскресенье', '7']
  ]);
  const lessons = Object.fromEntries([...dayNumbers.values()].map(day => [day, []]));
  let currentDay = null;
  let currentPeriod = null;

  for (const match of html.matchAll(/<tr\b([^>]*)>([\s\S]*?)<\/tr>/gi)) {
    const rowAttrs = match[1];
    const rowHtml = match[2];
    if (/dxgvGroupRow/i.test(rowAttrs)) {
      const groupText = decodeEiosText(rowHtml);
      currentDay = [...dayNumbers].find(([name]) => groupText.includes(name))?.[1] ?? null;
      currentPeriod = null;
      continue;
    }
    if (!/dxgvDataRow/i.test(rowAttrs) || !currentDay) continue;

    const cells = [...rowHtml.matchAll(/<td\b([^>]*)>([\s\S]*?)<\/td>/gi)]
      .filter(cell => !/dxgvIndentCell/i.test(cell[1]))
      .map(cell => decodeEiosText(cell[2]));
    if (cells.length < 3) continue;

    const timeMatch = cells[0].match(/(\d+)\s*пара\s*(\d{1,2}:\d{2})\s*(\d{1,2}:\d{2})/i);
    let subject, teacherCell, weekCell;
    if (timeMatch) {
      currentPeriod = { pair: Number(timeMatch[1]), start: timeMatch[2], end: timeMatch[3] };
      subject = cells[1] ?? '';
      teacherCell = cells[2] ?? '';
      weekCell = cells[3] ?? '*';
    } else {
      if (!currentPeriod) continue;
      subject = cells[0] ?? '';
      teacherCell = cells[1] ?? '';
      weekCell = cells[2] ?? '*';
    }
    if (!subject) continue;

    const roomMatch = teacherCell.match(/(?:ауд\.?|аудитория\s*)(.+)$/i);
    const room = roomMatch ? roomMatch[1].trim() : '';
    const teacher = roomMatch
      ? teacherCell.slice(0, roomMatch.index).replace(/[;,\s]+$/, '').trim()
      : teacherCell.trim();
    const weekText = weekCell.trim().toLocaleLowerCase('ru-RU');
    const week = weekText.includes('нечёт') || weekText.includes('нечет')
      ? 'нечёт'
      : weekText.includes('чёт') || weekText.includes('чет')
        ? 'чёт'
        : '*';

    lessons[currentDay].push({
      pair: currentPeriod.pair,
      start: currentPeriod.start,
      end: currentPeriod.end,
      name: subject,
      teacher,
      room,
      week
    });
  }

  return {
    name: String(groupName || groupId),
    groupId: String(groupId),
    source: 'eios.spbftu.ru',
    lessons,
    updatedAt: new Date().toISOString()
  };
}


function parseEiosGroups(html) {
  const groups = new Map();
  for (const match of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const hrefMatch = match[1].match(/\bhref\s*=\s*["']([^"']+)["']/i);
    if (!hrefMatch) continue;
    const href = hrefMatch[1].replace(/&amp;/gi, '&');
    const idMatch = href.match(/[?&]group=(\d+)/i);
    if (!idMatch) continue;
    let name = decodeEiosText(match[2]);
    if (!name) {
      const rowStart = html.lastIndexOf('<tr', match.index);
      const rowEnd = html.indexOf('</tr>', match.index);
      if (rowStart >= 0 && rowEnd > match.index) name = decodeEiosText(html.slice(rowStart, rowEnd));
    }
    name = name.replace(/\s+(?:Image:.*)?$/i, '').trim();
    if (name && !groups.has(idMatch[1])) groups.set(idMatch[1], { id: idMatch[1], name });
  }
  const pageText = decodeEiosText(html);
  const pager = pageText.match(/Страница\s*(\d+)\s*из\s*(\d+)\s*\(Всего элементов:\s*(\d+)\)/i);
  return {
    groups: [...groups.values()],
    page: pager ? Number(pager[1]) : 1,
    totalPages: pager ? Number(pager[2]) : null,
    totalItems: pager ? Number(pager[3]) : groups.size
  };
}

const port = Number(process.env.PORT || 3000);
createServer((req, res) => {
  // Public read-only API is consumed by the GitHub Pages mini-app.
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }
  const requestUrl = new URL(req.url || '/', 'http://localhost');

  if (requestUrl.pathname === '/health') {
    res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('ok');
    return;
  }

  if (requestUrl.pathname === '/api/debug/pager') {
    (async () => {
      const url = 'https://eios.spbftu.ru/Rasp/Default.aspx';
      const first = await fetch(url, {
        headers: { 'user-agent': 'Mozilla/5.0 (compatible; SPbFTUScheduleBot/1.0)', 'accept': 'text/html,application/xhtml+xml' },
        signal: AbortSignal.timeout(20000)
      });
      if (!first.ok) throw new Error('Initial EIOS HTTP ' + first.status);
      const html = await first.text();
      const decodeAttr = value => value
        .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
      const pagerElements = [...html.matchAll(/<[^>]*(?:PN1|PBN|GVPagerOnClick)[^>]*>/gi)]
        .slice(0, 30).map(match => match[0].slice(0, 1200));
      const pagerFunctionSnippets = [...html.matchAll(/.{0,300}(?:GVPagerOnClick|function\s+GVPagerOnClick).{0,900}/gis)]
        .slice(0, 10).map(match => match[0].slice(0, 1400));
      const scriptTags = [...html.matchAll(/<script\b[^>]*>/gi)].slice(0, 80).map(match => match[0]);
      const scriptSources = [...html.matchAll(/<script\b[^>]*?src\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))[^>]*>/gi)]
        .map(match => decodeAttr(match[1] || match[2] || match[3]));
      const gridInitIndex = html.indexOf("ASPx.createControl(ASPxClientGridView,'ctl00_MainContent_ASPxPageControl1_grGroup'");
      const gridInitSnippet = gridInitIndex >= 0 ? html.slice(gridInitIndex, gridInitIndex + 7000) : null;
      const scriptAssets = [];
      for (const source of scriptSources) {
        const assetUrl = new URL(source, url).toString();
        try {
          const asset = await fetch(assetUrl, {
            headers: { 'user-agent': 'Mozilla/5.0 (compatible; SPbFTUScheduleBot/1.0)', 'referer': url },
            signal: AbortSignal.timeout(12000)
          });
          const js = await asset.text();
          const snippets = [...js.matchAll(/.{0,240}(?:GVPagerOnClick|PAGERONCLICK|GotoPage|PerformCallback).{0,500}/gis)]
            .slice(0, 12).map(match => match[0].slice(0, 900));
          const callbackProtocolSnippets = [...js.matchAll(/gridCallBack\s*:\s*function|CreateCallback\s*:\s*function|CreateCallbackInternal\s*:\s*function|SerializeCallbackArgs\s*:\s*function|FormatCallbackState\s*:\s*function|GetSerializedCallbackInfoByID\s*:\s*function|GetGridCallbackState\s*:\s*function|GetEditorValues\s*:\s*function|GetSelectionState\s*:\s*function|GetKeyValues\s*:\s*function|GetFocusedRowState\s*:\s*function|GetToolbarState\s*:\s*function|WebForm_DoCallback\s*=/gi)]
            .slice(0, 40).map(match => js.slice(Math.max(0, match.index - 300), match.index + 2200));
          if (snippets.length || callbackProtocolSnippets.length) {
            scriptAssets.push({ source, status: asset.status, bytes: Buffer.byteLength(js), snippets, callbackProtocolSnippets });
          }
        } catch (error) {
          scriptAssets.push({ source, error: String(error?.message || error) });
        }
      }
      const hidden = {};
      for (const match of html.matchAll(/<input\b(?=[^>]*type=["']hidden["'])[^>]*>/gi)) {
        const tag = match[0];
        const name = (tag.match(/\bname=["']([^"']+)["']/i) || [])[1];
        const value = (tag.match(/\bvalue=["']([\s\S]*?)["']/i) || [])[1] ?? '';
        if (name) hidden[name] = value;
      }
      const cookies = typeof first.headers.getSetCookie === 'function'
        ? first.headers.getSetCookie().map(value => value.split(';')[0]).join('; ')
        : (first.headers.get('set-cookie') || '').split(/, (?=[^;,]+=)/).map(value => value.split(';')[0]).join('; ');
      const callbackId = 'ctl00$MainContent$ASPxPageControl1$grGroup';
      const clientId = 'ctl00_MainContent_ASPxPageControl1_grGroup';
      const candidates = [
        clientId + '|PAGERONCLICK|PN1',
        'GB|' + clientId + '|PAGERONCLICK|PN1',
        callbackId + '|PAGERONCLICK|PN1',
        'PAGERONCLICK|PN1',
        'GB|PAGERONCLICK|PN1',
        'PN1|PAGERONCLICK'
      ];
      const attempts = [];
      for (const callbackParam of candidates) {
        const body = new URLSearchParams({
          ...hidden,
          '__CALLBACKID': callbackId,
          '__CALLBACKPARAM': callbackParam
        });
        const response = await fetch(url, {
          method: 'POST',
          headers: {
            'user-agent': 'Mozilla/5.0 (compatible; SPbFTUScheduleBot/1.0)',
            'accept': '*/*',
            'content-type': 'application/x-www-form-urlencoded; charset=UTF-8',
            'origin': 'https://eios.spbftu.ru',
            'referer': url,
            ...(cookies ? { cookie: cookies } : {})
          },
          body: body.toString(),
          signal: AbortSignal.timeout(20000)
        });
        const responseText = await response.text();
        const parsed = parseEiosGroups(responseText);
        const errorMatch = responseText.match(/'error'\s*:\s*\{\s*'message'\s*:\s*'((?:\.|[^'])*)'/);
        const pagerMatch = responseText.match(/Страница\s*(\d+)\s*из\s*(\d+)/i);
        attempts.push({
          callbackParam,
          status: response.status,
          contentType: response.headers.get('content-type'),
          bytes: Buffer.byteLength(responseText),
          groupCount: parsed.groups.length,
          firstGroups: parsed.groups.slice(0, 3),
          error: errorMatch ? errorMatch[1] : null,
          responseStart: responseText.slice(0, 220),
          pagerText: pagerMatch ? pagerMatch[0] : null
        });
        if (parsed.groups.length > 50 || (pagerMatch && pagerMatch[1] !== '1')) break;
      }
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({
        initialStatus: first.status,
        initialBytes: Buffer.byteLength(html),
        hiddenNames: Object.keys(hidden),
        cookiePresent: Boolean(cookies),
        pagerElements,
        pagerFunctionSnippets,
        scriptTags,
        scriptSources,
        gridInitSnippet,
        scriptAssets,
        attempts,
        note: 'Testing DevExpress callback argument formats; no production catalogue behavior changed.'
      }, null, 2));
    })().catch(error => {
      res.writeHead(502, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: String(error?.message || error) }));
    });
    return;
  }

  if (requestUrl.pathname === '/api/eios/groups') {
    (async () => {
      const upstream = await fetch('https://eios.spbftu.ru/Rasp/Default.aspx', {
        headers: {
          'user-agent': 'Mozilla/5.0 (compatible; SPbFTUScheduleBot/1.0)',
          'accept': 'text/html,application/xhtml+xml'
        },
        signal: AbortSignal.timeout(20000)
      });
      if (!upstream.ok) throw new Error('EIOS HTTP ' + upstream.status);
      const html = await upstream.text();
      const result = parseEiosGroups(html);
      const groups = result.groups.slice(0, 50);
      const ownGroup = groups.find(group => String(group.id) === '19244');
      if (ownGroup) ownGroup.name = 'ЛПб-ИСиТ-26-1';
      else groups.push({ id: '19244', name: 'ЛПб-ИСиТ-26-1' });
      res.writeHead(groups.length ? 200 : 502, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'public, max-age=300'
      });
      res.end(JSON.stringify({
        source: 'eios.spbftu.ru/Rasp/Default.aspx',
        groups,
        page: 1,
        totalPages: 1,
        totalItems: groups.length,
        sourceTotalItems: result.totalItems,
        includedExtraGroup: true
      }, null, 2));
    })().catch(error => {
      res.writeHead(502, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: String(error?.message || error) }));
    });
    return;
  }

  if (requestUrl.pathname === '/api/eios/schedule') {
    const groupId = requestUrl.searchParams.get('group') || '';
    if (!/^\d+$/.test(groupId)) {
      res.writeHead(400, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Укажи числовой ID группы в параметре group.' }));
      return;
    }
    (async () => {
      const upstream = await fetch('https://eios.spbftu.ru/Rasp/Rasp.aspx?group=' + encodeURIComponent(groupId) + '&sem=1', {
        headers: {
          'user-agent': 'Mozilla/5.0 (compatible; SPbFTUScheduleBot/1.0)',
          'accept': 'text/html,application/xhtml+xml'
        },
        signal: AbortSignal.timeout(20000)
      });
      if (!upstream.ok) throw new Error('EIOS HTTP ' + upstream.status);
      const html = await upstream.text();
      const knownGroups = await (async () => {
        const catalogueResponse = await fetch('https://eios.spbftu.ru/Rasp/Default.aspx', {
          headers: { 'user-agent': 'Mozilla/5.0 (compatible; SPbFTUScheduleBot/1.0)' },
          signal: AbortSignal.timeout(15000)
        });
        if (!catalogueResponse.ok) return [];
        return parseEiosGroups(await catalogueResponse.text()).groups;
      })();
      const groupName = groupId === '19244' ? 'ЛПб-ИСиТ-26-1' : (knownGroups.find(group => group.id === groupId)?.name || groupId);
      const schedule = parseEiosSchedule(html, groupId, groupName);
      const count = Object.values(schedule.lessons).reduce((sum, day) => sum + day.length, 0);
      res.writeHead(count ? 200 : 422, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ...schedule, lessonCount: count }, null, 2));
    })().catch(error => {
      res.writeHead(502, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: String(error?.message || error) }));
    });
    return;
  }

  // Temporary, allowlisted upstream diagnostic used to build the EIOS parser.
  if (requestUrl.pathname === '/api/debug/upstream') {
    const debugTarget = requestUrl.searchParams.get('target');
    const target = debugTarget === 'schedule'
      ? 'https://eios.spbftu.ru/Rasp/Rasp.aspx?group=19244&sem=1'
      : 'https://eios.spbftu.ru/Rasp/Default.aspx';
    (async () => {
      const upstream = await fetch(target, {
        headers: {
          'user-agent': 'Mozilla/5.0 (compatible; SPbFTUScheduleBot/1.0)',
          'accept': 'text/html,application/xhtml+xml'
        },
        signal: AbortSignal.timeout(20000)
      });
      const html = await upstream.text();
      const tags = (pattern, limit = 20) => [...html.matchAll(pattern)].slice(0, limit).map(match => match[0]);
      const attrs = tag => Object.fromEntries([...tag.matchAll(/([\w:-]+)\s*=\s*["']([^"']*)["']/g)].map(match => [match[1].toLowerCase(), match[2]]));
      const formTags = tags(/<form\b[^>]*>/gi, 10).map(attrs);
      const scriptSources = tags(/<script\b[^>]*src=["'][^"']+["'][^>]*>/gi, 30).map(tag => attrs(tag).src);
      const hiddenInputs = tags(/<input\b(?=[^>]*type=["']hidden["'])[^>]*>/gi, 40).map(tag => {
        const a = attrs(tag);
        return { id: a.id || null, name: a.name || null };
      });
      const selects = tags(/<select\b[^>]*>/gi, 30).map(attrs);
      const tables = tags(/<table\b[^>]*>/gi, 20).map(attrs);
      const links = tags(/<a\b[^>]*href=["'][^"']*(?:Rasp|group|Page\$|__doPostBack)[^"']*["'][^>]*>/gi, 30).map(tag => ({
        ...attrs(tag),
        text: tag.replace(/<[^>]*>/g, '').trim()
      }));
      const postbacks = [...html.matchAll(/__doPostBack\s*\([^)]{0,250}\)/g)].slice(0, 20).map(match => match[0]);
      const gridMatch = html.match(/<table\b(?=[^>]*id=["']ctl00_MainContent_ASPxGridView1_DXMainTable["'])[^>]*>[\s\S]*?<\/table>/i);
      const decodeText = value => value
        .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/&quot;/gi, '"')
        .replace(/&#39;/g, "'")
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
        .replace(/\s+/g, ' ')
        .trim();
      const gridRowTags = [...html.matchAll(/<tr\b([^>]*)>([\s\S]*?)<\/tr>/gi)]
        .filter(row => /ASPxGridView1|dxgvDataRow|dxgvDetailRow|dxgvGroupRow|dxgvEmptyDataRow/i.test(row[1] + ' ' + row[2].slice(0, 500)))
        .slice(0, 100)
        .map(row => ({
          attributes: attrs('<tr ' + row[1] + '>'),
          cells: [...row[2].matchAll(/<(?:td|th)\b([^>]*)>([\s\S]*?)<\/(?:td|th)>/gi)].map(cell => ({
            attributes: attrs('<td ' + cell[1] + '>'),
            text: decodeText(cell[2])
          })),
          html: row[0].slice(0, 1800)
        }));
      const gridMarkers = [...html.matchAll(/.{0,80}(?:DXDataRow|dxgvDataRow|dxgvDetailRow|dxgvEmptyDataRow|ASPxGridView1_DXDataRow).{0,180}/gi)].slice(0, 60).map(m => decodeText(m[0]));
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({
        status: upstream.status,
        requestedUrl: target,
        finalUrl: upstream.url,
        redirected: upstream.redirected,
        contentType: upstream.headers.get('content-type'),
        title: decodeText((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || ''),
        bytes: Buffer.byteLength(html, 'utf8'),
        gridFound: Boolean(gridMatch),
        gridRowsFound: gridRowTags.length,
        rowClassCounts: Object.fromEntries([...new Set(gridRowTags.map(row => row.attributes.class || '(no class)'))].map(name => [name, gridRowTags.filter(row => (row.attributes.class || '(no class)') === name).length])),
        dataRows: gridRowTags
          .filter(row => /dxgvDataRow/i.test(row.attributes.class || ''))
          .slice(0, 10)
          .map(row => ({
            id: row.attributes.id || null,
            class: row.attributes.class || null,
            cells: row.cells.map(cell => cell.text),
            html: row.html.slice(0, 1400)
          })),
        groupRows: gridRowTags
          .filter(row => /dxgvGroupRow/i.test(row.attributes.class || ''))
          .slice(0, 5)
          .map(row => ({
            id: row.attributes.id || null,
            class: row.attributes.class || null,
            cells: row.cells.map(cell => cell.text).filter(Boolean)
          })),
        markers: gridMarkers.slice(0, 12),
        formTags,
        hiddenInputs,
        links,
        pagerText: (() => {
          const index = html.search(/Страница\s*\d+\s*из\s*\d+/i);
          return index >= 0 ? html.slice(Math.max(0, index - 1800), Math.min(html.length, index + 900)).replace(/\s+/g, ' ') : null;
        })(),
        callbackMarkers: [...html.matchAll(/.{0,100}(?:ASPxClientGridView|DXPager|GotoPage|__CALLBACKID|__CALLBACKPARAM|DXCallback).{0,180}/gi)].slice(0, 25).map(match => decodeText(match[0])),
        note: 'Compact diagnostic. Full HTML is not returned.'
      }, null, 2));
    })().catch(error => {
      res.writeHead(502, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: String(error?.message || error) }));
    });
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
