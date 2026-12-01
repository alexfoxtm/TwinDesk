// TwinDesk — GPL-3.0, see LICENSE.
'use strict';

// History belongs to one authenticated session. A retired Send needs only a batch marker.
// A requested copy keeps its known IDs so a fresh expectation can admit a different file.
function retire(history, batch, kind, seen) {
  const old = history.get(batch);
  if (old === true) return;
  if (kind !== 'paste' && kind !== 'rezume') history.set(batch, true);
  else if (!old) history.set(batch, { kind, ids: seen });
  else for (const id of seen) old.ids.add(id);
}

function withdrawPaste(history, batch, active) {
  const old = history.get(batch);
  if (active ? active.kind !== 'paste' : old?.kind !== 'paste') return false;
  // The current transfer can still finish. Its old IDs remain fenced until it settles.
  if (active && old?.ids) active.priorIds = old.ids;
  history.set(batch, true);
  return true;
}

function refuses(old, active, id) {
  return (!active && old === true) || (active?.priorIds || old?.ids)?.has(id);
}

module.exports = { retire, withdrawPaste, refuses };
