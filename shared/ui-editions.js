// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';

(function () {
  const t = (...a) => I18n.t(...a);
  UI.editions = () => {
    const here = UI.el('span', { class: 'pill', text: t('This copy') });
    const edition = UI.row('TwinDesk for Mac', t('For this Mac'), [here], { literal: true });
    return UI.card(t('Editions'), [edition], { cls: 'keep-on' });
  };
})();
