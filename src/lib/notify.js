const config = require('../config');

function enabled() {
  return Boolean(config.telegram.botToken && config.telegram.chatId);
}

async function send(text) {
  if (!enabled()) return false;
  const url = `https://api.telegram.org/bot${config.telegram.botToken}/sendMessage`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: config.telegram.chatId,
      text,
      parse_mode: 'HTML',
      disable_web_page_preview: true,
    }),
  });
  return res.ok;
}

async function sendToTelegramUsername(username, text) {
  if (!config.telegram.botToken) {
    throw new Error('Telegram bot is not configured.');
  }

  const normalizedUsername = String(username || '').trim().replace(/^@/, '').toLowerCase();
  if (!normalizedUsername) throw new Error('Telegram username is missing.');

  const baseUrl = `https://api.telegram.org/bot${config.telegram.botToken}`;
  let chatId = null;

  let chatData;
  try {
    const chatResponse = await fetch(baseUrl + '/getChat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: '@' + normalizedUsername }),
    });
    chatData = await chatResponse.json();
  } catch (err) {
    throw new Error('The server could not reach Telegram. Check internet access and try again.');
  }
  if (chatData.ok && chatData.result && chatData.result.id) {
    chatId = chatData.result.id;
  }

  if (!chatId) {
    let updatesData;
    try {
      const updatesResponse = await fetch(baseUrl + '/getUpdates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ limit: 100, timeout: 0 }),
      });
      updatesData = await updatesResponse.json();
    } catch (err) {
      throw new Error('The server could not reach Telegram. Check internet access and try again.');
    }
    if (updatesData.ok) {
      const matchingUpdate = (updatesData.result || []).find((update) => {
        const message = update.message || update.edited_message;
        const member = update.my_chat_member && update.my_chat_member.new_chat_member;
        const candidates = [
          message && message.from && message.from.username,
          message && message.chat && message.chat.username,
          member && member.user && member.user.username,
          update.chat_member && update.chat_member.new_chat_member &&
            update.chat_member.new_chat_member.user &&
            update.chat_member.new_chat_member.user.username,
        ];
        return candidates.some((candidate) =>
          String(candidate || '')
            .trim()
            .replace(/^@/, '')
            .toLowerCase() === normalizedUsername
        );
      });
      if (matchingUpdate) {
        const message = matchingUpdate.message || matchingUpdate.edited_message;
        const memberChat = matchingUpdate.my_chat_member || matchingUpdate.chat_member;
        chatId = message && message.chat
          ? message.chat.id
          : memberChat && memberChat.chat
            ? memberChat.chat.id
            : null;
      }
    }
  }

  if (!chatId) {
    const botName = config.telegram.botUsername || 'EthioExamPrepBot';
    throw new Error(
      `Telegram could not find @${normalizedUsername}. Ask the customer to open @${botName} and press Start, then reset again.`
    );
  }

  let sendData;
  try {
    const sendResponse = await fetch(baseUrl + '/sendMessage', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        disable_web_page_preview: true,
      }),
    });
    sendData = await sendResponse.json();
  } catch (err) {
    throw new Error('The server could not reach Telegram. Check internet access and try again.');
  }
  if (!sendData.ok) {
    throw new Error(sendData.description || 'Telegram could not deliver the message.');
  }
  return { chatId, messageId: sendData.result && sendData.result.message_id };
}

// Fire-and-forget: never let a notification failure affect the request.
function notifyAdmin(text) {
  if (!enabled()) return;
  send(text).catch((err) => {
    console.error('Telegram notification failed:', err.message);
  });
}

module.exports = { notifyAdmin, enabled, sendToTelegramUsername };
