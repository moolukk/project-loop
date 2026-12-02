const separator = /[\s,，:：、]/u;
const nameKey = name => name.normalize('NFC').toLowerCase().normalize('NFC');

export function roomMention(input, selectedId, members) {
  const text = input.trim();
  if (!/^[@＠]/u.test(text)) return { text, targetId: selectedId || null };
  const groups = new Map();
  let longest = 0;
  for (const agent of members.filter(member => member.kind === 'agent')) {
    const key = nameKey(agent.name);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(agent);
    longest = Math.max(longest, key.normalize('NFD').length);
  }

  let end = 0, matches;
  for (let i = 2; i <= text.length && i <= longest + 1; i++) {
    if (i < text.length && !separator.test(text[i])) continue;
    const group = groups.get(nameKey(text.slice(1,i)));
    if (group) { end = i; matches = group; }
  }
  if (!matches) return { text, targetId: selectedId || null };
  const active = matches.filter(agent => !agent.disabled && !agent.example);
  if (!active.length) return { error: 'unavailable' };
  if (selectedId && !active.some(agent => agent.id === selectedId)) return { error: 'conflict' };
  if (!selectedId && active.length > 1) return { error: 'ambiguous' };
  const body = text.slice(end).replace(/^[,，:：、]/u, '').trimStart();
  return body ? { text: body, targetId: selectedId || active[0].id } : { error: 'empty' };
}

export function roomAgentLabels(agents, members, myId, you) {
  const groups = new Map();
  for (const agent of agents) {
    const key = nameKey(agent.name);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(agent);
  }

  const labels = new Map();
  for (const group of groups.values()) {
    const owners = group.map(agent => agent.ownerId === myId ? you : members.get(agent.ownerId)?.name || '');
    const ownerCounts = new Map();
    for (const owner of owners) ownerCounts.set(nameKey(owner), (ownerCounts.get(nameKey(owner)) || 0) + 1);
    group.forEach((agent, i) => {
      let label = agent.name;
      if (group.length > 1) {
        if (owners[i]) label += ' · ' + owners[i];
        if (!owners[i] || ownerCounts.get(nameKey(owners[i])) > 1) label += ' · ' + agent.id.slice(-8);
      }
      labels.set(agent.id, label);
    });
  }
  return labels;
}
