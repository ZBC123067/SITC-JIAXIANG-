(() => {
  'use strict';
  function mount({ form, request, apply, clear, material, locked, showAttempt, stateChanged, aiSource, aiLabel, currentMaterial, hasUnparsed }) {
    const get = key => document.getElementById('officialTask' + key);
    const area = get('Queue');
    const list = get('List');
    const title = get('Title');
    const add = get('Add');
    const stage = get('Stage');
    const search = get('Search');
    const filter = form.elements['task-filter'];
    const resetFilters = () => { search.value = ''; filter.value = 'all'; };
    const status = get('Status');
    const radio = form.elements['material-mode'];
    const split = () => radio.value === 'split';
    const ai = globalThis.SitcAssistantAI.mount({ request, perform, source: aiSource, label: aiLabel, accept(result) {
      if (result.tasks) view = result;
      activate(result);
    } });
    const backup = globalThis.SitcAssistantBackup.mount({ request, perform, onRestore(result) {
      view = result;
      resetFilters();
      render();
      if (result.tasks?.length) area.querySelector('details').open = true;
    } });
    const button = (name, click) => {
      const control = document.createElement('button');
      control.type = 'button';
      control.className = 'booking-secondary';
      control.textContent = name;
      control.onclick = click;
      return control;
    };
    let view, selected, generation = 0, pending = false, english = false;
    const t = (zh, en) => english ? en : zh;
    const report = (message = '', error = false) => {
      status.hidden = !message;
      status.classList.toggle('is-status', !error);
      status.textContent = message;
    };
    function controls() {
      const busy = locked() || pending;
      add.disabled = busy;
      stage.hidden = split() || view?.tasks?.some(item => item.materialId === currentMaterial()) || !currentMaterial();
      stage.disabled = busy || hasUnparsed();
      title.disabled = busy;
      backup.controls(busy);
      ai.controls(busy);
      for (const node of [...list.querySelectorAll('button, input'), ...radio, search, ...filter]) node.disabled = busy;
    }
    function mode() {
      get('TitleField').hidden = !split();
      get('Hint').textContent = split()
        ? t('每份文件和粘贴内容分别识别。每票需有起运港和目的港，补充文件在选定航次后添加。',
          'Each file and the pasted text are read separately. Each booking needs both ports. Add supplements after choosing a sailing.')
        : t('文件和粘贴内容合并到同一票。多位客户请用分票导入。',
          'Files and pasted text are combined for one booking. Use separate tasks for different customers.');
    }
    // What became of a submitted task: its numbers and the state that the receipt list shows as well.
    function progress(receipt) {
      if (!receipt) return [t('已尝试提交，请核对回执', 'Submission attempted. Check receipt.')];
      return [receipt.carrierBookingNo || receipt.siteBookingNo || receipt.applicationNo,
        receipt.billOfLadingNo && 'B/L ' + receipt.billOfLadingNo, globalThis.SitcAssistantReceipts.describe(receipt)];
    }
    function render() {
      mode();
      backup.render(view, selected);
      ai.render(view?.ai);
      area.hidden = !view?.tasks?.length;
      list.replaceChildren();
      if (area.hidden) return;
      const active = view.tasks.find(task => task.materialId === selected);
      get('Count').textContent = t('订舱任务', 'Booking tasks') + ' (' + view.tasks.length + ')' + (active ? ' · ' + active.title : '');
      get('Storage').textContent = view.persistent
        ? t('分票资料按账号加密保存在本机。请逐票核对并提交。', 'Tasks are encrypted locally for your account. Review and submit each booking separately.')
        : t('任务只保留在本次本机服务会话。', 'Tasks are kept for this local session only.');
      const term = search.value.normalize('NFKC').trim().toUpperCase();
      const matches = view.tasks.filter(({ title, fileNames, route, submissionId, receipt = {} }) => {
        if (filter.value !== 'all' && Boolean(submissionId) !== (filter.value === 'saved')) return false;
        const ports = [route.origin, route.destination, route.receiptPort, route.transitPort];
        const tokens = [title, ...(fileNames || []), route.vessel, route.etd, ...ports.flatMap(port => [port?.code, port?.name, port?.localName]),
          receipt.carrierBookingNo, receipt.siteBookingNo, receipt.applicationNo, receipt.billOfLadingNo];
        return !term || tokens.filter(Boolean).some(value => String(value).normalize('NFKC').toUpperCase().includes(term));
      });
      get('Matches').hidden = !term && filter.value === 'all';
      get('Matches').textContent = t('符合条件 ' + matches.length + ' 票', matches.length + ' matching tasks');
      for (const task of matches) {
        const { materialId, route, submissionId } = task;
        const item = document.createElement('div');
        item.className = 'official-task-row';
        const summary = document.createElement('div');
        const heading = document.createElement('strong');
        heading.textContent = task.title;
        const caption = document.createElement('small');
        caption.textContent = [[route.origin?.code || '—', route.destination?.code || '—'].join(' → '),
          route.etd || route.etdRaw, route.vessel, ...(submissionId ? progress(task.receipt) : [])].filter(Boolean).join(' · ');
        summary.append(heading, caption);
        for (const file of task.originals || []) {
          const download = button(t('下载原件 ', 'Download original ') + file.name, () => perform(async () => {
            const result = await request('tasks', { action: 'original', materialId, attachmentId: file.id });
            return () => globalThis.SitcReviewAttachments.download(result);
          }));
          download.className = 'assistant-inline';
          summary.append(download);
        }
        const actions = document.createElement('div');
        const select = button(submissionId ? t('查看回执', 'View receipt') : selected === materialId ? t('已载入', 'Loaded') : t('载入', 'Load'), () => {
          if (hasUnparsed()) return report(t('请先识别或清除尚未加入任务的资料。', 'Read or clear the pending details first.'), true);
          if (submissionId) return showAttempt(submissionId);
          if (selected === materialId) return;
          perform(async () => {
            const result = await request('tasks', { action: 'select', materialId });
            return () => activate(result);
          });
        });
        if (selected === materialId) item.classList.add('active');
        const remove = button(t('移除', 'Remove'), () => {
          if (!confirm(t('移除本机任务「' + task.title + '」？官网记录及提交回执会保留。',
            'Remove the local task "' + task.title + '"? Official bookings and receipts are kept.'))) return;
          perform(async () => {
            const result = await request('tasks', { action: 'remove', materialId });
            return () => {
              if (selected === materialId) { selected = ''; clear(); }
              view = result;
              render();
            };
          });
        });
        const rename = button(t('改名', 'Rename'), () => {
          const input = document.createElement('input');
          input.value = task.title;
          input.maxLength = 100;
          input.required = true;
          input.setAttribute('aria-label', t('资料名称', 'Task name'));
          const save = button(t('保存', 'Save'), () => {
            if (!input.value.trim()) { input.focus(); input.reportValidity(); return; }
            perform(async () => {
              const result = await request('tasks', { action: 'rename', materialId, title: input.value });
              return () => { view = result; render(); };
            });
          });
          input.onkeydown = event => {
            if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); save.click(); }
            if (event.key === 'Escape') { event.preventDefault(); render(); }
          };
          summary.replaceChildren(input);
          actions.replaceChildren(save, button(t('取消', 'Cancel'), render));
          input.focus();
          input.select();
        });
        actions.append(select, rename, remove);
        item.append(summary, actions);
        list.append(item);
      }
      controls();
    }
    function activate(result) {
      selected = result.materialId;
      apply(result);
      render();
    }
    async function perform(operation, output = report) {
      if (pending || locked()) return;
      const token = ++generation;
      pending = true;
      stateChanged();
      output(t('正在处理订舱资料…', 'Processing booking details…'));
      try {
        const done = await operation();
        if (generation !== token) return;
        output();
        done();
      } catch (error) {
        if (generation === token) output(error.message, true);
      } finally {
        if (generation === token) { pending = false; stateChanged(); }
      }
    }
    search.oninput = render;
    for (const choice of filter) choice.onchange = render;
    stage.onclick = () => {
      if (stage.hidden || stage.disabled) return;
      perform(async () => {
        const result = await request('tasks', { action: 'stage', materialId: currentMaterial() });
        return () => {
          view = result;
          resetFilters();
          activate(result);
          area.querySelector('details').open = true;
          report(t('已将合并后的本票资料加入任务。', 'The combined booking was added to tasks.'));
        };
      });
    };
    add.onclick = () => {
      const input = material();
      if (!input) return;
      if (!input.files.length && !input.customerText) return report(t('请粘贴或选择客户资料。', 'Paste customer details or choose files.'), true);
      perform(async () => {
        const result = await request('read', { ...input, separate: true, title: title.value.trim() });
        return () => {
          view = result;
          title.value = '';
          resetFilters();
          activate(result);
          area.querySelector('details').open = true;
          report(t('已加入 ' + result.added + ' 票，已载入第一票。', 'Added ' + result.added + ' tasks and loaded the first one.'));
        };
      });
    };
    const load = async () => {
      if (pending) return;
      const token = ++generation;
      try {
        const result = await request('tasks', { action: 'list' });
        if (generation !== token) return;
        view = result;
        render();
      } catch (error) { if (generation === token) report(error.message, true); }
    };
    return {
      load, split, controls, mode, clearPreview: ai.reset,
      closeSensitive() { backup.reset(); ai.reset(); },
      unselect() { selected = ''; render(); },
      refresh(locale) { english = locale === 'en'; render(); },
      reset() {
        generation++;
        pending = false;
        view = selected = undefined;
        backup.reset();
        ai.render(null);
        title.value = '';
        resetFilters();
        area.querySelector('details').open = false;
        radio.value = 'merge';
        report();
        render();
        controls();
      },
      get busy() { return pending; },
    };
  }
  globalThis.SitcAssistantTasks = { mount };
})();
