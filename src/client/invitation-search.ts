const searchKey = (text: string) => text.toLocaleLowerCase('de-DE').normalize('NFC');

for (const search of document.querySelectorAll<HTMLElement>('[data-invitation-search]')) {
  const dialog = search.closest('dialog');
  const input = search.querySelector<HTMLInputElement>('input[type="search"]');
  const status = search.querySelector<HTMLElement>('[role="status"]');
  const select = dialog?.querySelector<HTMLSelectElement>('select[name="person"]');
  if (!dialog || !input || !select || !status) continue;

  const placeholder = new Option('Poolmitglied auswählen', '');
  placeholder.disabled = true;
  const candidates = Array.from(select.options, option => ({
    option, text: searchKey(option.text),
  }));
  const filter = () => {
    const selection = select.value;
    const needle = searchKey(input.value.trim());
    const matches = candidates.filter(candidate => candidate.text.includes(needle)).map(candidate => candidate.option);
    select.replaceChildren(placeholder, ...matches);
    select.value = matches.some(option => option.value === selection) ? selection : '';
    status.textContent = matches.length ? '' : 'Keine passenden Poolmitglieder.';
  };

  input.addEventListener('input', filter);
  input.addEventListener('keydown', event => {
    if (event.isComposing) return;
    if (event.key === 'Enter') event.preventDefault();
    if (event.key === 'Escape' && dialog.open) {
      event.preventDefault();
      dialog.close();
    }
  });
  dialog.addEventListener('close', () => {
    input.value = '';
    select.value = '';
    filter();
  });
  select.required = true;
  select.autofocus = false;
  input.autofocus = true;
  select.value = '';
  filter();
  search.hidden = false;
}
