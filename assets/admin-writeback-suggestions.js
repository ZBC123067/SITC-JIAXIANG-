function highlight(node, label, query) {
  const match = query ? label.toLowerCase().indexOf(query.toLowerCase()) : -1;
  if (match < 0) {
    node.textContent = label;
    return;
  }
  const mark = document.createElement('mark');
  mark.textContent = label.slice(match, match + query.length);
  node.append(label.slice(0, match), mark, label.slice(match + query.length));
}

export function bindWritebackSuggestions({ input, list, matches, choose, signal }) {
  let options = [];
  let active = -1;
  let showRequested = false;

  function close() {
    showRequested = false;
    options = [];
    active = -1;
    list.hidden = true;
    list.replaceChildren();
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  }

  function refresh() {
    if (!showRequested || input.disabled || signal.aborted) return;
    const query = input.value.normalize('NFKC').trim();
    options = matches(query).slice(0, 8);
    active = -1;
    input.removeAttribute('aria-activedescendant');
    list.replaceChildren(...options.map(({ label, detail }, index) => {
      const item = document.createElement('li');
      item.id = `${list.id}-${index}`;
      item.dataset.option = index;
      item.setAttribute('role', 'option');
      item.setAttribute('aria-selected', 'false');
      const name = document.createElement('span');
      highlight(name, label, query);
      item.append(name);
      if (detail) {
        const description = document.createElement('small');
        highlight(description, detail, query);
        item.append(description);
      }
      return item;
    }));
    list.hidden = !options.length;
    input.setAttribute('aria-expanded', String(Boolean(options.length)));
  }

  function open() {
    showRequested = true;
    refresh();
  }

  function select(index) {
    const choice = options[index];
    if (!choice) return;
    close();
    choose(choice);
  }

  input.addEventListener('focus', open, { signal });
  input.addEventListener('click', open, { signal });
  input.addEventListener('input', open, { signal });
  input.addEventListener('blur', close, { signal });
  input.addEventListener('keydown', event => {
    if (event.isComposing) return;
    if (event.key === 'Escape' && !list.hidden) {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    if (event.key === 'Enter' && active >= 0) {
      event.preventDefault();
      select(active);
      return;
    }
    if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return;
    if (list.hidden) open();
    if (list.hidden) return;
    event.preventDefault();
    const last = options.length - 1;
    active = event.key === 'ArrowDown' ? (active >= last ? 0 : active + 1) : (active <= 0 ? last : active - 1);
    const option = list.children[active];
    [...list.children].forEach((child, index) => child.setAttribute('aria-selected', String(index === active)));
    input.setAttribute('aria-activedescendant', option.id);
    option.scrollIntoView({ block: 'nearest' });
  }, { signal });
  list.addEventListener('mousedown', event => event.preventDefault(), { signal });
  list.addEventListener('click', event => {
    const option = event.target.closest('[data-option]');
    if (option) select(Number(option.dataset.option));
  }, { signal });
  return { refresh, close };
}
