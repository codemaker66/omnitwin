// The desks and pages to look at: who opens which address, what is opened first, and how many of its buttons are pressed once.
export function scenes({ manifest, filled, pressWords, rest }) {
  const { admin, manager, staff, sales, hallkeeper, client } = manifest.people, history = manifest.findAClient.history;
  const crowd = filled.crowd, of = (role) => crowd?.people.find((one) => one.role === role), event = crowd?.events.find((one) => typeof one === 'string');
  const plain = { id: admin.id, email: admin.email, name: admin.name, role: 'admin', venueId: admin.venueId };
  const words = (text) => (at, phone) => pressWords(at, text, phone);
  const find = (text) => async (at, phone) => { if (phone) await pressWords(at, '^(find|search)', phone); else await at.page.keyboard.press('Control+k'); await rest(at); await at.page.keyboard.type(text); await rest(at); };
  const link = filled.offer?.link?.data ?? {}, url = link.url ?? link.shareUrl ?? link.shareToken?.url ?? '', token = link.token ?? link.shareToken?.token;
  const offer = url !== '' ? new URL(url, 'http://127.0.0.1:5183').pathname : token !== undefined ? `/proposal-share/${token}` : null;
  const view = filled.plan?.view ?? {}, viewPath = view.url !== undefined ? new URL(view.url, 'http://127.0.0.1:5183').pathname : view.token !== undefined ? `/plan-view/${view.token}` : null;
  const desk = (name, who, query, more = {}) => ({ name, who, path: `/dashboard?view=${query}`, ...more });
  const list = [
    // the venue's own desks
    desk('stock', admin, 'inventory', { group: 'a' }), desk('stock record', admin, 'inventory', { group: 'a', steps: [['the microphone', words('handheld microphone')]], perKind: 3 }),
    desk('prices', admin, 'pricing', { group: 'a', press: 30 }), desk('prices, read only', staff, 'pricing', { group: 'a', press: 8 }),
    desk('rota', admin, 'rota', { group: 'a', press: 30 }), desk('rota, read only', staff, 'rota', { group: 'a', press: 10 }), desk('rota, own shifts', sales, 'rota', { group: 'a', press: 6 }),
    // people, offers and deals
    desk('enquiries', manager, 'enquiries', { group: 'b' }), desk('enquiry', manager, `enquiries&enquiry=${history.weddingEnquiry.id}`, { group: 'b' }),
    desk('pipeline', sales, 'pipeline', { group: 'b', press: 14 }), desk('deal', sales, `pipeline&opportunity=${history.deal.id}`, { group: 'b', press: 20 }),
    desk('proposals', sales, 'proposals', { group: 'b', press: 20 }), desk('proposal', sales, `proposals&proposal=${history.proposal.id}`, { group: 'b', press: 20 }),
    ...(filled.offer === undefined ? [] : [desk('proposal sent', sales, `proposals&proposal=${filled.offer.id}`, { group: 'b', press: 20 })]),
    desk('clients', manager, 'search', { group: 'c', press: 14 }), desk('client', manager, `search&client=contact:${manifest.findAClient.standsAs.contactId}`, { group: 'c', press: 14 }),
    desk('team', admin, 'team', { group: 'c', press: 20 }), desk('loadouts', admin, 'loadouts', { group: 'c', press: 14 }), desk('settings', admin, 'settings', { group: 'c', press: 20 }),
    desk('reviews', manager, 'reviews', { group: 'c', press: 10 }), desk('analytics', manager, 'analytics', { group: 'c', press: 10 }),
    desk('platform admin', plain, 'admin', { group: 'c', platform: 'admin', press: 10 }), desk('clients and access', plain, 'onboarding', { group: 'c', platform: 'admin', press: 10 }),
    { name: 'find', who: manager, path: '/dashboard', group: 'c', steps: [['Drummond', find('Drummond')]], press: 12 },
    { name: 'find nothing', who: manager, path: '/dashboard', group: 'c', steps: [['no such name', find('qqqq')]], press: 0 },
    // the hall's day
    { name: 'day board', who: hallkeeper, path: '/hallkeeper/today', group: 'd', press: 24 },
    ...(crowd === undefined ? [] : [
      { name: 'crowded day board', who: of('hallkeeper'), path: '/hallkeeper/today', clock: crowd.busiestAt, group: 'd', press: 30, perKind: 5 },
      { name: 'crowded day, office', who: of('manager') ?? of('admin'), path: '/hallkeeper/today', clock: crowd.busiestAt, group: 'd', press: 12 },
      { name: 'event day', who: of('manager') ?? of('admin'), path: `/ops/events/${event}`, clock: crowd.busiestAt, group: 'd', press: 24 },
    ]),
    { name: 'rooms to set', who: hallkeeper, path: '/hallkeeper/rooms', group: 'd', press: 10 },
    { name: 'diary', who: manager, path: '/diary', group: 'd', press: 24 },
    { name: 'hand-over, not found', who: manager, path: '/ops/handoff/7a000000-0000-4000-8000-000000000999', group: 'd', press: 4 },
    ...(filled.plan === undefined ? [] : [{ name: 'setup sheet', who: hallkeeper, path: `/hallkeeper/${filled.plan.id}`, group: 'd', press: 14 }]),
    // what a client or a visitor sees
    ...(offer === null ? [] : [{ name: 'client reads the offer', path: offer, group: 'e', press: 14 }]),
    { name: 'preview as the client', who: sales, path: `/proposal-preview/${history.proposal.id}`, group: 'e', press: 8 },
    { name: 'client at home', who: client, path: '/events', group: 'e', press: 8 },
    ...(viewPath === null ? [] : [{ name: 'a plan through its link', path: viewPath, group: 'e', press: 8 }]),
    ...(filled.plan === undefined ? [] : [{ name: 'guest list', path: `/plan/${filled.plan.shortCode}/guests?kit=on`, group: 'e', press: 20 }, { name: 'guest papers', path: `/plan/${filled.plan.shortCode}/guests/paper?kit=on`, group: 'e', press: 14 }]),
    { name: 'privacy', path: '/privacy', group: 'e', press: 2 }, { name: 'terms', path: '/terms', group: 'e', press: 2 }, { name: 'accessibility', path: '/accessibility', group: 'e', press: 2 },
    { name: 'fresh', path: '/fresh', group: 'e', press: 14 }, { name: 'nowhere', path: '/no-such-page', group: 'e', press: 2 }, { name: 'no such link', path: '/plan-view/nothing', group: 'e', press: 2 },
    { name: 'subscriptions', who: plain, platform: 'admin', path: '/pricing', group: 'e', press: 10 }, { name: 'subscriptions, a visitor', path: '/pricing', group: 'e', press: 4 },
    { name: 'room drawing', path: '/blueprint', group: 'e', press: 10 },
    // the planner of today, last: its room is drawn by the processor here, so its picture may differ from one opening to the next
    ...(filled.plan === undefined ? [] : [{ name: 'planner', path: `/plan/${filled.plan.shortCode}`, group: 'e', press: 8, perKind: 2 }]),
  ];
  return list.filter((one) => one.who !== undefined || ['e'].includes(one.group));
}
