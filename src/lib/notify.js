const config = require('../config');
const db = require('../db');
const { execFile } = require('child_process');

function telegramApi(method, body) {
  const curl = process.platform === 'win32' ? 'curl.exe' : 'curl';
  const url = `https://api.telegram.org/bot${config.telegram.botToken}/${method}`;
  const args = [
    '--silent',
    '--show-error',
    '--retry', '3',
    '--retry-all-errors',
    '--retry-delay', '1',
    '--connect-timeout', '10',
    '--max-time', '20',
    '--request', 'POST',
    '--header', 'Content-Type: application/json',
    '--data', JSON.stringify(body || {}),
    url,
  ];

  return new Promise((resolve, reject) => {
    execFile(curl, args, { encoding: 'utf8', windowsHide: true }, (error, stdout, stderr) => {
      if (error) {
        reject(new Error(stderr.trim() || error.message));
        return;
      }
      try {
        resolve(JSON.parse(stdout));
      } catch {
        reject(new Error('Telegram returned an invalid response.'));
      }
    });
  });
}

function enabled() {
  return Boolean(config.telegram.botToken && config.telegram.chatId);
}

async function send(text) {
  if (!enabled()) return false;
  const data = await telegramApi('sendMessage', {
    chat_id: config.telegram.chatId,
    text,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
  });
  return data.ok;
}

async function sendToTelegramUsername(username, text) {
  if (!config.telegram.botToken) {
    throw new Error('Telegram bot is not configured.');
  }

  const normalizedUsername = String(username || '').trim().replace(/^@/, '').toLowerCase();
  if (!normalizedUsername) throw new Error('Telegram username is missing.');

  const baseUrl = `https://api.telegram.org/bot${config.telegram.botToken}`;
  let chatId = db
    .prepare('SELECT chat_id FROM telegram_contacts WHERE username = ?')
    .get(normalizedUsername)?.chat_id;

  if (!chatId) {
    await syncTelegramUpdates();
    chatId = db
      .prepare('SELECT chat_id FROM telegram_contacts WHERE username = ?')
      .get(normalizedUsername)?.chat_id;
  }

  if (!chatId) {
    const botName = config.telegram.botUsername || 'EthioExamPrepBot';
    throw new Error(
      `Telegram could not find @${normalizedUsername}. Ask the customer to open @${botName} and press Start, then reset again.`
    );
  }

  let sendData;
  try {
    sendData = await telegramApi('sendMessage', {
      chat_id: chatId,
      text,
      disable_web_page_preview: true,
    });
  } catch (err) {
    throw new Error(err.message || 'The server could not reach Telegram.');
  }
  if (!sendData.ok) {
    throw new Error(sendData.description || 'Telegram could not deliver the message.');
  }
  return { chatId, messageId: sendData.result && sendData.result.message_id };
}

let telegramUpdateOffset = 0;
let telegramPolling = false;
let telegramPollInProgress = false;

function saveTelegramContact(username, chatId) {
  const normalized = String(username || '').trim().replace(/^@/, '').toLowerCase();
  if (!normalized || !chatId) return;
  db.prepare(
    `INSERT INTO telegram_contacts (username, chat_id, updated_at)
     VALUES (?, ?, datetime('now'))
     ON CONFLICT(username) DO UPDATE SET chat_id=excluded.chat_id, updated_at=datetime('now')`
  ).run(normalized, String(chatId));
}

async function syncTelegramUpdates() {
  if (!config.telegram.botToken) return;
  const baseUrl = `https://api.telegram.org/bot${config.telegram.botToken}`;
  let data;
  try {
    data = await telegramApi('getUpdates', {
      offset: telegramUpdateOffset,
      limit: 100,
      timeout: 0,
      allowed_updates: ['message', 'edited_message', 'my_chat_member', 'chat_member'],
    });
  } catch (err) {
    throw new Error(err.message || 'The server could not reach Telegram.');
  }
  if (!data.ok) {
    throw new Error(data.description || 'Could not read Telegram updates.');
  }

  for (const update of data.result || []) {
    telegramUpdateOffset = Math.max(telegramUpdateOffset, Number(update.update_id) + 1);
    const message = update.message || update.edited_message;
    const memberUpdate = update.my_chat_member || update.chat_member;
    const chat = message && message.chat
      ? message.chat
      : memberUpdate && memberUpdate.chat;
    const isPrivateChat = chat && chat.type === 'private';
    const candidateUser = message && message.from
      ? message.from
      : memberUpdate && memberUpdate.new_chat_member && memberUpdate.new_chat_member.user;
    if (isPrivateChat && chat.id && candidateUser && candidateUser.username) {
      saveTelegramContact(candidateUser.username, chat.id);
    }

    const text = message && typeof message.text === 'string' ? message.text.trim() : '';
    if (isPrivateChat && chat.id && text.startsWith('/start')) {
      try {
        await telegramApi('sendMessage', {
          chat_id: chat.id,
          text:
            'Welcome to Exit Exam Prep account recovery.\n\n' +
            'Your Telegram account is now connected. An administrator can send your reset password here.',
          disable_web_page_preview: true,
        });
      } catch (err) {
        console.error('Telegram welcome reply failed:', err.message);
      }
    }
  }
}

function startTelegramPolling() {
  if (!config.telegram.botToken || telegramPolling) return;
  telegramPolling = true;
  const poll = async () => {
    if (telegramPollInProgress) return;
    telegramPollInProgress = true;
    try {
      await syncTelegramUpdates();
    } catch (err) {
      console.error('Telegram polling failed:', err.message);
    } finally {
      telegramPollInProgress = false;
    }
  };
  poll();
  setInterval(poll, 5000);
}

// Fire-and-forget: never let a notification failure affect the request.
function notifyAdmin(text) {
  if (!enabled()) return;
  send(text).catch((err) => {
    console.error('Telegram notification failed:', err.message);
  });
}

module.exports = {
  notifyAdmin,
  enabled,
  sendToTelegramUsername,
  startTelegramPolling,
};
