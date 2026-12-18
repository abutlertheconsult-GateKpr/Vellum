window.vellumAddPopupClose = (dialog, onClose) => {
  if (dialog.querySelector('.popup-x')) return;
  const heading = dialog.querySelector('h2'), button = document.createElement('button');
  button.type = 'button'; button.className = 'popup-x';
  button.setAttribute('aria-label', 'Close ' + (heading ? heading.textContent : 'dialog'));
  button.innerHTML = '<span aria-hidden="true">×</span>';
  button.onclick = () => {
    onClose();
    if (dialog.open) dialog.close();
  };
  dialog.insertBefore(button, dialog.firstChild);
};

document.querySelectorAll('dialog[data-close-action]').forEach(dialog => {
  const action = document.getElementById(dialog.dataset.closeAction);
  if (!action) throw new Error('Missing close action for dialog: ' + dialog.id);
  window.vellumAddPopupClose(dialog, () => action.click());
});
