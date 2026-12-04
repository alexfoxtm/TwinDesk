// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// About's feedback draft stays local until the user copies it.
'use strict';

UI.feedback = () => {
  const { el, api } = UI;
  const t = (...args) => I18n.t(...args);
  const group = el('details', { class: 'feedback-form' });
  const categories = ['Bug', 'Idea', 'Praise'].map((label) => ({ value: label, label: t(label) }));
  const kind = UI.select(categories, () => refresh());
  kind.el.setAttribute('aria-label', t('Feedback type'));
  const message = el('textarea', {
    rows: 4, maxLength: 4000, attrs: { 'aria-label': t('Feedback') },
    placeholder: t('Describe the problem or suggestion'),
  });
  const include = el('input', { type: 'checkbox' });
  const preview = el('pre', { attrs: { 'data-literal': '' }, hidden: true });
  const copied = el('span', { attrs: { role: 'status', 'data-literal': '' } });
  const copy = UI.button(t('Copy draft'), async () => {
    const description = message.value.trim();
    if (!description) return;
    const draft = [t(kind.el.value), '', description];
    if (include.checked && preview.textContent) draft.push('', preview.textContent);
    try {
      await api.copyLiteral(draft.join('\n'));
      copied.textContent = t('Copied');
    } catch (_) {
      copied.textContent = t('Couldn’t copy');
    }
  }, 'small');

  function refresh() {
    preview.hidden = !include.checked || !preview.textContent;
    copy.disabled = !message.value.trim();
    copied.textContent = '';
  }

  message.oninput = refresh;
  include.onchange = refresh;
  group.append(
    el('summary', { text: t('Write feedback') }),
    kind.el,
    message,
    el('label', {}, [include, ' ', t('Include version, system and architecture')]),
    preview,
    el('div', { class: 'feedback-actions' }, [copy, copied]),
  );
  refresh();

  const card = UI.card(t('Feedback'), [
    group,
    UI.row(t('Support TwinDesk'), '', [UI.button(t('Learn more'), () => api.openLink('sponsor'), 'small')]),
  ], { cls: 'keep-on' });
  return {
    card,
    render(s) {
      const app = s.about?.app;
      const system = s.about?.pc?.os;
      const details = [
        app?.version && t('Version {version}', { version: app.version }),
        system,
        app?.arch,
      ].filter(Boolean).join('\n');
      if (details === preview.textContent) return;
      preview.textContent = details;
      refresh();
    },
  };
};
