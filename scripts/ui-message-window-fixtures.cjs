// Synthetic transport fixtures only. No production messages or server writes.
module.exports = function messageWindowFixture(data) {
  const chat = { ...data.home.chats[0], id: 'qa-window-chat', title: 'Команда региональных программ', kind: 'group', contextType: null, unread: 0,
    lastMessageAt: '2026-11-26T09:30:00Z', permissions: { sendMessages: true, uploadFiles: true, inviteMembers: true, manageMembers: true, editInfo: true, manageMessages: true } };
  const second = { ...chat, id: 'qa-window-unopened', title: 'Неоткрытая переписка' };
  const makeMessages = id => Array.from({ length: 1000 }, (_, i) => ({ id: `${id}-${String(i).padStart(4, '0')}`, chatId: id,
    authorId: i % 2 ? data.user.id : data.people.find(person => person.id !== data.user.id).id,
    body: i === 17 ? 'Искомый старый результат программы' : `Материалы рабочей встречи ${String(i + 1).padStart(4, '0')}. Подготовлены предложения команды и согласованы следующие шаги.`,
    time: '12:30', createdAt: new Date(Date.parse('2026-11-25T08:00:00Z') + i * 60_000).toISOString(),
    own: i % 2 === 1, revision: 1, canEdit: i % 2 === 1, canDelete: true, canPin: true,
    isPinned: [10, 150, 800].includes(i), pinnedAt: [10, 150, 800].includes(i) ? new Date(Date.parse('2026-11-26T08:00:00Z') + i * 60_000).toISOString() : null,
    canUnpinForAll: true, canUnpinForSelf: true, pinHiddenForMe: false,
    replyToMessageId: i === 990 ? `${id}-0050` : null, reactions: [], mentionUserIds: [],
  }));
  const history = new Map([[chat.id, makeMessages(chat.id)], [second.id, makeMessages(second.id)]]);
  data.home.chats = [chat, second]; data.home.messages = [...history.values()].flat();
  const requests = [], bootstrap = [], sent = [];
  const preview = message => ({ id: message.id, chatId: message.chatId, authorId: message.authorId, body: message.body.slice(0, 240),
    time: message.time, createdAt: message.createdAt, isPinned: message.isPinned, pinnedAt: message.pinnedAt, pinHiddenForMe: false });
  const fixture = { chatId: chat.id, unopenedId: second.id, requests, bootstrap, sent, failNext: false,
    async route(route) {
      const request = route.request(), url = new URL(request.url()), endpoint = url.pathname.replace('/api/v1', '');
      if (endpoint === '/workspace/bootstrap') { bootstrap.push(url.searchParams.get('includeMessageHistory')); return false; }
      if (endpoint === '/chats/message-search' && request.method() === 'GET') return route.fulfill({ json: { chatIds: url.searchParams.get('query')?.includes('искомый') ? [chat.id] : [] } }).then(() => true);
      const match = /^\/chats\/([^/]+)\/messages$/.exec(endpoint);
      if (!match) return false;
      const chatId = decodeURIComponent(match[1]);
      const source = history.get(chatId) ?? [];
      if (request.method() === 'POST' && chatId === chat.id) {
        const { body } = request.postDataJSON() ?? {};
        if (typeof body !== 'string' || !body.trim()) {
          await route.fulfill({ status: 422, json: { detail: 'Message body is required' } });
          return true;
        }
        const message = {
          id: `${chatId}-${String(source.length).padStart(4, '0')}`,
          chatId, authorId: data.user.id, body, time: '12:31',
          createdAt: new Date(Date.parse(source.at(-1).createdAt) + 60_000).toISOString(),
          own: true, revision: 1, canEdit: true, canDelete: true, canPin: true,
          isPinned: false, pinnedAt: null, pinHiddenForMe: false, reactions: [], mentionUserIds: [],
        };
        source.push(message);
        sent.push(message);
        await route.fulfill({ json: message });
        return true;
      }
      if (request.method() !== 'GET') return false;
      const p = url.searchParams, limit = Number(p.get('limit') ?? 15);
      requests.push({ chatId, limit, before: p.get('before'), after: p.get('after'), around: p.get('around'), query: p.get('query'),
        pinned: p.get('pinned'), own: p.get('own'), lastAcceptedMessageId: sent.at(-1)?.id ?? null });
      if (!Number.isInteger(limit) || limit < 1 || limit > 15) {
        await route.fulfill({ status: 422, json: { detail: 'Invalid message window limit' } });
        return true;
      }
      if (fixture.failNext) { await route.fulfill({ status: 503, json: { detail: 'Тестовая ошибка загрузки истории' } }); return true; }
      const filtered = source.filter(message => (!p.get('pinned') || message.isPinned) && (!p.get('own') || message.authorId === data.user.id) && (!p.get('query') || message.body.toLowerCase().includes(p.get('query').toLowerCase())));
      let end = filtered.length, start = Math.max(0, end - limit);
      const anchor = source.find(message => message.id === (p.get('before') || p.get('after') || p.get('around')));
      if ((p.get('before') || p.get('after') || p.get('around')) && !anchor) { await route.fulfill({ status: 404, json: { detail: 'Message was not found' } }); return true; }
      if (p.get('before')) { end = filtered.findIndex(message => message.id >= anchor.id); if (end < 0) end = filtered.length; start = Math.max(0, end - limit); }
      if (p.get('after')) { start = filtered.findIndex(message => message.id > anchor.id); if (start < 0) start = filtered.length; end = Math.min(filtered.length, start + limit); }
      if (p.get('around')) { const index = filtered.findIndex(message => message.id === anchor.id); start = Math.max(0, index - Math.floor(limit / 2)); end = Math.min(filtered.length, start + limit); start = Math.max(0, end - limit); }
      const page = filtered.slice(start, end), parents = new Set(page.map(message => message.replyToMessageId).filter(Boolean));
      await route.fulfill({ json: { messages: page, attachments: [], hasOlder: start > 0, hasNewer: end < filtered.length,
        pins: source.filter(message => message.isPinned).reverse().map(preview), replyPreviews: source.filter(message => parents.has(message.id)).map(preview) } });
      return true;
    },
  };
  return fixture;
};
